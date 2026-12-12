/* =====================================================================================
 * DV.k8s.sh — маленький POSIX-подобный интерпретатор оболочки.
 *
 * Один и тот же разбор работает в терминале узла (bash на controlplane) и внутри контейнеров
 * (sh -c "…" из command/args, kubectl exec). Поддерживается: ; && || | & ! ( ) { }, переменные
 * $X ${X} ${X:-d} $? $$ $#, подстановка $(…) и `…`, кавычки, присваивания VAR=x, перенаправления
 * > >> < 2> 2>&1 &> и here-doc <<EOF / <<'EOF' / <<-EOF, while/until/for/if/case, break/continue,
 * шаблоны * ? в именах файлов. Команды выполняет вызывающий: ctx.cmd(argv, io) → код возврата.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});

  class ShSyntax extends Error {}
  class ExitSignal {
    constructor(code) {
      this.code = code;
    }
  }
  class LoopSignal {
    constructor(kind, n) {
      this.kind = kind;
      this.n = n || 1;
    }
  }

  /* ------------------------------------ лексер ------------------------------------- */
  // Слово хранится как список частей: {t:'lit'|'sq'|'dq'|'var'|'cmd', v}
  const OPS = ['&&', '||', ';;', '>>', '<<-', '<<', '2>&1', '&>', '2>>', '2>', '>&', '|', '&', ';', '(', ')', '<', '>', '\n'];
  const RESERVED = new Set(['if', 'then', 'else', 'elif', 'fi', 'while', 'until', 'do', 'done', 'for', 'in', 'case', 'esac', '{', '}', '!']);

  function lex(src) {
    const toks = [];
    let i = 0;
    const heredocs = []; // ожидающие тела here-doc
    const n = src.length;
    function readVar() {
      // после $
      if (src[i] === '{') {
        const j = src.indexOf('}', i);
        if (j < 0) throw new ShSyntax('syntax error: bad substitution');
        const v = src.slice(i + 1, j);
        i = j + 1;
        return { t: 'var', v };
      }
      if (src[i] === '(') {
        // $( … ) с учётом вложенности
        let depth = 1;
        let j = i + 1;
        let q = null;
        while (j < n && depth) {
          const ch = src[j];
          if (q) {
            if (ch === q) q = null;
            else if (ch === '\\' && q === '"') j++;
          } else if (ch === "'" || ch === '"') q = ch;
          else if (ch === '(') depth++;
          else if (ch === ')') depth--;
          j++;
        }
        if (depth) throw new ShSyntax("syntax error: unexpected end of file (expecting \")\")");
        const v = src.slice(i + 1, j - 1);
        i = j;
        return { t: 'cmd', v };
      }
      const m = /^([A-Za-z_][A-Za-z0-9_]*|[0-9?$#@*!-])/.exec(src.slice(i));
      if (!m) return { t: 'sq', v: '$' }; // одинокий $ — буквальный символ
      i += m[1].length;
      return { t: 'var', v: m[1] };
    }
    while (i < n) {
      const ch = src[i];
      // пробел, табуляция, а также \r (строки из Windows), неразрывный пробел и прочие пробельные символы
      // Юникода — разделители слов; иначе цикл слова ниже остановился бы на них, не сдвинувшись
      if (ch !== '\n' && /\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === '\\' && src[i + 1] === '\n') {
        i += 2;
        continue;
      }
      if (ch === '#') {
        while (i < n && src[i] !== '\n') i++;
        continue;
      }
      if (ch === '\n') {
        toks.push({ op: '\n' });
        i++;
        // тела here-doc идут сразу после перевода строки
        while (heredocs.length) {
          const hd = heredocs.shift();
          const lines = [];
          let found = false;
          while (i < n) {
            let j = src.indexOf('\n', i);
            if (j < 0) j = n;
            let line = src.slice(i, j);
            i = j + 1;
            const cmp = hd.strip ? line.replace(/^\t+/, '') : line;
            if (cmp === hd.delim) {
              found = true;
              break;
            }
            if (hd.strip) line = line.replace(/^\t+/, '');
            lines.push(line);
          }
          hd.tok.body = lines.join('\n') + (lines.length ? '\n' : '');
          hd.tok.done = found;
          if (!found) hd.tok.warn = 'warning: here-document delimited by end-of-file (wanted `' + hd.delim + "')";
        }
        continue;
      }
      // операторы
      let op = null;
      for (const o of OPS) if (src.startsWith(o, i)) {
        op = o;
        break;
      }
      if (op === '2>&1' || op === '2>' || op === '2>>') {
        // только если это отдельное слово, начинающееся с 2
        const prev = src[i - 1];
        if (prev !== undefined && !/[\s;|&()]/.test(prev)) op = null;
      }
      if (op && op !== '\n') {
        i += op.length;
        if (op === '<<' || op === '<<-') {
          while (src[i] === ' ') i++;
          const m = /^(['"]?)([A-Za-z0-9_.-]+)\1/.exec(src.slice(i));
          if (!m) throw new ShSyntax('syntax error: unexpected newline');
          i += m[0].length;
          const tok = { op: 'heredoc', quoted: !!m[1], body: '' };
          heredocs.push({ delim: m[2], strip: op === '<<-', tok });
          toks.push(tok);
          continue;
        }
        toks.push({ op });
        continue;
      }
      // слово
      const at = i;
      const parts = [];
      while (i < n) {
        const c = src[i];
        if (/[\s;|&()<>]/.test(c)) {
          if (c === '>' || c === '<' || c === ';' || c === '|' || c === '&' || c === '(' || c === ')' || /\s/.test(c)) break;
        }
        if (c === '\\') {
          if (i + 1 < n && src[i + 1] !== '\n') parts.push({ t: 'sq', v: src[i + 1] });
          i += 2;
          continue;
        }
        if (c === "'") {
          const j = src.indexOf("'", i + 1);
          if (j < 0) throw new ShSyntax('syntax error: unterminated quoted string');
          parts.push({ t: 'sq', v: src.slice(i + 1, j) });
          i = j + 1;
          continue;
        }
        if (c === '"') {
          i++;
          const inner = [];
          let buf = '';
          while (i < n && src[i] !== '"') {
            if (src[i] === '\\' && /["\\$`\n]/.test(src[i + 1] || '')) {
              buf += src[i + 1] === '\n' ? '' : src[i + 1];
              i += 2;
              continue;
            }
            if (src[i] === '$') {
              if (buf) inner.push({ t: 'sq', v: buf });
              buf = '';
              i++;
              inner.push(readVar());
              continue;
            }
            if (src[i] === '`') {
              const j = src.indexOf('`', i + 1);
              if (buf) inner.push({ t: 'sq', v: buf });
              buf = '';
              inner.push({ t: 'cmd', v: src.slice(i + 1, j) });
              i = j + 1;
              continue;
            }
            buf += src[i++];
          }
          if (i >= n) throw new ShSyntax('syntax error: unterminated quoted string');
          i++;
          if (buf || !inner.length) inner.push({ t: 'sq', v: buf });
          parts.push({ t: 'dq', v: inner });
          continue;
        }
        if (c === '$') {
          i++;
          parts.push(readVar());
          continue;
        }
        if (c === '`') {
          const j = src.indexOf('`', i + 1);
          if (j < 0) throw new ShSyntax('syntax error: unterminated quoted string');
          parts.push({ t: 'cmd', v: src.slice(i + 1, j) });
          i = j + 1;
          continue;
        }
        let j = i;
        while (j < n && !/[\s;|&()<>\\'"$`]/.test(src[j])) j++;
        parts.push({ t: 'lit', v: src.slice(i, j) });
        i = j;
      }
      if (parts.length) toks.push({ word: parts, raw: parts.map((p) => (p.t === 'lit' ? p.v : '\0')).join('') });
      else if (i === at) throw new ShSyntax('syntax error near unexpected character'); // страховка: разбор обязан двигаться вперёд
    }
    if (heredocs.length) for (const hd of heredocs) {
      hd.tok.body = '';
      hd.tok.done = false;
      hd.tok.warn = 'warning: here-document delimited by end-of-file (wanted `' + hd.delim + "')";
    }
    return toks;
  }

  /** Незакрытая конструкция — терминал просит продолжение строки (PS2 «> »). */
  function incomplete(src) {
    try {
      const toks = lex(src + '\n');
      if (toks.some((t) => t.op === 'heredoc' && !t.done)) return true;
      parse(src);
      return false;
    } catch (e) {
      return /unexpected end of file|unterminated quoted string|expecting/.test(e.message);
    }
  }

  /* ------------------------------------ парсер ------------------------------------- */
  function parse(src) {
    const toks = lex(src + '\n');
    let p = 0;
    const peek = () => toks[p];
    const isWord = (t, w) => t && t.word && t.raw === w && t.word.length === 1 && t.word[0].t === 'lit';
    const skipNl = () => {
      while (peek() && (peek().op === '\n' || peek().op === ';')) p++;
    };
    const eof = () => {
      throw new ShSyntax('syntax error: unexpected end of file');
    };
    function expectWord(w) {
      skipNl();
      if (!isWord(peek(), w)) {
        const t = peek();
        if (!t) throw new ShSyntax('syntax error: unexpected end of file (expecting "' + w + '")');
        throw new ShSyntax('syntax error: unexpected "' + (t.raw || t.op) + '" (expecting "' + w + '")');
      }
      p++;
    }
    // list: and_or ((; | & | \n) and_or)*
    function list(stops) {
      const items = [];
      for (;;) {
        skipNl();
        const t = peek();
        if (!t) break;
        if (t.op === ')' || (t.word && stops.includes(t.raw) && t.word.length === 1)) break;
        if (t.op === ';;') break;
        const ao = andOr();
        let bg = false;
        if (peek() && peek().op === '&') {
          p++;
          bg = true;
        }
        items.push({ ao, bg });
        if (peek() && peek().op === ';') p++;
      }
      return items;
    }
    function andOr() {
      const parts = [{ pl: pipeline(), op: null }];
      while (peek() && (peek().op === '&&' || peek().op === '||')) {
        const op = toks[p++].op;
        while (peek() && peek().op === '\n') p++;
        parts.push({ pl: pipeline(), op });
      }
      return parts;
    }
    function pipeline() {
      let neg = false;
      if (isWord(peek(), '!')) {
        p++;
        neg = true;
      }
      const cmds = [command()];
      while (peek() && peek().op === '|') {
        p++;
        while (peek() && peek().op === '\n') p++;
        cmds.push(command());
      }
      return { cmds, neg };
    }
    function redirs(node) {
      for (;;) {
        const t = peek();
        if (!t) return;
        if (t.op === '>' || t.op === '>>' || t.op === '<' || t.op === '2>' || t.op === '2>>' || t.op === '&>') {
          p++;
          const w = peek();
          if (!w || !w.word) throw new ShSyntax('syntax error: unexpected ' + (w ? (w.op === '\n' ? 'newline' : '"' + w.op + '"') : 'end of file'));
          p++;
          node.redir.push({ op: t.op, word: w.word });
          continue;
        }
        if (t.op === '2>&1') {
          p++;
          node.redir.push({ op: '2>&1' });
          continue;
        }
        if (t.op === '>&') {
          p++;
          const w = peek();
          p++;
          node.redir.push({ op: '>&', word: w.word });
          continue;
        }
        if (t.op === 'heredoc') {
          p++;
          node.redir.push({ op: 'heredoc', body: t.body, quoted: t.quoted, warn: t.warn });
          continue;
        }
        return;
      }
    }
    function command() {
      const t = peek();
      if (!t) eof();
      if (t.op === '(') {
        p++;
        const body = list([]);
        if (!peek() || peek().op !== ')') throw new ShSyntax('syntax error: unexpected end of file (expecting ")")');
        p++;
        const node = { type: 'sub', body, redir: [] };
        redirs(node);
        return node;
      }
      if (t.word && t.word.length === 1 && t.word[0].t === 'lit') {
        const w = t.raw;
        if (w === '{') {
          p++;
          const body = list(['}']);
          expectWord('}');
          const node = { type: 'group', body, redir: [] };
          redirs(node);
          return node;
        }
        if (w === 'while' || w === 'until') {
          p++;
          const cond = list(['do']);
          expectWord('do');
          const body = list(['done']);
          expectWord('done');
          const node = { type: 'while', until: w === 'until', cond, body, redir: [] };
          redirs(node);
          return node;
        }
        if (w === 'for') {
          p++;
          const v = peek();
          if (!v || !v.word) throw new ShSyntax('syntax error: bad for loop variable');
          p++;
          let items = null;
          while (peek() && peek().op === '\n') p++;
          if (isWord(peek(), 'in')) {
            p++;
            items = [];
            while (peek() && peek().word) items.push(toks[p++].word);
          }
          if (peek() && (peek().op === ';' || peek().op === '\n')) p++;
          expectWord('do');
          const body = list(['done']);
          expectWord('done');
          const node = { type: 'for', name: v.raw, items, body, redir: [] };
          redirs(node);
          return node;
        }
        if (w === 'if') {
          p++;
          const branches = [];
          const cond = list(['then']);
          expectWord('then');
          const body = list(['elif', 'else', 'fi']);
          branches.push({ cond, body });
          let elseBody = null;
          for (;;) {
            skipNl();
            if (isWord(peek(), 'elif')) {
              p++;
              const c = list(['then']);
              expectWord('then');
              branches.push({ cond: c, body: list(['elif', 'else', 'fi']) });
              continue;
            }
            if (isWord(peek(), 'else')) {
              p++;
              elseBody = list(['fi']);
            }
            break;
          }
          expectWord('fi');
          const node = { type: 'if', branches, elseBody, redir: [] };
          redirs(node);
          return node;
        }
        if (w === 'case') {
          p++;
          const subj = toks[p++].word;
          expectWord('in');
          const arms = [];
          for (;;) {
            skipNl();
            if (isWord(peek(), 'esac')) {
              p++;
              break;
            }
            if (!peek()) eof();
            if (peek().op === '(') p++;
            const pats = [];
            while (peek() && peek().word) {
              pats.push(toks[p++].word);
              if (peek() && peek().op === '|') p++;
            }
            if (!peek() || peek().op !== ')') throw new ShSyntax('syntax error: unexpected word in case');
            p++;
            const body = list(['esac']);
            if (peek() && peek().op === ';;') p++;
            arms.push({ pats, body });
          }
          return { type: 'case', subj, arms, redir: [] };
        }
        if (['then', 'else', 'elif', 'fi', 'do', 'done', 'esac', '}', 'in'].includes(w)) throw new ShSyntax('syntax error: unexpected "' + w + '"');
      }
      if (t.op && t.op !== 'heredoc' && !['>', '>>', '<', '2>', '&>', '2>&1'].includes(t.op)) throw new ShSyntax('syntax error: unexpected "' + (t.op === '\n' ? 'newline' : t.op) + '"');
      const node = { type: 'simple', assigns: [], words: [], redir: [] };
      for (;;) {
        redirs(node);
        const w = peek();
        if (!w || !w.word) break;
        if (!node.words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w.raw.replace(/\0.*/, '') + (w.word[0].t === 'lit' ? '' : '')) && w.word[0].t === 'lit' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w.word[0].v)) {
          const eq = w.word[0].v.indexOf('=');
          const name = w.word[0].v.slice(0, eq);
          const rest = [{ t: 'lit', v: w.word[0].v.slice(eq + 1) }].concat(w.word.slice(1));
          node.assigns.push({ name, word: rest });
          p++;
          continue;
        }
        node.words.push(w.word);
        p++;
      }
      return node;
    }
    const prog = list([]);
    if (p < toks.length && peek()) {
      const t = peek();
      throw new ShSyntax('syntax error: unexpected "' + (t.raw || t.op) + '"');
    }
    return prog;
  }

  /* ------------------------------------ исполнение --------------------------------- */
  function globToRe(g) {
    return new RegExp('^' + g.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
  }

  /**
   * Исполнитель. ctx:
   *   vars       — переменные (объект, меняется на месте), exported — имена экспортируемых;
   *   cmd(argv, io, ctx) → код (io: {stdin, out(s), err(s)});
   *   fs: {read(path) → строка|null, write(path, data, append) → ошибка|null, glob(dir) → имена, resolve(path)};
   *   out(s), err(s) — вывод; sleep(sec); maxLoop — предел итераций бесконечного цикла.
   */
  class Shell {
    constructor(ctx) {
      this.ctx = ctx;
      this.vars = ctx.vars || {};
      this.status = 0;
    }
    run(src, io) {
      let prog;
      try {
        prog = parse(src);
      } catch (e) {
        if (e instanceof ShSyntax) {
          (io || this.ctx).err((this.ctx.name || 'sh') + ': ' + e.message + '\n');
          this.status = 2;
          return 2;
        }
        throw e;
      }
      try {
        this.status = this.list(prog, io || { stdin: '', out: this.ctx.out, err: this.ctx.err });
      } catch (e) {
        if (e instanceof ExitSignal) {
          this.status = e.code;
          this.exited = true;
          return e.code;
        }
        if (e instanceof LoopSignal) return this.status;
        throw e;
      }
      return this.status;
    }
    list(items, io) {
      let st = 0;
      for (const it of items) {
        if (this.ctx.stop && this.ctx.stop()) return 130;
        if (it.bg && this.ctx.background) {
          st = this.ctx.background(() => this.andOr(it.ao, io), it.ao);
          continue;
        }
        st = this.andOr(it.ao, io);
      }
      return st;
    }
    andOr(parts, io) {
      let st = 0;
      for (const part of parts) {
        if (part.op === '&&' && st !== 0) continue;
        if (part.op === '||' && st === 0) continue;
        st = this.pipeline(part.pl, io);
        this.status = st;
      }
      return st;
    }
    pipeline(pl, io) {
      let stdin = io.stdin || '';
      let st = 0;
      for (let i = 0; i < pl.cmds.length; i++) {
        const last = i === pl.cmds.length - 1;
        let buf = '';
        const sub = { stdin, out: last ? io.out : (s) => (buf += s), err: io.err, piped: !last };
        st = this.command(pl.cmds[i], sub);
        stdin = buf;
      }
      if (pl.neg) st = st === 0 ? 1 : 0;
      this.vars['?'] = String(st);
      return st;
    }
    withRedir(node, io, fn) {
      if (!node.redir.length) return fn(io);
      let out = io.out;
      let err = io.err;
      let stdin = io.stdin;
      const files = [];
      for (const r of node.redir) {
        if (r.op === 'heredoc') {
          stdin = r.quoted ? r.body : this.expandStr(r.body);
          if (r.warn) err((this.ctx.name || 'sh') + ': ' + r.warn + '\n');
          continue;
        }
        if (r.op === '2>&1') {
          err = (s) => out(s);
          continue;
        }
        const target = this.word(r.word).join(' ');
        if (r.op === '<') {
          const data = this.ctx.fs.read(target);
          if (data === null) {
            io.err((this.ctx.name || 'sh') + ': can\'t open \'' + target + '\': No such file or directory\n');
            return 1;
          }
          stdin = data;
          continue;
        }
        if (target === '/dev/null') {
          if (r.op === '2>' || r.op === '2>>') err = () => {};
          else if (r.op === '&>') {
            out = () => {};
            err = () => {};
          } else out = () => {};
          continue;
        }
        if (target === '/dev/stderr' || target === '/dev/stdout' || r.op === '>&') {
          if (target === '/dev/stderr' || target === '2') out = (s) => io.err(s);
          continue;
        }
        const f = { path: target, data: '', append: r.op === '>>' || r.op === '2>>' };
        const e0 = this.ctx.fs.write(target, '', f.append);
        if (e0) {
          io.err((this.ctx.name || 'sh') + ': ' + e0 + '\n');
          return 1;
        }
        files.push(f);
        const w = (s) => (f.data += s);
        if (r.op === '2>' || r.op === '2>>') err = w;
        else if (r.op === '&>') {
          out = w;
          err = w;
        } else out = w;
      }
      const st = fn({ stdin, out, err, piped: io.piped });
      for (const f of files) this.ctx.fs.write(f.path, f.data, true);
      return st;
    }
    command(node, io) {
      return this.withRedir(node, io, (io2) => {
        switch (node.type) {
          case 'simple':
            return this.simple(node, io2);
          case 'group':
            return this.list(node.body, io2);
          case 'sub': {
            const saved = Object.assign({}, this.vars);
            try {
              return this.list(node.body, io2);
            } catch (e) {
              if (e instanceof ExitSignal) return e.code;
              throw e;
            } finally {
              for (const k of Object.keys(this.vars)) if (!(k in saved)) delete this.vars[k];
              Object.assign(this.vars, saved);
            }
          }
          case 'if': {
            for (const b of node.branches) if (this.list(b.cond, io2) === 0) return this.list(b.body, io2);
            return node.elseBody ? this.list(node.elseBody, io2) : 0;
          }
          case 'while':
            return this.loop(node, io2);
          case 'for': {
            const items = node.items ? node.items.flatMap((w) => this.word(w)) : (this.vars['@'] || '').split(' ').filter(Boolean);
            let st = 0;
            for (const it of items) {
              if (K.watch && K.watch.until) K.watchCheck();
              this.vars[node.name] = it;
              try {
                st = this.list(node.body, io2);
              } catch (e) {
                if (e instanceof LoopSignal) {
                  if (e.n > 1) throw new LoopSignal(e.kind, e.n - 1);
                  if (e.kind === 'break') break;
                  continue;
                }
                throw e;
              }
            }
            return st;
          }
          case 'case': {
            const s = this.word(node.subj).join(' ');
            for (const arm of node.arms) if (arm.pats.some((pw) => globToRe(this.word(pw, true).join(' ')).test(s))) return this.list(arm.body, io2);
            return 0;
          }
          default:
            return 0;
        }
      });
    }
    loop(node, io) {
      let st = 0;
      let iter = 0;
      const max = this.ctx.maxLoop || 1000;
      for (;;) {
        if (K.watch && K.watch.until) K.watchCheck();
        const c = this.list(node.cond, io);
        if (node.until ? c === 0 : c !== 0) break;
        iter++;
        if (this.ctx.onLoop) {
          const r = this.ctx.onLoop(node, iter);
          if (r === 'stop') break;
        }
        if (iter > max) {
          if (this.ctx.loopLimit) this.ctx.loopLimit(io);
          break;
        }
        try {
          st = this.list(node.body, io);
        } catch (e) {
          if (e instanceof LoopSignal) {
            if (e.n > 1) throw new LoopSignal(e.kind, e.n - 1);
            if (e.kind === 'break') break;
            continue;
          }
          throw e;
        }
        if (this.ctx.stop && this.ctx.stop()) return 130;
      }
      return st;
    }
    simple(node, io) {
      const tmp = {};
      for (const a of node.assigns) tmp[a.name] = this.word(a.word, true).join(' ');
      const argv = [];
      for (const w of node.words) argv.push(...this.word(w));
      if (!argv.length) {
        Object.assign(this.vars, tmp);
        return 0;
      }
      const name = argv[0];
      if (name === 'exit') throw new ExitSignal(argv[1] !== undefined ? Number(argv[1]) & 255 : Number(this.vars['?'] || 0));
      if (name === 'break' || name === 'continue') throw new LoopSignal(name, Number(argv[1] || 1));
      if (name === 'export') {
        Object.assign(this.vars, tmp);
        for (const a of argv.slice(1)) {
          if (a === '-p') {
            for (const k of Object.keys(this.vars).filter((x) => /^[A-Za-z_]/.test(x)).sort()) io.out('declare -x ' + k + '="' + this.vars[k] + '"\n');
            continue;
          }
          const eq = a.indexOf('=');
          if (eq > 0) this.vars[a.slice(0, eq)] = a.slice(eq + 1);
          (this.ctx.exported || (this.ctx.exported = new Set())).add(eq > 0 ? a.slice(0, eq) : a);
        }
        return 0;
      }
      if (name === 'unset') {
        for (const a of argv.slice(1)) if (a !== '-v' && a !== '-f') delete this.vars[a];
        return 0;
      }
      if (name === 'set') return 0;
      if (name === 'true' || name === ':') return 0;
      if (name === 'false') return 1;
      if (name === 'eval') return this.run(argv.slice(1).join(' '), io);
      if (name === 'test' || name === '[' || name === '[[') return this.test(name === 'test' ? argv.slice(1) : argv.slice(1, -1), io);
      if (name === 'read') {
        const line = (io.stdin || '').split('\n')[0];
        const names = argv.slice(1).filter((a) => !a.startsWith('-'));
        const parts = line.split(/\s+/);
        names.forEach((n, i) => (this.vars[n] = i === names.length - 1 ? parts.slice(i).join(' ') : parts[i] || ''));
        return io.stdin ? 0 : 1;
      }
      const saved = {};
      for (const k of Object.keys(tmp)) {
        saved[k] = this.vars[k];
        this.vars[k] = tmp[k];
      }
      try {
        const st = this.ctx.cmd(argv, io, this, tmp);
        return typeof st === 'number' ? st : 0;
      } finally {
        for (const k of Object.keys(tmp)) {
          if (saved[k] === undefined) delete this.vars[k];
          else this.vars[k] = saved[k];
        }
      }
    }
    test(a, io) {
      const fs = this.ctx.fs;
      if (!a.length) return 1;
      if (a[0] === '!') return this.test(a.slice(1), io) === 0 ? 1 : 0;
      const ai = a.indexOf('-a');
      if (ai > 0) return this.test(a.slice(0, ai), io) === 0 && this.test(a.slice(ai + 1), io) === 0 ? 0 : 1;
      const oi = a.indexOf('-o');
      if (oi > 0) return this.test(a.slice(0, oi), io) === 0 || this.test(a.slice(oi + 1), io) === 0 ? 0 : 1;
      if (a.length === 1) return a[0] ? 0 : 1;
      if (a.length === 2) {
        const [op, x] = a;
        if (op === '-z') return x === '' ? 0 : 1;
        if (op === '-n') return x !== '' ? 0 : 1;
        if (op === '-f' || op === '-e' || op === '-r' || op === '-s') return fs.read(x) !== null && (op !== '-s' || fs.read(x).length) ? 0 : fs.isDir && op === '-e' && fs.isDir(x) ? 0 : 1;
        if (op === '-d') return fs.isDir && fs.isDir(x) ? 0 : 1;
        if (op === '-x') return fs.read(x) !== null ? 0 : 1;
        return 2;
      }
      const [x, op, y] = a;
      switch (op) {
        case '=':
        case '==':
          return x === y || (op === '==' && globToRe(y).test(x)) ? 0 : 1;
        case '!=':
          return x !== y ? 0 : 1;
        case '-eq':
          return Number(x) === Number(y) ? 0 : 1;
        case '-ne':
          return Number(x) !== Number(y) ? 0 : 1;
        case '-gt':
          return Number(x) > Number(y) ? 0 : 1;
        case '-ge':
          return Number(x) >= Number(y) ? 0 : 1;
        case '-lt':
          return Number(x) < Number(y) ? 0 : 1;
        case '-le':
          return Number(x) <= Number(y) ? 0 : 1;
        default:
          io.err((this.ctx.name || 'sh') + ': ' + op + ': unknown operand\n');
          return 2;
      }
    }

    /* раскрытие слова: переменные, подстановка команд, разбиение, шаблоны файлов */
    varValue(v) {
      let m;
      if ((m = /^([A-Za-z_][A-Za-z0-9_]*)(:?[-=+?])(.*)$/.exec(v))) {
        const cur = this.vars[m[1]];
        const empty = cur === undefined || (m[2][0] === ':' && cur === '');
        const op = m[2].replace(':', '');
        if (op === '-') return empty ? this.expandStr(m[3]) : cur;
        if (op === '=') {
          if (empty) this.vars[m[1]] = this.expandStr(m[3]);
          return this.vars[m[1]];
        }
        if (op === '+') return empty ? '' : this.expandStr(m[3]);
        return cur || '';
      }
      if ((m = /^#([A-Za-z_][A-Za-z0-9_]*)$/.exec(v))) return String((this.vars[m[1]] || '').length);
      if (v === '$') return String(this.ctx.pid || 1);
      if (v === 'RANDOM') return String(Math.floor((this.ctx.random ? this.ctx.random() : 0.5) * 32768));
      const val = this.vars[v];
      return val === undefined ? (this.ctx.env && this.ctx.env[v]) || '' : val;
    }
    cmdSubst(src) {
      let buf = '';
      const st = this.run(src, { stdin: '', out: (s) => (buf += s), err: this.ctx.err });
      this.vars['?'] = String(st);
      return buf.replace(/\n+$/, '');
    }
    expandStr(s) {
      // раскрытие внутри here-doc: $X ${X} $(…)
      return s.replace(/\$\{([^}]+)\}|\$\(([^()]*(?:\([^()]*\)[^()]*)*)\)|\$([A-Za-z_][A-Za-z0-9_]*|[?$#])|`([^`]*)`/g, (all, a, b, c, d) => (a ? this.varValue(a) : b !== undefined ? this.cmdSubst(b) : c ? this.varValue(c) : this.cmdSubst(d)));
    }
    word(parts, noSplit) {
      // результат — список полей
      const fields = [''];
      let quoted = false;
      let globbable = false;
      const add = (s, split) => {
        if (!split) {
          fields[fields.length - 1] += s;
          return;
        }
        const pieces = s.split(/[ \t\n]+/);
        pieces.forEach((pc, i) => {
          if (i > 0 && (fields[fields.length - 1] !== '' || quoted)) fields.push('');
          fields[fields.length - 1] += pc;
        });
      };
      for (const pt of parts) {
        if (pt.t === 'lit') {
          let v = pt.v;
          if (v.startsWith('~') && fields.length === 1 && fields[0] === '' && (v === '~' || v[1] === '/')) v = (this.vars.HOME || '/root') + v.slice(1);
          if (/[*?]/.test(v)) globbable = true;
          add(v, false);
        } else if (pt.t === 'sq') {
          quoted = true;
          add(pt.v, false);
        } else if (pt.t === 'dq') {
          quoted = true;
          for (const ip of pt.v) add(ip.t === 'sq' ? ip.v : ip.t === 'var' ? this.varValue(ip.v) : this.cmdSubst(ip.v), false);
        } else if (pt.t === 'var') add(this.varValue(pt.v), !noSplit);
        else if (pt.t === 'cmd') add(this.cmdSubst(pt.v), !noSplit);
      }
      let out = fields.filter((f, i) => f !== '' || quoted || (i === 0 && fields.length === 1 && quoted));
      if (globbable && !quoted && this.ctx.fs.glob && !noSplit) {
        out = out.flatMap((f) => {
          if (!/[*?]/.test(f)) return [f];
          const m = this.ctx.fs.glob(f);
          return m && m.length ? m : [f];
        });
      }
      return out;
    }
  }

  K.sh = { lex, parse, incomplete, Shell, ShSyntax, ExitSignal, globToRe };
})(typeof window !== 'undefined' ? window : globalThis);
