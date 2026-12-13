/* =====================================================================================
 * DV.k8s.Term — терминал эмулятора: оболочка узла (bash), ssh между узлами, оболочка
 * внутри контейнера (kubectl exec -it), служебные программы узла.
 *
 *   const t = new DV.k8s.Term(cluster);
 *   t.prompt()            → 'controlplane:~$ '
 *   t.exec('kubectl get po') → {chunks: [{s, err}], clear?, interactive?}
 *   t.complete(line)      → {line, options}
 *
 * Узел: systemctl, journalctl, crictl, etcdctl/etcdutl, kubeadm, ps, ss, ip, vim/nano
 * (редактор открывает интерфейс), alias, history. Без DOM — работает и в node --test.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const RU = (s, v) => (K.RU ? K.RU(s, v) : s); // перевод: lab/engine/i18n.js
  const U = K.util;

  const HOST_CMDS = ['kubectl', 'k', 'alias', 'unalias', 'history', 'clear', 'cd', 'pwd', 'export', 'source', '.', 'ssh', 'exit', 'logout', 'sudo', 'systemctl', 'service', 'journalctl', 'crictl', 'etcdctl', 'etcdutl', 'kubeadm', 'kubelet', 'ps', 'ss', 'netstat', 'ip', 'vim', 'vi', 'view', 'vimdiff', 'nano', 'watch', 'man', 'help', 'cat', 'ls', 'mkdir', 'rm', 'cp', 'mv', 'touch', 'echo', 'grep', 'head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'tr', 'sed', 'awk', 'base64', 'curl', 'wget', 'nslookup', 'dig', 'ping', 'nc', 'date', 'sleep', 'hostname', 'whoami', 'id', 'uname', 'env', 'printenv', 'which', 'chmod', 'chown', 'df', 'free', 'tee', 'stat', 'find', 'diff', 'openssl', 'apt', 'apt-get', 'true', 'false', 'test', 'printf', 'seq', 'basename', 'dirname', 'yes', 'tree', 'less', 'more', 'jq', 'yq', 'helm', 'reboot', 'jobs', 'kill', 'fg', 'bg', 'chmod', 'complete'];
  const KUBECTL_SUB = ['get', 'describe', 'create', 'apply', 'delete', 'edit', 'run', 'expose', 'scale', 'set', 'rollout', 'logs', 'exec', 'label', 'annotate', 'taint', 'cordon', 'uncordon', 'drain', 'auth', 'top', 'patch', 'replace', 'explain', 'api-resources', 'api-versions', 'config', 'version', 'cluster-info', 'autoscale', 'wait', 'events'];

  const MOTD = (host) => 'Welcome to Ubuntu 24.04.3 LTS (GNU/Linux 6.8.0-79-generic x86_64)\n\n * Documentation:  https://help.ubuntu.com\n\nLast login: Thu Dec 10 08:51:02 2026 from 172.30.1.2\n'.replace('172.30.1.2', host === 'controlplane' ? '10.0.0.1' : '172.30.1.2');

  class Term {
    constructor(cluster, saved) {
      this.c = cluster;
      this.stack = [{ kind: 'host', host: 'controlplane', cwd: '/root', vars: {}, aliases: {} }];
      this.hist = [];
      this.session = { ns: 'default' };
      this.loadRc(this.stack[0]);
      if (saved) this.restore(saved);
    }
    get frame() {
      return this.stack[this.stack.length - 1];
    }
    toJSON() {
      return { stack: this.stack, hist: this.hist.slice(-300), session: this.session };
    }
    restore(s) {
      if (s.stack && s.stack.length) this.stack = s.stack.filter((f) => f.kind === 'host');
      if (!this.stack.length) this.stack = [{ kind: 'host', host: 'controlplane', cwd: '/root', vars: {}, aliases: {} }];
      this.hist = s.hist || [];
      this.session = s.session || { ns: 'default' };
    }
    loadRc(f) {
      const rc = this.c.hostFs(f.host).read('/root/.bashrc') || '';
      for (const l of rc.split('\n')) {
        let m;
        if ((m = /^alias ([\w.-]+)=['"]?(.*?)['"]?$/.exec(l.trim()))) f.aliases[m[1]] = m[2];
        else if ((m = /^export ([A-Za-z_]\w*)=['"]?(.*?)['"]?$/.exec(l.trim()))) f.vars[m[1]] = m[2];
      }
    }

    /* ------------------------------ приглашение ------------------------------ */
    prompt() {
      const f = this.frame;
      if (f.kind === 'host') {
        const cwd = f.cwd === '/root' ? '~' : f.cwd.startsWith('/root/') ? '~' + f.cwd.slice(5) : f.cwd;
        return f.host + ':' + cwd + '$ ';
      }
      const pod = this.c.get('Pod', f.ns, f.pod);
      if (!pod) return '/ # ';
      const ctr = pod.spec.containers.find((x) => x.name === f.container) || (pod.spec.ephemeralContainers || []).find((x) => x.name === f.container) || pod.spec.containers[0];
      const info = K.imageInfo(ctr.image);
      const uid = f.uid;
      const sign = uid === 0 || uid === undefined ? '#' : '$';
      if (info.def && info.def.kind === 'debian') return (uid === 0 || uid === undefined ? 'root' : 'I have no name!') + '@' + f.pod + ':' + f.cwd + sign + ' ';
      return f.cwd + ' ' + sign + ' ';
    }
    needsMore(text) {
      return K.sh.incomplete(String(text).replace(/\r+\n/g, '\n'));
    }

    /* ------------------------------ выполнение строки ------------------------------ */
    exec(line) {
      // переводы строк Windows (\r\n) из буфера обмена — как \n: иначе «EOF\r» не закроет here-doc
      line = String(line).replace(/\r+\n/g, '\n');
      // сторож времени: команда дольше K.watch.ms прерывается (вложенные вызовы — в сроке внешнего)
      const own = !K.watch.until;
      if (own) Object.assign(K.watch, { until: Date.now() + K.watch.ms, fired: false });
      let res;
      try {
        res = this.execLine(line);
      } catch (e) {
        if (!(e instanceof K.Overtime) || !own) throw e;
        res = { chunks: [], clear: false, interactive: null };
      } finally {
        if (own) K.watch.until = 0;
      }
      if (own && K.watch.fired) {
        K.watch.fired = false;
        res.chunks = res.chunks.filter((ch) => !/внутренняя ошибка|internal error|ichki xato/.test(ch.s));
        res.chunks.push({ s: RU('^C\nэмулятор: команда выполнялась дольше ') + Math.round(K.watch.ms / 1000) + RU(' с и прервана, чтобы не зависла страница. Если это ожидание или цикл, сократите его (например, --timeout=30s).\n'), err: true });
        res.interactive = null;
      }
      return res;
    }
    execLine(line) {
      const res = { chunks: [], clear: false, interactive: null };
      const out = (s) => {
        if (s) res.chunks.push({ s: String(s), err: false });
      };
      const err = (s) => {
        if (s) res.chunks.push({ s: String(s), err: true });
      };
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        if (!(trimmed.startsWith('!') && trimmed.length > 1)) this.hist.push(line.replace(/\n$/, ''));
      }
      const f = this.frame;
      if (f.kind === 'pod') {
        try {
          this.podLine(line, res, out, err);
        } catch (e) {
          err(RU('эмулятор: внутренняя ошибка (') + e.message + ')\n');
        }
        return res;
      }
      // !! и !n
      let src = line;
      if (/^!!/.test(trimmed) || /^!\d+$/.test(trimmed) || /^!-\d+$/.test(trimmed)) {
        const prev = trimmed === '!!' ? this.hist[this.hist.length - 1] : /^!-/.test(trimmed) ? this.hist[this.hist.length - Number(trimmed.slice(2))] : this.hist[Number(trimmed.slice(1)) - 1];
        if (!prev) {
          err('bash: ' + trimmed + ': event not found\n');
          return res;
        }
        out(prev + '\n');
        src = prev;
        this.hist.push(prev);
      }
      try {
        this.hostRun(src, res, out, err);
      } catch (e) {
        err(RU('эмулятор: внутренняя ошибка при выполнении команды (') + e.message + RU('). Сообщите автору сайта, какую команду вы ввели.\n'));
        if (typeof console !== 'undefined' && !(e instanceof K.Overtime)) console.error(e);
      }
      return res;
    }

    hostRun(src, res, out, err, stdin) {
      // source <(команда) — подстановку процесса sh не разбирает; для «kubectl completion bash» это включение дополнения
      src = src.replace(/(^|[;&|]\s*)(?:source|\.)\s+<\(\s*(kubectl|helm)\s+completion\s+(bash|zsh)\s*\)/g, '$1complete -F __start_$2 $2');
      const f = this.frame;
      const c = this.c;
      const fs = c.hostFs(f.host);
      const self = this;
      const P = (p) => K.norm(p, f.cwd);
      const shell = new K.sh.Shell({
        name: 'bash',
        vars: Object.assign({ HOME: '/root', PWD: f.cwd, USER: 'root', HOSTNAME: f.host, PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', SHELL: '/bin/bash', '?': '0' }, f.vars),
        fs: {
          read: (p) => fs.read(P(p)),
          write: (p, d, a) => {
            const pp = P(p);
            if (fs.isDir(pp)) throw new Error('bash: ' + p + ': Is a directory');
            const dir = pp.slice(0, pp.lastIndexOf('/')) || '/';
            if (!fs.isDir(dir)) return p + ': No such file or directory';
            fs.write(pp, d, a);
          },
          isDir: (p) => fs.isDir(P(p)),
          glob: (pat) => {
            const p = P(pat);
            const dir = p.slice(0, p.lastIndexOf('/')) || '/';
            const re = K.sh.globToRe(p.slice(p.lastIndexOf('/') + 1));
            return fs.list(dir).filter((n) => re.test(n) && (n[0] !== '.' || pat.split('/').pop()[0] === '.')).sort().map((n) => (pat.startsWith('/') ? (dir === '/' ? '' : dir) + '/' + n : (pat.includes('/') ? pat.slice(0, pat.lastIndexOf('/') + 1) : '') + n));
          },
        },
        out, err,
        maxLoop: 200,
        loopLimit: (io) => io.err('^C\n'),
        cmd: (argv, io, sh) => self.hostCmd(argv, io, sh, res),
        // команда в фоне (… &): номер задания и PID, как у bash; port-forward и proxy остаются работать
        background: (fn) => {
          const jobs = c.sim.jobs || (c.sim.jobs = { seq: 0, list: [] });
          const id = jobs.list.length ? Math.max(...jobs.list.map((j) => j.id)) + 1 : 1;
          const pid = 40000 + (U.hashStr(src + c.time) % 20000);
          const job = { id, pid, text: src.replace(/\s*&\s*$/, '').trim(), host: f.host };
          out('[' + id + '] ' + pid + '\n');
          self.bgJob = job;
          let st = 0;
          try {
            st = fn();
          } finally {
            self.bgJob = null;
          }
          if ((c.sim.forwards || []).some((x) => x.job === id && x.node === f.host)) jobs.list.push(job);
          else out('[' + id + ']+  ' + (st ? 'Exit ' + st : 'Done') + '                    ' + job.text + '\n');
          return 0;
        },
      });
      const code = shell.run(src, { stdin: stdin || '', out, err });
      // переменные, заданные export/присваиванием, сохраняются
      for (const [k, v] of Object.entries(shell.vars)) if (!['PWD', '?', 'HOME', 'USER', 'HOSTNAME', 'PATH', 'SHELL'].includes(k) && /^[A-Za-z_]\w*$/.test(k)) f.vars[k] = v;
      if (shell.exited && this.stack.length > 1 && this.frame === f) {
        this.leave(out);
      }
      return code;
    }

    /**
     * Ввод-вывод для K.Vim: файлы узла, :!команда и :r !команда через ту же оболочку (без истории),
     * дополнение имён по Tab. virt — путь временного файла kubectl edit: он живёт только в памяти.
     */
    vimIo(virt) {
      const f = this.frame;
      const fs = this.c.hostFs(f.host);
      const P = (p) => K.norm(String(p).replace(/^~(?=\/|$)/, '/root'), f.cwd);
      const mem = {};
      const self = this;
      return {
        cwd: f.cwd,
        home: '/root',
        read: (p) => {
          const pp = P(p);
          if (virt && pp === virt) return pp in mem ? mem[pp] : null;
          return fs.isDir(pp) ? null : fs.read(pp);
        },
        exists: (p) => {
          const pp = P(p);
          if (virt && pp === virt) return true;
          return fs.isDir(pp) || fs.read(pp) !== null;
        },
        isDir: (p) => fs.isDir(P(p)),
        write: (p, t) => {
          const pp = P(p);
          if (virt && pp === virt) {
            mem[pp] = t;
            return null;
          }
          if (fs.isDir(pp)) return 'E502: is a directory';
          const dir = pp.slice(0, pp.lastIndexOf('/')) || '/';
          if (!fs.isDir(dir)) return "E212: Can't open file for writing";
          if (/^\/(proc|sys)\//.test(pp)) return "E212: Can't open file for writing";
          fs.write(pp, t);
          self.vimLog({ host: f.host, path: pp, editor: 'vim' });
          return null;
        },
        list: (prefix) => {
          const s = String(prefix || '');
          const cut = s.lastIndexOf('/');
          const shown = cut >= 0 ? s.slice(0, cut + 1) : '';
          const base = s.slice(cut + 1);
          const dir = P(shown || '.');
          if (!fs.isDir(dir)) return [];
          return fs.list(dir).filter((n) => n.startsWith(base) && (n[0] !== '.' || base[0] === '.')).sort()
            .map((n) => shown + n + (fs.isDir((dir === '/' ? '' : dir) + '/' + n) ? '/' : ''));
        },
        shell: (cmd, stdin) => {
          let buf = '';
          const r = { chunks: [], clear: false, interactive: null };
          let code = 0;
          try {
            code = self.hostRun(cmd, r, (x) => (buf += x), (x) => (buf += x), stdin);
          } catch (e) {
            buf += RU('эмулятор: внутренняя ошибка (') + e.message + ')\n';
            code = 1;
          }
          if (r.interactive) buf += RU('эмулятор: интерактивные программы из vim не запускаются\n');
          return { out: buf, code: code || 0 };
        },
      };
    }

    /** Журнал записей редакторов (c.sim.vimlog): тренажёр vim засчитывает правку, сделанную именно в редакторе. */
    vimLog(e) {
      const sim = this.c.sim || (this.c.sim = {});
      const log = sim.vimlog || (sim.vimlog = []);
      log.push(e);
      if (log.length > 200) log.splice(0, log.length - 200);
    }

    /** Редактор kubectl edit: $KUBE_EDITOR, затем $EDITOR, иначе vi — как у kubectl. */
    editorFor(vars) {
      const e = String((vars && (vars.KUBE_EDITOR || vars.EDITOR)) || this.frame.vars.KUBE_EDITOR || this.frame.vars.EDITOR || 'vi');
      return /nano/.test(e) ? 'nano' : 'vim';
    }

    leave(out) {
      const f = this.stack.pop();
      if (f.kind === 'host' && !f.chroot) out('logout\nConnection to ' + f.host + ' closed.\n');
    }

    /** Одна простая команда оболочки узла. */
    hostCmd(argv, io, sh, res) {
      const f = this.frame;
      const c = this.c;
      const fs = c.hostFs(f.host);
      const P = (p) => K.norm(p, f.cwd);
      let name = argv[0];
      // псевдонимы (alias k=kubectl)
      if (f.aliases[name] && !sh._inAlias) {
        const exp = f.aliases[name];
        sh._inAlias = true;
        try {
          return sh.run(exp + ' ' + argv.slice(1).map((a) => (/[\s'"$`\\|&;<>()*?]/.test(a) || a === '' ? "'" + a.replace(/'/g, "'\\''") + "'" : a)).join(' '), io);
        } finally {
          sh._inAlias = false;
        }
      }
      if (name === 'sudo') {
        const rest = argv.slice(1).filter((a, i) => !(i === 0 && /^-[iEHs]$/.test(a)));
        if (!rest.length) return 0;
        return this.hostCmd(rest, io, sh, res);
      }
      const env = {
        fs: Object.assign({}, fs, { read: (p) => fs.read(P(p)), write: (p, d, a) => fs.write(P(p), d, a), isDir: (p) => fs.isDir(P(p)), list: (p) => fs.list(P(p)), mkdir: (p) => fs.mkdir(P(p)), rm: (p) => fs.rm(P(p)), rmdir: (p) => fs.rmdir(P(p)) }),
        cwd: f.cwd,
        env: sh.vars,
        clock: () => c.time,
        sleep: (n) => c.tick(n),
        host: f.host,
        inContainer: false,
        uid: 0,
      };
      switch (name) {
        case 'kubectl':
          return K.kubectl(c, argv.slice(1), {
            out: io.out, err: io.err, stdin: io.stdin, fs: env.fs, cwd: f.cwd, env: sh.vars, session: this.session, host: f.host, bg: this.bgJob || null,
            runScript: (path, args) => this.runScript(path, args, io, sh),
            interactive: (req) => (res.interactive = req.editor ? req : Object.assign(req, { editor: this.editorFor(sh.vars), io: this.vimIo(req.path) })),
          });
        case 'cd': {
          const to = argv[1] === undefined || argv[1] === '~' ? '/root' : argv[1] === '-' ? f.oldpwd || f.cwd : P(argv[1].replace(/^~/, '/root'));
          if (!fs.isDir(to)) {
            io.err('bash: cd: ' + argv[1] + ': ' + (fs.read(to) !== null ? 'Not a directory' : 'No such file or directory') + '\n');
            return 1;
          }
          f.oldpwd = f.cwd;
          f.cwd = to;
          sh.vars.PWD = to;
          return 0;
        }
        case 'pwd':
          io.out(f.cwd + '\n');
          return 0;
        case 'alias':
          if (argv.length === 1) {
            for (const [k, v] of Object.entries(f.aliases).sort()) io.out("alias " + k + "='" + v + "'\n");
            return 0;
          }
          for (const a of argv.slice(1)) {
            const i = a.indexOf('=');
            if (i < 0) {
              if (f.aliases[a]) io.out("alias " + a + "='" + f.aliases[a] + "'\n");
              else {
                io.err('bash: alias: ' + a + ': not found\n');
                return 1;
              }
            } else f.aliases[a.slice(0, i)] = a.slice(i + 1);
          }
          return 0;
        case 'unalias':
          for (const a of argv.slice(1)) delete f.aliases[a];
          return 0;
        case 'history': {
          const n = argv[1] ? Number(argv[1]) : this.hist.length;
          const start = Math.max(0, this.hist.length - n);
          io.out(this.hist.slice(start).map((h, i) => String(start + i + 1).padStart(5) + '  ' + h).join('\n') + '\n');
          return 0;
        }
        case 'clear':
        case 'reset':
          res.clear = true;
          res.chunks.length = 0;
          return 0;
        case 'source':
        case '.': {
          const t = fs.read(P(argv[1] || ''));
          if (t === null) {
            io.err('bash: ' + (argv[1] || '') + ': No such file or directory\n');
            return 1;
          }
          if (P(argv[1]) === '/root/.bashrc') this.loadRc(f);
          return sh.run(t.split('\n').filter((l) => !/^(complete|alias) /.test(l)).join('\n'), io);
        }
        case 'exit':
        case 'logout':
          if (this.stack.length > 1) {
            this.leave(io.out);
            return 0;
          }
          io.err(RU('Это корневой терминал controlplane — выйти из него нельзя. Чтобы начать заново, нажмите «Сбросить кластер».\n'));
          return 0;
        case 'ssh': {
          const target = argv.slice(1).filter((a) => !a.startsWith('-'))[0];
          if (!target) {
            io.err('usage: ssh [-46AaCfGgKkMNnqsTtVvXxYy] destination [command [argument ...]]\n');
            return 255;
          }
          const hn = target.replace(/^.*@/, '');
          const host = Object.values(c.hosts).find((h) => h.name === hn || h.ip === hn);
          if (!host) {
            io.err('ssh: Could not resolve hostname ' + hn + ': Temporary failure in name resolution\n');
            return 255;
          }
          const cmdIdx = argv.findIndex((a, i) => i > 0 && a.replace(/^.*@/, '') === hn);
          const remote = argv.slice(cmdIdx + 1);
          const frame = { kind: 'host', host: host.name, cwd: '/root', vars: {}, aliases: {} };
          this.loadRc(frame);
          if (remote.length) {
            this.stack.push(frame);
            try {
              const sub = { chunks: [] };
              this.hostRun(remote.join(' '), sub, io.out, io.err);
            } finally {
              this.stack.pop();
            }
            return 0;
          }
          if (host.name === f.host) {
            io.out(MOTD(host.name));
            this.stack.push(frame);
            return 0;
          }
          io.out(MOTD(host.name));
          this.stack.push(frame);
          return 0;
        }
        case 'vim':
        case 'vi':
        case 'view':
        case 'vimdiff': {
          // настоящий модальный vim (K.Vim): vim [-R] [+N | + | +/шаблон | -c команда] [файл]
          const args = argv.slice(1);
          if (args.includes('--version')) {
            io.out('VIM - Vi IMproved ' + (K.Vim ? K.Vim.VERSION.replace(/\.\d+$/, '') : '9.1') + ' (DevOps lab)\n');
            return 0;
          }
          if (name === 'vimdiff') {
            io.err(RU('эмулятор: vimdiff не поддерживается — сравните файлы командой diff -u\n'));
            return 1;
          }
          let file = null;
          let line = null;
          let readonly = name === 'view';
          const cmds = [];
          for (let i = 0; i < args.length; i++) {
            const a = args[i];
            if (a === '-R') readonly = true;
            else if (a === '-c' && i + 1 < args.length) cmds.push(args[++i]);
            else if (a === '+') line = '$';
            else if (/^\+\d+$/.test(a)) line = Number(a.slice(1));
            else if (a.startsWith('+')) cmds.push(a.slice(1));
            else if (a === '--') continue;
            else if (a.startsWith('-')) continue;
            else if (file === null) file = a;
          }
          const p = file === null ? '' : P(file.replace(/^~(?=\/|$)/, '/root'));
          if (file !== null && fs.isDir(p)) {
            io.err(RU('эмулятор: vim здесь не открывает каталоги (netrw) — укажите файл: vim ') + file.replace(/\/$/, '') + '/' + RU('файл.yaml\n'));
            return 1;
          }
          const text = file === null ? '' : fs.read(p);
          res.interactive = {
            type: 'file', path: p, name: file || '', text: text === null ? '' : text, isNew: file !== null && text === null,
            editor: 'vim', line, readonly, cmds, io: this.vimIo(),
          };
          return 0;
        }
        case 'nano':
        case 'less':
        case 'more': {
          const file = argv.slice(1).find((a) => !a.startsWith('-') && !a.startsWith('+'));
          if (!file) {
            io.err(name + RU(': в эмуляторе укажите файл: ') + name + RU(' файл.yaml\n'));
            return 1;
          }
          const p = P(file);
          if (fs.isDir(p)) {
            io.err('"' + file + '" is a directory\n');
            return 1;
          }
          const readOnly = name === 'less' || name === 'more';
          if (readOnly) {
            const t = fs.read(p);
            if (t === null) {
              io.err(file + ': No such file or directory\n');
              return 1;
            }
            io.out(t);
            return 0;
          }
          const dir = p.slice(0, p.lastIndexOf('/')) || '/';
          const text = fs.read(p);
          res.interactive = {
            type: 'file', path: p, text: text === null ? '' : text, isNew: text === null, editor: name,
            save: (t) => {
              if (!fs.isDir(dir)) return { done: '"' + file + '" E212: Can\'t open file for writing\n', isErr: true };
              fs.write(p, t);
              return { done: '' };
            },
          };
          return 0;
        }
        case 'systemctl':
        case 'service':
          return this.systemctl(name === 'service' ? [argv[2] || 'status', argv[1]] : argv.slice(1), io);
        case 'journalctl':
          return this.journalctl(argv.slice(1), io);
        case 'crictl':
          return this.crictl(argv.slice(1), io);
        case 'etcdctl':
        case 'etcdutl':
          if (f.host !== 'controlplane') return this.notFound(name, io, 'etcd-client');
          return this.etcd(name, argv.slice(1), io, sh);
        case 'kubeadm':
          return this.kubeadm(argv.slice(1), io);
        case 'helm':
          if (f.host !== 'controlplane') return this.notFound(name, io);
          return K.helm.run(c, argv.slice(1), io, { fs, P, host: f.host, tick: (n) => c.tick(n), session: this.session });
        case 'kubelet':
          if (argv.includes('--version')) {
            io.out('Kubernetes ' + K.K8S_VERSION + '\n');
            return 0;
          }
          io.err(RU('kubelet уже управляется systemd: используйте systemctl status kubelet и journalctl -u kubelet\n'));
          return 1;
        case 'ps':
          return this.ps(argv.slice(1), io);
        case 'ss':
        case 'netstat':
          return this.ss(io);
        case 'ip':
          return this.ip(argv.slice(1), io);
        case 'watch': {
          const rest = argv.slice(1).filter((a, i, arr) => !/^-n$/.test(a) && !/^-n\d/.test(a) && !(i > 0 && arr[i - 1] === '-n') && !/^-d$/.test(a));
          io.out('Every 2.0s: ' + rest.join(' ') + '    ' + f.host + ': ' + K.dateStr(c.time) + '\n\n');
          const r = this.hostCmd(rest, io, sh, res);
          io.err(RU('\n(эмулятор: watch выполняет команду один раз — повторите её, чтобы увидеть изменения)\n'));
          return r;
        }
        case 'man':
        case 'help':
          io.out(RU('Подсказка эмулятора: kubectl <команда> --help нет, но есть kubectl explain <ресурс>. Документация Kubernetes открыта на экзамене: kubernetes.io/docs\n'));
          return 0;
        case 'reboot':
        case 'shutdown':
        case 'poweroff':
          io.err('Failed to ' + name + RU(': эмулятор не перезагружает узлы. Перезапустите службу: systemctl restart kubelet\n'));
          return 1;
        case 'chmod': {
          // исполняемость файлов узла (нужна плагинам kubectl и ./сценариям)
          const mode = argv[1] || '';
          const files = argv.slice(2);
          if (!files.length) {
            io.err("chmod: missing operand after '" + mode + "'\n");
            return 1;
          }
          const ex = c.sim.exec || (c.sim.exec = {});
          const hx = ex[f.host] || (ex[f.host] = {});
          let code = 0;
          for (const fl of files) {
            const p = P(fl);
            if (fs.read(p) === null && !fs.isDir(p)) {
              io.err("chmod: cannot access '" + fl + "': No such file or directory\n");
              code = 1;
              continue;
            }
            if (/^[ugoa]*\+[rwX]*x/.test(mode) || /^0?[0-7]?[1357][0-7]{2}$/.test(mode) || /^0?[0-7]{0,1}[0-7][1357][0-7]$/.test(mode) || /^0?[0-7]{0,1}[0-7]{2}[1357]$/.test(mode)) hx[p] = true;
            else if (/^[ugoa]*-[rw]*x/.test(mode) || /^0?[0-7]?[0246][0246][0246]$/.test(mode)) delete hx[p];
          }
          return code;
        }
        case 'complete':
          return 0;
        case 'jobs': {
          const jobs = (c.sim.jobs || { list: [] }).list.filter((j) => j.host === f.host);
          jobs.forEach((j, i) => io.out('[' + j.id + ']' + (i === jobs.length - 1 ? '+' : i === jobs.length - 2 ? '-' : ' ') + '  Running                 ' + j.text + ' &\n'));
          return 0;
        }
        case 'kill': {
          const ids = argv.slice(1).filter((a) => !/^-\w+$/.test(a));
          if (!ids.length) {
            io.err('kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]\n');
            return 2;
          }
          const jobs = c.sim.jobs || { list: [] };
          let code = 0;
          for (const a of ids) {
            const j = jobs.list.find((x) => x.host === f.host && (a === '%' + x.id || a === String(x.pid) || (a === '%%' || a === '%+') && x === jobs.list[jobs.list.length - 1]));
            if (!j) {
              io.err('bash: kill: ' + a + ': ' + (a.startsWith('%') ? 'no such job' : '(' + a + ') - No such process') + '\n');
              code = 1;
              continue;
            }
            jobs.list = jobs.list.filter((x) => x !== j);
            c.sim.forwards = (c.sim.forwards || []).filter((x) => !(x.job === j.id && x.node === f.host));
            io.out('[' + j.id + ']+  Terminated              ' + j.text + '\n');
          }
          return code;
        }
        case 'fg':
        case 'bg':
          io.err(RU('эмулятор: задания в фоне нельзя вернуть на передний план — остановите их командой kill %N\n'));
          return 1;
        case 'openssl':
          return this.openssl(argv.slice(1), io);
        case 'find':
          return this.find(argv.slice(1), io, env.fs);
        case 'tree': {
          const base = P(argv[1] || '.');
          const walk = (d, pre) => {
            const items = env.fs.list(d).sort();
            items.forEach((n, i) => {
              const last = i === items.length - 1;
              io.out(pre + (last ? '└── ' : '├── ') + n + '\n');
              if (fs.isDir(d + '/' + n)) walk(d + '/' + n, pre + (last ? '    ' : '│   '));
            });
          };
          io.out((argv[1] || '.') + '\n');
          walk(base, '');
          return 0;
        }
        case 'jq':
        case 'yq':
          return K.jq.run(name, argv, io, fs, P);
        case 'diff': {
          const files = argv.slice(1).filter((x) => !x.startsWith('-'));
          const uni = argv.some((x) => x === '-u' || x === '--unified' || /^-\w*u/.test(x));
          const a = fs.read(P(files[0] || ''));
          const b = fs.read(P(files[1] || ''));
          if (a === null || b === null) {
            io.err('diff: ' + (a === null ? files[0] : files[1]) + ': No such file or directory\n');
            return 2;
          }
          if (a === b) return 0;
          const stamp = ' ' + c.now().replace('T', ' ').replace('Z', '.000000000 +0000');
          io.out(uni ? U.udiff(a, b, files[0] + stamp, files[1] + stamp) : U.ndiff(a, b));
          return 1;
        }
        default: {
          const r = c.coreutil(argv, io, env);
          if (r === undefined) return this.notFound(name, io);
          return r;
        }
      }
    }
    notFound(name, io, pkg) {
      if (pkg) io.err("Command '" + name + "' not found, but can be installed with:\n\napt install " + pkg + '\n\n');
      else io.err(name + ': command not found\n');
      return 127;
    }

    /* ------------------------------ systemd ------------------------------ */
    systemctl(args, io) {
      const f = this.frame;
      const c = this.c;
      const h = c.hosts[f.host];
      const fs = c.hostFs(f.host);
      const verbs = ['status', 'start', 'stop', 'restart', 'enable', 'disable', 'daemon-reload', 'is-active', 'is-enabled', 'cat', 'reload', 'list-units', 'show'];
      const pos = args.filter((a) => !a.startsWith('-'));
      const verb = pos[0] || 'list-units';
      if (!verbs.includes(verb)) {
        io.err('Unknown command verb \'' + verb + '\'.\n');
        return 1;
      }
      const dropPath = '/usr/lib/systemd/system/kubelet.service.d/10-kubeadm.conf';
      const unitPath = '/usr/lib/systemd/system/kubelet.service';
      const curUnit = () => (fs.read(dropPath) || '');
      if (verb === 'daemon-reload') {
        h.svc.kubelet.loaded = curUnit();
        h.svc.kubelet.loadedUnit = fs.read(unitPath);
        return 0;
      }
      if (verb === 'list-units') {
        io.out('  UNIT                   LOAD   ACTIVE SUB     DESCRIPTION\n  containerd.service     loaded ' + (h.svc.containerd.active ? 'active running' : 'inactive dead   ') + ' containerd container runtime\n  kubelet.service        loaded ' + (h.svc.kubelet.active && !h.svc.kubelet.err ? 'active running' : h.svc.kubelet.active ? 'activating auto-restart' : 'inactive dead   ') + ' kubelet: The Kubernetes Node Agent\n');
        return 0;
      }
      const units = pos.slice(1);
      if (!units.length) {
        io.err('Too few arguments.\n');
        return 1;
      }
      let code = 0;
      for (const u0 of units) {
        const u = u0.replace(/\.service$/, '');
        const svc = h.svc[u];
        if (!svc) {
          if (verb === 'status') io.err('Unit ' + u + '.service could not be found.\n');
          else io.err('Failed to ' + verb + ' ' + u + '.service: Unit ' + u + '.service not found.\n');
          code = verb === 'status' ? 4 : 5;
          continue;
        }
        const changed = u === 'kubelet' && (svc.loaded !== curUnit() || (svc.loadedUnit !== undefined && svc.loadedUnit !== fs.read(unitPath)));
        if (changed && ['start', 'restart', 'status', 'reload'].includes(verb)) io.err('Warning: The unit file, source configuration file or drop-ins of ' + u + '.service changed on disk. Run \'systemctl daemon-reload\' to reload units.\n');
        if (verb === 'start' || verb === 'restart' || verb === 'reload') {
          if (u === 'kubelet') {
            if (verb === 'start' && svc.active && !svc.err) continue;
            if (svc.active && verb !== 'start') c.kubeletStop(f.host);
            c.kubeletStart(f.host);
            c.tick(2);
            if (svc.err && /203$/.test(svc.err)) {
              io.err('Job for kubelet.service failed because the control process exited with error code.\nSee "systemctl status kubelet.service" and "journalctl -xeu kubelet.service" for details.\n');
              code = 1;
            }
          } else {
            svc.active = true;
            svc.since = c.time;
            c.tick(1);
          }
        } else if (verb === 'stop') {
          if (u === 'kubelet') c.kubeletStop(f.host);
          else {
            svc.active = false;
            svc.since = c.time;
          }
          c.tick(1);
        } else if (verb === 'enable' || verb === 'disable') {
          const was = svc.enabled;
          svc.enabled = verb === 'enable';
          if (was !== svc.enabled) io.err(verb === 'enable' ? 'Created symlink /etc/systemd/system/multi-user.target.wants/' + u + '.service → /usr/lib/systemd/system/' + u + '.service.\n' : 'Removed "/etc/systemd/system/multi-user.target.wants/' + u + '.service".\n');
          if (args.includes('--now')) return this.systemctl([verb === 'enable' ? 'start' : 'stop', u], io);
        } else if (verb === 'is-active') {
          const st = svc.active ? (svc.err ? 'activating' : 'active') : 'inactive';
          io.out(st + '\n');
          if (st !== 'active') code = 3;
        } else if (verb === 'is-enabled') {
          io.out((svc.enabled ? 'enabled' : 'disabled') + '\n');
          if (!svc.enabled) code = 1;
        } else if (verb === 'cat') {
          if (u === 'kubelet') io.out('# ' + unitPath + '\n' + (fs.read(unitPath) || '') + '\n# ' + dropPath + '\n' + (fs.read(dropPath) || ''));
          else io.out('# /usr/lib/systemd/system/containerd.service\n[Unit]\nDescription=containerd container runtime\nDocumentation=https://containerd.io\n\n[Service]\nExecStart=/usr/bin/containerd\nRestart=always\n');
        } else if (verb === 'status' || verb === 'show') {
          code = Math.max(code, this.status(u, svc, io));
        }
      }
      return code;
    }
    status(u, svc, io) {
      const c = this.c;
      const f = this.frame;
      const ago = (t) => U.age(c.time - t).replace(/^(\d+)s$/, '$1s').replace(/(\d+)d(\d+)h/, '$1 days $2h').replace(/^(\d+)d$/, '$1 days') + ' ago';
      const since = (t) => {
        const d = new Date(t);
        return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] + ' ' + d.toISOString().slice(0, 10) + ' ' + d.toISOString().slice(11, 19) + ' UTC; ' + ago(t);
      };
      const dot = svc.active && !svc.err ? '●' : svc.active ? '●' : '○';
      if (u === 'kubelet') {
        const a = c.kubeletArgs(f.host);
        let st;
        if (!svc.active) st = 'inactive (dead) since ' + since(svc.since);
        else if (svc.err) st = 'activating (auto-restart) (Result: exit-code) since ' + since(svc.since);
        else st = 'active (running) since ' + since(svc.since);
        let s = dot + ' kubelet.service - kubelet: The Kubernetes Node Agent\n     Loaded: loaded (/usr/lib/systemd/system/kubelet.service; ' + (svc.enabled ? 'enabled' : 'disabled') + '; preset: enabled)\n    Drop-In: /usr/lib/systemd/system/kubelet.service.d\n             └─10-kubeadm.conf\n     Active: ' + st + '\n       Docs: https://kubernetes.io/docs/\n';
        if (svc.active && svc.err) s += '    Process: ' + svc.pid + ' ExecStart=' + (a ? a.bin + ' $KUBELET_KUBECONFIG_ARGS $KUBELET_CONFIG_ARGS $KUBELET_KUBEADM_ARGS $KUBELET_EXTRA_ARGS' : '') + ' (code=exited, status=' + (/203$/.test(svc.err) ? '203/EXEC' : '1/FAILURE') + ')\n   Main PID: ' + svc.pid + ' (code=exited, status=' + (/203$/.test(svc.err) ? '203/EXEC' : '1/FAILURE') + ')\n        CPU: 87ms\n';
        else if (svc.active) s += '   Main PID: ' + (svc.pid || 1234) + ' (kubelet)\n      Tasks: 13 (limit: 4614)\n     Memory: 41.6M (peak: 44.1M)\n        CPU: 4min 12.311s\n     CGroup: /system.slice/kubelet.service\n             └─' + (svc.pid || 1234) + ' ' + (a ? a.line : '/usr/bin/kubelet') + '\n';
        const logs = svc.log.slice(-10);
        if (logs.length) s += '\n' + logs.join('\n') + '\n';
        io.out(s);
        return svc.active && !svc.err ? 0 : 3;
      }
      const st = svc.active ? 'active (running) since ' + since(svc.since) : 'inactive (dead) since ' + since(svc.since);
      io.out(dot + ' containerd.service - containerd container runtime\n     Loaded: loaded (/usr/lib/systemd/system/containerd.service; ' + (svc.enabled ? 'enabled' : 'disabled') + '; preset: enabled)\n     Active: ' + st + '\n       Docs: https://containerd.io\n' + (svc.active ? '   Main PID: 612 (containerd)\n      Tasks: 98\n     Memory: 1.1G (peak: 1.3G)\n     CGroup: /system.slice/containerd.service\n             └─612 /usr/bin/containerd\n' : ''));
      return svc.active ? 0 : 3;
    }
    journalctl(args, io) {
      const f = this.frame;
      const h = this.c.hosts[f.host];
      let unit = null;
      let n = null;
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '-u' || a === '--unit') unit = args[++i];
        else if (/^-u./.test(a)) unit = a.slice(2);
        else if (/^--unit=/.test(a)) unit = a.slice(7);
        else if (a === '-n' || a === '--lines') n = Number(args[++i]);
        else if (/^-n\d+$/.test(a)) n = Number(a.slice(2));
        else if (/^-[a-z]*u$/.test(a)) unit = args[++i];
        else if (/^-[a-z]*e[a-z]*$/.test(a) && n === null) n = 1000;
      }
      unit = unit ? unit.replace(/\.service$/, '') : null;
      let lines;
      if (unit === 'kubelet') lines = h.svc.kubelet.log;
      else if (unit === 'containerd') lines = [this.c.logTime() + ' ' + f.host + ' containerd[612]: time="' + U.iso(this.c.time) + '" level=info msg="containerd successfully booted in 0.081s"'];
      else if (unit) lines = [];
      else lines = h.svc.kubelet.log;
      if (n !== null) lines = lines.slice(-n);
      if (!lines.length) {
        io.out('-- No entries --\n');
        return 0;
      }
      io.out(lines.join('\n') + '\n');
      return 0;
    }

    /* ------------------------------ crictl ------------------------------ */
    containers(all) {
      const c = this.c;
      const host = this.frame.host;
      const rows = [];
      if (!c.hosts[host].svc.containerd.active) return null;
      // компоненты control plane (статические поды) — по состоянию kubelet, даже если API недоступен
      if (host === 'controlplane') {
        for (const name of K.CP_COMPONENTS) {
          const comp = c.cp.comp[name];
          if (!comp || comp.missing) continue;
          const running = !comp.err;
          if (!running && !all) continue;
          rows.push({ id: K.cid(name + (comp.restarts || 0) + comp.hash).slice(13, 26), image: comp.image || '', created: comp.since, state: running ? 'Running' : 'Exited', name, attempt: comp.restarts || 0, pod: name + '-controlplane', ns: 'kube-system', podId: K.cid('pod' + name).slice(13, 26), logs: () => (comp.err ? (comp.parseErr ? '' : comp.err) + '\n' : name + ': started\n') });
        }
      }
      for (const p of c.list('Pod')) {
        if (p.spec.nodeName !== host || p._static && host === 'controlplane' && K.CP_COMPONENTS.some((n) => p.metadata.name === n + '-controlplane')) continue;
        const s = c.sim[p.metadata.uid];
        if (!s || !s.cs) continue;
        for (const ctr of [...(p.spec.initContainers || []), ...p.spec.containers]) {
          const cs = s.cs[ctr.name];
          if (!cs || !cs.prog && cs.state !== 'running' && cs.state !== 'terminated' && !cs.last) continue;
          const running = cs.state === 'running';
          if (!running && !all) continue;
          rows.push({ id: K.cid(p.metadata.uid + ctr.name + cs.restarts).slice(13, 26), image: ctr.image, created: cs.startedAt || c.time, state: running ? 'Running' : 'Exited', name: ctr.name, attempt: cs.restarts || 0, pod: p.metadata.name, ns: p.metadata.namespace, podId: K.cid('pod' + p.metadata.uid).slice(13, 26), logs: () => c.logsOf(p, ctr, cs, running ? undefined : cs.finishedAt) || cs.prevLogs || '' });
        }
      }
      return rows;
    }
    crictl(args, io) {
      const c = this.c;
      const pos = args.filter((a) => !a.startsWith('-'));
      const sub = pos[0];
      const rows = this.containers(args.includes('-a') || args.includes('--all'));
      if (rows === null) {
        io.err('E1210 remote_runtime.go] "ListContainers with filter from runtime service failed" err="rpc error: code = Unavailable desc = connection error: desc = \\"transport: Error while dialing: dial unix /var/run/containerd/containerd.sock: connect: no such file or directory\\""\nFATA[0000] listing containers: rpc error: code = Unavailable desc = connection error\n');
        return 1;
      }
      const ago = (t) => {
        const s = Math.max(1, Math.round((c.time - t) / 1000));
        return s < 60 ? s + ' seconds ago' : s < 3600 ? Math.round(s / 60) + ' minutes ago' : s < 86400 ? Math.round(s / 3600) + ' hours ago' : Math.round(s / 86400) + ' days ago';
      };
      const nameF = (() => {
        const i = args.indexOf('--name');
        return i >= 0 ? args[i + 1] : null;
      })();
      if (sub === 'ps') {
        let list = rows;
        if (nameF) list = list.filter((r) => new RegExp(nameF).test(r.name));
        if (args.includes('-q')) {
          io.out(list.map((r) => r.id).join('\n') + (list.length ? '\n' : ''));
          return 0;
        }
        io.out(U.table(['CONTAINER', 'IMAGE', 'CREATED', 'STATE', 'NAME', 'ATTEMPT', 'POD ID', 'POD', 'NAMESPACE'], list.map((r) => [r.id, r.image, ago(r.created), r.state, r.name, r.attempt, r.podId, r.pod, r.ns])) + '\n');
        return 0;
      }
      if (sub === 'pods') {
        const pods = new Map();
        for (const r of this.containers(true)) if (!pods.has(r.podId)) pods.set(r.podId, r);
        io.out(U.table(['POD ID', 'CREATED', 'STATE', 'NAME', 'NAMESPACE', 'ATTEMPT', 'RUNTIME'], [...pods.values()].map((r) => [r.podId, ago(r.created), 'Ready', r.pod, r.ns, 0, '(default)'])) + '\n');
        return 0;
      }
      if (sub === 'logs') {
        const id = pos[1];
        const all = this.containers(true);
        const r = all.find((x) => id && x.id.startsWith(id));
        if (!r) {
          io.err('E1210 remote_runtime.go] "ContainerStatus from runtime service failed" err="rpc error: code = NotFound desc = an error occurred when try to find container \\"' + (id || '') + '\\": not found" containerID="' + (id || '') + '"\nFATA[0000] rpc error: code = NotFound desc = an error occurred when try to find container "' + (id || '') + '": not found\n');
          return 1;
        }
        let t = r.logs();
        const ti = args.indexOf('--tail');
        if (ti >= 0) t = t.split('\n').filter(Boolean).slice(-Number(args[ti + 1])).join('\n') + '\n';
        io.err(t);
        return 0;
      }
      if (sub === 'images') {
        const imgs = new Set(this.containers(true).map((r) => r.image));
        io.out(U.table(['IMAGE', 'TAG', 'IMAGE ID', 'SIZE'], [...imgs].filter(Boolean).sort().map((i) => {
          const p = K.parseImage(i);
          return [p.full.replace(/:[^:/]+$/, ''), p.tag || 'latest', (U.hashStr(i).toString(16) + '0000000000000').slice(0, 13), '24.1MB'];
        })) + '\n');
        return 0;
      }
      if (sub === 'inspect') {
        const r = this.containers(true).find((x) => pos[1] && x.id.startsWith(pos[1]));
        if (!r) {
          io.err('FATA[0000] getting the status of the container "' + (pos[1] || '') + '": rpc error: code = NotFound\n');
          return 1;
        }
        io.out(JSON.stringify({ status: { id: r.id, metadata: { attempt: r.attempt, name: r.name }, state: r.state === 'Running' ? 'CONTAINER_RUNNING' : 'CONTAINER_EXITED', image: { image: r.image }, labels: { 'io.kubernetes.pod.name': r.pod, 'io.kubernetes.pod.namespace': r.ns } } }, null, 2) + '\n');
        return 0;
      }
      if (sub === 'version' || !sub) {
        io.out('Version:  0.1.0\nRuntimeName:  containerd\nRuntimeVersion:  v2.1.4\nRuntimeApiVersion:  v1\n');
        return 0;
      }
      io.err('No help topic for \'' + sub + '\'\n');
      return 1;
    }

    /* ------------------------------ etcd ------------------------------ */
    etcd(tool, args, io) {
      const c = this.c;
      const fs = c.hostFs('controlplane');
      const P = (p) => K.norm(p, this.frame.cwd);
      const flags = {};
      const pos = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        const m = /^--([\w-]+)(?:=(.*))?$/.exec(a);
        if (m) {
          if (m[2] !== undefined) flags[m[1]] = m[2];
          else if (['write-out', 'w', 'endpoints', 'cacert', 'cert', 'key', 'data-dir', 'name', 'initial-cluster', 'initial-advertise-peer-urls', 'initial-cluster-token', 'skip-hash-check', 'dial-timeout', 'command-timeout'].includes(m[1])) flags[m[1]] = args[++i];
          else flags[m[1]] = 'true';
        } else if (a === '-w') flags['write-out'] = args[++i];
        else pos.push(a);
      }
      const env = this.frame.vars;
      const opt = (k) => flags[k] || env['ETCDCTL_' + k.toUpperCase()];
      const ts = () => new Date(c.time).toISOString().replace('Z', '000Z').replace(/(\.\d{3})000Z/, '$1912Z');
      const info = (caller, msg, extra) => io.err(JSON.stringify(Object.assign({ level: 'info', ts: ts(), caller, msg }, extra || {})) + '\n');
      const sub = pos.join(' ');
      if (tool === 'etcdctl' && (sub.startsWith('snapshot save') || sub === 'endpoint health' || sub.startsWith('member list') || sub.startsWith('get') || sub === 'endpoint status')) {
        // подключение к etcd: нужны верные сертификаты
        const ep = (opt('endpoints') || '127.0.0.1:2379').replace(/^https?:\/\//, '').split(',')[0];
        const caP = opt('cacert');
        const certP = opt('cert');
        const keyP = opt('key');
        for (const p of [caP, certP, keyP]) if (p && fs.read(P(p)) === null) {
          io.err('Error: open ' + p + ': no such file or directory\n');
          return 1;
        }
        const etcdUp = c.componentUp('etcd');
        const okEp = /^(127\.0\.0\.1|localhost|172\.30\.1\.2):2379$/.test(ep);
        const goodCa = caP && /\/pki\/etcd\/ca\.crt$/.test(P(caP));
        const goodCert = certP && /\/pki\/(etcd\/(server|peer|healthcheck-client)|apiserver-etcd-client)\.crt$/.test(P(certP));
        const goodKey = keyP && /\/pki\/(etcd\/(server|peer|healthcheck-client)|apiserver-etcd-client)\.key$/.test(P(keyP));
        if (!etcdUp || !okEp || !goodCa || !goodCert || !goodKey) {
          c.tick(5);
          const why = !etcdUp || !okEp ? 'connection error: desc = \\"transport: Error while dialing: dial tcp ' + ep + ': connect: connection refused\\"' : !caP || !certP ? 'connection error: desc = \\"error reading server preface: EOF\\"' : 'connection error: desc = \\"transport: authentication handshake failed: tls: failed to verify certificate: x509: certificate signed by unknown authority\\"';
          io.err('{"level":"warn","ts":"' + ts() + '","logger":"etcd-client","caller":"v3@v3.6.4/retry_interceptor.go:65","msg":"retrying of unary invoker failed","target":"etcd-endpoints://0xc000452000/' + ep + '","method":"/etcdserverpb.Maintenance/Status","attempt":0,"error":"rpc error: code = DeadlineExceeded desc = latest balancer error: last connection error: ' + why + '"}\nError: context deadline exceeded\n');
          return 1;
        }
        if (sub === 'endpoint health') {
          io.out(ep + ' is healthy: successfully committed proposal: took = 9.1ms\n');
          return 0;
        }
        if (sub === 'endpoint status') {
          io.out(ep + ', 8e9e05c52164694d, 3.6.4, 6.1 MB, true, false, 4, 18342, 18342, \n');
          return 0;
        }
        if (sub.startsWith('member list')) {
          io.out('8e9e05c52164694d, started, controlplane, https://172.30.1.2:2380, https://172.30.1.2:2379, false\n');
          return 0;
        }
        if (sub.startsWith('get')) {
          const key = pos[1] || '';
          const keys = Array.from(c.objs.values()).filter((o) => o.kind !== 'Event').map((o) => '/registry/' + K.byKind.get(o.kind).plural + '/' + (o.metadata.namespace ? o.metadata.namespace + '/' : '') + o.metadata.name).sort();
          const hits = flags.prefix ? keys.filter((k) => k.startsWith(key)) : keys.filter((k) => k === key);
          for (const k of hits) {
            io.out(k + '\n');
            if (!flags['keys-only']) io.out('\u0000k8s\u0000\n\u0002v1\u0012\u0004...(protobuf)\n');
          }
          return 0;
        }
        const file = pos[2];
        if (!file) {
          io.err('Error: snapshot save expects one argument\n');
          return 1;
        }
        const fp = P(file);
        const dir = fp.slice(0, fp.lastIndexOf('/')) || '/';
        if (!fs.isDir(dir)) {
          io.err('Error: could not open ' + file + '.part (open ' + file + '.part: no such file or directory)\n');
          return 1;
        }
        info('snapshot/v3_snapshot.go:83', 'created temporary db file', { path: file + '.part' });
        info('v3@v3.6.4/maintenance.go:236', 'opened snapshot stream; downloading', { logger: 'client' });
        info('snapshot/v3_snapshot.go:96', 'fetching snapshot', { endpoint: ep });
        info('v3@v3.6.4/maintenance.go:302', 'completed snapshot read; closing', { logger: 'client' });
        info('snapshot/v3_snapshot.go:111', 'fetched snapshot', { endpoint: ep, size: '6.1 MB', took: '128.06ms' });
        info('snapshot/v3_snapshot.go:120', 'saved', { path: file });
        fs.write(fp, 'ETCD-SNAPSHOT ' + c.snapshotData());
        io.out('Snapshot saved at ' + file + '\n');
        return 0;
      }
      if (sub.startsWith('snapshot status')) {
        const file = pos[2];
        const t = file ? fs.read(P(file)) : null;
        if (t === null) {
          io.err('Error: stat ' + (file || '') + ': no such file or directory\n');
          return 1;
        }
        if (!t.startsWith('ETCD-SNAPSHOT ')) {
          io.err('Error: snapshot file integrity check failed. 2 errors found.\n');
          return 1;
        }
        if (tool === 'etcdctl') io.err('Deprecated: Use `etcdutl snapshot status` instead.\n\n');
        const n = (JSON.parse(t.slice(14)).objs || []).length;
        const hash = (U.hashStr(t) >>> 0).toString(16);
        if ((flags['write-out'] || '') === 'table') io.out('+----------+----------+------------+------------+---------+\n|   HASH   | REVISION | TOTAL KEYS | TOTAL SIZE | VERSION |\n+----------+----------+------------+------------+---------+\n| ' + hash.padEnd(8) + ' | ' + String(18000 + n).padEnd(8) + ' | ' + String(n * 2).padEnd(10) + ' | 6.1 MB     | 3.6.0   |\n+----------+----------+------------+------------+---------+\n');
        else io.out(hash + ', ' + (18000 + n) + ', ' + n * 2 + ', 6.1 MB, 3.6.0\n');
        return 0;
      }
      if (sub.startsWith('snapshot restore')) {
        const file = pos[2];
        const t = file ? fs.read(P(file)) : null;
        if (t === null) {
          io.err('Error: open ' + (file || '') + ': no such file or directory\n');
          return 1;
        }
        if (!t.startsWith('ETCD-SNAPSHOT ')) {
          io.err('Error: snapshot file integrity check failed. 2 errors found.\n');
          return 1;
        }
        const dd = P(flags['data-dir'] || (flags.name || 'default') + '.etcd');
        if (fs.isDir(dd) && fs.list(dd).length) {
          io.err('Error: data-dir "' + dd + '" not empty or could not be read\n');
          return 1;
        }
        if (tool === 'etcdctl') io.err('Deprecated: Use `etcdutl snapshot restore` instead.\n\n');
        info('snapshot/v3_snapshot.go:265', 'restoring snapshot', { path: file, 'wal-dir': dd + '/member/wal', 'data-dir': dd, 'snap-dir': dd + '/member/snap', 'initial-memory-map-size': 10737418240 });
        info('membership/store.go:141', 'Trimming membership information from the backend...');
        info('membership/cluster.go:421', 'added member', { 'cluster-id': 'cdf818194e3a8c32', 'local-member-id': '0', 'added-peer-id': '8e9e05c52164694d', 'added-peer-peer-urls': ['http://localhost:2380'] });
        info('snapshot/v3_snapshot.go:293', 'restored snapshot', { path: file, 'wal-dir': dd + '/member/wal', 'data-dir': dd, 'snap-dir': dd + '/member/snap', 'initial-memory-map-size': 10737418240 });
        fs.mkdir(dd + '/member/wal');
        fs.write(dd + '/member/snap/db', t.slice(14));
        return 0;
      }
      if (sub === 'version' || args.includes('--version')) {
        io.out(tool + ' version: 3.6.4\nAPI version: 3.6\n');
        return 0;
      }
      io.err('Error: unknown command "' + (pos[0] || '') + '" for "' + tool + '"\nRun \'' + tool + ' --help\' for usage.\n');
      return 1;
    }

    /* ------------------------------ kubeadm ------------------------------ */
    kubeadm(args, io) {
      const c = this.c;
      const sub = args.filter((a) => !a.startsWith('-')).join(' ');
      if (sub === 'version' || args.includes('version')) {
        io.out('kubeadm version: &version.Info{Major:"1", Minor:"37", GitVersion:"' + K.K8S_VERSION + '", GoVersion:"go1.25.4", Compiler:"gc", Platform:"linux/amd64"}\n');
        return 0;
      }
      if (sub.startsWith('token create')) {
        if (this.frame.host !== 'controlplane') {
          io.err('failed to load admin kubeconfig: open /etc/kubernetes/admin.conf: no such file or directory\nTo see the stack trace of this error execute with --v=5 or higher\n');
          return 1;
        }
        const given = args.filter((a) => !a.startsWith('-'))[2];
        if (given && !/^[a-z0-9]{6}\.[a-z0-9]{16}$/.test(given)) {
          io.err('token "' + given + '" was not of form "\\\\A([a-z0-9]{6})\\\\.([a-z0-9]{16})\\\\z"\nTo see the stack trace of this error execute with --v=5 or higher\n');
          return 1;
        }
        const tok = given || (U.hashStr('tok' + c.time + c.seq).toString(36) + 'abcdef').slice(0, 6) + '.' + (U.hashStr('sec' + c.time + c.seq).toString(36) + U.hashStr('x' + c.seq).toString(36) + '0123456789abcdef').slice(0, 16);
        const ttlArg = (args.find((a) => a.startsWith('--ttl=')) || '').slice(6) || (args.includes('--ttl') ? args[args.indexOf('--ttl') + 1] : '24h');
        const ttlSec = ttlArg === '0' ? 0 : (Number((/^(\d+)h/.exec(ttlArg) || [])[1] || 0) * 3600 + Number((/(\d+)m/.exec(ttlArg) || [])[1] || 0) * 60 + Number((/(\d+)s$/.exec(ttlArg) || [])[1] || 0)) || 86400;
        const [tid, tsec] = tok.split('.');
        const data = { 'token-id': tid, 'token-secret': tsec, 'usage-bootstrap-authentication': 'true', 'usage-bootstrap-signing': 'true', 'auth-extra-groups': 'system:bootstrappers:kubeadm:default-node-token' };
        if (ttlSec) data.expiration = new Date(c.time + ttlSec * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
        const enc = {};
        for (const [k, v] of Object.entries(data)) enc[k] = U.b64enc(v);
        try {
          c.create({ apiVersion: 'v1', kind: 'Secret', type: 'bootstrap.kubernetes.io/token', metadata: { name: 'bootstrap-token-' + tid, namespace: 'kube-system' }, data: enc }, { namespace: 'kube-system' });
        } catch (e) {
          io.err('failed to create or update bootstrap token with name bootstrap-token-' + tid + ': ' + e.message + '\n');
          return 1;
        }
        io.out(args.includes('--print-join-command') ? 'kubeadm join 172.30.1.2:6443 --token ' + tok + ' --discovery-token-ca-cert-hash sha256:5f1c8e0b2d6a4f7c9e3b1a8d0c6e4f2a7b9d1c3e5f7a9b0c2d4e6f8a1b3c5d7e\n' : tok + '\n');
        return 0;
      }
      if (sub === 'token list' || sub.startsWith('token delete')) {
        if (this.frame.host !== 'controlplane') {
          io.err('failed to load admin kubeconfig: open /etc/kubernetes/admin.conf: no such file or directory\nTo see the stack trace of this error execute with --v=5 or higher\n');
          return 1;
        }
        const toks = c.list('Secret', 'kube-system').filter((x) => x.type === 'bootstrap.kubernetes.io/token');
        const dec = (x, k) => (x.data && x.data[k] ? U.b64dec(x.data[k]) : '');
        if (sub.startsWith('token delete')) {
          const ids = args.filter((a) => !a.startsWith('-')).slice(2);
          if (!ids.length) {
            io.err('missing subcommand; \'token delete\' is missing token of form "\\\\A([a-z0-9]{6})\\\\z" or "\\\\A([a-z0-9]{6})\\\\.([a-z0-9]{16})\\\\z"\nTo see the stack trace of this error execute with --v=5 or higher\n');
            return 1;
          }
          for (const id of ids) {
            const tid = id.split('.')[0];
            const x = toks.find((t) => dec(t, 'token-id') === tid);
            if (!x) {
              io.err('failed to delete bootstrap token with name "bootstrap-token-' + tid + '": secrets "bootstrap-token-' + tid + '" not found\nTo see the stack trace of this error execute with --v=5 or higher\n');
              return 1;
            }
            c.remove('Secret', 'kube-system', x.metadata.name, { grace: 0 });
            io.out('bootstrap token "' + tid + '" deleted\n');
          }
          return 0;
        }
        const rows = [['TOKEN', 'TTL', 'EXPIRES', 'USAGES', 'DESCRIPTION', 'EXTRA GROUPS']];
        for (const x of toks) {
          const exp = dec(x, 'expiration');
          const left = exp ? Math.max(0, Math.floor((Date.parse(exp) - c.time) / 1000)) : null;
          if (left === 0) continue;
          const ttl = left === null ? '<forever>' : left >= 3600 ? Math.floor(left / 3600) + 'h' : left >= 60 ? Math.floor(left / 60) + 'm' : left + 's';
          const usages = ['authentication', 'signing'].filter((u) => dec(x, 'usage-bootstrap-' + u) === 'true').join(',');
          rows.push([dec(x, 'token-id') + '.' + dec(x, 'token-secret'), ttl, exp || '<never>', usages, dec(x, 'description') || '<none>', dec(x, 'auth-extra-groups')]);
        }
        if (rows.length > 1) io.out(U.table(null, rows) + '\n');
        return 0;
      }
      if (sub.startsWith('certs check-expiration')) {
        const rows = ['admin.conf', 'apiserver', 'apiserver-etcd-client', 'apiserver-kubelet-client', 'controller-manager.conf', 'etcd-healthcheck-client', 'etcd-peer', 'etcd-server', 'front-proxy-client', 'scheduler.conf', 'super-admin.conf'];
        io.out('[check-expiration] Reading configuration from the "kubeadm-config" ConfigMap in namespace "kube-system"...\n[check-expiration] Use \'kubeadm init phase upload-config kubeadm --config your.yaml\' to re-upload it.\n\nCERTIFICATE                EXPIRES                  RESIDUAL TIME   CERTIFICATE AUTHORITY   EXTERNALLY MANAGED\n' + rows.map((r) => r.padEnd(27) + 'Dec 07, 2027 08:00 UTC   361d            ' + (/etcd/.test(r) ? 'etcd-ca' : /front/.test(r) ? 'front-proxy-ca' : 'ca').padEnd(24) + 'no').join('\n') + '\n\nCERTIFICATE AUTHORITY   EXPIRES                  RESIDUAL TIME   EXTERNALLY MANAGED\nca                      Dec 05, 2036 08:00 UTC   9y              no\netcd-ca                 Dec 05, 2036 08:00 UTC   9y              no\nfront-proxy-ca          Dec 05, 2036 08:00 UTC   9y              no\n');
        return 0;
      }
      if (sub.startsWith('upgrade plan')) {
        io.out('[preflight] Running pre-flight checks.\n[upgrade/config] Reading configuration from the "kubeadm-config" ConfigMap in namespace "kube-system"...\n[upgrade] Running cluster health checks\n[upgrade] Fetching available versions to upgrade to\n[upgrade/versions] Cluster version: ' + K.K8S_VERSION + '\n[upgrade/versions] kubeadm version: ' + K.K8S_VERSION + '\n[upgrade/versions] Target version: ' + K.K8S_VERSION + '\n\nAwesome, you\'re up-to-date! Enjoy!\n');
        return 0;
      }
      io.err('kubeadm ' + (sub || '') + RU(': в эмуляторе доступны version, token create|list|delete, certs check-expiration, upgrade plan\n'));
      return 1;
    }

    /* ------------------------------ процессы и сеть узла ------------------------------ */
    ps(args, io) {
      const c = this.c;
      const f = this.frame;
      const h = c.hosts[f.host];
      const procs = [['root', 1, '/sbin/init'], ['root', 612, '/usr/bin/containerd']];
      if (h.svc.kubelet.active && !h.svc.kubelet.err) {
        const a = c.kubeletArgs(f.host);
        procs.push(['root', h.svc.kubelet.pid || 1234, a ? a.line : '/usr/bin/kubelet']);
      }
      if (f.host === 'controlplane') {
        const fs = c.hostFs('controlplane');
        for (const name of K.CP_COMPONENTS) {
          const comp = c.cp.comp[name];
          if (comp && comp.err) continue;
          try {
            const pod = DV.yaml.parse(fs.read(c.staticPath('controlplane') + '/' + name + '.yaml') || '');
            const ctr = pod.spec.containers[0];
            procs.push(['root', 2000 + K.CP_COMPONENTS.indexOf(name) * 17, (ctr.command || []).concat(ctr.args || []).join(' ')]);
          } catch (e) {
            /* манифест не читается — процесса нет */
          }
        }
      }
      for (const p of c.list('Pod')) {
        if (p.spec.nodeName !== f.host || p._static) continue;
        for (const ctr of p.spec.containers) {
          const cs = ((c.sim[p.metadata.uid] || {}).cs || {})[ctr.name];
          if (!cs || cs.state !== 'running') continue;
          const info = K.imageInfo(ctr.image);
          const cmd = (ctr.command || (info.def && info.def.entry) || []).concat(ctr.args || (ctr.command ? [] : (info.def && info.def.cmd) || [])).join(' ');
          procs.push([info.def && info.def.user ? String(info.def.user) : 'root', 3000 + (U.hashStr(p.metadata.uid) % 6000), cmd || ctr.image]);
        }
      }
      if (args.some((a) => /aux|ef|-e/.test(a))) {
        io.out('USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\n' + procs.map(([u, pid, cmd]) => u.padEnd(8) + String(pid).padStart(8) + '  0.3  1.2 1287004 51200 ?       Ssl  Dec07   2:01 ' + cmd).join('\n') + '\n');
      } else io.out('    PID TTY          TIME CMD\n   4242 pts/0    00:00:00 bash\n   4310 pts/0    00:00:00 ps\n');
      return 0;
    }
    ss(io) {
      const c = this.c;
      const f = this.frame;
      const rows = [['LISTEN', '0', '4096', '127.0.0.53%lo:53', '0.0.0.0:*', 'users:(("systemd-resolve",pid=402,fd=14))'], ['LISTEN', '0', '4096', '0.0.0.0:22', '0.0.0.0:*', 'users:(("sshd",pid=801,fd=3))']];
      if (c.kubeletOk(f.host)) rows.push(['LISTEN', '0', '4096', '*:10250', '*:*', 'users:(("kubelet",pid=' + (c.hosts[f.host].svc.kubelet.pid || 1234) + ',fd=21))']);
      if (f.host === 'controlplane') {
        if (c.componentUp('etcd')) rows.push(['LISTEN', '0', '4096', '127.0.0.1:2379', '0.0.0.0:*', 'users:(("etcd",pid=2017,fd=8))'], ['LISTEN', '0', '4096', '172.30.1.2:2379', '0.0.0.0:*', 'users:(("etcd",pid=2017,fd=9))'], ['LISTEN', '0', '4096', '172.30.1.2:2380', '0.0.0.0:*', 'users:(("etcd",pid=2017,fd=7))']);
        if (c.componentUp('kube-apiserver')) rows.push(['LISTEN', '0', '4096', '*:6443', '*:*', 'users:(("kube-apiserver",pid=2000,fd=3))']);
        if (c.componentUp('kube-controller-manager')) rows.push(['LISTEN', '0', '4096', '127.0.0.1:10257', '0.0.0.0:*', 'users:(("kube-controller",pid=2034,fd=3))']);
        if (c.componentUp('kube-scheduler')) rows.push(['LISTEN', '0', '4096', '127.0.0.1:10259', '0.0.0.0:*', 'users:(("kube-scheduler",pid=2051,fd=3))']);
      }
      for (const s of c.list('Service')) for (const p of s.spec.ports || []) if (p.nodePort) rows.push(['LISTEN', '0', '4096', '0.0.0.0:' + p.nodePort, '0.0.0.0:*', 'users:(("kube-proxy",pid=1502,fd=12))']);
      io.out(U.table(['State', 'Recv-Q', 'Send-Q', 'Local Address:Port', 'Peer Address:Port', 'Process'], rows) + '\n');
      return 0;
    }
    ip(args, io) {
      const h = this.c.hosts[this.frame.host];
      if (args[0] === 'route' || args[0] === 'r') {
        io.out('default via 172.30.0.1 dev enp1s0 proto dhcp src ' + h.ip + ' metric 100\n172.30.0.0/16 dev enp1s0 proto kernel scope link src ' + h.ip + '\n' + Object.values(this.c.hosts).filter((x) => x !== h).map((x) => x.cidr + '.0/24 via ' + x.ip + ' dev tunl0 proto bird onlink').join('\n') + '\nblackhole ' + h.cidr + '.0/24 proto bird\n');
        return 0;
      }
      io.out('1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN group default qlen 1000\n    inet 127.0.0.1/8 scope host lo\n2: enp1s0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UP group default qlen 1000\n    link/ether 52:54:00:' + (U.hashStr(h.name).toString(16) + '000000').slice(0, 6).replace(/(..)(..)(..)/, '$1:$2:$3') + ' brd ff:ff:ff:ff:ff:ff\n    inet ' + h.ip + '/16 metric 100 brd 172.30.255.255 scope global dynamic enp1s0\n3: tunl0@NONE: <NOARP,UP,LOWER_UP> mtu 1480 qdisc noqueue state UNKNOWN group default qlen 1000\n    inet ' + h.cidr + '.0/32 scope global tunl0\n');
      return 0;
    }
    /** Исполняемый сценарий узла (#!/bin/bash или #!/bin/sh): плагины kubectl, ./script.sh. */
    runScript(path, args, io, parentSh) {
      const c = this.c;
      const f = this.frame;
      const text = c.hostFs(f.host).read(path);
      if (text === null) {
        io.err('bash: ' + path + ': No such file or directory\n');
        return 127;
      }
      const body = text.replace(/^#![^\n]*\n/, '');
      const vars = Object.assign({}, parentSh ? parentSh.vars : {}, { '0': path, '#': String(args.length), '@': args.join(' '), '*': args.join(' ') });
      args.forEach((a, i) => (vars[String(i + 1)] = a));
      const fs = c.hostFs(f.host);
      const shell = new K.sh.Shell({
        name: 'bash', vars,
        fs: { read: (p) => fs.read(K.norm(p, f.cwd)), write: (p, d, a) => fs.write(K.norm(p, f.cwd), d, a), isDir: (p) => fs.isDir(K.norm(p, f.cwd)), glob: () => [] },
        out: io.out, err: io.err, maxLoop: 200,
        cmd: (argv, io2, sh2) => this.hostCmd(argv, io2, sh2, { chunks: [] }),
      });
      return shell.run(body, { stdin: io.stdin || '', out: io.out, err: io.err });
    }
    openssl(args, io) {
      const fs = this.c.hostFs(this.frame.host);
      const P = (p) => K.norm(p, this.frame.cwd);
      const opt = (k) => {
        const i = args.indexOf(k);
        return i >= 0 ? args[i + 1] : null;
      };
      const sub = args[0];
      const subjOf = (s) => (s || '').split('/').filter(Boolean).map((x) => x.replace(/\s*=\s*/, '=')).join(', ');
      const show = (subj) => subj.map((x) => x[0] + ' = ' + x[1]).join(', ');
      if (sub === 'genrsa' || (sub === 'genpkey' && /RSA/i.test(opt('-algorithm') || ''))) {
        const out = opt('-out');
        const key = U.pem('key', (out || '') + this.c.time, this.c.seq);
        if (out) fs.write(P(out), key);
        else io.out(key);
        return 0;
      }
      if (sub === 'req') {
        if (!args.includes('-new')) {
          io.err(RU('openssl req: в эмуляторе поддерживается openssl req -new -key файл.key -subj "/CN=имя/O=группа" -out файл.csr\n'));
          return 1;
        }
        const keyf = opt('-key');
        if (keyf && fs.read(P(keyf)) === null) {
          io.err('Could not open file or uri for loading private key from ' + keyf + '\n');
          return 1;
        }
        const subj = opt('-subj');
        if (!subj) {
          io.err(RU('openssl req: укажите -subj "/CN=имя/O=группа" — в эмуляторе нет диалога ввода полей\n'));
          return 1;
        }
        const csr = U.pem('csr', subjOf(subj), keyf);
        const out = opt('-out');
        if (out) fs.write(P(out), csr);
        else io.out(csr);
        return 0;
      }
      if (sub === 'x509' && args.includes('-req')) {
        const inf = opt('-in');
        const t = inf ? fs.read(P(inf)) : null;
        if (t === null) {
          io.err('Could not open file or uri for loading certificate request from ' + (inf || 'stdin') + '\n');
          return 1;
        }
        const subj = U.pemSubject(t);
        if (!subj || !/CERTIFICATE REQUEST/.test(t)) {
          io.err('Unable to load certificate request input\n');
          return 1;
        }
        for (const k of ['-CA', '-CAkey']) {
          const f = opt(k);
          if (f && fs.read(P(f)) === null) {
            io.err('Could not open file or uri for loading ' + (k === '-CA' ? 'CA certificate' : 'CA private key') + ' from ' + f + '\n');
            return 1;
          }
        }
        if (!opt('-CA') && !opt('-signkey') && !opt('-key')) {
          io.err(RU('openssl x509 -req: укажите -CA /etc/kubernetes/pki/ca.crt -CAkey /etc/kubernetes/pki/ca.key\n'));
          return 1;
        }
        const crt = U.pem('crt', subj.map((x) => x[0] + '=' + x[1]).join(', '), inf + this.c.time);
        io.err('Certificate request self-signature ok\nsubject=' + show(subj) + '\n');
        const out = opt('-out');
        if (out) fs.write(P(out), crt);
        else io.out(crt);
        return 0;
      }
      const file = opt('-in');
      if ((sub !== 'x509' && sub !== 'req') || !file) {
        io.err(RU('openssl: в эмуляторе доступно genrsa, req -new, x509 -req и x509 -in файл.crt -noout -text | -subject | -issuer | -enddate\n'));
        return 1;
      }
      const t = fs.read(P(file));
      if (t === null) {
        io.err('Could not open file or uri for loading ' + (sub === 'req' ? 'certificate request' : 'certificate') + ' from ' + file + '\n');
        return 1;
      }
      const subj = U.pemSubject(t) || [['CN', (/CN=([^\n,)]+)/.exec(t) || [])[1] || 'kubernetes']];
      const lines = [];
      if (args.includes('-subject')) lines.push('subject=' + show(subj));
      if (sub === 'x509' && args.includes('-issuer')) lines.push('issuer=CN = ' + (/etcd/.test(file) ? 'etcd-ca' : 'kubernetes'));
      if (sub === 'x509' && (args.includes('-enddate') || args.includes('-dates'))) {
        if (args.includes('-dates')) lines.push('notBefore=Dec  7 07:55:00 2026 GMT');
        lines.push('notAfter=Dec  7 08:00:00 2027 GMT');
      }
      if (args.includes('-text') || !lines.length) {
        if (sub === 'req') lines.push('Certificate Request:\n    Data:\n        Version: 1 (0x0)\n        Subject: ' + show(subj));
        else lines.push('Certificate:\n    Data:\n        Version: 3 (0x2)\n        Signature Algorithm: sha256WithRSAEncryption\n        Issuer: CN = ' + (/etcd/.test(file) ? 'etcd-ca' : 'kubernetes') + '\n        Validity\n            Not Before: Dec  7 07:55:00 2026 GMT\n            Not After : Dec  7 08:00:00 2027 GMT\n        Subject: ' + show(subj));
      }
      io.out(lines.join('\n') + '\n');
      return 0;
    }
    find(args, io, fs) {
      const start = K.norm(args[0] && !args[0].startsWith('-') ? args[0] : '.', this.frame.cwd);
      const ni = args.indexOf('-name');
      const re = ni >= 0 ? K.sh.globToRe(args[ni + 1].replace(/^['"]|['"]$/g, '')) : null;
      const ti = args.indexOf('-type');
      const type = ti >= 0 ? args[ti + 1] : null;
      const shown = args[0] && !args[0].startsWith('-') ? args[0] : '.';
      const walk = (d, rel, depth) => {
        if (depth > 12) return;
        for (const n of fs.list(d).sort()) {
          const full = d === '/' ? '/' + n : d + '/' + n;
          const dir = fs.isDir(full);
          const show = (shown === '/' ? '' : shown.replace(/\/$/, '')) + rel + '/' + n;
          if ((!re || re.test(n)) && (!type || (type === 'd' ? dir : !dir))) io.out(show + '\n');
          if (dir) walk(full, rel + '/' + n, depth + 1);
        }
      };
      if (!fs.isDir(start)) {
        io.err("find: '" + shown + "': No such file or directory\n");
        return 1;
      }
      walk(start, '', 0);
      return 0;
    }

    /* ------------------------------ оболочка в контейнере ------------------------------ */
    enterPod(req) {
      const pod = this.c.get('Pod', req.ns, req.pod);
      const ctr = pod && (pod.spec.containers.find((x) => x.name === req.container) || (pod.spec.ephemeralContainers || []).find((x) => x.name === req.container) || pod.spec.containers[0]);
      const info = ctr ? K.imageInfo(ctr.image) : {};
      const uid = pod ? ((ctr.securityContext || {}).runAsUser !== undefined ? ctr.securityContext.runAsUser : ((pod.spec.securityContext || {}).runAsUser !== undefined ? pod.spec.securityContext.runAsUser : info.def ? info.def.user : 0)) : 0;
      this.stack.push({ kind: 'pod', ns: req.ns, pod: req.pod, container: req.container, cwd: info.def && info.def.kind === 'debian' ? '/' : '/', uid, rm: req.rm, run: req.type === 'exec' && req.rm !== undefined, attach: req.type === 'attach', ephemeral: !!req.ephemeral, vi: !!(info.def && info.def.kind === 'busybox') });
    }
    podLine(line, res, out, err) {
      const f = this.frame;
      const c = this.c;
      const pod = c.get('Pod', f.ns, f.pod);
      const leave = (msg) => {
        this.stack.pop();
        if (msg) err(msg);
        if (f.rm) {
          if (c.get('Pod', f.ns, f.pod)) c.remove('Pod', f.ns, f.pod, { grace: 0 });
          out('pod "' + f.pod + '" deleted from ' + f.ns + ' namespace\n');
        } else if (f.run) out('Session ended, resume using \'kubectl attach ' + f.pod + ' -c ' + f.container + ' -i -t\' command when the pod is running\n');
        else if (f.attach && f.ephemeral) out('Session ended, the ephemeral container will not be restarted but may be reattached using \'kubectl attach ' + f.pod + ' -c ' + f.container + ' -n ' + f.ns + ' -i -t\' if it is still running\n');
        else if (f.attach) out('Session ended, resume using \'kubectl attach ' + f.pod + ' -c ' + f.container + ' -n ' + f.ns + ' -i -t\' command\n');
      };
      if (!pod || pod.metadata.deletionTimestamp) {
        leave('command terminated with exit code 137\n');
        return;
      }
      const t = line.trim();
      if (t === 'clear') {
        res.clear = true;
        return;
      }
      // chroot /host в отладочном поде узла (kubectl debug node/…): оболочка узла
      const chm = /^chroot\s+\/host\/?(?:\s+(.*))?$/.exec(t);
      if (chm && pod.spec.nodeName && (pod.spec.volumes || []).some((v) => v.hostPath && v.hostPath.path === '/')) {
        const frame = { kind: 'host', host: pod.spec.nodeName, cwd: '/root', vars: {}, aliases: {}, chroot: true };
        this.loadRc(frame);
        let cmd = (chm[1] || '').trim();
        const shc = /^(?:\/bin\/)?(?:ba)?sh\s+-c\s+(['"])([\s\S]*)\1$/.exec(cmd);
        if (shc) cmd = shc[2];
        else if (/^(?:\/bin\/)?(?:ba)?sh$/.test(cmd)) cmd = '';
        this.stack.push(frame);
        if (cmd) {
          try {
            this.hostRun(cmd, { chunks: [] }, out, err);
          } finally {
            this.stack.pop();
          }
        }
        return;
      }
      if (/^(kubectl|k|systemctl|crictl|journalctl|etcdctl|ssh)\b/.test(t)) {
        const r = c.execIn(pod, f.container, [], { shell: true, script: line, cwd: f.cwd });
        if (/kubectl|^k\b/.test(t) && !/not found/.test(r.err)) err('');
        out(r.out);
        err(r.err || 'sh: ' + t.split(/\s+/)[0] + ': not found\n');
        err(RU('(вы внутри контейнера ') + f.pod + RU(' — выйдите командой exit, чтобы вернуться на узел)\n'));
        return;
      }
      // vi в busybox/alpine открывает редактор (BusyBox vi) — как интерактивная программа на узле
      const r = c.execIn(pod, f.container, [], { shell: true, script: line, cwd: f.cwd, interactive: (req) => (res.interactive = req) });
      out(r.out);
      err(r.err);
      if (r.cwd) f.cwd = r.cwd;
      if (r.exited) leave(r.code ? 'command terminated with exit code ' + r.code + '\n' : '');
    }

    /* ------------------------------ дополнение Tab ------------------------------ */
    complete(line) {
      const f = this.frame;
      const c = this.c;
      const m = /^(.*?)(\S*)$/.exec(line);
      const before = m[1];
      const word = m[2];
      const words = before.trim() ? before.trim().split(/\s+/) : [];
      const files = (prefix) => {
        if (f.kind !== 'host') return [];
        const fs = c.hostFs(f.host);
        const i = prefix.lastIndexOf('/');
        const dirPart = i >= 0 ? prefix.slice(0, i + 1) : '';
        const dir = K.norm(dirPart || '.', f.cwd);
        return fs.list(dir).filter((n) => n.startsWith(prefix.slice(i + 1)) && (n[0] !== '.' || prefix.slice(i + 1).startsWith('.'))).map((n) => dirPart + n + (fs.isDir(dir + '/' + n) ? '/' : ''));
      };
      let opts = [];
      const isK = words[0] === 'kubectl' || (words[0] && f.aliases && f.aliases[words[0]] === 'kubectl');
      if (!words.length) opts = f.kind === 'host' ? HOST_CMDS.concat(Object.keys(f.aliases || {})) : ['ls', 'cat', 'echo', 'env', 'wget', 'nslookup', 'ps', 'exit', 'id', 'whoami', 'hostname'].concat(f.vi ? ['vi'] : []);
      else if (isK) {
        const args = words.slice(1);
        const prev = words[words.length - 1];
        const nsIdx = args.findIndex((a) => a === '-n' || a === '--namespace');
        const ns = nsIdx >= 0 ? args[nsIdx + 1] : this.session.ns;
        const pos = args.filter((a, i) => !a.startsWith('-') && !(i > 0 && /^(-n|--namespace|-o|-f|-l|-c|--image|--replicas|--port)$/.test(args[i - 1])));
        if (prev === '-n' || prev === '--namespace') opts = c.list('Namespace').map((n) => n.metadata.name);
        else if (prev === '-o' || prev === '--output') opts = ['yaml', 'json', 'wide', 'name', 'jsonpath=', 'custom-columns='];
        else if (prev === '-f' || prev === '--filename') opts = files(word);
        else if (!pos.length) opts = KUBECTL_SUB;
        else if (word.startsWith('-')) opts = ['--namespace', '--all-namespaces', '--output', '--selector', '--show-labels', '--dry-run=client', '--image=', '--replicas=', '--port=', '--force', '--grace-period=0', '--overwrite', '--ignore-daemonsets', '--previous', '--container', '--to-revision=', '--sort-by='];
        else if (pos[0] === 'rollout' && pos.length === 1) opts = ['status', 'history', 'undo', 'restart', 'pause', 'resume'];
        else if (pos[0] === 'create' && pos.length === 1) opts = ['deployment', 'namespace', 'configmap', 'secret', 'serviceaccount', 'service', 'job', 'cronjob', 'role', 'rolebinding', 'clusterrole', 'clusterrolebinding', 'quota', 'priorityclass', 'ingress', 'poddisruptionbudget', 'token'];
        else if (pos[0] === 'config' && pos.length === 1) opts = ['set-context', 'get-contexts', 'current-context', 'use-context', 'view'];
        else if (pos[0] === 'auth' && pos.length === 1) opts = ['can-i', 'whoami'];
        else if (pos[0] === 'top' && pos.length === 1) opts = ['nodes', 'pods'];
        else {
          const resIdx = ['logs', 'exec', 'cordon', 'uncordon', 'drain'].includes(pos[0]) ? -1 : pos[0] === 'rollout' ? 2 : 1;
          if (resIdx > 0 && pos.length === resIdx) {
            if (word.includes('/')) {
              const [t, p] = word.split('/');
              const r = K.resource(t);
              if (r) opts = c.list(r.kind, r.namespaced ? ns : undefined).map((o) => t + '/' + o.metadata.name).filter((x) => x.startsWith(t + '/' + p));
            } else opts = ['pods', 'deployments', 'services', 'nodes', 'namespaces', 'configmaps', 'secrets', 'serviceaccounts', 'replicasets', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs', 'ingresses', 'networkpolicies', 'persistentvolumes', 'persistentvolumeclaims', 'storageclasses', 'roles', 'rolebindings', 'clusterroles', 'clusterrolebindings', 'events', 'endpoints', 'all', 'po', 'deploy', 'svc', 'no', 'ns', 'cm', 'sa', 'rs', 'sts', 'ds', 'cj', 'ing', 'netpol', 'pv', 'pvc', 'sc'];
          } else if (resIdx < 0) {
            opts = ['cordon', 'uncordon', 'drain'].includes(pos[0]) ? c.list('Node').map((n) => n.metadata.name) : c.list('Pod', ns).map((p) => p.metadata.name);
          } else {
            const r = K.resource(pos[resIdx] || '');
            if (r) opts = c.list(r.kind, r.namespaced ? ns : undefined).map((o) => o.metadata.name);
          }
        }
      } else if (words[0] === 'ssh') opts = Object.keys(c.hosts);
      else if (words[0] === 'systemctl') opts = words.length === 1 ? ['status', 'start', 'stop', 'restart', 'enable', 'disable', 'daemon-reload', 'is-active', 'cat'] : ['kubelet', 'containerd'];
      else if (words[0] === 'journalctl') opts = ['-u', 'kubelet', '--no-pager', '-n'];
      else if (words[0] === 'crictl') opts = ['ps', 'pods', 'logs', 'images', 'inspect'];
      else opts = files(word);
      const hits = [...new Set(opts)].filter((o) => o.startsWith(word));
      if (!hits.length) return { line, options: [] };
      if (hits.length === 1) return { line: before + hits[0] + (hits[0].endsWith('/') || hits[0].endsWith('=') ? '' : ' '), options: [] };
      let pre = hits[0];
      for (const h of hits) while (!h.startsWith(pre)) pre = pre.slice(0, -1);
      return { line: before + pre, options: hits.sort() };
    }
  }

  K.Term = Term;
})(typeof window !== 'undefined' ? window : globalThis);
