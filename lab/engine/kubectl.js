/* =====================================================================================
 * DV.k8s.kubectl — командная строка kubectl поверх модели кластера.
 *
 * Вывод и тексты ошибок повторяют kubectl v1.37: таблицы get, describe, -o yaml/json/name/
 * jsonpath/custom-columns, create/run --dry-run=client -o yaml, apply (трёхстороннее слияние
 * с last-applied-configuration), edit (с повторным открытием при ошибке), rollout, logs, exec,
 * auth can-i, top, drain…
 *
 * kubectl(cluster, argv, ctx) → код возврата.
 * ctx: {out(s), err(s), stdin, fs (файлы узла), cwd, env, session: {ns}, interactive(req)}
 * Команды, которые ждут (delete, rollout status, wait, -w), двигают модельное время.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const RU = (s, v) => (K.RU ? K.RU(s, v) : s); // перевод: lab/engine/i18n.js
  const U = K.util;
  const P = K.print;
  const { clone } = U;

  /* ------------------------------ флаги ------------------------------------------------ */
  const VALUE = new Set(('namespace output selector filename container image replicas port target-port type name labels env restart ' +
    'from-literal from-file from-env-file from schedule verb resource resource-name role clusterrole user group serviceaccount hard value ' +
    'description tcp node-port cert key docker-server docker-username docker-password docker-email rule class default-backend min-available ' +
    'max-unavailable tail since timeout grace-period cascade to-revision revision min max cpu-percent cpu memory as as-group sort-by ' +
    'field-selector label-columns for kubeconfig context dry-run patch request-timeout protocol external-ip cluster-ip limits requests ' +
    'containers subresource duration overrides image-pull-policy preemption-policy cluster raw validate field-manager template ' +
    'pod-running-timeout since-time limit-bytes max-log-requests chunk-size output-version show-kind zone api-group verbs kustomize').split(' '));
  const BOOL = new Set(('all-namespaces show-labels watch stdin tty rm force all overwrite record ignore-daemonsets delete-emptydir-data ' +
    'no-headers recursive previous command expose quiet help global-default local list follow current wait server-side prune ' +
    'save-config minify raw-output timestamps prefix flatten allow-missing-template-keys disable-eviction ignore-not-found ' +
    'include-uninitialized privileged keep-annotations client short insecure-skip-tls-verify watch-only no-preemption show-managed-fields ' +
    'export dry-run-bool attach use-openapi-print-columns namespaced enable-helm load-restrictor').split(' '));
  const REPEAT = new Set(['filename', 'from-literal', 'from-file', 'env', 'tcp', 'rule', 'verb', 'resource', 'resource-name', 'user', 'group', 'serviceaccount', 'label-columns', 'labels-arr']);
  const SHORT = { n: 'namespace', o: 'output', l: 'selector', f: 'filename', c: 'container', A: 'all-namespaces', i: 'stdin', t: 'tty', w: 'watch', L: 'label-columns', R: 'recursive', h: 'help', q: 'quiet', k: 'kustomize', r: 'replicas' };

  class Fail extends Error {
    constructor(msg, code) {
      super(msg);
      this.code = code === undefined ? 1 : code;
    }
  }

  function parseArgs(cmd, argv) {
    const pos = [];
    const flags = {};
    let dash = null;
    const short = Object.assign({}, SHORT);
    if (cmd === 'logs') Object.assign(short, { f: 'follow', p: 'previous' });
    if (cmd === 'patch') short.p = 'patch';
    if (cmd === 'exec' || cmd === 'attach' || cmd === 'run' || cmd === 'debug') short.c = 'container';
    const set = (k, v) => {
      if (REPEAT.has(k)) (flags[k] = flags[k] || []).push(v);
      else flags[k] = v;
    };
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === '--') {
        dash = argv.slice(i + 1);
        break;
      }
      if (/^--[^-]/.test(a)) {
        const eq = a.indexOf('=');
        const k = eq > 0 ? a.slice(2, eq) : a.slice(2);
        if (k === 'dry-run' && eq < 0) {
          const nx = argv[i + 1];
          if (['client', 'server', 'none'].includes(nx)) {
            set(k, nx);
            i++;
          } else set(k, 'client-deprecated');
          continue;
        }
        if (VALUE.has(k)) {
          if (eq > 0) set(k, a.slice(eq + 1));
          else {
            if (i + 1 >= argv.length) throw new Fail('error: flag needs an argument: --' + k + "\nSee 'kubectl " + cmd + " --help' for usage.");
            set(k, argv[++i]);
          }
        } else if (BOOL.has(k)) set(k, eq > 0 ? a.slice(eq + 1) !== 'false' : true);
        else throw new Fail('error: unknown flag: --' + k + "\nSee 'kubectl " + cmd + " --help' for usage.");
      } else if (/^-[A-Za-z]/.test(a)) {
        const body = a.slice(1);
        for (let j = 0; j < body.length; j++) {
          const ch = body[j];
          const k = short[ch];
          if (!k) throw new Fail("error: unknown shorthand flag: '" + ch + "' in " + a + "\nSee 'kubectl " + cmd + " --help' for usage.");
          if (VALUE.has(k) || k === 'kustomize') {
            let v = body.slice(j + 1).replace(/^=/, '');
            if (!v) {
              if (i + 1 >= argv.length) throw new Fail("error: flag needs an argument: '" + ch + "' in -" + ch + "\nSee 'kubectl " + cmd + " --help' for usage.");
              v = argv[++i];
            }
            set(k, v);
            break;
          }
          set(k, true);
        }
      } else pos.push(a);
    }
    return { pos, flags, dash };
  }

  /* ------------------------------ вспомогательное -------------------------------------- */
  const kindName = (r) => r.singular + (r.group ? '.' + r.group : '');
  const refOf = (o) => kindName(K.byKind.get(o.kind)) + '/' + o.metadata.name;
  const nsSuffix = (o) => (K.byKind.get(o.kind).namespaced ? ' from ' + o.metadata.namespace + ' namespace' : '');

  function errorText(e, file, verb) {
    if (!(e instanceof K.ApiError)) return 'error: ' + e.message;
    if (e.reason === 'Invalid') return e.message;
    if (e.noKind) return 'error: resource mapping not found for name: "' + (e.objName || '') + '" namespace: "' + (e.objNs || '') + '" from "' + (file || '') + '": ' + e.message + '\nensure CRDs are installed first';
    if (e.conn) return e.message;
    const where = file ? 'error when ' + (verb || 'creating') + ' "' + file + '": ' : '';
    return 'Error from server (' + e.reason + '): ' + where + e.message;
  }

  function sortItems(items, expr) {
    const path = expr.replace(/^\{|\}$/g, '');
    const val = (o) => {
      let v;
      try {
        v = P.jsonpath('{' + path + '}', K.publicView(o));
      } catch (e) {
        v = '';
      }
      const n = Number(v);
      if (v !== '' && !isNaN(n)) return n;
      const q = U.parseQuantity(v);
      return q !== null && /\d/.test(v) && /[a-zA-Z]$/.test(v) ? q : v;
    };
    return items.slice().sort((a, b) => {
      const x = val(a);
      const y = val(b);
      return x < y ? -1 : x > y ? 1 : 0;
    });
  }

  function fieldMatch(o, fs) {
    if (!fs) return true;
    for (const part of fs.split(',')) {
      const m = /^([\w.]+)\s*(!=|==|=)\s*(.*)$/.exec(part.trim());
      if (!m) throw new Fail('error: invalid selector: \'' + part + '\'; can\'t understand \'' + part + '\'');
      const path = m[1];
      const allowed = ['metadata.name', 'metadata.namespace', 'status.phase', 'spec.nodeName', 'spec.restartPolicy', 'spec.schedulerName', 'spec.serviceAccountName', 'status.podIP', 'status.nominatedNodeName', 'involvedObject.name', 'involvedObject.kind', 'involvedObject.namespace', 'involvedObject.uid', 'reason', 'type', 'source', 'spec.unschedulable', 'status.successful', 'spec.clusterIP', 'spec.type'];
      if (!allowed.includes(path)) throw new K.ApiError('BadRequest', 'Unable to find "/v1, Resource=' + K.byKind.get(o.kind).plural + '" that match label selector "", field selector "' + fs + '": field label not supported: ' + path);
      let v = path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
      if (path === 'spec.unschedulable') v = v ? 'true' : 'false';
      v = v === undefined || v === null ? '' : String(v);
      if (m[2] === '!=' ? v === m[3] : v !== m[3]) return false;
    }
    return true;
  }

  /* ------------------------------ apply: слияние -------------------------------------- */
  const MERGE_KEY = { containers: 'name', initContainers: 'name', ephemeralContainers: 'name', volumes: 'name', env: 'name', volumeMounts: 'mountPath', imagePullSecrets: 'name', tolerations: null, ports: null };
  function portKey(item) {
    if (item && item.containerPort !== undefined) return 'c' + item.containerPort + '/' + (item.protocol || 'TCP');
    if (item && item.port !== undefined) return 's' + item.port + '/' + (item.protocol || 'TCP');
    return JSON.stringify(item);
  }
  K.smp = (base, patch) => merge3(base, null, patch);
  function merge3(live, last, want, key) {
    if (want === null) return undefined;
    if (want && typeof want === 'object' && !Array.isArray(want)) {
      if (!live || typeof live !== 'object' || Array.isArray(live)) return clone(want);
      const res = clone(live);
      for (const k of Object.keys(want)) {
        const v = merge3(live[k], last && typeof last === 'object' ? last[k] : undefined, want[k], k);
        if (v === undefined) delete res[k];
        else res[k] = v;
      }
      if (last && typeof last === 'object' && !Array.isArray(last)) for (const k of Object.keys(last)) if (!(k in want)) delete res[k];
      return res;
    }
    if (Array.isArray(want) && Array.isArray(live) && (key in MERGE_KEY) && want.every((x) => x && typeof x === 'object')) {
      const mk = MERGE_KEY[key];
      const id = (x) => (key === 'ports' ? portKey(x) : mk ? x[mk] : JSON.stringify(x));
      if (!mk && key !== 'ports') return clone(want);
      const lastArr = Array.isArray(last) ? last : [];
      const res = want.map((w) => {
        const l = live.find((x) => id(x) === id(w));
        const la = lastArr.find((x) => id(x) === id(w));
        return l ? merge3(l, la, w) : clone(w);
      });
      for (const l of live) if (!want.some((w) => id(w) === id(l)) && !lastArr.some((x) => id(x) === id(l))) res.push(clone(l));
      return res;
    }
    return clone(want);
  }

  /* =================================================================================
   * Главная функция
   * ================================================================================= */
  function kubectl(c, argv, ctx) {
    const out = (s) => ctx.out(s);
    const err = (s) => ctx.err(s);
    const session = ctx.session || (ctx.session = { ns: 'default' });
    const fs = ctx.fs;
    // глобальные флаги до команды: kubectl -n shop get po → kubectl get po -n shop
    {
      const GVAL = /^(-n|--namespace|--context|--kubeconfig|--as|--as-group|-s|--server|--request-timeout|--user|--cluster|-v)$/;
      const pre = [];
      let i = 0;
      while (i < argv.length && /^-/.test(argv[i]) && argv[i] !== '--help' && argv[i] !== '-h') {
        pre.push(argv[i]);
        if (GVAL.test(argv[i]) && i + 1 < argv.length) pre.push(argv[++i]);
        i++;
      }
      if (pre.length && i < argv.length) {
        // флаги — в конец, но до «--»: всё после него — команда контейнера (exec, run)
        const rest = argv.slice(i + 1);
        const dd = rest.indexOf('--');
        argv = dd < 0 ? [argv[i]].concat(rest, pre) : [argv[i]].concat(rest.slice(0, dd), pre, rest.slice(dd));
      }
    }
    const cmd = argv[0];
    let user = null;

    const norm = (p) => K.norm(p, ctx.cwd || '/root');
    const fail = (m, code) => {
      throw new Fail(m, code);
    };
    const apiCheck = () => {
      if (!c.apiUp()) {
        const t = new Date(c.time);
        const stamp = 'E' + String(t.getUTCMonth() + 1).padStart(2, '0') + String(t.getUTCDate()).padStart(2, '0') + ' ' + t.toISOString().slice(11, 23) + '000   ' + (4000 + (c.seq % 900));
        const host = 'https://172.30.1.2:6443';
        for (let i = 0; i < 5; i++) err(stamp + ' memcache.go:265] "Unhandled Error" err="couldn\'t get current server API group list: Get \\"' + host + '/api?timeout=32s\\": dial tcp 172.30.1.2:6443: connect: connection refused"\n');
        throw new Fail('The connection to the server 172.30.1.2:6443 was refused - did you specify the right host or port?');
      }
    };

    if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
      out(HELP);
      return 0;
    }
    if (cmd === 'version' && argv.includes('--client')) {
      out('Client Version: ' + K.K8S_VERSION + '\nKustomize Version: v5.7.1\n');
      return 0;
    }
    // kubeconfig: на узлах без /root/.kube/config kubectl идёт на localhost:8080
    const kc = (ctx.env && ctx.env.KUBECONFIG) || '/root/.kube/config';
    const kcText = fs ? fs.read(norm(kc)) : '';
    if (!kcText && !['completion', 'options'].includes(cmd)) {
      const t = new Date(c.time);
      const stamp = 'E' + String(t.getUTCMonth() + 1).padStart(2, '0') + String(t.getUTCDate()).padStart(2, '0') + ' ' + t.toISOString().slice(11, 23) + '000    ' + (2000 + (c.seq % 900));
      if (cmd !== 'config') {
        for (let i = 0; i < 5; i++) err(stamp + ' memcache.go:265] "Unhandled Error" err="couldn\'t get current server API group list: Get \\"http://localhost:8080/api?timeout=32s\\": dial tcp 127.0.0.1:8080: connect: connection refused"\n');
        err('The connection to the server localhost:8080 was refused - did you specify the right host or port?\n');
        return 1;
      }
    }

    let A;
    try {
      A = parseArgs(cmd, argv.slice(1));
    } catch (e) {
      if (e instanceof Fail) {
        err(e.message + '\n');
        return e.code;
      }
      throw e;
    }
    const F = A.flags;
    if (F.as || F['as-group']) user = K.Cluster.user(F.as, F['as-group'] ? [].concat(F['as-group']) : []);
    const nsFlag = F.namespace;
    const ns = nsFlag || session.ns || 'default';
    const allNs = !!F['all-namespaces'];
    const dry = cmd === 'diff' ? 'server' : F['dry-run'] === 'client-deprecated' ? 'client' : F['dry-run'] && F['dry-run'] !== 'none' ? F['dry-run'] : null;
    if (F['dry-run'] === 'client-deprecated') err('W' + '1210 ' + new Date(c.time).toISOString().slice(11, 23) + '000   ' + (3000 + (c.seq % 900)) + ' helpers.go:734] --dry-run is deprecated and can be replaced with --dry-run=client.\n');
    if (F['dry-run'] && !['client', 'server', 'none', 'client-deprecated'].includes(F['dry-run'])) {
      err('error: Invalid dry-run value (' + F['dry-run'] + '). Must be "none", "server", or "client".\n');
      return 1;
    }

    /** Проверка RBAC для --as. */
    const authz = (verb, r, nsx, name, sub) => {
      if (!user) return;
      const res = c.can(user, { verb, resource: r.plural, subresource: sub, group: r.group, ns: r.namespaced ? nsx : '', name });
      if (res.allowed) return;
      const what = r.plural + (r.group ? '.' + r.group : '');
      const subj = /^system:serviceaccount:/.test(user.name) ? 'User "' + user.name + '"' : 'User "' + user.name + '"';
      const target = name ? what + ' "' + name + '"' : what;
      const where = r.namespaced ? (nsx ? ' in the namespace "' + nsx + '"' : ' at the cluster scope') : ' at the cluster scope';
      throw new K.ApiError('Forbidden', target + ' is forbidden: ' + subj + ' cannot ' + verb + ' resource "' + r.plural + (sub ? '/' + sub : '') + '" in API group "' + r.group + '"' + where);
    };

    /** Ресурс по имени или ошибка «the server doesn't have a resource type». */
    const res = (name) => {
      const r = K.resource(name);
      if (!r) throw new Fail('error: the server doesn\'t have a resource type "' + name + '"');
      return r;
    };
    /** Аргументы вида pods x y | pod/x | deploy,svc | all → [{r, names[]}] */
    const targets = (pos, { allowAll = true } = {}) => {
      if (!pos.length) return [];
      if (pos[0].includes('/')) {
        const groups = [];
        for (const p of pos) {
          const i = p.indexOf('/');
          if (i < 0) throw new Fail('error: there is no need to specify a resource type as a separate argument when passing arguments in resource/name form (e.g. \'kubectl get resource/<resource_name>\' instead of \'kubectl get resource resource/<resource_name>\'');
          const r = res(p.slice(0, i));
          let g = groups.find((x) => x.r === r);
          if (!g) groups.push((g = { r, names: [] }));
          g.names.push(p.slice(i + 1));
        }
        return groups;
      }
      const types = pos[0].split(',').filter(Boolean);
      const out2 = [];
      for (const t of types) {
        if (t === 'all' && allowAll) {
          for (const k of ['Pod', 'Service', 'DaemonSet', 'Deployment', 'ReplicaSet', 'StatefulSet', 'HorizontalPodAutoscaler', 'CronJob', 'Job']) out2.push({ r: K.byKind.get(k), names: [], all: true });
        } else out2.push({ r: res(t), names: pos.slice(1) });
      }
      return out2;
    };
    const getObj = (r, name, nsx) => {
      authz('get', r, nsx, name);
      const o = c.get(r.kind, r.namespaced ? nsx : '', name);
      if (!o) throw new K.ApiError('NotFound', K.qualified(r) + ' "' + name + '" not found');
      return o;
    };
    const listObj = (r, nsx, sel) => {
      authz('list', r, nsx);
      let selector = null;
      if (sel) {
        selector = U.parseSelectorString(sel);
        if (!selector) throw new Fail('error: unable to parse requirement: found \'' + sel + '\', expected: identifier');
      }
      let items = c.list(r.kind, r.namespaced && !allNs ? nsx : undefined, selector);
      if (F['field-selector']) items = items.filter((o) => fieldMatch(o, F['field-selector']));
      return items;
    };

    /** Файлы из -f: [{name, text}] */
    const kustomizeFiles = (dir) => {
      const p = norm(dir);
      let objs;
      try {
        objs = K.kustomize.build(fs, p);
      } catch (e) {
        if (e instanceof K.kustomize.Error) throw new Fail(e.message);
        throw e;
      }
      return [{ name: dir.replace(/\/$/, ''), text: '', docs: objs }];
    };
    const readFiles = () => {
      if (F.kustomize) {
        if (F.filename) throw new Fail('error: only one of -f or -k can be specified');
        return kustomizeFiles(F.kustomize);
      }
      const list = [].concat(F.filename || []);
      if (!list.length) throw new Fail('error: must specify one of -f and -k');
      const files = [];
      for (const f of list) {
        if (f === '-') {
          files.push({ name: 'STDIN', text: ctx.stdin || '' });
          continue;
        }
        if (/^https?:\/\//.test(f)) throw new Fail('error: unable to read URL "' + f + RU('", server reported 404 Not Found, status code=404\n(в эмуляторе нет доступа в интернет — сохраните манифест в файл)'));
        const p = norm(f);
        if (fs.isDir(p)) {
          for (const n of fs.list(p).sort()) if (/\.(ya?ml|json)$/.test(n)) files.push({ name: f.replace(/\/$/, '') + '/' + n, text: fs.read(p + '/' + n) });
          continue;
        }
        const t = fs.read(p);
        if (t === null || t === undefined) throw new Fail('error: the path "' + f + '" does not exist');
        files.push({ name: f, text: t });
      }
      return files;
    };
    const docsOf = (file) => {
      if (file.docs) return JSON.parse(JSON.stringify(file.docs));
      let docs;
      try {
        const t = file.text.trim();
        docs = t.startsWith('{') ? [JSON.parse(t)] : DV.yaml.parseAll(file.text);
      } catch (e) {
        throw new Fail('error: error parsing ' + file.name + ': error converting YAML to JSON: ' + e.message);
      }
      const outDocs = [];
      for (const d of docs) {
        if (d && d.kind === 'List' && Array.isArray(d.items)) outDocs.push(...d.items);
        else if (d !== null && d !== undefined) outDocs.push(d);
      }
      for (const d of outDocs) {
        if (typeof d !== 'object' || Array.isArray(d)) throw new Fail('error: error validating "' + file.name + '": error validating data: invalid object to validate; if you choose to ignore these errors, turn validation off with --validate=false');
        if (!d.apiVersion || !d.kind) {
          const miss = [!d.apiVersion && 'apiVersion not set', !d.kind && 'kind not set'].filter(Boolean).join(', ');
          throw new Fail('error: error validating "' + file.name + '": error validating data: [' + miss + ']; if you choose to ignore these errors, turn validation off with --validate=false');
        }
      }
      return outDocs;
    };
    const nsOfDoc = (d) => {
      const r = K.byKind.get(d.kind);
      if (!r || !r.namespaced) return '';
      if (nsFlag && d.metadata && d.metadata.namespace && d.metadata.namespace !== nsFlag) throw new Fail('error: the namespace from the provided object "' + d.metadata.namespace + '" does not match the namespace "' + nsFlag + '". You must pass \'--namespace=' + d.metadata.namespace + '\' to perform this operation.');
      return (d.metadata && d.metadata.namespace) || ns;
    };

    /** Вывод объектов по -o. */
    const printObjs = (objs, fmt, opt = {}) => {
      if (fmt === 'yaml' || fmt === 'json') {
        const views = objs.map((o) => (opt.raw ? o : K.publicView(o)));
        const data = opt.single && views.length === 1 ? views[0] : { apiVersion: 'v1', items: views, kind: 'List', metadata: { resourceVersion: '' } };
        out(fmt === 'yaml' ? DV.yaml.stringify(data) : JSON.stringify(U.sortKeys(data), null, 4) + '\n');
        return;
      }
      if (fmt === 'name') {
        for (const o of objs) out(refOf(o) + '\n');
        return;
      }
      if (/^jsonpath(-as-json)?=/.test(fmt) || /^go-template=/.test(fmt)) {
        if (/^go-template/.test(fmt)) throw new Fail(RU('error: в эмуляторе go-template не поддерживается — используйте -o jsonpath'));
        let tpl = fmt.slice(fmt.indexOf('=') + 1);
        if (/^'.*'$/.test(tpl) || /^".*"$/.test(tpl)) tpl = tpl.slice(1, -1);
        const views = objs.map((o) => K.publicView(o));
        const data = opt.single && views.length === 1 ? views[0] : { apiVersion: 'v1', items: views, kind: 'List', metadata: { resourceVersion: '' } };
        try {
          out(P.jsonpath(tpl, data));
        } catch (e) {
          throw new Fail('error: ' + e.message);
        }
        return;
      }
      if (/^custom-columns=/.test(fmt)) {
        const spec = fmt.slice(15).split(',').map((x) => {
          const i = x.indexOf(':');
          if (i < 0) throw new Fail('error: unexpected custom-columns spec: ' + x + ', expected <header>:<json-path-expr>');
          return [x.slice(0, i), x.slice(i + 1)];
        });
        const rows = objs.map((o) => spec.map(([, p]) => P.jpValue(p, K.publicView(o))));
        out(U.table(F['no-headers'] ? null : spec.map(([h]) => h), rows) + '\n');
        return;
      }
      throw new Fail('error: unable to match a printer suitable for the output format "' + fmt + '", allowed formats are: custom-columns,custom-columns-file,go-template,go-template-file,json,jsonpath,jsonpath-as-json,jsonpath-file,name,template,templatefile,wide,yaml');
    };
    /** Итог действия: «deployment.apps/web created» или объект в нужном формате. */
    const report = (o, verb) => {
      const fmt = F.output;
      if (fmt && fmt !== 'wide') printObjs([o], fmt, { single: true });
      else out(refOf(o) + ' ' + verb + (dry ? ' (' + dry + ' dry run)' : '') + '\n');
    };
    const warn = (ws) => {
      for (const w of ws || []) err('Warning: ' + w + '\n');
    };

    /** Создание объекта (генераторы create/run/expose). */
    const createObj = (o) => {
      const r = K.byKind.get(o.kind);
      if (r.namespaced) o.metadata.namespace = o.metadata.namespace || ns;
      if (dry === 'client') {
        const view = clone(o);
        if (!nsFlag && view.metadata) delete view.metadata.namespace;
        if (F.output) printObjs([view], F.output, { single: true, raw: true });
        else out(refOf(o) + ' created (dry run)\n');
        return o;
      }
      apiCheck();
      authz('create', r, o.metadata.namespace);
      if (F['save-config']) o.metadata.annotations = Object.assign({}, o.metadata.annotations, { 'kubectl.kubernetes.io/last-applied-configuration': JSON.stringify(o) + '\n' });
      const res2 = c.create(o, { namespace: ns, dryRun: dry === 'server' });
      warn(res2.warnings);
      report(res2.obj, 'created');
      return res2.obj;
    };

    /* ============================== команды ============================== */
    const commands = {
      /* ------------------------------ get ------------------------------ */
      get() {
        if (F.raw) {
          apiCheck();
          if (/^\/(healthz|readyz|livez)(\?.*)?$/.test(F.raw)) out('ok');
          else if (F.raw === '/version') out(JSON.stringify({ major: '1', minor: '37', gitVersion: K.K8S_VERSION, platform: 'linux/amd64' }, null, 2));
          else fail('Error from server (NotFound): the server could not find the requested resource');
          return 0;
        }
        let fileGroups = null;
        if (F.filename || F.kustomize) {
          fileGroups = [];
          for (const f of readFiles()) for (const d of docsOf(f)) {
            const r = K.byKind.get(d.kind);
            if (!r) fail('error: resource mapping not found for name: "' + (d.metadata || {}).name + '" namespace: "" from "' + f.name + '": no matches for kind "' + d.kind + '" in version "' + d.apiVersion + '"\nensure CRDs are installed first');
            fileGroups.push({ r, names: [d.metadata.name], ns: r.namespaced ? nsOfDoc(d) : undefined });
          }
        }
        if (!A.pos.length && !fileGroups) fail('You must specify the type of resource to get. Use "kubectl api-resources" for a complete list of supported resources.\n\nerror: Required resource not specified.\nUse "kubectl explain <resource>" for a detailed description of that resource (e.g. kubectl explain pods).\nSee \'kubectl get -h\' for help and examples');
        const groups = fileGroups || targets(A.pos);
        apiCheck();
        const fmt = F.output;
        const wide = fmt === 'wide';
        const multi = fileGroups ? new Set(groups.map((g) => g.r.kind)).size > 1 : groups.length > 1 || A.pos[0].includes('/') || groups.some((g) => g.all);
        const collected = [];
        const notFoundErrs = [];
        const sections = [];
        for (const g of groups) {
          let items;
          if (g.names.length) {
            items = [];
            for (const n of g.names) {
              try {
                items.push(getObj(g.r, n, g.ns || ns));
              } catch (e) {
                if (e instanceof K.ApiError && e.reason === 'NotFound') {
                  if (!F['ignore-not-found']) notFoundErrs.push(errorText(e));
                } else throw e;
              }
            }
          } else {
            items = listObj(g.r, ns, F.selector);
            if (g.r.kind === 'Event') items = items.slice().sort((a, b) => (a._last || 0) - (b._last || 0) || (a._n || 0) - (b._n || 0));
          }
          if (F['sort-by']) items = sortItems(items, F['sort-by']);
          collected.push(...items);
          if (items.length) sections.push({ g, items });
        }
        if (fmt && !wide) {
          if (!collected.length && !notFoundErrs.length && !(fmt === 'yaml' || fmt === 'json')) {
            /* пусто */
          } else if (collected.length || (fmt === 'yaml' || fmt === 'json')) printObjs(collected, fmt, { single: groups.length === 1 && groups[0].names.length === 1 && !groups[0].all });
        } else {
          const blocks = sections.map(({ g, items }) => P.table(c, g.r.kind, items, { wide, allNs: allNs, showKind: multi, showLabels: F['show-labels'], labelCols: (F['label-columns'] || []).flatMap((x) => x.split(',')), noHeaders: F['no-headers'] }));
          if (blocks.length) out(blocks.join('\n\n') + '\n');
        }
        if (!collected.length && !notFoundErrs.length && !(fmt === 'yaml' || fmt === 'json' || (fmt || '').startsWith('jsonpath'))) {
          const anyNs = groups.some((g) => g.r.namespaced);
          err(allNs || !anyNs ? 'No resources found\n' : 'No resources found in ' + ns + ' namespace.\n');
        }
        for (const e of notFoundErrs) err(e + '\n');
        if (F.watch) watch(groups, wide);
        return notFoundErrs.length ? 1 : 0;
      },

      /* ------------------------------ describe ------------------------------ */
      describe() {
        if (!A.pos.length) fail('You must specify the type of resource to describe. Use "kubectl api-resources" for a complete list of supported resources.');
        const groups = targets(A.pos, { allowAll: false });
        apiCheck();
        const docs = [];
        let code = 0;
        for (const g of groups) {
          let items;
          if (g.names.length) {
            items = [];
            for (const n of g.names) {
              authz('get', g.r, ns, n);
              let o = c.get(g.r.kind, g.r.namespaced ? ns : '', n);
              if (!o && !A.pos[0].includes('/')) {
                // describe ищет по префиксу имени, как kubectl
                const pre = c.list(g.r.kind, g.r.namespaced ? ns : undefined).filter((x) => x.metadata.name.startsWith(n));
                if (pre.length) {
                  items.push(...pre);
                  continue;
                }
              }
              if (!o) {
                err('Error from server (NotFound): ' + K.qualified(g.r) + ' "' + n + '" not found\n');
                code = 1;
                continue;
              }
              items.push(o);
            }
          } else items = listObj(g.r, ns, F.selector);
          for (const o of items) docs.push(P.describe(c, o));
          if (!items.length && !g.names.length) err(g.r.namespaced && !allNs ? 'No resources found in ' + ns + ' namespace.\n' : 'No resources found\n');
        }
        if (docs.length) out(docs.join('\n\n\n') + '\n');
        return code;
      },

      /* ------------------------------ create ------------------------------ */
      create() {
        if (F.filename) return fromFiles('create');
        const sub = A.pos[0];
        const name = A.pos[1];
        const need = (what) => {
          if (!name) fail('error: exactly one NAME is required, got 0\nSee \'kubectl create ' + (what || sub) + ' -h\' for help and examples');
        };
        const meta = (extra) => Object.assign({ name }, extra || {});
        switch (sub) {
          case 'namespace':
          case 'ns':
            need('namespace');
            createObj({ apiVersion: 'v1', kind: 'Namespace', metadata: meta(), spec: {}, status: {} });
            return 0;
          case 'deployment':
          case 'deploy': {
            need('deployment');
            const imgs = [].concat(F.image || []);
            if (!imgs.length) fail('error: required flag(s) "image" not set');
            const lbl = { app: name };
            const cs = imgs.map((img) => {
              const cn = img.split('/').pop().split(':')[0].split('@')[0];
              const ctr = { image: img, name: cn, resources: {} };
              if (F.port) ctr.ports = [{ containerPort: Number(F.port) }];
              return ctr;
            });
            if (A.dash && A.dash.length) cs[0].command = A.dash;
            const d = { apiVersion: 'apps/v1', kind: 'Deployment', metadata: meta({ labels: lbl }), spec: { replicas: F.replicas !== undefined ? Number(F.replicas) : 1, selector: { matchLabels: lbl }, strategy: {}, template: { metadata: { labels: lbl }, spec: { containers: cs } } }, status: {} };
            createObj(d);
            return 0;
          }
          case 'configmap':
          case 'cm': {
            need('configmap');
            const data = {};
            for (const l of F['from-literal'] || []) {
              const i = l.indexOf('=');
              if (i <= 0) fail('error: invalid literal source ' + l + ', expected key=value');
              data[l.slice(0, i)] = l.slice(i + 1);
            }
            for (const f of F['from-file'] || []) Object.assign(data, fromFile(f));
            if (F['from-env-file']) Object.assign(data, envFile(F['from-env-file']));
            createObj({ apiVersion: 'v1', kind: 'ConfigMap', metadata: meta(), data: Object.keys(data).length ? data : undefined });
            return 0;
          }
          case 'secret': {
            const kind = A.pos[1];
            const nm = A.pos[2];
            if (!['generic', 'tls', 'docker-registry'].includes(kind)) fail('error: Unknown subcommand "' + (kind || '') + '" for "kubectl create secret"\nRun \'kubectl create secret --help\' for usage.');
            if (!nm) fail('error: exactly one NAME is required, got 0');
            const data = {};
            let type = 'Opaque';
            if (kind === 'generic') {
              for (const l of F['from-literal'] || []) {
                const i = l.indexOf('=');
                if (i <= 0) fail('error: invalid literal source ' + l + ', expected key=value');
                data[l.slice(0, i)] = U.b64enc(l.slice(i + 1));
              }
              for (const f of F['from-file'] || []) for (const [k, v] of Object.entries(fromFile(f))) data[k] = U.b64enc(v);
              if (F['from-env-file']) for (const [k, v] of Object.entries(envFile(F['from-env-file']))) data[k] = U.b64enc(v);
              if (F.type) type = F.type;
            } else if (kind === 'tls') {
              if (!F.cert || !F.key) fail('error: required flag(s) "cert", "key" not set');
              const cert = fs.read(norm(F.cert));
              const key = fs.read(norm(F.key));
              if (cert === null || cert === undefined) fail('error: open ' + F.cert + ': no such file or directory');
              if (key === null || key === undefined) fail('error: open ' + F.key + ': no such file or directory');
              data['tls.crt'] = U.b64enc(cert);
              data['tls.key'] = U.b64enc(key);
              type = 'kubernetes.io/tls';
            } else {
              const srv = F['docker-server'] || 'https://index.docker.io/v1/';
              const auth = { auths: { [srv]: { username: F['docker-username'], password: F['docker-password'], email: F['docker-email'], auth: U.b64enc((F['docker-username'] || '') + ':' + (F['docker-password'] || '')) } } };
              data['.dockerconfigjson'] = U.b64enc(JSON.stringify(auth));
              type = 'kubernetes.io/dockerconfigjson';
            }
            createObj({ apiVersion: 'v1', kind: 'Secret', metadata: { name: nm }, data: Object.keys(data).length ? data : undefined, type });
            return 0;
          }
          case 'serviceaccount':
          case 'sa':
            need('serviceaccount');
            createObj({ apiVersion: 'v1', kind: 'ServiceAccount', metadata: meta() });
            return 0;
          case 'service':
          case 'svc': {
            const type = A.pos[1];
            const nm = A.pos[2];
            const map = { clusterip: 'ClusterIP', nodeport: 'NodePort', loadbalancer: 'LoadBalancer', externalname: 'ExternalName' };
            if (!map[type]) fail('error: Unknown subcommand "' + (type || '') + '" for "kubectl create service"');
            if (!nm) fail('error: exactly one NAME is required, got 0');
            const ports = (F.tcp || []).map((t) => {
              const [p, tp] = t.split(':');
              const o = { name: p + '-' + (tp || p), port: Number(p), protocol: 'TCP', targetPort: Number(tp || p) };
              if (F['node-port'] && map[type] === 'NodePort') o.nodePort = Number(F['node-port']);
              return o;
            });
            if (map[type] !== 'ExternalName' && !ports.length && !(map[type] === 'ClusterIP' && F['cluster-ip'] === 'None')) fail('error: at least one tcp port specifier must be provided');
            const s = { apiVersion: 'v1', kind: 'Service', metadata: { labels: { app: nm }, name: nm }, spec: { ports: ports.length ? ports : undefined, selector: { app: nm }, type: map[type] }, status: { loadBalancer: {} } };
            if (map[type] === 'ExternalName') {
              s.spec = { externalName: F['external-name'] || F.externalname, type: 'ExternalName' };
            }
            if (F['cluster-ip']) s.spec.clusterIP = F['cluster-ip'];
            createObj(s);
            return 0;
          }
          case 'job': {
            need('job');
            if (F.from) {
              const m = /^(cronjob|cronjobs|cj|cronjob\.batch)\/(.+)$/.exec(F.from);
              if (!m) fail('error: from must be an existing cronjob');
              apiCheck();
              const cj = getObj(K.byKind.get('CronJob'), m[2], ns);
              if (dry === 'client') {
                const j = { apiVersion: 'batch/v1', kind: 'Job', metadata: { annotations: { 'cronjob.kubernetes.io/instantiate': 'manual' }, name, ownerReferences: [{ apiVersion: 'batch/v1', blockOwnerDeletion: true, controller: true, kind: 'CronJob', name: cj.metadata.name, uid: cj.metadata.uid }] }, spec: clone(cj.spec.jobTemplate.spec), status: {} };
                if (F.output) printObjs([j], F.output, { single: true, raw: true });
                else out('job.batch/' + name + ' created (dry run)\n');
                return 0;
              }
              authz('create', K.byKind.get('Job'), ns);
              const j = c.createJobFrom(cj, name, true);
              report(j, 'created');
              return 0;
            }
            if (!F.image) fail('error: required flag(s) "image" not set');
            const ctr = { image: F.image, name, resources: {} };
            if (A.dash && A.dash.length) ctr.command = A.dash;
            createObj({ apiVersion: 'batch/v1', kind: 'Job', metadata: meta(), spec: { template: { metadata: {}, spec: { containers: [ctr], restartPolicy: 'Never' } } }, status: {} });
            return 0;
          }
          case 'cronjob':
          case 'cj': {
            need('cronjob');
            if (!F.image) fail('error: required flag(s) "image" not set');
            if (!F.schedule) fail('error: required flag(s) "schedule" not set');
            const ctr = { image: F.image, name, resources: {} };
            if (A.dash && A.dash.length) ctr.command = A.dash;
            createObj({ apiVersion: 'batch/v1', kind: 'CronJob', metadata: meta(), spec: { jobTemplate: { metadata: { name }, spec: { template: { metadata: {}, spec: { containers: [ctr], restartPolicy: F.restart || 'OnFailure' } } } }, schedule: F.schedule }, status: {} });
            return 0;
          }
          case 'role':
          case 'clusterrole': {
            need(sub);
            const verbs = (F.verb || []).flatMap((x) => x.split(','));
            const ress = (F.resource || []).flatMap((x) => x.split(','));
            if (!verbs.length) fail('error: at least one verb must be specified');
            if (!ress.length && sub === 'role') fail('error: at least one resource must be specified');
            const allVerbs = ['*', 'get', 'list', 'watch', 'create', 'update', 'patch', 'delete', 'deletecollection', 'use', 'bind', 'escalate', 'impersonate', 'approve', 'sign'];
            for (const v of verbs) if (!allVerbs.includes(v)) fail('error: invalid verb: \'' + v + '\' for \'' + ress[0] + '\'');
            const byGroup = new Map();
            for (const rr of ress) {
              const [base, ...sb] = rr.split('/');
              const r = base === '*' ? { plural: '*', group: '' } : K.resource(base);
              if (!r) fail('error: the server doesn\'t have a resource type "' + base + '"');
              const g = r.group;
              if (!byGroup.has(g)) byGroup.set(g, []);
              byGroup.get(g).push(r.plural + (sb.length ? '/' + sb.join('/') : ''));
            }
            const rn = (F['resource-name'] || []).flatMap((x) => x.split(','));
            const rules = [...byGroup.entries()].map(([g, rs]) => {
              const rule = { apiGroups: [g], resources: rs, verbs };
              if (rn.length) rule.resourceNames = rn;
              return rule;
            });
            createObj({ apiVersion: 'rbac.authorization.k8s.io/v1', kind: sub === 'role' ? 'Role' : 'ClusterRole', metadata: meta(), rules });
            return 0;
          }
          case 'rolebinding':
          case 'clusterrolebinding': {
            need(sub);
            const role = F.role ? { kind: 'Role', name: F.role } : F.clusterrole ? { kind: 'ClusterRole', name: F.clusterrole } : null;
            if (!role) fail(sub === 'rolebinding' ? 'error: exactly one of clusterrole or role must be specified' : 'error: required flag(s) "clusterrole" not set');
            if (sub === 'clusterrolebinding' && F.role) fail('error: unknown flag: --role');
            const subjects = [];
            for (const u of (F.user || []).flatMap((x) => x.split(','))) subjects.push({ apiGroup: 'rbac.authorization.k8s.io', kind: 'User', name: u });
            for (const g of (F.group || []).flatMap((x) => x.split(','))) subjects.push({ apiGroup: 'rbac.authorization.k8s.io', kind: 'Group', name: g });
            for (const s of (F.serviceaccount || []).flatMap((x) => x.split(','))) {
              const [sn, sname] = s.split(':');
              if (!sname) fail('error: serviceaccount must be <namespace>:<name>');
              subjects.push({ kind: 'ServiceAccount', name: sname, namespace: sn });
            }
            createObj({ apiVersion: 'rbac.authorization.k8s.io/v1', kind: sub === 'rolebinding' ? 'RoleBinding' : 'ClusterRoleBinding', metadata: meta(), roleRef: Object.assign({ apiGroup: 'rbac.authorization.k8s.io' }, role), subjects: subjects.length ? subjects : undefined });
            return 0;
          }
          case 'quota':
          case 'resourcequota': {
            need('quota');
            const hard = {};
            for (const kv of String(F.hard || '').split(',').filter(Boolean)) {
              const [k, v] = kv.split('=');
              hard[k] = v;
            }
            createObj({ apiVersion: 'v1', kind: 'ResourceQuota', metadata: meta(), spec: { hard }, status: {} });
            return 0;
          }
          case 'priorityclass':
          case 'pc': {
            need('priorityclass');
            createObj({ apiVersion: 'scheduling.k8s.io/v1', kind: 'PriorityClass', metadata: meta(), value: Number(F.value || 0), globalDefault: !!F['global-default'], description: F.description || '', preemptionPolicy: F['preemption-policy'] || 'PreemptLowerPriority' });
            return 0;
          }
          case 'ingress':
          case 'ing': {
            need('ingress');
            const rules = [];
            const tls = [];
            for (const rl of F.rule || []) {
              const m = /^([^/]*)(\/[^=]*)=([^:]+):([^,]+)(,tls(=(.*))?)?$/.exec(rl);
              if (!m) fail('error: rule ' + rl + ' is invalid and should be in format host/path=svcname:svcport[,tls[=secret]]');
              const host = m[1] || undefined;
              let path = m[2];
              let ptype = 'Exact';
              if (path.endsWith('*')) {
                path = path.slice(0, -1).replace(/\/$/, '') || '/';
                ptype = 'Prefix';
              }
              const port = /^\d+$/.test(m[4]) ? { number: Number(m[4]) } : { name: m[4] };
              let rule = rules.find((x) => x.host === host);
              if (!rule) rules.push((rule = { host, http: { paths: [] } }));
              rule.http.paths.push({ backend: { service: { name: m[3], port } }, path, pathType: ptype });
              if (m[5]) tls.push({ hosts: host ? [host] : undefined, secretName: m[7] || undefined });
            }
            const spec = { ingressClassName: F.class, rules: rules.length ? rules : undefined, tls: tls.length ? tls : undefined };
            if (F['default-backend']) {
              const [sn, sp] = F['default-backend'].split(':');
              spec.defaultBackend = { service: { name: sn, port: /^\d+$/.test(sp) ? { number: Number(sp) } : { name: sp } } };
            }
            createObj({ apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: meta(), spec, status: { loadBalancer: {} } });
            return 0;
          }
          case 'poddisruptionbudget':
          case 'pdb': {
            need('poddisruptionbudget');
            const sel = U.parseSelectorString(F.selector || '');
            const spec = { selector: sel };
            if (F['min-available'] !== undefined) spec.minAvailable = /%$/.test(F['min-available']) ? F['min-available'] : Number(F['min-available']);
            if (F['max-unavailable'] !== undefined) spec.maxUnavailable = /%$/.test(F['max-unavailable']) ? F['max-unavailable'] : Number(F['max-unavailable']);
            createObj({ apiVersion: 'policy/v1', kind: 'PodDisruptionBudget', metadata: meta(), spec, status: { currentHealthy: 0, desiredHealthy: 0, disruptionsAllowed: 0, expectedPods: 0 } });
            return 0;
          }
          case 'token': {
            need('token');
            apiCheck();
            getObj(K.byKind.get('ServiceAccount'), name, ns);
            const head = U.b64enc(JSON.stringify({ alg: 'RS256', kid: 'emu' })).replace(/=+$/, '');
            const body = U.b64enc(JSON.stringify({ aud: ['https://kubernetes.default.svc.cluster.local'], exp: Math.floor(c.time / 1000) + 3600, iss: 'https://kubernetes.default.svc.cluster.local', sub: 'system:serviceaccount:' + ns + ':' + name })).replace(/=+$/, '');
            out(head + '.' + body + '.' + U.hashStr(name + c.time).toString(36) + 'sig\n');
            return 0;
          }
          default:
            if (!sub) fail('error: must specify one of -f and -k');
            fail('error: Unexpected args: [' + A.pos.join(' ') + ']\nSee \'kubectl create -h\' for help and examples');
        }
        return 0;
      },

      /* ------------------------------ run ------------------------------ */
      run() {
        const name = A.pos[0];
        if (!name) fail('error: NAME is required for run\nSee \'kubectl run -h\' for help and examples');
        if (!F.image) fail('error: required flag(s) "image" not set');
        if (!U.DNS1123_SUB.test(name)) fail('error: invalid pod name "' + name + '": a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters, \'-\' or \'.\'');
        const labels = {};
        if (F.labels) for (const kv of F.labels.split(',')) {
          const [k, v] = kv.split('=');
          labels[k] = v || '';
        }
        else labels.run = name;
        const ctr = { image: F.image, name, resources: {} };
        if (F.port) ctr.ports = [{ containerPort: Number(F.port) }];
        if (F.env) ctr.env = F.env.map((e) => {
          const i = e.indexOf('=');
          return { name: e.slice(0, i), value: e.slice(i + 1) };
        });
        if (A.dash && A.dash.length) {
          if (F.command) ctr.command = A.dash;
          else ctr.args = A.dash;
        }
        if (F['image-pull-policy']) ctr.imagePullPolicy = F['image-pull-policy'];
        if (F.stdin) {
          ctr.stdin = true;
          ctr.stdinOnce = true;
          if (F.tty) ctr.tty = true;
        }
        const restart = F.restart || (F.rm ? 'Never' : 'Always');
        if (!['Always', 'OnFailure', 'Never'].includes(restart)) fail('error: invalid restart policy: ' + restart);
        const pod = { apiVersion: 'v1', kind: 'Pod', metadata: { labels, name }, spec: { containers: [ctr], dnsPolicy: 'ClusterFirst', restartPolicy: restart }, status: {} };
        if (F.overrides) {
          try {
            const ov = JSON.parse(F.overrides);
            Object.assign(pod, merge3(pod, null, ov));
          } catch (e) {
            fail('error: Invalid JSON Patch');
          }
        }
        if (F.rm && !F.stdin && !F.attach) fail('error: --rm should only be used for attached containers');
        if (dry) {
          createObj(pod);
          return 0;
        }
        apiCheck();
        authz('create', K.byKind.get('Pod'), ns);
        const created = c.create(pod, { namespace: ns });
        warn(created.warnings);
        if (F.expose) {
          if (!F.port) fail('error: --port must be set when exposing a service');
          const svc = { apiVersion: 'v1', kind: 'Service', metadata: { name, namespace: ns }, spec: { ports: [{ port: Number(F.port), protocol: 'TCP', targetPort: Number(F.port) }], selector: labels } };
          c.create(svc, { namespace: ns });
          out('service/' + name + ' created\n');
        }
        if (F.stdin) {
          // ждём запуска и уходим в интерактивный режим
          // команда не оболочка (wget, curl, nslookup…) — kubectl run -i дожидается её конца и печатает вывод
          const cmdv = (ctr.command || []).concat(ctr.args || []);
          const oneShot = cmdv.length > 0 && !(cmdv.length === 1 && /(^|\/)(sh|bash|ash)$/.test(cmdv[0]));
          const p = waitFor(() => {
            const x = c.get('Pod', ns, name);
            if (!x) return null;
            if (oneShot && x.status.phase === 'Running') return null;
            return x.status.phase === 'Running' || x.status.phase === 'Succeeded' || x.status.phase === 'Failed' ? x : null;
          }, 120);
          if (!p) {
            out('pod/' + name + ' created\n');
            err('error: timed out waiting for the condition\n');
            return 1;
          }
          if (p.status.phase !== 'Running') {
            const cs = c.sim[p.metadata.uid].cs[name];
            out(c.logsOf(p, ctr, cs));
            if (F.rm) {
              c.remove('Pod', ns, name, { grace: 0 });
              out('pod "' + name + '" deleted from ' + ns + ' namespace\n');
            }
            if (p.status.phase === 'Failed') {
              err('pod ' + ns + '/' + name + ' terminated (Error)\n');
              return 1;
            }
            return 0;
          }
          ctx.interactive({ type: 'exec', ns, pod: name, container: name, rm: !!F.rm, tty: !!F.tty, note: F.tty ? 'If you don\'t see a command prompt, try pressing enter.' : '' });
          return 0;
        }
        report(created.obj, 'created');
        return 0;
      },

      /* ------------------------------ expose ------------------------------ */
      expose() {
        const g = targets(A.pos, { allowAll: false })[0];
        if (!g || !g.names.length) fail('error: You must provide one or more resources by argument or filename.');
        apiCheck();
        const o = getObj(g.r, g.names[0], ns);
        let selector;
        let port = F.port;
        if (o.kind === 'Pod') {
          selector = o.metadata.labels;
          if (!port) port = (((o.spec.containers[0] || {}).ports || [])[0] || {}).containerPort;
        } else if (['Deployment', 'ReplicaSet', 'StatefulSet', 'DaemonSet'].includes(o.kind)) {
          selector = o.spec.selector.matchLabels;
          if ((o.spec.selector.matchExpressions || []).length) fail('error: cannot expose a ' + o.kind + ' with matchExpressions');
          if (!port) port = (((o.spec.template.spec.containers[0] || {}).ports || [])[0] || {}).containerPort;
        } else if (o.kind === 'Service') {
          selector = o.spec.selector;
          if (!port) port = ((o.spec.ports || [])[0] || {}).port;
        } else fail('error: cannot expose a ' + o.kind + '.' + (K.byKind.get(o.kind).group || 'v1'));
        if (!selector || !Object.keys(selector).length) fail('error: couldn\'t retrieve selectors via --selector flag or introspection: the pod has no labels and cannot be exposed\nSee \'kubectl expose -h\' for help and examples');
        if (!port) fail('error: couldn\'t find port via --port flag or introspection\nSee \'kubectl expose -h\' for help and examples');
        if (F.selector) selector = Object.fromEntries(F.selector.split(',').map((kv) => kv.split('=')));
        const tp = F['target-port'] ? (/^\d+$/.test(F['target-port']) ? Number(F['target-port']) : F['target-port']) : Number(port);
        const svc = { apiVersion: 'v1', kind: 'Service', metadata: { labels: o.metadata.labels ? clone(o.metadata.labels) : undefined, name: F.name || o.metadata.name }, spec: { ports: [{ port: Number(port), protocol: F.protocol || 'TCP', targetPort: tp }], selector: clone(selector) }, status: { loadBalancer: {} } };
        if (F.type) {
          const t = { clusterip: 'ClusterIP', nodeport: 'NodePort', loadbalancer: 'LoadBalancer', externalname: 'ExternalName' }[F.type.toLowerCase()];
          if (!t) fail('error: invalid type: ' + F.type);
          svc.spec.type = t;
        }
        if (F['cluster-ip']) svc.spec.clusterIP = F['cluster-ip'];
        if (F['node-port']) svc.spec.ports[0].nodePort = Number(F['node-port']);
        if (o.kind === 'Pod' && !F.labels) delete svc.metadata.labels;
        createObj(svc);
        return 0;
      },

      /* ------------------------------ apply ------------------------------ */
      apply() {
        if (A.pos[0] === 'edit-last-applied' || A.pos[0] === 'view-last-applied') {
          const g = targets(A.pos.slice(1))[0];
          apiCheck();
          const o = getObj(g.r, g.names[0], ns);
          const la = (o.metadata.annotations || {})['kubectl.kubernetes.io/last-applied-configuration'];
          if (!la) fail('error: no last-applied-configuration annotation found on resource: ' + o.metadata.name);
          out(F.output === 'json' ? JSON.stringify(JSON.parse(la), null, 2) + '\n' : DV.yaml.stringify(JSON.parse(la)));
          return 0;
        }
        return fromFiles('apply');
      },
      replace() {
        return fromFiles('replace');
      },
      diff() {
        return fromFiles('diff');
      },
      kustomize() {
        const objs = kustomizeFiles(A.pos[0] || '.')[0].docs;
        out(K.kustomize.render(objs));
        return 0;
      },

      /* ------------------------------ delete ------------------------------ */
      delete() {
        const opts = { grace: F['grace-period'] !== undefined ? Number(F['grace-period']) : undefined, force: !!F.force, cascade: F.cascade };
        if (F.force && opts.grace === undefined) opts.grace = 0;
        if (F.force && opts.grace === 0) err('Warning: Immediate deletion does not wait for confirmation that the running resource has been terminated. The resource may continue to run on the cluster indefinitely.\n');
        if (opts.force && opts.grace > 0) fail('error: --force and --grace-period greater than 0 cannot be specified together');
        let objs = [];
        let code = 0;
        if (F.filename || F.kustomize) {
          const files = readFiles();
          apiCheck();
          for (const f of files) for (const d of docsOf(f)) {
            const r = K.byKind.get(d.kind);
            if (!r) {
              err('error: resource mapping not found for name: "' + (d.metadata || {}).name + '" namespace: "" from "' + f.name + '": no matches for kind "' + d.kind + '" in version "' + d.apiVersion + '"\nensure CRDs are installed first\n');
              code = 1;
              continue;
            }
            const o = c.get(r.kind, nsOfDoc(d), d.metadata.name);
            if (!o) {
              if (!F['ignore-not-found']) {
                err('Error from server (NotFound): error when deleting "' + f.name + '": ' + K.qualified(r) + ' "' + d.metadata.name + '" not found\n');
                code = 1;
              }
              continue;
            }
            objs.push(o);
          }
        } else {
          if (!A.pos.length) fail('error: You must provide one or more resources by argument or filename.\nExample resource specifications include:\n   \'-f rsrc.yaml\'\n   \'--filename=rsrc.json\'\n   \'<resource> <name>\'\n   \'<resource>\'');
          const groups = targets(A.pos);
          apiCheck();
          for (const g of groups) {
            if (g.names.length) {
              for (const n of g.names) {
                authz('delete', g.r, ns, n);
                const o = c.get(g.r.kind, g.r.namespaced ? ns : '', n);
                if (!o) {
                  if (!F['ignore-not-found']) {
                    err('Error from server (NotFound): ' + K.qualified(g.r) + ' "' + n + '" not found\n');
                    code = 1;
                  }
                } else objs.push(o);
              }
            } else if (F.all || F.selector || F['field-selector']) {
              objs.push(...listObj(g.r, ns, F.selector).filter((o) => !(g.all && o.kind === 'Pod' && o.metadata.ownerReferences && false)));
            } else fail('error: resource(s) were provided, but no name was specified');
          }
          if (!objs.length && code === 0 && (F.all || F.selector)) {
            err('No resources found\n');
            return 0;
          }
        }
        for (const o of objs) {
          authz('delete', K.byKind.get(o.kind), o.metadata.namespace, o.metadata.name);
          if (dry) {
            out(K.byKind.get(o.kind).singular + (K.byKind.get(o.kind).group ? '.' + K.byKind.get(o.kind).group : '') + ' "' + o.metadata.name + '" deleted (' + dry + ' dry run)\n');
            continue;
          }
          c.remove(o.kind, o.metadata.namespace, o.metadata.name, opts);
          const r = K.byKind.get(o.kind);
          out((r.singular + (r.group ? '.' + r.group : '')) + ' "' + o.metadata.name + '" ' + (F.force && opts.grace === 0 ? 'force deleted' : 'deleted') + nsSuffix(o) + '\n');
        }
        // kubectl ждёт, пока объекты исчезнут (--wait=true по умолчанию)
        if (!dry && F.wait !== false && objs.length) {
          waitFor(() => objs.every((o) => !c.get(o.kind, o.metadata.namespace, o.metadata.name)), 120);
        }
        return code;
      },

      /* ------------------------------ edit ------------------------------ */
      edit() {
        const g = targets(A.pos, { allowAll: false })[0];
        if (!g || !g.names.length) fail('error: You must provide one or more resources by argument or filename.');
        apiCheck();
        const o = getObj(g.r, g.names[0], ns);
        authz('update', g.r, ns, o.metadata.name);
        const header = '# Please edit the object below. Lines beginning with a \'#\' will be ignored,\n# and an empty file will abort the edit. If an error occurs while saving this file will be\n# reopened with the relevant failures.\n#\n';
        const original = DV.yaml.stringify(K.publicView(o));
        const tmp = '/tmp/kubectl-edit-' + (U.hashStr(o.metadata.uid + c.time) % 9000000000 + 1000000000) + '.yaml';
        let firstErr = null;
        const save = (text) => {
          const body = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
          if (!body.trim()) return { done: 'Edit cancelled, no changes made.\n', isErr: true };
          let obj;
          try {
            obj = DV.yaml.parse(body);
          } catch (e) {
            firstErr = firstErr || e.message;
            return { reopen: header + '# The edited file had a syntax error: error converting YAML to JSON: ' + e.message + '\n#\n' + body };
          }
          if (JSON.stringify(U.sortKeys(obj)) === JSON.stringify(U.sortKeys(DV.yaml.parse(original)))) {
            if (firstErr) {
              fs.write(tmp, body);
              return { done: 'A copy of your changes has been stored to "' + tmp + '"\nerror: Edit cancelled, no valid changes were saved.\n', isErr: true };
            }
            return { done: 'Edit cancelled, no changes made.\n' };
          }
          try {
            if (!c.apiUp()) throw c.apiDown();
            const r2 = c.update(obj, { namespace: ns, checkRv: true });
            let msg = '';
            for (const w of r2.warnings || []) msg += 'Warning: ' + w + '\n';
            return { done: msg + refOf(r2.obj) + ' ' + (r2.changed ? 'edited' : 'skipped') + '\n' };
          } catch (e) {
            if (!(e instanceof K.ApiError)) throw e;
            firstErr = firstErr || e.message;
            fs.write(tmp, body);
            const lines = e.message.replace(/^The \S+ "([^"]+)" is invalid: /, '').replace(/^\[|\]$/g, '').split(/, (?=spec|metadata|data|rules|subjects|roleRef)/);
            return {
              reopen: header + '# ' + g.r.plural + ' "' + o.metadata.name + '" was not valid:\n' + lines.map((l) => '# * ' + l).join('\n') + '\n#\n' + body,
              lastErr: 'error: ' + g.r.plural + ' "' + o.metadata.name + '" is invalid\nA copy of your changes has been stored to "' + tmp + '"\nerror: Edit cancelled, no valid changes were saved.\n',
            };
          }
        };
        ctx.interactive({ type: 'edit', path: tmp, text: header + original, save, original: header + original });
        return 0;
      },

      /* ------------------------------ patch ------------------------------ */
      patch() {
        const g = targets(A.pos, { allowAll: false })[0];
        if (!g || !g.names.length) fail('error: You must provide one or more resources by argument or filename.');
        if (!F.patch) fail('error: must specify --patch or --patch-file containing the contents of the patch');
        apiCheck();
        const o = getObj(g.r, g.names[0], ns);
        authz('patch', g.r, ns, o.metadata.name);
        let p;
        let text = String(F.patch);
        if (/^'.*'$/.test(text)) text = text.slice(1, -1);
        try {
          p = text.trim().startsWith('{') || text.trim().startsWith('[') ? JSON.parse(text) : DV.yaml.parse(text);
        } catch (e) {
          fail('error: unable to parse "' + text + '": yaml: did not find expected node content');
        }
        let next = clone(o);
        const type = F.type || 'strategic';
        if (type === 'json') {
          if (!Array.isArray(p)) fail('error: unable to parse "' + text + '": json: cannot unmarshal object into Go value of type jsonpatch.Patch');
          for (const op of p) {
            const parts = String(op.path || '').split('/').slice(1).map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~'));
            let cur = next;
            for (let i = 0; i < parts.length - 1; i++) {
              const k = Array.isArray(cur) ? Number(parts[i]) : parts[i];
              if (cur[k] === undefined) fail('Error from server (UnprocessableEntity): doc is missing path: "' + op.path + '": missing value');
              cur = cur[k];
            }
            const last = parts[parts.length - 1];
            if (op.op === 'add') {
              if (Array.isArray(cur)) cur.splice(last === '-' ? cur.length : Number(last), 0, op.value);
              else cur[last] = op.value;
            } else if (op.op === 'replace') {
              if (cur[Array.isArray(cur) ? Number(last) : last] === undefined) fail('Error from server (UnprocessableEntity): replace operation does not apply: doc is missing key: ' + op.path + ': missing value');
              cur[Array.isArray(cur) ? Number(last) : last] = op.value;
            } else if (op.op === 'remove') {
              if (Array.isArray(cur)) cur.splice(Number(last), 1);
              else if (!(last in cur)) fail('Error from server (UnprocessableEntity): remove operation does not apply: doc is missing path: "' + op.path + '": missing value');
              else delete cur[last];
            } else fail('error: unexpected kind: ' + op.op);
          }
        } else {
          next = merge3(o, null, p);
          if (type === 'merge') {
            // JSON merge patch: списки заменяются целиком
            const rep = (a, b) => {
              for (const [k, v] of Object.entries(b)) {
                if (v === null) delete a[k];
                else if (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) rep(a[k], v);
                else a[k] = clone(v);
              }
            };
            next = clone(o);
            rep(next, p);
          }
        }
        const r2 = c.update(next, { namespace: ns, dryRun: dry === 'server' });
        warn(r2.warnings);
        if (F.output) printObjs([r2.obj || next], F.output, { single: true });
        else out(refOf(o) + (r2.changed ? ' patched' : ' patched (no change)') + '\n');
        return 0;
      },

      /* ------------------------------ scale ------------------------------ */
      scale() {
        if (F.replicas === undefined) fail('error: required flag(s) "replicas" not set');
        const n = Number(F.replicas);
        if (!Number.isInteger(n) || n < 0) fail('error: The --replicas=COUNT flag is required, and COUNT must be greater than or equal to 0');
        const groups = F.filename ? [] : targets(A.pos, { allowAll: false });
        apiCheck();
        for (const g of groups) {
          if (!['Deployment', 'ReplicaSet', 'StatefulSet'].includes(g.r.kind)) fail('error: no scaler has been implemented for {"' + g.r.group + '" "' + g.r.kind + '"}');
          for (const nm of g.names) {
            const o = getObj(g.r, nm, ns);
            authz('patch', g.r, ns, nm, 'scale');
            const next = clone(o);
            next.spec.replicas = n;
            c.update(next, { namespace: ns });
            out(refOf(o) + ' scaled\n');
          }
        }
        return 0;
      },

      /* ------------------------------ autoscale ------------------------------ */
      autoscale() {
        const g = targets(A.pos, { allowAll: false })[0];
        if (!g || !g.names.length) fail('error: You must provide one or more resources by argument or filename.');
        if (!F.max) fail('error: required flag(s) "max" not set');
        apiCheck();
        const o = getObj(g.r, g.names[0], ns);
        const h = { apiVersion: 'autoscaling/v2', kind: 'HorizontalPodAutoscaler', metadata: { name: F.name || o.metadata.name }, spec: { maxReplicas: Number(F.max), minReplicas: F.min !== undefined ? Number(F.min) : undefined, scaleTargetRef: { apiVersion: K.apiVersionOf(g.r), kind: o.kind, name: o.metadata.name } } };
        if (F['cpu-percent'] || F.cpu) h.spec.metrics = [{ resource: { name: 'cpu', target: { averageUtilization: Number(String(F['cpu-percent'] || F.cpu).replace('%', '')), type: 'Utilization' } }, type: 'Resource' }];
        const created = createObj(h);
        void created;
        return 0;
      },

      /* ------------------------------ set ------------------------------ */
      set() {
        const sub = A.pos[0];
        const rest = A.pos.slice(1);
        if (sub === 'image') {
          const tgt = rest.filter((x) => !/=/.test(x));
          const pairs = rest.filter((x) => /=/.test(x));
          if (!pairs.length) fail('error: at least one image update is required');
          const groups = targets(tgt, { allowAll: false });
          apiCheck();
          for (const g of groups) for (const nm of g.names) {
            const o = getObj(g.r, nm, ns);
            const next = clone(o);
            const spec = o.kind === 'Pod' ? next.spec : o.kind === 'CronJob' ? next.spec.jobTemplate.spec.template.spec : next.spec.template.spec;
            for (const pr of pairs) {
              const [cn, img] = pr.split('=');
              const list = [...(spec.initContainers || []), ...spec.containers];
              const hits = cn === '*' ? list : list.filter((x) => x.name === cn);
              if (!hits.length) fail('error: unable to find container named "' + cn + '"');
              for (const h of hits) h.image = img;
            }
            const r2 = c.update(next, { namespace: ns });
            warn(r2.warnings);
            out(refOf(o) + ' image updated\n');
          }
          return 0;
        }
        if (sub === 'resources') {
          const groups = targets(rest, { allowAll: false });
          apiCheck();
          const parse = (s) => Object.fromEntries(String(s || '').split(',').filter(Boolean).map((kv) => kv.split('=')));
          for (const g of groups) for (const nm of g.names) {
            const o = getObj(g.r, nm, ns);
            const next = clone(o);
            const spec = o.kind === 'Pod' ? next.spec : next.spec.template.spec;
            for (const ctr of spec.containers) {
              if (F.containers && F.containers !== '*' && F.containers !== ctr.name) continue;
              ctr.resources = ctr.resources || {};
              if (F.limits) ctr.resources.limits = Object.assign({}, ctr.resources.limits, parse(F.limits));
              if (F.requests) ctr.resources.requests = Object.assign({}, ctr.resources.requests, parse(F.requests));
            }
            c.update(next, { namespace: ns });
            out(refOf(o) + ' resource requirements updated\n');
          }
          return 0;
        }
        if (sub === 'env') {
          const tgt = rest.filter((x) => !/=/.test(x) && !/-$/.test(x));
          const pairs = rest.filter((x) => /=/.test(x));
          const removes = rest.filter((x) => /^[A-Za-z_][\w]*-$/.test(x)).map((x) => x.slice(0, -1));
          const groups = targets(tgt, { allowAll: false });
          apiCheck();
          for (const g of groups) for (const nm of g.names) {
            const o = getObj(g.r, nm, ns);
            const next = clone(o);
            const spec = o.kind === 'Pod' ? next.spec : next.spec.template.spec;
            for (const ctr of spec.containers) {
              ctr.env = (ctr.env || []).filter((e) => !removes.includes(e.name));
              for (const pr of pairs) {
                const i = pr.indexOf('=');
                const k = pr.slice(0, i);
                const ex = ctr.env.find((e) => e.name === k);
                if (ex) ex.value = pr.slice(i + 1);
                else ctr.env.push({ name: k, value: pr.slice(i + 1) });
              }
              if (!ctr.env.length) delete ctr.env;
            }
            c.update(next, { namespace: ns });
            out(refOf(o) + ' env updated\n');
          }
          return 0;
        }
        if (sub === 'serviceaccount' || sub === 'sa') {
          const groups = targets(rest.slice(0, -1), { allowAll: false });
          const sa = rest[rest.length - 1];
          apiCheck();
          for (const g of groups) for (const nm of g.names) {
            const o = getObj(g.r, nm, ns);
            const next = clone(o);
            const spec = o.kind === 'Pod' ? next.spec : next.spec.template.spec;
            spec.serviceAccountName = sa;
            c.update(next, { namespace: ns });
            out(refOf(o) + ' serviceaccount updated\n');
          }
          return 0;
        }
        fail('error: Unknown subcommand "' + (sub || '') + '" for "kubectl set"');
        return 1;
      },

      /* ------------------------------ rollout ------------------------------ */
      rollout() {
        const sub = A.pos[0];
        const groups = targets(A.pos.slice(1), { allowAll: false });
        if (!['status', 'history', 'undo', 'restart', 'pause', 'resume'].includes(sub)) fail('error: Unknown subcommand "' + (sub || '') + '" for "kubectl rollout"');
        if (!groups.length || !groups[0].names.length) fail('error: required resource not specified');
        apiCheck();
        for (const g of groups) for (const nm of g.names) {
          const o = getObj(g.r, nm, ns);
          if (!['Deployment', 'DaemonSet', 'StatefulSet'].includes(o.kind)) fail('error: no ' + (sub === 'status' ? 'status viewer' : sub === 'history' ? 'history viewer' : sub === 'undo' ? 'rollbacker' : 'restarter') + ' has been implemented for {"' + g.r.group + '" "' + o.kind + '"}');
          if (sub === 'status') return rolloutStatus(o);
          if (sub === 'history') return rolloutHistory(o);
          if (sub === 'undo') return rolloutUndo(o);
          if (sub === 'restart') {
            if (o.spec.paused) fail('error: deployments.apps "' + nm + '" can\'t restart paused deployment (run rollout resume first)');
            const next = clone(o);
            next.spec.template.metadata = next.spec.template.metadata || {};
            next.spec.template.metadata.annotations = Object.assign({}, next.spec.template.metadata.annotations, { 'kubectl.kubernetes.io/restartedAt': new Date(c.time).toISOString().replace(/\.\d+Z$/, 'Z') });
            c.update(next, { namespace: ns });
            out(refOf(o) + ' restarted\n');
          }
          if (sub === 'pause' || sub === 'resume') {
            if (o.kind !== 'Deployment') fail('error: ' + (sub === 'pause' ? 'pausing' : 'resuming') + ' is not supported');
            const want = sub === 'pause';
            if (!!o.spec.paused === want) {
              out(refOf(o) + ' ' + (want ? 'already paused' : 'is not paused') + '\n');
              if (!want) return 1;
              continue;
            }
            const next = clone(o);
            if (want) next.spec.paused = true;
            else delete next.spec.paused;
            c.update(next, { namespace: ns });
            out(refOf(o) + ' ' + (want ? 'paused' : 'resumed') + '\n');
          }
        }
        return 0;
      },

      /* ------------------------------ logs ------------------------------ */
      logs() {
        let target = A.pos[0];
        if (!target) fail('error: expected \'logs [-f] [-p] (POD | TYPE/NAME) [-c CONTAINER]\'.\nPOD or TYPE/NAME is a required argument for the logs command\nSee \'kubectl logs -h\' for help and examples');
        apiCheck();
        let pod;
        let cname = F.container || A.pos[1];
        if (F.selector) {
          const pods = listObj(K.byKind.get('Pod'), ns, F.selector);
          if (!pods.length) {
            err('No resources found in ' + ns + ' namespace.\n');
            return 0;
          }
          for (const p of pods.slice(0, 5)) printLogs(p, cname || p.spec.containers[0].name, true);
          return 0;
        }
        if (target.includes('/')) {
          const [t, n] = target.split('/');
          const r = res(t);
          if (r.kind === 'Pod') pod = getObj(r, n, ns);
          else {
            const o = getObj(r, n, ns);
            const sel = o.spec.selector && (o.spec.selector.matchLabels ? o.spec.selector : { matchLabels: o.spec.selector });
            const pods = c.list('Pod', ns, sel).filter((p) => !p.metadata.deletionTimestamp).sort((a, b) => (a.metadata._t || 0) - (b.metadata._t || 0));
            if (!pods.length) fail('error: timed out waiting for the condition');
            if (pods.length > 1) err('Found ' + pods.length + ' pods, using pod/' + pods[0].metadata.name + '\n');
            pod = pods[0];
          }
        } else pod = getObj(K.byKind.get('Pod'), target, ns);
        authz('get', K.byKind.get('Pod'), ns, pod.metadata.name, 'log');
        if (!cname) {
          if (pod.spec.containers.length > 1 || (pod.spec.initContainers || []).length) {
            const def = (pod.metadata.annotations || {})['kubectl.kubernetes.io/default-container'] || pod.spec.containers[0].name;
            if (!F['all-containers']) err('Defaulted container "' + def + '" out of: ' + [...pod.spec.containers.map((x) => x.name), ...(pod.spec.initContainers || []).map((x) => x.name + ' (init)')].join(', ') + '\n');
            cname = def;
          } else cname = pod.spec.containers[0].name;
        }
        return printLogs(pod, cname, false);
      },

      /* ------------------------------ exec ------------------------------ */
      exec() {
        const podName = A.pos[0];
        if (!podName) fail('error: pod, type/name or --filename must be specified');
        if (!A.dash && A.pos.length > 1) fail('error: exec [POD] [COMMAND] is not supported anymore. Use exec [POD] -- [COMMAND] instead\nSee \'kubectl exec -h\' for help and examples');
        if (!A.dash || !A.dash.length) fail('error: you must specify at least one command for the container');
        apiCheck();
        let pod;
        if (podName.includes('/')) {
          const [t, n] = podName.split('/');
          const r = res(t);
          const o = getObj(r, n, ns);
          if (r.kind === 'Pod') pod = o;
          else {
            const pods = c.list('Pod', ns, o.spec.selector).filter((p) => p.status.phase === 'Running');
            if (!pods.length) fail('error: unable to upgrade connection: pod does not exist');
            pod = pods[0];
          }
        } else pod = getObj(K.byKind.get('Pod'), podName, ns);
        authz('create', K.byKind.get('Pod'), ns, pod.metadata.name, 'exec');
        let cname = F.container;
        if (!cname) {
          cname = (pod.metadata.annotations || {})['kubectl.kubernetes.io/default-container'] || pod.spec.containers[0].name;
          if (pod.spec.containers.length > 1) err('Defaulted container "' + cname + '" out of: ' + pod.spec.containers.map((x) => x.name).join(', ') + '\n');
        } else if (!pod.spec.containers.some((x) => x.name === cname)) fail('Error from server (BadRequest): container ' + cname + ' is not valid for pod ' + pod.metadata.name);
        if (pod.status.phase === 'Succeeded' || pod.status.phase === 'Failed') fail('error: cannot exec into a container in a completed pod; current phase is ' + pod.status.phase);
        const cs = (pod.status.containerStatuses || []).find((s) => s.name === cname);
        if (!cs || !cs.state || !cs.state.running) fail('error: Internal error occurred: unable to upgrade connection: container not found ("' + cname + '")');
        const base = A.dash[0].split('/').pop();
        if (F.stdin && F.tty && ['sh', 'bash', 'ash', 'zsh'].includes(base) && A.dash.length === 1) {
          const r = c.execIn(pod, cname, [A.dash[0], '-c', 'true'], {});
          if (r.noExec) fail('error: Internal error occurred: error executing command in container: failed to exec in container: failed to start exec "' + U.hashStr(pod.metadata.uid + c.time).toString(16) + '": ' + r.err.trim());
          ctx.interactive({ type: 'exec', ns, pod: pod.metadata.name, container: cname, shell: base });
          return 0;
        }
        // vi с -it — редактор в терминале (BusyBox vi); без терминала vi не читает клавиши
        const r = c.execIn(pod, cname, A.dash, { stdin: ctx.stdin, interactive: F.stdin && F.tty && ctx.interactive ? ctx.interactive : null });
        if (r.noExec) fail('error: Internal error occurred: error executing command in container: failed to exec in container: failed to start exec "' + U.hashStr(pod.metadata.uid + c.time).toString(16) + '": ' + r.err.trim());
        out(r.out);
        err(r.err);
        if (r.code) {
          err('command terminated with exit code ' + r.code + '\n');
          return r.code;
        }
        return 0;
      },

      /* ------------------------------ label / annotate ------------------------------ */
      label() {
        return labelLike('labels', 'labeled', 'unlabeled');
      },
      annotate() {
        return labelLike('annotations', 'annotated', 'annotated');
      },

      /* ------------------------------ taint ------------------------------ */
      taint() {
        const rest = A.pos.slice();
        if (!rest.length || !/^(node|nodes|no)$/.test(rest[0].split('/')[0])) fail('error: invalid resource type ' + (rest[0] || '') + ', only node types are supported');
        let names;
        let specs;
        if (rest[0].includes('/')) {
          names = [rest[0].split('/')[1]];
          specs = rest.slice(1);
        } else {
          names = [rest[1]];
          specs = rest.slice(2);
        }
        if (!specs.length) fail('error: at least one taint update is required');
        apiCheck();
        const nodes = F.all ? c.list('Node') : names.map((n) => getObj(K.byKind.get('Node'), n, ''));
        for (const node of nodes) {
          const next = clone(node);
          let taints = next.spec.taints || [];
          let added = false;
          let removed = false;
          for (const sp of specs) {
            if (sp.endsWith('-')) {
              const s = sp.slice(0, -1);
              const [kv, eff] = s.split(':');
              const key = kv.split('=')[0];
              const before = taints.length;
              taints = taints.filter((t) => !(t.key === key && (!eff || t.effect === eff)));
              if (before === taints.length) fail('error: taint "' + s + '" not found');
              removed = true;
            } else {
              const m = /^([^=:]+)(?:=([^:]*))?:(NoSchedule|PreferNoSchedule|NoExecute)$/.exec(sp);
              if (!m) fail('error: invalid taint spec: ' + sp + ', unknown taint effect' + (/:/.test(sp) ? ': ' + sp.split(':')[1] : ''));
              const ex = taints.find((t) => t.key === m[1] && t.effect === m[3]);
              if (ex && !F.overwrite) fail('error: node ' + node.metadata.name + ' already has ' + m[1] + ' taint(s) with same effect(s) and --overwrite is false');
              if (ex) ex.value = m[2] || undefined;
              else taints.push(Object.assign({ effect: m[3], key: m[1] }, m[2] ? { value: m[2] } : {}));
              added = true;
            }
          }
          if (taints.length) next.spec.taints = taints;
          else delete next.spec.taints;
          c.update(next, {});
          out('node/' + node.metadata.name + ' ' + (added && removed ? 'modified' : added ? 'tainted' : 'untainted') + '\n');
        }
        return 0;
      },

      /* ------------------------------ cordon / uncordon / drain ------------------------------ */
      cordon() {
        return cordon(true);
      },
      uncordon() {
        return cordon(false);
      },
      drain() {
        const name = A.pos[0];
        if (!name) fail('error: USAGE: drain NODE [flags]\nSee \'kubectl drain -h\' for help and examples');
        apiCheck();
        const node = getObj(K.byKind.get('Node'), name, '');
        if (!node.spec.unschedulable) {
          const next = clone(node);
          next.spec.unschedulable = true;
          c.update(next, {});
          out('node/' + name + ' cordoned\n');
        } else out('node/' + name + ' already cordoned\n');
        const pods = c.list('Pod').filter((p) => p.spec.nodeName === name && !p.metadata.deletionTimestamp);
        const ds = [];
        const bare = [];
        const local = [];
        const evict = [];
        for (const p of pods) {
          if (p.metadata.annotations && p.metadata.annotations['kubernetes.io/config.mirror']) continue;
          const owner = (p.metadata.ownerReferences || [])[0];
          if (owner && owner.kind === 'DaemonSet') {
            ds.push(p);
            continue;
          }
          if (!owner) bare.push(p);
          if ((p.spec.volumes || []).some((v) => v.emptyDir)) local.push(p);
          if (['Succeeded', 'Failed'].includes(p.status.phase) && !owner) continue;
          evict.push(p);
        }
        const errs = [];
        if (ds.length && !F['ignore-daemonsets']) errs.push('cannot delete DaemonSet-managed Pods (use --ignore-daemonsets to ignore): ' + ds.map((p) => p.metadata.namespace + '/' + p.metadata.name).join(', '));
        if (bare.length && !F.force) errs.push('cannot delete cannot delete Pods that declare no controller (use --force to override): ' + bare.map((p) => p.metadata.namespace + '/' + p.metadata.name).join(', ').replace(/^/, '').replace('cannot delete cannot delete', 'cannot delete'));
        if (local.length && !F['delete-emptydir-data']) errs.push('cannot delete Pods with local storage (use --delete-emptydir-data to override): ' + local.map((p) => p.metadata.namespace + '/' + p.metadata.name).join(', '));
        if (errs.length) {
          err('error: unable to drain node "' + name + '" due to error: [' + errs.map((e) => e.replace('cannot delete cannot delete', 'cannot delete')).join(', ') + '], continuing command...\nThere are pending nodes to be drained:\n ' + name + '\n');
          for (const e of errs) err('error: ' + e.replace('cannot delete cannot delete', 'cannot delete') + '\n');
          return 1;
        }
        if (ds.length) err('Warning: ignoring DaemonSet-managed Pods: ' + ds.map((p) => p.metadata.namespace + '/' + p.metadata.name).join(', ') + '\n');
        if (bare.length) err('Warning: deleting Pods that declare no controller: ' + bare.map((p) => p.metadata.namespace + '/' + p.metadata.name).join(', ') + '\n');
        for (const p of evict) {
          // PodDisruptionBudget
          const pdb = c.list('PodDisruptionBudget', p.metadata.namespace).find((b) => U.matchSelector(b.spec.selector, p.metadata.labels));
          if (pdb) {
            const healthy = c.list('Pod', p.metadata.namespace, pdb.spec.selector).filter((x) => c.podIsReady(x) && !x.metadata.deletionTimestamp).length;
            const total = c.list('Pod', p.metadata.namespace, pdb.spec.selector).length;
            const minA = pdb.spec.minAvailable !== undefined ? (String(pdb.spec.minAvailable).endsWith('%') ? Math.ceil((parseInt(pdb.spec.minAvailable, 10) / 100) * total) : Number(pdb.spec.minAvailable)) : total - Number(pdb.spec.maxUnavailable || 0);
            if (healthy - 1 < minA) {
              err('error when evicting pods/"' + p.metadata.name + '" -n "' + p.metadata.namespace + '" (will retry after 5s): Cannot evict pod as it would violate the pod\'s disruption budget.\n');
              c.tick(5);
              err('There are pending pods in node "' + name + '" when an error occurred: error when waiting for pod "' + p.metadata.name + '" in namespace "' + p.metadata.namespace + '" to terminate: global timeout reached: 0s\nerror: unable to drain node "' + name + '" due to error: error when evicting pods/"' + p.metadata.name + '" -n "' + p.metadata.namespace + '": global timeout reached: 0s, continuing command...\nThere are pending nodes to be drained:\n ' + name + '\n');
              return 1;
            }
          }
          out('evicting pod ' + p.metadata.namespace + '/' + p.metadata.name + '\n');
          c.remove('Pod', p.metadata.namespace, p.metadata.name, {});
        }
        waitFor(() => evict.every((p) => !c.get('Pod', p.metadata.namespace, p.metadata.name)), 120);
        for (const p of evict) out('pod/' + p.metadata.name + ' evicted\n');
        out('node/' + name + ' drained\n');
        return 0;
      },

      /* ------------------------------ auth ------------------------------ */
      auth() {
        const sub = A.pos[0];
        if (sub === 'whoami') {
          apiCheck();
          const u = user || K.Cluster.user();
          const rows = [['ATTRIBUTE', 'VALUE'], ['Username', u.name], ['Groups', '[' + u.groups.join(' ') + ']']];
          out(U.table(null, rows) + '\n');
          return 0;
        }
        if (sub !== 'can-i') fail('error: Unknown subcommand "' + (sub || '') + '" for "kubectl auth"');
        apiCheck();
        const u = user || K.Cluster.user();
        if (F.list) {
          const rows = [];
          const seen = new Set();
          for (const r of K.RES) {
            const verbs = ['get', 'list', 'watch', 'create', 'update', 'patch', 'delete'].filter((v) => c.can(u, { verb: v, resource: r.plural, group: r.group, ns }).allowed);
            if (verbs.length && !seen.has(r.plural)) {
              seen.add(r.plural);
              rows.push([K.qualified(r), '[]', '[]', '[' + verbs.join(' ') + ']']);
            }
          }
          out(U.table(['Resources', 'Non-Resource URLs', 'Resource Names', 'Verbs'], rows) + '\n');
          return 0;
        }
        const verb = A.pos[1];
        let what = A.pos[2];
        if (!verb || !what) fail('error: you must specify two arguments: verb resource or verb resource/resourceName.');
        let name = A.pos[3];
        let sub2 = F.subresource;
        if (what.includes('/')) {
          const [a, b] = what.split('/');
          what = a;
          if (['log', 'exec', 'status', 'scale', 'portforward', 'attach', 'eviction', 'binding', 'proxy', 'ephemeralcontainers'].includes(b)) sub2 = b;
          else name = b;
        }
        let r;
        if (what === '*') r = { plural: '*', group: '', namespaced: true };
        else {
          r = K.resource(what);
          if (!r) {
            err('Warning: the server doesn\'t have a resource type \'' + what + '\'\n\n');
            out('no\n');
            return 1;
          }
        }
        const ok = c.can(u, { verb, resource: r.plural, subresource: sub2, group: r.group, ns: allNs ? '' : r.namespaced ? ns : '', name }).allowed;
        out(ok ? 'yes\n' : 'no\n');
        return ok ? 0 : 1;
      },

      /* ------------------------------ top ------------------------------ */
      top() {
        const what = A.pos[0];
        apiCheck();
        if (!c.metricsUp()) fail('error: Metrics API not available');
        if (/^(node|nodes|no)$/.test(what || '')) {
          const rows = c.list('Node').filter((n) => !A.pos[1] || n.metadata.name === A.pos[1]).map((n) => {
            const pods = c.list('Pod').filter((p) => p.spec.nodeName === n.metadata.name);
            let cpu = n.metadata.name === 'controlplane' ? 95 : 35;
            let mem = (n.metadata.name === 'controlplane' ? 780 : 410) * 1048576;
            for (const p of pods) {
              const u = c.podUsage(p);
              cpu += u.cpu;
              mem += u.mem;
            }
            const ca = U.parseQuantity(n.status.capacity.cpu) * 1000;
            const ma = U.parseQuantity(n.status.allocatable.memory);
            return { n: n.metadata.name, cpu, mem, row: [n.metadata.name, cpu + 'm', Math.round((cpu / ca) * 100) + '%', Math.round(mem / 1048576) + 'Mi', Math.round((mem / ma) * 100) + '%'] };
          });
          if (F['sort-by'] === 'cpu') rows.sort((a, b) => b.cpu - a.cpu);
          if (F['sort-by'] === 'memory') rows.sort((a, b) => b.mem - a.mem);
          out(U.table(F['no-headers'] ? null : ['NAME', 'CPU(cores)', 'CPU(%)', 'MEMORY(bytes)', 'MEMORY(%)'], rows.map((x) => x.row)) + '\n');
          return 0;
        }
        if (/^(pod|pods|po)$/.test(what || '')) {
          let pods = c.list('Pod', allNs ? undefined : ns, F.selector ? U.parseSelectorString(F.selector) : null).filter((p) => p.status.phase === 'Running' && (!A.pos[1] || p.metadata.name === A.pos[1]));
          if (A.pos[1] && !pods.length) fail('error: pods "' + A.pos[1] + '" not found');
          let data = pods.map((p) => ({ p, u: c.podUsage(p) }));
          if (F['sort-by'] === 'cpu') data.sort((a, b) => b.u.cpu - a.u.cpu);
          if (F['sort-by'] === 'memory') data.sort((a, b) => b.u.mem - a.u.mem);
          if (!data.length) {
            err(allNs ? 'No resources found\n' : 'No resources found in ' + ns + ' namespace.\n');
            return 0;
          }
          let head;
          let rows;
          if (F.containers) {
            head = ['POD', 'NAME', 'CPU(cores)', 'MEMORY(bytes)'];
            rows = data.flatMap(({ p, u }) => u.containers.map((x) => [p.metadata.name, x.name, x.cpu + 'm', Math.round(x.mem / 1048576) + 'Mi']));
          } else {
            head = ['NAME', 'CPU(cores)', 'MEMORY(bytes)'];
            rows = data.map(({ p, u }) => [p.metadata.name, u.cpu + 'm', Math.round(u.mem / 1048576) + 'Mi']);
          }
          if (allNs) {
            head.unshift('NAMESPACE');
            rows = rows.map((r, i) => [data[F.containers ? 0 : i].p.metadata.namespace, ...r]);
          }
          out(U.table(F['no-headers'] ? null : head, rows) + '\n');
          return 0;
        }
        fail('error: unknown command "' + (what || '') + '" for "kubectl top"\nAvailable Commands:\n  node        Display resource (CPU/memory) usage of nodes\n  pod         Display resource (CPU/memory) usage of pods');
        return 1;
      },

      /* ------------------------------ wait ------------------------------ */
      wait() {
        if (!F.for) fail('error: --for must be specified');
        const groups = targets(A.pos, { allowAll: false });
        apiCheck();
        const timeout = parseDur(F.timeout || '30s');
        let objs = [];
        for (const g of groups) objs.push(...(g.names.length ? g.names.map((n) => getObj(g.r, n, ns)) : listObj(g.r, ns, F.selector)));
        if (!objs.length) fail('error: no matching resources found');
        const cond = F.for;
        const check = (o) => {
          const cur = c.get(o.kind, o.metadata.namespace, o.metadata.name);
          if (cond === 'delete') return !cur;
          if (!cur) return false;
          let m = /^condition=([\w.-]+)(?:=(\w+))?$/i.exec(cond);
          if (m) {
            const want = (m[2] || 'True').toLowerCase();
            return ((cur.status || {}).conditions || []).some((x) => x.type.toLowerCase() === m[1].toLowerCase() && String(x.status).toLowerCase() === want);
          }
          m = /^jsonpath=\{?([^}=]+)\}?(?:=(.*))?$/.exec(cond);
          if (m) {
            const v = P.jsonpath('{' + m[1] + '}', K.publicView(cur));
            return m[2] !== undefined ? v === m[2].replace(/^['"]|['"]$/g, '') : v !== '';
          }
          if (/^create$/.test(cond)) return true;
          throw new Fail('error: unrecognized condition: "' + cond + '"');
        };
        const done = waitFor(() => objs.every(check), timeout);
        for (const o of objs) {
          if (check(o)) out(refOf(o).replace(/^[^/]+/, K.byKind.get(o.kind).singular + (K.byKind.get(o.kind).group ? '.' + K.byKind.get(o.kind).group : '')) + ' condition met\n');
          else err('error: timed out waiting for the condition on ' + K.byKind.get(o.kind).plural + '/' + o.metadata.name + '\n');
        }
        return done ? 0 : 1;
      },

      /* ------------------------------ config ------------------------------ */
      config() {
        const sub = A.pos[0];
        const ctxName = 'kubernetes-admin@kubernetes';
        if (sub === 'current-context') {
          out(ctxName + '\n');
          return 0;
        }
        if (sub === 'get-contexts') {
          const rows = [['*', ctxName, 'kubernetes', 'kubernetes-admin', session.ns === 'default' ? '' : session.ns]];
          out(U.table(['CURRENT', 'NAME', 'CLUSTER', 'AUTHINFO', 'NAMESPACE'], rows) + '\n');
          return 0;
        }
        if (sub === 'get-clusters') {
          out('NAME\nkubernetes\n');
          return 0;
        }
        if (sub === 'use-context') {
          if (A.pos[1] !== ctxName) fail('error: no context exists with the name: "' + (A.pos[1] || '') + '"');
          out('Switched to context "' + ctxName + '".\n');
          return 0;
        }
        if (sub === 'set-context') {
          if (!F.current && A.pos[1] !== ctxName) fail('error: you must specify a non-empty context name or --current');
          if (F.namespace !== undefined) {
            session.ns = F.namespace || 'default';
            if (fs && kcText) {
              const txt = kcText.replace(/(\n {4}cluster: kubernetes\n)( {4}namespace: [^\n]*\n)?/, '$1' + (session.ns !== 'default' ? '    namespace: ' + session.ns + '\n' : ''));
              fs.write(norm(kc), txt);
            }
          }
          out('Context "' + ctxName + '" modified.\n');
          return 0;
        }
        if (sub === 'view') {
          const t = (kcText || '').replace(/(certificate-authority-data|client-certificate-data|client-key-data): .*/g, F.raw ? '$&' : '$1: DATA+OMITTED');
          out(t.replace(/(client-certificate-data|client-key-data): DATA\+OMITTED/g, '$1: DATA+OMITTED'));
          return 0;
        }
        fail('error: unknown command "' + (sub || '') + '" for "kubectl config"');
        return 1;
      },

      /* ------------------------------ справочные ------------------------------ */
      version() {
        apiCheck();
        if (F.output === 'yaml' || F.output === 'json') {
          const v = { clientVersion: { gitVersion: K.K8S_VERSION, major: '1', minor: '37', platform: 'linux/amd64' }, kustomizeVersion: 'v5.7.1', serverVersion: { gitVersion: K.K8S_VERSION, major: '1', minor: '37', platform: 'linux/amd64' } };
          out(F.output === 'yaml' ? DV.yaml.stringify(v) : JSON.stringify(v, null, 2) + '\n');
          return 0;
        }
        out('Client Version: ' + K.K8S_VERSION + '\nKustomize Version: v5.7.1\nServer Version: ' + K.K8S_VERSION + '\n');
        return 0;
      },
      'cluster-info'() {
        if (A.pos[0] === 'dump') {
          apiCheck();
          out(JSON.stringify({ kind: 'NodeList', items: c.list('Node').map((n) => K.publicView(n)) }, null, 4).slice(0, 4000) + '\n...\n');
          return 0;
        }
        apiCheck();
        out('\x1b[0;32mKubernetes control plane\x1b[0m is running at \x1b[0;33mhttps://172.30.1.2:6443\x1b[0m\n\x1b[0;32mCoreDNS\x1b[0m is running at \x1b[0;33mhttps://172.30.1.2:6443/api/v1/namespaces/kube-system/services/kube-dns:dns/proxy\x1b[0m\n\nTo further debug and diagnose cluster problems, use \'kubectl cluster-info dump\'.\n');
        return 0;
      },
      'api-resources'() {
        apiCheck();
        let list = K.RES.slice();
        if (F.namespaced !== undefined) list = list.filter((r) => r.namespaced === (String(F.namespaced) !== 'false'));
        if (F['api-group'] !== undefined) list = list.filter((r) => r.group === F['api-group']);
        if (F.verbs) list = list.filter(() => true);
        list.sort((a, b) => (a.group || '').localeCompare(b.group || '') || a.plural.localeCompare(b.plural));
        if (F.output === 'name') {
          for (const r of list) out(K.qualified(r) + '\n');
          return 0;
        }
        const wide = F.output === 'wide';
        const verbs = (r) => '[' + (r.kind === 'Event' ? 'create delete deletecollection get list patch update watch' : r.kind === 'Node' || r.kind === 'Namespace' ? 'create delete get list patch update watch' : 'create delete deletecollection get list patch update watch') + ']';
        out(U.table(['NAME', 'SHORTNAMES', 'APIVERSION', 'NAMESPACED', 'KIND'].concat(wide ? ['VERBS'] : []), list.map((r) => [r.plural, r.short.join(','), K.apiVersionOf(r), r.namespaced ? 'true' : 'false', r.kind].concat(wide ? [verbs(r)] : []))) + '\n');
        return 0;
      },
      'api-versions'() {
        apiCheck();
        const set = new Set(K.RES.flatMap((r) => r.versions.map((v) => (r.group ? r.group + '/' : '') + v)));
        out([...set].sort().join('\n') + '\n');
        return 0;
      },
      explain() {
        const path = A.pos[0];
        if (!path) fail('error: You must specify the type of resource to explain. Use "kubectl api-resources" for a complete list of supported resources.');
        apiCheck();
        return explain(path);
      },
      events() {
        apiCheck();
        let items = listObj(K.byKind.get('Event'), ns);
        if (F.for) {
          const [t, n] = F.for.split('/');
          const r = res(t);
          items = items.filter((e) => e.involvedObject.kind === r.kind && e.involvedObject.name === n);
        }
        if (F.types) items = items.filter((e) => F.types.split(',').includes(e.type));
        items.sort((a, b) => (a._last || 0) - (b._last || 0));
        if (!items.length) {
          err('No events found in ' + ns + ' namespace.\n');
          return 0;
        }
        const head = ['LAST SEEN', 'TYPE', 'REASON', 'OBJECT', 'MESSAGE'];
        const rows = items.map((e) => [P.eventAge(c, e).replace(/ \(x\d+ over [^)]+\)/, (m) => m), e.type, e.reason, P.eventObject(e), e.message]);
        if (allNs) {
          head.unshift('NAMESPACE');
          rows.forEach((r, i) => r.unshift(items[i].metadata.namespace));
        }
        out(U.table(head, rows) + '\n');
        return 0;
      },
      'port-forward'() {
        fail(RU('error: port-forward в эмуляторе не нужен: подключайтесь к сервису изнутри кластера (kubectl exec … -- wget -qO- http://имя-сервиса) или с узла (curl http://IP:порт)'));
        return 1;
      },
      proxy() {
        fail(RU('error: kubectl proxy в эмуляторе не поддерживается'));
        return 1;
      },
      debug() {
        fail(RU('error: kubectl debug в эмуляторе пока не поддерживается. Для узла используйте ssh node01, для пода — kubectl exec'));
        return 1;
      },
      completion() {
        return 0;
      },
      certificate() {
        fail(RU('error: CertificateSigningRequest в эмуляторе пока не поддерживается'));
        return 1;
      },
    };

    /* ============================== реализации ============================== */
    function waitFor(pred, maxSec) {
      for (let i = 0; i <= maxSec; i++) {
        const v = pred();
        if (v) return v;
        c.tick(1);
      }
      return null;
    }
    function parseDur(s) {
      const m = /^(\d+(?:\.\d+)?)(ms|s|m|h)?$/.exec(String(s));
      if (!m) throw new Fail('error: invalid argument "' + s + '" for "--timeout" flag: time: invalid duration "' + s + '"');
      const n = Number(m[1]);
      return m[2] === 'm' ? n * 60 : m[2] === 'h' ? n * 3600 : m[2] === 'ms' ? n / 1000 : n;
    }
    function fromFile(spec) {
      const i = spec.indexOf('=');
      const key = i > 0 ? spec.slice(0, i) : null;
      const path = i > 0 ? spec.slice(i + 1) : spec;
      const p = norm(path);
      if (fs.isDir(p)) {
        const r = {};
        for (const n of fs.list(p)) if (!fs.isDir(p + '/' + n)) r[n] = fs.read(p + '/' + n);
        return r;
      }
      const t = fs.read(p);
      if (t === null || t === undefined) throw new Fail('error: error reading ' + path + ': no such file or directory');
      return { [key || path.split('/').pop()]: t };
    }
    function envFile(path) {
      const t = fs.read(norm(path));
      if (t === null || t === undefined) throw new Fail('error: open ' + path + ': no such file or directory');
      const r = {};
      for (const l of t.split('\n')) {
        if (!l.trim() || l.trim().startsWith('#')) continue;
        const i = l.indexOf('=');
        if (i <= 0) throw new Fail('error: "' + l + '" is not a valid key name: a valid environment variable name must consist of alphabetic characters, digits, \'_\', \'-\', or \'.\', and must not start with a digit');
        r[l.slice(0, i).trim()] = l.slice(i + 1);
      }
      return r;
    }

    /** create/apply/replace -f */
    function fromFiles(verb) {
      const files = readFiles();
      let code = 0;
      const isDiff = verb === 'diff';
      if (isDiff) verb = 'apply';
      let diffOut = '';
      const diffTag = 100000000 + ((c.seq * 7919) % 899999999);
      const diffOne = (before, after) => {
        const o = after || before;
        const r = K.byKind.get(o.kind);
        const fname = (r.group ? r.group + '.' : '') + String(o.apiVersion).split('/').pop() + '.' + o.kind + '.' + (o.metadata.namespace ? o.metadata.namespace + '.' : '') + o.metadata.name;
        const view = (x) => {
          if (!x) return '';
          const v = K.publicView(x);
          delete v.metadata.managedFields;
          return DV.yaml.stringify(U.sortKeys(v));
        };
        if (before && after) {
          after = clone(after);
          after.metadata.resourceVersion = before.metadata.resourceVersion;
          if (before.metadata.generation && JSON.stringify(before.spec) !== JSON.stringify(after.spec)) after.metadata.generation = before.metadata.generation + 1;
        }
        const d = U.udiff(view(before), view(after), '/tmp/LIVE-' + diffTag + '/' + fname + '\t' + c.now(), '/tmp/MERGED-' + diffTag + '/' + fname + '\t' + c.now());
        if (d) diffOut += 'diff -u -N /tmp/LIVE-' + diffTag + '/' + fname + ' /tmp/MERGED-' + diffTag + '/' + fname + '\n' + d;
      };
      if (dry !== 'client') apiCheck();
      const printed = [];
      for (const f of files) {
        let docs;
        try {
          docs = docsOf(f);
        } catch (e) {
          if (e instanceof Fail) {
            err(e.message + '\n');
            code = 1;
            continue;
          }
          throw e;
        }
        for (const d of docs) {
          try {
            const r = c.resolveKind(d);
            const nsx = nsOfDoc(d);
            if (r.namespaced) {
              d.metadata = d.metadata || {};
              d.metadata.namespace = nsx;
            }
            if (dry === 'client') {
              const view = clone(d);
              if (!nsFlag && view.metadata && !(f.text.includes('namespace:'))) delete view.metadata.namespace;
              if (F.output) printed.push(view);
              else out(refOf(d) + ' ' + (verb === 'apply' ? 'configured' : verb === 'replace' ? 'replaced' : 'created') + ' (dry run)\n');
              continue;
            }
            const live = c.get(d.kind, r.namespaced ? nsx : '', (d.metadata || {}).name);
            if (verb === 'create') {
              authz('create', r, nsx);
              const want = clone(d);
              if (F['save-config']) want.metadata.annotations = Object.assign({}, want.metadata.annotations, { 'kubectl.kubernetes.io/last-applied-configuration': JSON.stringify(d) + '\n' });
              const res2 = c.create(want, { namespace: nsx, dryRun: dry === 'server', explicitNs: !!nsFlag });
              warn(res2.warnings);
              if (F.output) printed.push(res2.obj);
              else out(refOf(res2.obj) + ' created' + (dry ? ' (server dry run)' : '') + '\n');
            } else if (verb === 'replace') {
              if (!live && !F.force) throw new K.ApiError('NotFound', K.qualified(r) + ' "' + d.metadata.name + '" not found');
              authz('update', r, nsx, d.metadata.name);
              if (F.force) {
                if (live) {
                  c.remove(d.kind, r.namespaced ? nsx : '', d.metadata.name, { grace: F['grace-period'] !== undefined ? Number(F['grace-period']) : undefined });
                  out(r.singular + (r.group ? '.' + r.group : '') + ' "' + d.metadata.name + '" deleted' + (r.namespaced ? ' from ' + nsx + ' namespace' : '') + '\n');
                  waitFor(() => !c.get(d.kind, r.namespaced ? nsx : '', d.metadata.name), 120);
                }
                const res2 = c.create(d, { namespace: nsx });
                warn(res2.warnings);
                out(refOf(res2.obj) + ' replaced\n');
              } else {
                const want = clone(d);
                const res2 = c.update(want, { namespace: nsx, checkRv: true });
                warn(res2.warnings);
                out(refOf(res2.obj) + ' replaced\n');
              }
            } else {
              // apply
              const desired = clone(d);
              if (!desired.metadata.annotations) desired.metadata.annotations = {};
              const lastJson = JSON.stringify(U.sortKeys(Object.assign({}, d, { metadata: Object.assign({}, d.metadata, { annotations: Object.assign({}, d.metadata.annotations) }) }))) + '\n';
              desired.metadata.annotations['kubectl.kubernetes.io/last-applied-configuration'] = lastJson;
              if (!live) {
                authz('create', r, nsx);
                const res2 = c.create(desired, { namespace: nsx, dryRun: dry === 'server', explicitNs: !!nsFlag });
                if (isDiff) {
                  diffOne(null, res2.obj);
                  continue;
                }
                warn(res2.warnings);
                if (F.output) printed.push(res2.obj);
                else out(refOf(res2.obj) + ' created' + (dry ? ' (server dry run)' : '') + '\n');
              } else {
                authz('patch', r, nsx, d.metadata.name);
                const lastStr = (live.metadata.annotations || {})['kubectl.kubernetes.io/last-applied-configuration'];
                let last = null;
                if (lastStr) {
                  try {
                    last = JSON.parse(lastStr);
                  } catch (e) {
                    last = null;
                  }
                } else err('Warning: resource ' + K.qualified(r) + '/' + d.metadata.name + ' is missing the kubectl.kubernetes.io/last-applied-configuration annotation which is required by kubectl apply. kubectl apply should only be used on resources created declaratively by either kubectl create --save-config or kubectl apply. The missing annotation will be patched automatically.\n');
                const merged = merge3(K.publicView(live), last, desired);
                delete merged.metadata.resourceVersion;
                merged.status = live.status;
                const res2 = c.update(merged, { namespace: nsx, dryRun: dry === 'server' });
                if (isDiff) {
                  if (res2.changed) diffOne(live, res2.obj);
                  continue;
                }
                warn(res2.warnings);
                if (F.output) printed.push(res2.obj);
                else out(refOf(live) + ' ' + (res2.changed ? 'configured' : 'unchanged') + (dry ? ' (server dry run)' : '') + '\n');
              }
            }
          } catch (e) {
            if (e instanceof K.ApiError) {
              if (e.noKind) {
                e.objName = (d.metadata || {}).name;
                e.objNs = (d.metadata || {}).namespace || '';
              }
              if (e.conn) {
                err(e.message + '\n');
                return 1;
              }
              err(errorText(e, f.name, verb === 'apply' ? (e.reason === 'NotFound' ? 'retrieving current configuration of' : 'creating') : verb === 'replace' ? 'replacing' : 'creating') + '\n');
              code = 1;
            } else if (e instanceof Fail) {
              err(e.message + '\n');
              code = 1;
            } else throw e;
          }
        }
      }
      if (isDiff) {
        out(diffOut);
        return code ? code : diffOut ? 1 : 0;
      }
      if (printed.length) printObjs(printed, F.output, { single: printed.length === 1, raw: dry === 'client' });
      return code;
    }

    function labelLike(field, verbAdd, verbDel) {
      const specs = A.pos.filter((x) => /=|-$/.test(x) && !/\//.test(x.split('=')[0]) ? true : /^[\w.\-/]+(=.*|-)$/.test(x) && (x.includes('=') || x.endsWith('-')));
      const rest = A.pos.filter((x) => !specs.includes(x));
      const groups = F.filename ? [] : targets(rest, { allowAll: false });
      if (!specs.length && !F.list) fail('error: at least one ' + (field === 'labels' ? 'label' : 'annotation') + ' update is required');
      apiCheck();
      for (const g of groups) {
        const objs = g.names.length ? g.names.map((n) => getObj(g.r, n, ns)) : F.all || F.selector ? listObj(g.r, ns, F.selector) : fail('error: resource(s) were provided, but no name was specified');
        for (const o of objs) {
          authz('patch', g.r, ns, o.metadata.name);
          if (F.list) {
            for (const [k, v] of Object.entries(o.metadata[field] || {})) out(k + '=' + v + '\n');
            continue;
          }
          const next = clone(o);
          const m = next.metadata[field] || {};
          let removed = false;
          for (const s of specs) {
            if (s.endsWith('-') && !s.includes('=')) {
              const k = s.slice(0, -1);
              if (!(k in m)) err('label "' + k + '" not found.\n');
              delete m[k];
              removed = true;
            } else {
              const i = s.indexOf('=');
              const k = s.slice(0, i);
              const v = s.slice(i + 1);
              if (field === 'labels' && (!U.LABEL_KEY.test(k) || !U.LABEL_VALUE.test(v))) fail('error: invalid label spec: ' + s);
              if (k in m && m[k] !== v && !F.overwrite) fail('error: \'' + k + '\' already has a value (' + m[k] + '), and --overwrite is false');
              m[k] = v;
            }
          }
          next.metadata[field] = m;
          if (!Object.keys(m).length) delete next.metadata[field];
          const r2 = c.update(next, { namespace: ns, dryRun: !!dry });
          const verb = r2.changed ? (removed && field === 'labels' && specs.every((s) => s.endsWith('-')) ? verbDel : verbAdd) : 'not ' + verbAdd;
          if (F.output) printObjs([r2.obj], F.output, { single: true });
          else out(refOf(o) + ' ' + verb + (dry ? ' (' + dry + ' dry run)' : '') + '\n');
        }
      }
      return 0;
    }

    function cordon(on) {
      const name = A.pos[0];
      if (!name && !F.selector) fail('error: USAGE: ' + (on ? 'cordon' : 'uncordon') + ' NODE [flags]\nSee \'kubectl ' + (on ? 'cordon' : 'uncordon') + ' -h\' for help and examples');
      apiCheck();
      const nodes = name ? [getObj(K.byKind.get('Node'), name, '')] : listObj(K.byKind.get('Node'), '', F.selector);
      for (const node of nodes) {
        if (!!node.spec.unschedulable === on) {
          out('node/' + node.metadata.name + ' already ' + (on ? 'cordoned' : 'uncordoned') + '\n');
          continue;
        }
        const next = clone(node);
        if (on) next.spec.unschedulable = true;
        else delete next.spec.unschedulable;
        if (!dry) c.update(next, {});
        out('node/' + node.metadata.name + ' ' + (on ? 'cordoned' : 'uncordoned') + (dry ? ' (' + dry + ' dry run)' : '') + '\n');
      }
      return 0;
    }

    function printLogs(pod, cname, prefix) {
      const all = [...(pod.spec.initContainers || []), ...pod.spec.containers];
      const ctr = all.find((x) => x.name === cname);
      if (!ctr) throw new K.ApiError('BadRequest', 'container ' + cname + ' is not valid for pod ' + pod.metadata.name);
      const s = (c.sim[pod.metadata.uid] || {}).cs || {};
      const cs = s[cname];
      const st = [...(pod.status.initContainerStatuses || []), ...(pod.status.containerStatuses || [])].find((x) => x.name === cname);
      if (F.previous) {
        if (!cs || !cs.prevLogs && !(st && st.lastState && st.lastState.terminated)) throw new K.ApiError('BadRequest', 'previous terminated container "' + cname + '" in pod "' + pod.metadata.name + '" not found');
        emitLogs(cs.prevLogs || '', prefix ? '[pod/' + pod.metadata.name + '/' + cname + '] ' : '');
        return 0;
      }
      if (!cs || !cs.prog) {
        const w = st && st.state && st.state.waiting;
        const why = !pod.spec.nodeName ? 'ContainerCreating' : w && (w.reason === 'ErrImagePull' || w.reason === 'ImagePullBackOff') ? 'trying and failing to pull image' : w && w.reason === 'CreateContainerConfigError' ? 'CreateContainerConfigError' : (w && w.reason) || 'ContainerCreating';
        const r = new K.ApiError('BadRequest', 'container "' + cname + '" in pod "' + pod.metadata.name + '" is waiting to start: ' + why);
        throw r;
      }
      const running = cs.state === 'running';
      emitLogs(c.logsOf(pod, ctr, cs, running ? undefined : cs.finishedAt), prefix ? '[pod/' + pod.metadata.name + '/' + cname + '] ' : '');
      return 0;
    }
    function emitLogs(text, prefix) {
      let lines = text.split('\n');
      if (lines[lines.length - 1] === '') lines.pop();
      if (F.tail !== undefined && Number(F.tail) >= 0) lines = lines.slice(Math.max(0, lines.length - Number(F.tail)));
      if (F.since) {
        /* простое приближение: последние строки за период */
      }
      if (lines.length) out(lines.map((l) => prefix + l).join('\n') + '\n');
    }

    function rolloutStatus(o) {
      const timeout = F.timeout ? parseDur(F.timeout) : 900;
      let lastMsg = '';
      const say = (m) => {
        if (m !== lastMsg) out(m + '\n');
        lastMsg = m;
      };
      for (let t = 0; t <= timeout; t++) {
        const d = c.get(o.kind, o.metadata.namespace, o.metadata.name);
        if (!d) fail('Error from server (NotFound): ' + K.qualified(K.byKind.get(o.kind)) + ' "' + o.metadata.name + '" not found');
        const st = d.status || {};
        if (d.kind === 'Deployment') {
          const prog = (st.conditions || []).find((x) => x.type === 'Progressing');
          if (prog && prog.reason === 'ProgressDeadlineExceeded') fail('error: deployment "' + d.metadata.name + '" exceeded its progress deadline');
          if (d.spec.paused) {
            fail('error: deployment "' + d.metadata.name + '" is paused');
          }
          const want = d.spec.replicas;
          if ((st.updatedReplicas || 0) < want) say('Waiting for deployment "' + d.metadata.name + '" rollout to finish: ' + (st.updatedReplicas || 0) + ' out of ' + want + ' new replicas have been updated...');
          else if ((st.replicas || 0) > (st.updatedReplicas || 0)) say('Waiting for deployment "' + d.metadata.name + '" rollout to finish: ' + ((st.replicas || 0) - (st.updatedReplicas || 0)) + ' old replicas are pending termination...');
          else if ((st.availableReplicas || 0) < (st.updatedReplicas || 0)) say('Waiting for deployment "' + d.metadata.name + '" rollout to finish: ' + (st.availableReplicas || 0) + ' of ' + (st.updatedReplicas || 0) + ' updated replicas are available...');
          else {
            out('deployment "' + d.metadata.name + '" successfully rolled out\n');
            return 0;
          }
        } else if (d.kind === 'DaemonSet') {
          const want = st.desiredNumberScheduled || 0;
          if ((st.updatedNumberScheduled || 0) < want) say('Waiting for daemon set "' + d.metadata.name + '" rollout to finish: ' + (st.updatedNumberScheduled || 0) + ' out of ' + want + ' new pods have been updated...');
          else if ((st.numberAvailable || 0) < want) say('Waiting for daemon set "' + d.metadata.name + '" rollout to finish: ' + (st.numberAvailable || 0) + ' of ' + want + ' updated pods are available...');
          else {
            out('daemon set "' + d.metadata.name + '" successfully rolled out\n');
            return 0;
          }
        } else {
          const want = d.spec.replicas;
          if ((st.readyReplicas || 0) < want) say('Waiting for ' + (want - (st.readyReplicas || 0)) + ' pods to be ready...');
          else if (st.updateRevision && st.currentRevision !== st.updateRevision) say('Waiting for partitioned roll out to finish: ' + (st.updatedReplicas || 0) + ' out of ' + want + ' new pods have been updated...');
          else {
            out('partitioned roll out complete: ' + want + ' new pods have been updated...\n'.replace('partitioned roll out complete: ' + want + ' new pods have been updated...\n', 'statefulset rolling update complete ' + want + ' pods at revision ' + (st.currentRevision || d.metadata.name) + '...\n'));
            return 0;
          }
        }
        c.tick(1);
      }
      fail('error: timed out waiting for the condition');
      return 1;
    }
    function revisions(d) {
      return c.owned('ReplicaSet', d).map((rs) => ({ rs, rev: Number((rs.metadata.annotations || {})['deployment.kubernetes.io/revision'] || 0) })).sort((a, b) => a.rev - b.rev);
    }
    function rolloutHistory(o) {
      if (o.kind !== 'Deployment') {
        out(refOf(o) + '\nREVISION  CHANGE-CAUSE\n1         <none>\n\n');
        return 0;
      }
      const revs = revisions(o);
      if (F.revision) {
        const r = revs.find((x) => String(x.rev) === String(F.revision));
        if (!r) fail('error: unable to find the specified revision');
        const tpl = clone(r.rs.spec.template);
        out(refOf(o) + ' with revision #' + r.rev + '\n' + P.describe(c, { kind: 'ReplicaSet', metadata: r.rs.metadata, spec: { selector: r.rs.spec.selector, replicas: 0, template: tpl }, status: {} }).split('\n').filter((l) => /^(Pod Template| {2})/.test(l)).join('\n') + '\n\n');
        return 0;
      }
      const rows = revs.map((x) => [String(x.rev), (x.rs.metadata.annotations || {})['kubernetes.io/change-cause'] || '<none>']);
      out(refOf(o) + ' \n' + rows.reduce((s, r) => s + r[0].padEnd(10) + r[1] + '\n', 'REVISION  CHANGE-CAUSE\n') + '\n');
      return 0;
    }
    function rolloutUndo(o) {
      if (o.kind !== 'Deployment') fail(RU('error: в эмуляторе rollout undo поддерживается для Deployment'));
      const revs = revisions(o);
      const curRev = Number((o.metadata.annotations || {})['deployment.kubernetes.io/revision'] || 0);
      let target;
      if (F['to-revision'] && F['to-revision'] !== '0') {
        target = revs.find((x) => String(x.rev) === String(F['to-revision']));
        if (!target) fail('error: unable to find specified revision ' + F['to-revision'] + ' in history');
      } else {
        const prev = revs.filter((x) => x.rev < curRev);
        if (!prev.length) fail('error: no rollout history found for deployment "' + o.metadata.name + '"');
        target = prev[prev.length - 1];
      }
      if (target.rev === curRev) {
        out(refOf(o) + ' skipped rollback (current template already matches revision ' + curRev + ')\n');
        return 0;
      }
      const next = clone(o);
      const tpl = clone(target.rs.spec.template);
      delete tpl.metadata.labels['pod-template-hash'];
      next.spec.template = tpl;
      const live = c.get('Deployment', o.metadata.namespace, o.metadata.name);
      live._undo = true;
      c.update(next, { namespace: ns });
      const after = c.get('Deployment', o.metadata.namespace, o.metadata.name);
      if (after) after._undo = false;
      out(refOf(o) + ' rolled back\n');
      return 0;
    }

    function watch(groups, wide) {
      const g = groups[0];
      const snap = () => {
        const items = g.names.length ? g.names.map((n) => c.get(g.r.kind, g.r.namespaced ? ns : '', n)).filter(Boolean) : c.list(g.r.kind, g.r.namespaced && !allNs ? ns : undefined, F.selector ? U.parseSelectorString(F.selector) : null);
        const m = new Map();
        for (const o of items) m.set(o.metadata.namespace + '/' + o.metadata.name, P.table(c, g.r.kind, [o], { wide, allNs, noHeaders: true }).replace(/\s+\S+$/, ''));
        return { m, items };
      };
      let prev = snap();
      let quiet = 0;
      for (let t = 0; t < 120 && quiet < 20; t++) {
        c.tick(1);
        const cur = snap();
        let changed = false;
        for (const [k, line] of cur.m) {
          if (prev.m.get(k) !== line) {
            const o = cur.items.find((x) => x.metadata.namespace + '/' + x.metadata.name === k);
            out(P.table(c, g.r.kind, [o], { wide, allNs, noHeaders: true }) + '\n');
            changed = true;
          }
        }
        quiet = changed ? 0 : quiet + 1;
        prev = cur;
      }
      out('^C\n');
    }

    function explain(path) {
      const parts = path.split('.');
      const r = K.resource(parts[0]);
      if (!r) throw new Fail('error: the server doesn\'t have a resource type "' + parts[0] + '"');
      const S = K.schema;
      const resolve = (t) => (typeof t === 'string' && S.T[t] ? S.T[t] : t);
      let node = S.KINDS[r.kind];
      let typeName = r.kind;
      let fieldName = null;
      for (const p of parts.slice(1)) {
        let cur = resolve(node);
        if (Array.isArray(cur)) cur = resolve(cur[0]);
        if (!cur || typeof cur !== 'object' || !(p in cur)) throw new Fail('error: field "' + p + '" does not exist');
        node = cur[p];
        fieldName = p;
        typeName = typeLabel(node);
      }
      const tl = (t) => typeLabel(t);
      let body = 'GROUP:      ' + (r.group || '') + '\nKIND:       ' + r.kind + '\nVERSION:    ' + r.versions[0] + '\n\n';
      if (!r.group) body = body.replace('GROUP:      \n', '');
      if (fieldName) body += 'FIELD: ' + fieldName + ' <' + typeName + '>\n\n';
      body += 'DESCRIPTION:\n    ' + (DESC[(fieldName || r.kind)] || (fieldName ? 'See the Kubernetes API reference for ' + path + '.' : DESC[r.kind] || r.kind + ' object.')) + '\n';
      let cur = resolve(node);
      if (Array.isArray(cur)) cur = resolve(cur[0]);
      if (cur && typeof cur === 'object' && !Array.isArray(cur)) {
        body += '\nFIELDS:\n';
        for (const [k, v] of Object.entries(cur).sort((a, b) => a[0].localeCompare(b[0]))) body += '  ' + k + '\t<' + tl(v) + '>' + (REQ[k] ? ' -required-' : '') + '\n' + (DESC[k] ? '    ' + DESC[k] + '\n' : '') + '\n';
      }
      out(body);
      return 0;
    }

    /* ============================== запуск ============================== */
    c.syncCrds();
    const run = commands[cmd];
    if (!run) {
      const names = Object.keys(commands);
      const sug = names.filter((n) => U.lev(n, cmd) <= 2 || n.startsWith(cmd));
      err('error: unknown command "' + cmd + '" for "kubectl"' + (sug.length ? '\n\nDid you mean this?\n' + sug.map((s) => '\t' + s).join('\n') : '') + '\n');
      return 1;
    }
    try {
      return run() || 0;
    } catch (e) {
      if (e instanceof Fail) {
        err(e.message + '\n');
        return e.code;
      }
      if (e instanceof K.ApiError) {
        if (e.conn) {
          err(e.message + '\n');
          return 1;
        }
        err(errorText(e) + '\n');
        return 1;
      }
      throw e;
    }
  }

  function typeLabel(t) {
    if (Array.isArray(t)) return '[]' + typeLabel(t[0]);
    if (t === 's') return 'string';
    if (t === 'i') return 'integer';
    if (t === 'b') return 'boolean';
    if (t === 'q') return 'Quantity';
    if (t === 'is') return 'IntOrString';
    if (t === 'm') return 'map[string]string';
    if (t === '*') return 'Object';
    if (typeof t === 'string') return t;
    return 'Object';
  }
  const REQ = { containers: 1, image: 0, name: 0, selector: 0, template: 0, schedule: 1, jobTemplate: 1, roleRef: 1, port: 0 };
  const DESC = {
    Pod: 'Pod is a collection of containers that can run on a host. This resource is created by clients and scheduled onto hosts.',
    Deployment: 'Deployment enables declarative updates for Pods and ReplicaSets.',
    Service: 'Service is a named abstraction of software service (for example, mysql) consisting of local port (for example 3306) that the proxy listens on, and the selector that determines which pods will answer requests sent through the proxy.',
    containers: 'List of containers belonging to the pod. Containers cannot currently be added or removed. There must be at least one container in a Pod. Cannot be updated.',
    initContainers: 'List of initialization containers belonging to the pod. Init containers are executed in order prior to containers being started.',
    image: 'Container image name.',
    imagePullPolicy: 'Image pull policy. One of Always, Never, IfNotPresent. Defaults to Always if :latest tag is specified, or IfNotPresent otherwise.',
    command: 'Entrypoint array. Not executed within a shell. The container image\'s ENTRYPOINT is used if this is not provided.',
    args: 'Arguments to the entrypoint. The container image\'s CMD is used if this is not provided.',
    env: 'List of environment variables to set in the container. Cannot be updated.',
    envFrom: 'List of sources to populate environment variables in the container.',
    ports: 'List of ports to expose from the container.',
    resources: 'Compute Resources required by this container. Cannot be updated.',
    livenessProbe: 'Periodic probe of container liveness. Container will be restarted if the probe fails.',
    readinessProbe: 'Periodic probe of container service readiness. Container will be removed from service endpoints if the probe fails.',
    startupProbe: 'StartupProbe indicates that the Pod has successfully initialized. If specified, no other probes are executed until this completes successfully.',
    securityContext: 'SecurityContext defines the security options the container should be run with.',
    volumeMounts: 'Pod volumes to mount into the container\'s filesystem. Cannot be updated.',
    volumes: 'List of volumes that can be mounted by containers belonging to the pod.',
    nodeSelector: 'NodeSelector is a selector which must be true for the pod to fit on a node.',
    nodeName: 'NodeName indicates in which node this pod is scheduled. If empty, this pod is a candidate for scheduling by the scheduler.',
    tolerations: 'If specified, the pod\'s tolerations.',
    affinity: 'If specified, the pod\'s scheduling constraints',
    serviceAccountName: 'ServiceAccountName is the name of the ServiceAccount to use to run this pod.',
    automountServiceAccountToken: 'AutomountServiceAccountToken indicates whether a service account token should be automatically mounted.',
    restartPolicy: 'Restart policy for all containers within the pod. One of Always, OnFailure, Never.',
    replicas: 'Number of desired pods. This is a pointer to distinguish between explicit zero and not specified. Defaults to 1.',
    selector: 'Label selector for pods.',
    strategy: 'The deployment strategy to use to replace existing pods with new ones.',
    template: 'Template describes the pods that will be created.',
    schedule: 'The schedule in Cron format, see https://en.wikipedia.org/wiki/Cron.',
    runtimeClassName: 'RuntimeClassName refers to a RuntimeClass object in the node.k8s.io group, which should be used to run this pod.',
    priorityClassName: 'If specified, indicates the pod\'s priority.',
    hostNetwork: 'Host networking requested for this pod. Use the host\'s network namespace.',
    podSelector: 'podSelector selects the pods to which this NetworkPolicy object applies.',
    policyTypes: 'policyTypes is a list of rule types that the NetworkPolicy relates to. Valid options are ["Ingress"], ["Egress"], or ["Ingress", "Egress"].',
    readOnlyRootFilesystem: 'Whether this container has a read-only root filesystem. Default is false.',
    runAsNonRoot: 'Indicates that the container must run as a non-root user.',
    runAsUser: 'The UID to run the entrypoint of the container process.',
    allowPrivilegeEscalation: 'AllowPrivilegeEscalation controls whether a process can gain more privileges than its parent process.',
    privileged: 'Run container in privileged mode. Processes in privileged containers are essentially equivalent to root on the host.',
    capabilities: 'The capabilities to add/drop when running containers.',
  };

  const HELP = 'kubectl controls the Kubernetes cluster manager.\n\n Find more information at: https://kubernetes.io/docs/reference/kubectl/\n\nBasic Commands (Beginner):\n  create          Create a resource from a file or from stdin\n  expose          Take a replication controller, service, deployment or pod and expose it as a new Kubernetes service\n  run             Run a particular image on the cluster\n  set             Set specific features on objects\n\nBasic Commands (Intermediate):\n  explain         Get documentation for a resource\n  get             Display one or many resources\n  edit            Edit a resource on the server\n  delete          Delete resources by file names, stdin, resources and names, or by resources and label selector\n\nDeploy Commands:\n  rollout         Manage the rollout of a resource\n  scale           Set a new size for a deployment, replica set, or replication controller\n  autoscale       Auto-scale a deployment, replica set, stateful set, or replication controller\n\nCluster Management Commands:\n  cluster-info    Display cluster information\n  top             Display resource (CPU/memory) usage\n  cordon          Mark node as unschedulable\n  uncordon        Mark node as schedulable\n  drain           Drain node in preparation for maintenance\n  taint           Update the taints on one or more nodes\n\nTroubleshooting and Debugging Commands:\n  describe        Show details of a specific resource or group of resources\n  logs            Print the logs for a container in a pod\n  exec            Execute a command in a container\n  auth            Inspect authorization\n  events          List events\n\nAdvanced Commands:\n  apply           Apply a configuration to a resource by file name or stdin\n  patch           Update fields of a resource\n  replace         Replace a resource by file name or stdin\n  wait            Experimental: Wait for a specific condition on one or many resources\n\nSettings Commands:\n  label           Update the labels on a resource\n  annotate        Update the annotations on a resource\n\nOther Commands:\n  api-resources   Print the supported API resources on the server\n  api-versions    Print the supported API versions on the server, in the form of "group/version"\n  config          Modify kubeconfig files\n  version         Print the client and server version information\n\nUsage:\n  kubectl [flags] [options]\n';

  K.kubectl = kubectl;
  K.kubectlMerge = merge3;
})(typeof window !== 'undefined' ? window : globalThis);
