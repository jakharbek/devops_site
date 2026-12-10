/* =====================================================================================
 * DV.k8s.helm — Helm 4 в эмуляторе (выход в интернет закрыт, есть учебный репозиторий).
 *
 *   K.helm.run(c, argv, io, ctx) → код выхода; ctx = {fs (абсолютные пути), P (путь → абсолютный), host, tick}
 *
 * Учебный репозиторий https://charts.lab.local (имя при добавлении — любое): чарты nginx и redis в
 * нескольких версиях. Шаблоны чартов — функции JS: values чарта (+ -f, --set, --set-string,
 * --reuse-values) → манифесты с метками и аннотациями Helm. Релиз хранится, как у Helm, в Secret
 * sh.helm.release.v1.<имя>.v<ревизия> (type helm.sh/release.v1, метки owner/name/status/version), поэтому
 * его видно kubectl. Команды: version, repo add|list|update|remove, search repo, show values|chart|readme|all,
 * pull [--untar], template, install, upgrade [--install], rollback, uninstall [--keep-history], list|ls,
 * status, history, get values|manifest|notes|all, lint, env. Чарт можно установить из каталога после
 * helm pull --untar — тогда берутся его Chart.yaml и values.yaml.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const RU = (s, v) => (K.RU ? K.RU(s, v) : s); // перевод: lab/engine/i18n.js
  const U = K.util;

  const HELM_VERSION = 'v4.2.0';
  const REPO_URL = 'https://charts.lab.local';
  const clone = (v) => JSON.parse(JSON.stringify(v));
  class HelmError extends Error {}

  /* ------------------------------------ чарты ------------------------------------ */
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  function deepMerge(a, b) {
    const r = isObj(a) ? clone(a) : {};
    for (const [k, v] of Object.entries(b || {})) {
      if (v === null) delete r[k];
      else r[k] = isObj(v) && isObj(r[k]) ? deepMerge(r[k], v) : clone(v);
    }
    return r;
  }
  function names(rel, chart, v) {
    const full = v.fullnameOverride || (rel.includes(v.nameOverride || chart) ? rel : rel + '-' + (v.nameOverride || chart));
    return { full: full.slice(0, 63).replace(/-$/, ''), name: (v.nameOverride || chart).slice(0, 63) };
  }
  function labels(rel, ch, n, v) {
    return Object.assign({ 'app.kubernetes.io/instance': rel, 'app.kubernetes.io/managed-by': 'Helm', 'app.kubernetes.io/name': n.name, 'app.kubernetes.io/version': String(ch.appVersion), 'helm.sh/chart': ch.name + '-' + ch.version }, v.commonLabels || {});
  }
  const sel = (rel, n) => ({ 'app.kubernetes.io/instance': rel, 'app.kubernetes.io/name': n.name });

  const NGINX_VALUES = {
    replicaCount: 1,
    image: { repository: 'nginx', tag: '', pullPolicy: 'IfNotPresent' },
    nameOverride: '',
    fullnameOverride: '',
    serviceAccount: { create: true, name: '', automount: false },
    podLabels: {},
    podAnnotations: {},
    service: { type: 'ClusterIP', port: 80, nodePort: null },
    ingress: { enabled: false, className: 'nginx', host: 'chart-example.local', path: '/' },
    resources: {},
    readinessProbe: { enabled: true },
    nodeSelector: {},
    tolerations: [],
  };
  const REDIS_VALUES = {
    image: { repository: 'redis', tag: '', pullPolicy: 'IfNotPresent' },
    nameOverride: '',
    fullnameOverride: '',
    auth: { enabled: false, password: '' },
    replicaCount: 1,
    service: { type: 'ClusterIP', port: 6379 },
    persistence: { enabled: false, size: '1Gi', storageClass: '' },
    resources: {},
    nodeSelector: {},
    tolerations: [],
  };

  function renderNginx(rel, ns, ch, v) {
    const n = names(rel, 'nginx', v);
    const L = labels(rel, ch, n, v);
    const S = sel(rel, n);
    const out = [];
    const saName = v.serviceAccount.create ? v.serviceAccount.name || n.full : v.serviceAccount.name || 'default';
    if (v.serviceAccount.create) out.push({ file: 'nginx/templates/serviceaccount.yaml', obj: { apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: saName, labels: L }, automountServiceAccountToken: !!v.serviceAccount.automount } });
    const svc = { apiVersion: 'v1', kind: 'Service', metadata: { name: n.full, labels: L }, spec: { type: v.service.type, ports: [{ port: Number(v.service.port), targetPort: 'http', protocol: 'TCP', name: 'http' }], selector: S } };
    if (v.service.nodePort && v.service.type === 'NodePort') svc.spec.ports[0].nodePort = Number(v.service.nodePort);
    out.push({ file: 'nginx/templates/service.yaml', obj: svc });
    const c = { name: 'nginx', image: v.image.repository + ':' + (v.image.tag || ch.appVersion), imagePullPolicy: v.image.pullPolicy, ports: [{ name: 'http', containerPort: 80, protocol: 'TCP' }] };
    if (v.readinessProbe && v.readinessProbe.enabled) c.readinessProbe = { httpGet: { path: '/', port: 'http' } };
    if (v.resources && Object.keys(v.resources).length) c.resources = clone(v.resources);
    const podSpec = { serviceAccountName: saName, containers: [c] };
    if (Object.keys(v.nodeSelector || {}).length) podSpec.nodeSelector = clone(v.nodeSelector);
    if ((v.tolerations || []).length) podSpec.tolerations = clone(v.tolerations);
    const tplMeta = { labels: Object.assign({}, L, v.podLabels || {}) };
    if (Object.keys(v.podAnnotations || {}).length) tplMeta.annotations = clone(v.podAnnotations);
    out.push({ file: 'nginx/templates/deployment.yaml', obj: { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: n.full, labels: L }, spec: { replicas: Number(v.replicaCount), selector: { matchLabels: S }, template: { metadata: tplMeta, spec: podSpec } } } });
    if (v.ingress && v.ingress.enabled) out.push({ file: 'nginx/templates/ingress.yaml', obj: { apiVersion: 'networking.k8s.io/v1', kind: 'Ingress', metadata: { name: n.full, labels: L }, spec: { ingressClassName: v.ingress.className, rules: [{ host: v.ingress.host, http: { paths: [{ path: v.ingress.path || '/', pathType: 'Prefix', backend: { service: { name: n.full, port: { number: Number(v.service.port) } } } }] } }] } } });
    const notes = v.ingress && v.ingress.enabled
      ? '1. Get the application URL by running these commands:\n  http://' + v.ingress.host + (v.ingress.path || '/') + '\n'
      : v.service.type === 'NodePort'
        ? '1. Get the application URL by running these commands:\n  export NODE_PORT=$(kubectl get --namespace ' + ns + ' -o jsonpath="{.spec.ports[0].nodePort}" services ' + n.full + ')\n  export NODE_IP=$(kubectl get nodes --namespace ' + ns + ' -o jsonpath="{.items[0].status.addresses[0].address}")\n  echo http://$NODE_IP:$NODE_PORT\n'
        : '1. Get the application URL by running these commands:\n  export POD_NAME=$(kubectl get pods --namespace ' + ns + ' -l "app.kubernetes.io/name=' + n.name + ',app.kubernetes.io/instance=' + rel + '" -o jsonpath="{.items[0].metadata.name}")\n  echo "Visit http://127.0.0.1:8080 to use your application"\n  kubectl --namespace ' + ns + ' port-forward $POD_NAME 8080:80\n';
    return { objs: out, notes };
  }
  function renderRedis(rel, ns, ch, v) {
    const n = names(rel, 'redis', v);
    const L = labels(rel, ch, n, v);
    const S = sel(rel, n);
    const out = [];
    if (v.auth.enabled) {
      if (!v.auth.password) throw new HelmError('execution error at (redis/templates/secret.yaml:9:15): auth.password is required when auth.enabled=true');
      out.push({ file: 'redis/templates/secret.yaml', obj: { apiVersion: 'v1', kind: 'Secret', metadata: { name: n.full, labels: L }, type: 'Opaque', data: { 'redis-password': U.b64enc(String(v.auth.password)) } } });
    }
    out.push({ file: 'redis/templates/service.yaml', obj: { apiVersion: 'v1', kind: 'Service', metadata: { name: n.full, labels: L }, spec: { type: v.service.type, ports: [{ name: 'redis', port: Number(v.service.port), targetPort: 'redis' }], selector: S } } });
    if (v.persistence.enabled) {
      const pvc = { apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: n.full + '-data', labels: L }, spec: { accessModes: ['ReadWriteOnce'], resources: { requests: { storage: v.persistence.size } } } };
      if (v.persistence.storageClass) pvc.spec.storageClassName = v.persistence.storageClass;
      out.push({ file: 'redis/templates/pvc.yaml', obj: pvc });
    }
    const c = { name: 'redis', image: v.image.repository + ':' + (v.image.tag || ch.appVersion), imagePullPolicy: v.image.pullPolicy, ports: [{ name: 'redis', containerPort: 6379 }] };
    if (v.auth.enabled) {
      c.args = ['--requirepass', '$(REDIS_PASSWORD)'];
      c.command = ['redis-server'];
      c.env = [{ name: 'REDIS_PASSWORD', valueFrom: { secretKeyRef: { name: n.full, key: 'redis-password' } } }];
    }
    if (v.resources && Object.keys(v.resources).length) c.resources = clone(v.resources);
    const podSpec = { containers: [c] };
    if (v.persistence.enabled) {
      c.volumeMounts = [{ name: 'data', mountPath: '/data' }];
      podSpec.volumes = [{ name: 'data', persistentVolumeClaim: { claimName: n.full + '-data' } }];
    }
    if (Object.keys(v.nodeSelector || {}).length) podSpec.nodeSelector = clone(v.nodeSelector);
    if ((v.tolerations || []).length) podSpec.tolerations = clone(v.tolerations);
    out.push({ file: 'redis/templates/deployment.yaml', obj: { apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: n.full, labels: L }, spec: { replicas: Number(v.replicaCount), selector: { matchLabels: S }, template: { metadata: { labels: L }, spec: podSpec } } } });
    return { objs: out, notes: '** Please be patient while the chart is being deployed **\n\nRedis can be accessed on the following DNS name from within your cluster:\n\n    ' + n.full + '.' + ns + '.svc.cluster.local\n\nTo connect to your Redis server:\n\n    kubectl run --namespace ' + ns + ' redis-client --rm -it --restart=Never --image redis:' + (v.image.tag || ch.appVersion) + ' -- redis-cli -h ' + n.full + '\n' };
  }

  const CHARTS = {
    nginx: {
      description: RU('NGINX web server — учебный чарт эмулятора'),
      versions: [{ version: '1.4.0', appVersion: '1.29.3' }, { version: '1.3.2', appVersion: '1.28.0' }, { version: '1.2.0', appVersion: '1.27.5' }],
      values: NGINX_VALUES,
      render: renderNginx,
      templates: ['_helpers.tpl', 'NOTES.txt', 'deployment.yaml', 'ingress.yaml', 'service.yaml', 'serviceaccount.yaml'],
    },
    redis: {
      description: RU('Redis in-memory data store — учебный чарт эмулятора'),
      versions: [{ version: '2.1.0', appVersion: '8.2' }, { version: '2.0.0', appVersion: '8.0' }, { version: '1.9.0', appVersion: '7.4' }],
      values: REDIS_VALUES,
      render: renderRedis,
      templates: ['_helpers.tpl', 'NOTES.txt', 'deployment.yaml', 'pvc.yaml', 'secret.yaml', 'service.yaml'],
    },
  };
  function chartMeta(name, ver) {
    const ch = CHARTS[name];
    return { apiVersion: 'v2', name, description: ch.description, type: 'application', version: ver.version, appVersion: ver.appVersion, home: REPO_URL, maintainers: [{ name: RU('DevOps по косточкам') }] };
  }

  /* --------------------------------- значения --------------------------------- */
  function typed(s, asString) {
    if (asString) return s;
    if (s === 'true') return true;
    if (s === 'false') return false;
    if (s === 'null') return null;
    if (/^-?\d+$/.test(s) && String(Number(s)) === s) return Number(s);
    return s;
  }
  function splitUnescaped(s, ch) {
    const out = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && s[i + 1] === ch) {
        cur += ch;
        i++;
      } else if (s[i] === ch) {
        out.push(cur);
        cur = '';
      } else cur += s[i];
    }
    out.push(cur);
    return out;
  }
  function setPath(obj, path, val) {
    const parts = [];
    for (const seg of splitUnescaped(path, '.')) {
      const m = /^([^[]*)((\[\d+\])*)$/.exec(seg);
      if (!m) throw new HelmError('failed parsing --set data: key "' + path + '" has no value');
      if (m[1]) parts.push(m[1]);
      for (const ix of (m[2].match(/\d+/g) || [])) parts.push(Number(ix));
    }
    let cur = obj;
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      if (last) {
        if (Array.isArray(cur) && typeof p === 'number') {
          while (cur.length < p) cur.push(null);
        }
        cur[p] = val;
        return;
      }
      const nextIsIdx = typeof parts[i + 1] === 'number';
      if (cur[p] === undefined || cur[p] === null || typeof cur[p] !== 'object') cur[p] = nextIsIdx ? [] : {};
      cur = cur[p];
    });
  }
  function parseSets(list, asString, into) {
    for (const s of list) {
      for (const kv of splitUnescaped(s, ',')) {
        const i = kv.indexOf('=');
        if (i < 0) throw new HelmError('failed parsing --set data: key "' + kv + '" has no value');
        const key = kv.slice(0, i);
        let raw = kv.slice(i + 1);
        let val;
        if (/^\{.*\}$/.test(raw)) val = raw.slice(1, -1).split(',').filter((x) => x !== '').map((x) => typed(x, asString));
        else val = typed(raw, asString);
        setPath(into, key, val);
      }
    }
    return into;
  }

  /* ------------------------------ хранилище релизов ------------------------------ */
  function releases(c, ns) {
    const out = [];
    for (const s of c.list('Secret', ns || undefined)) {
      if (s.type !== 'helm.sh/release.v1') continue;
      try {
        out.push(JSON.parse(U.b64dec(s.data.release)));
      } catch (e) {
        /* повреждённый релиз пропускаем */
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name) || a.version - b.version);
  }
  function saveRelease(c, r) {
    const name = 'sh.helm.release.v1.' + r.name + '.v' + r.version;
    const body = { apiVersion: 'v1', kind: 'Secret', type: 'helm.sh/release.v1', metadata: { name, namespace: r.namespace, labels: { modifiedAt: String(Math.floor(c.time / 1000)), name: r.name, owner: 'helm', status: r.info.status, version: String(r.version) } }, data: { release: U.b64enc(JSON.stringify(r)) } };
    const cur = c.get('Secret', r.namespace, name);
    if (cur) {
      cur.data = body.data;
      cur.metadata.labels = body.metadata.labels;
      c.put(cur);
    } else c.create(body, { namespace: r.namespace, noReconcile: true });
  }
  const history = (c, ns, name) => releases(c, ns).filter((r) => r.name === name);
  const current = (c, ns, name) => {
    const h = history(c, ns, name).filter((r) => r.info.status !== 'uninstalled');
    return h.filter((r) => r.info.status === 'deployed').pop() || h.pop() || null;
  };

  /* ----------------------------------- вывод ----------------------------------- */
  const pad = (rows) => {
    const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
    return rows.map((r) => r.map((x, i) => (i === r.length - 1 ? String(x) : String(x).padEnd(w[i]) + '\t')).join('').replace(/\s+$/, '')).join('\n') + '\n';
  };
  const stamp = (t) => {
    const d = new Date(t);
    const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()];
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()];
    return DAY + ' ' + MON + ' ' + String(d.getUTCDate()).padStart(2, ' ') + ' ' + d.toISOString().slice(11, 19) + ' ' + d.getUTCFullYear();
  };
  const longStamp = (t) => new Date(t).toISOString().replace('T', ' ').replace(/\.(\d+)Z$/, (m, ms) => '.' + ms.padEnd(9, '0') + ' +0000 UTC');
  const manifestText = (objs) => objs.map((x) => '---\n# Source: ' + x.file + '\n' + DV.yaml.stringify(x.obj)).join('');
  function statusText(r, showNotes) {
    let s = 'NAME: ' + r.name + '\nLAST DEPLOYED: ' + stamp(r.info.last_deployed) + '\nNAMESPACE: ' + r.namespace + '\nSTATUS: ' + r.info.status + '\nREVISION: ' + r.version + '\n';
    if (r.info.description && r.info.status !== 'deployed') s += 'DESCRIPTION: ' + r.info.description + '\n';
    s += 'TEST SUITE: None\n';
    if (showNotes !== false && r.info.notes) s += 'NOTES:\n' + r.info.notes;
    return s;
  }

  /* ----------------------------------- команда ----------------------------------- */
  function run(c, argv, io, ctx) {
    try {
      return main(c, argv, io, ctx);
    } catch (e) {
      if (e instanceof HelmError) {
        io.err('Error: ' + e.message + '\n');
        return 1;
      }
      if (e instanceof K.ApiError) {
        io.err('Error: ' + e.message + '\n');
        return 1;
      }
      throw e;
    }
  }

  const VALUE_FLAGS = new Set(['namespace', 'n', 'set', 'set-string', 'values', 'f', 'version', 'output', 'o', 'timeout', 'kube-context', 'kubeconfig', 'description', 'max', 'filter', 'l', 'selector', 'revision', 'untardir', 'd', 'destination', 'show-only', 's', 'post-renderer', 'username', 'password', 'name-template', 'max-history']);
  const SHORT = { n: 'namespace', f: 'values', o: 'output', a: 'all', A: 'all-namespaces', q: 'short', l: 'selector', s: 'show-only', d: 'destination', g: 'generate-name', m: 'max' };

  function parse(args) {
    const F = {};
    const pos = [];
    const add = (k, v) => {
      if (['set', 'set-string', 'values', 'show-only'].includes(k)) (F[k] = F[k] || []).push(v);
      else F[k] = v;
    };
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--') {
        pos.push(...args.slice(i + 1));
        break;
      }
      let m;
      if ((m = /^--([\w-]+)(?:=(.*))?$/.exec(a))) {
        const k = m[1];
        if (m[2] !== undefined) add(k, m[2]);
        else if (VALUE_FLAGS.has(k)) add(k, args[++i]);
        else add(k, true);
      } else if ((m = /^-(\w)(.*)$/.exec(a))) {
        const k = SHORT[m[1]] || m[1];
        if (VALUE_FLAGS.has(k) || VALUE_FLAGS.has(m[1])) add(k, m[2] ? m[2].replace(/^=/, '') : args[++i]);
        else add(k, true);
      } else pos.push(a);
    }
    return { F, pos };
  }

  function main(c, argv, io, ctx) {
    const { F, pos } = parse(argv);
    const fs = ctx.fs;
    const P = ctx.P;
    const cmd = pos.shift();
    const ns = F.namespace || (ctx.session && ctx.session.ns) || 'default';
    const repoFile = '/root/.config/helm/repositories.yaml';
    const repos = () => {
      const t = fs.read(repoFile);
      if (!t) return [];
      try {
        return (DV.yaml.parse(t) || {}).repositories || [];
      } catch (e) {
        return [];
      }
    };
    const saveRepos = (list) => fs.write(repoFile, DV.yaml.stringify({ apiVersion: '', generated: '0001-01-01T00:00:00Z', repositories: list }));
    const needCluster = () => {
      if (ctx.host !== 'controlplane') throw new HelmError('Kubernetes cluster unreachable: Get "http://localhost:8080/version": dial tcp 127.0.0.1:8080: connect: connection refused');
    };

    /** Чарт по ссылке: repo/name, каталог после pull или .tgz. */
    const resolveChart = (ref, version) => {
      if (!ref) throw new HelmError('"helm ' + cmd + '" requires 2 arguments');
      if (/^(oci|https?):\/\//.test(ref)) throw new HelmError('failed to fetch ' + ref + ' : dial tcp: lookup ' + ref.replace(/^\w+:\/\//, '').split('/')[0] + RU(': no such host (в эмуляторе нет интернета — используйте учебный репозиторий ') + REPO_URL + ')');
      const dir = P(ref);
      if (ref.startsWith('.') || ref.startsWith('/') || fs.isDir(dir)) {
        const cy = fs.read(dir.replace(/\/$/, '') + '/Chart.yaml');
        if (cy === null) {
          if (ref.includes('/') && !ref.startsWith('.') && !ref.startsWith('/')) {
            /* это repo/chart */
          } else throw new HelmError('path "' + ref + '" not found');
        } else {
          const meta = DV.yaml.parse(cy) || {};
          if (!CHARTS[meta.name]) throw new HelmError(RU('эмулятор умеет устанавливать только учебные чарты nginx и redis (Chart.yaml: name ') + meta.name + ')');
          let vals = clone(CHARTS[meta.name].values);
          const vt = fs.read(dir.replace(/\/$/, '') + '/values.yaml');
          if (vt) vals = DV.yaml.parse(vt) || {};
          return { name: meta.name, version: String(meta.version), appVersion: String(meta.appVersion), values: vals, local: true };
        }
      }
      const [repoName, chartName] = ref.split('/');
      if (!chartName) throw new HelmError('non-absolute URLs should be in form of repo_name/path_to_chart, got: ' + ref);
      const r = repos().find((x) => x.name === repoName);
      if (!r) throw new HelmError('repo ' + repoName + ' not found');
      const ch = CHARTS[chartName];
      if (!ch) throw new HelmError('chart "' + chartName + '" matching ' + (version || '') + ' not found in ' + repoName + ' index. (try \'helm repo update\'): no chart name found');
      const v = version ? ch.versions.find((x) => x.version === String(version).replace(/^v/, '')) : ch.versions[0];
      if (!v) throw new HelmError('chart "' + chartName + '" matching ' + version + ' not found in ' + repoName + ' index. (try \'helm repo update\'): no chart version found for ' + chartName + '-' + version);
      return { name: chartName, version: v.version, appVersion: v.appVersion, values: clone(ch.values) };
    };
    const userValues = () => {
      let v = {};
      for (const f of F.values || []) {
        const t = fs.read(P(f));
        if (t === null) throw new HelmError('open ' + f + ': no such file or directory');
        let doc;
        try {
          doc = DV.yaml.parse(t) || {};
        } catch (e) {
          throw new HelmError('failed to parse ' + f + ': error converting YAML to JSON: ' + e.message);
        }
        v = deepMerge(v, doc);
      }
      parseSets(F.set || [], false, v);
      parseSets(F['set-string'] || [], true, v);
      return v;
    };
    const render = (rel, rns, chart, vals) => {
      const full = deepMerge(chart.values, vals);
      const res = CHARTS[chart.name].render(rel, rns, chart, full);
      for (const x of res.objs) {
        const r = K.byKind.get(x.obj.kind);
        if (r && r.namespaced) x.obj.metadata.namespace = rns;
        x.obj.metadata.annotations = Object.assign({}, x.obj.metadata.annotations, { 'meta.helm.sh/release-name': rel, 'meta.helm.sh/release-namespace': rns });
      }
      return res;
    };
    const objKey = (o) => o.kind + '/' + (o.metadata.namespace || '') + '/' + o.metadata.name;
    const applyObjs = (rel, rns, objs, prevObjs, opts) => {
      const keep = new Set(objs.map((x) => objKey(x.obj)));
      for (const { obj } of objs) {
        const live = c.get(obj.kind, obj.metadata.namespace, obj.metadata.name);
        if (!live) c.create(obj, { namespace: rns, noReconcile: true });
        else {
          const owner = (live.metadata.annotations || {})['meta.helm.sh/release-name'];
          if (owner !== rel && !opts.adopt) throw new HelmError((opts.verb || 'INSTALLATION') + ' FAILED: Unable to continue with ' + (opts.verb === 'UPGRADE' ? 'update' : 'install') + ': ' + obj.kind + ' "' + obj.metadata.name + '" in namespace "' + rns + '" exists and cannot be imported into the current release: invalid ownership metadata; label validation error: missing key "app.kubernetes.io/managed-by": must be set to "Helm"; annotation validation error: missing key "meta.helm.sh/release-name": must be set to "' + rel + '"; annotation validation error: missing key "meta.helm.sh/release-namespace": must be set to "' + rns + '"');
          const merged = K.smp(K.publicView(live), obj);
          delete merged.metadata.resourceVersion;
          if (live.status) merged.status = live.status;
          // поля, убранные из чарта (например, replicas под HPA), не трогаем — как трёхстороннее слияние
          c.update(merged, { namespace: rns, noReconcile: true });
        }
      }
      for (const { obj } of prevObjs || []) {
        if (keep.has(objKey(obj))) continue;
        if (c.get(obj.kind, obj.metadata.namespace, obj.metadata.name)) c.remove(obj.kind, obj.metadata.namespace, obj.metadata.name, { noReconcile: true });
      }
      c.reconcile();
    };
    const waitReady = (objs, timeoutSec) => {
      const ready = () => objs.every(({ obj }) => {
        if (obj.kind !== 'Deployment') return true;
        const d = c.get('Deployment', obj.metadata.namespace, obj.metadata.name);
        return d && d.status && (d.status.readyReplicas || 0) >= (d.spec.replicas || 0) && (d.status.updatedReplicas || 0) >= (d.spec.replicas || 0);
      });
      for (let i = 0; i < timeoutSec; i++) {
        if (ready()) return true;
        ctx.tick(1);
      }
      return ready();
    };
    const timeoutOf = () => {
      const m = /^(\d+)(m|s)?/.exec(String(F.timeout || '5m'));
      return m ? Number(m[1]) * (m[2] === 'm' ? 60 : 1) : 300;
    };
    const outFmt = (obj, table) => {
      if (F.output === 'json') io.out(JSON.stringify(obj) + '\n');
      else if (F.output === 'yaml') io.out(DV.yaml.stringify(obj));
      else io.out(table());
    };

    switch (cmd) {
      case undefined:
      case 'help':
        io.out(RU('The Kubernetes package manager\n\nCommon actions for Helm:\n\n- helm search:    search for charts\n- helm pull:      download a chart to your local directory to view\n- helm install:   upload the chart to Kubernetes\n- helm list:      list releases of charts\n\nUsage:\n  helm [command]\n\nAvailable Commands:\n  env         helm client environment information\n  get         download extended information of a named release\n  history     fetch release history\n  install     install a chart\n  lint        examine a chart for possible issues\n  list        list releases\n  pull        download a chart from a repository and (optionally) unpack it in local directory\n  repo        add, list, remove, update, and index chart repositories\n  rollback    roll back a release to a previous revision\n  search      search for a keyword in charts\n  show        show information of a chart\n  status      display the status of the named release\n  template    locally render templates\n  uninstall   uninstall a release\n  upgrade     upgrade a release\n  version     print the helm version information\n\nВ эмуляторе нет интернета: добавьте учебный репозиторий — helm repo add lab ') + REPO_URL + '\n');
        return 0;
      case 'version':
        io.out(F.short ? HELM_VERSION + '+g7a7b3e2\n' : 'version.BuildInfo{Version:"' + HELM_VERSION + '", GitCommit:"7a7b3e2d1c4f5a6b8c9d0e1f2a3b4c5d6e7f8a9b", GitTreeState:"clean", GoVersion:"go1.25.4", KubeClientVersion:"v1.35"}\n');
        return 0;
      case 'env':
        io.out('HELM_BIN="helm"\nHELM_CACHE_HOME="/root/.cache/helm"\nHELM_CONFIG_HOME="/root/.config/helm"\nHELM_DATA_HOME="/root/.local/share/helm"\nHELM_NAMESPACE="' + ns + '"\nHELM_REPOSITORY_CONFIG="' + repoFile + '"\n');
        return 0;
      case 'repo': {
        const sub = pos.shift();
        const list = repos();
        if (sub === 'add') {
          const [name, url] = pos;
          if (!name || !url) throw new HelmError('"helm repo add" requires 2 arguments\n\nUsage:  helm repo add [NAME] [URL] [flags]');
          if (url.replace(/\/$/, '') !== REPO_URL) throw new HelmError('looks like "' + url + '" is not a valid chart repository or cannot be reached: Get "' + url.replace(/\/$/, '') + '/index.yaml": dial tcp: lookup ' + url.replace(/^\w+:\/\//, '').split('/')[0] + RU(': no such host\n(в эмуляторе нет интернета; доступен учебный репозиторий ') + REPO_URL + ')');
          const ex = list.find((x) => x.name === name);
          if (ex) {
            if (ex.url === url.replace(/\/$/, '') && !F['force-update']) {
              io.out('"' + name + '" already exists with the same configuration, skipping\n');
              return 0;
            }
            if (!F['force-update']) throw new HelmError('repository name (' + name + ') already exists, please specify a different name');
          }
          saveRepos(list.filter((x) => x.name !== name).concat([{ name, url: url.replace(/\/$/, ''), caFile: '', certFile: '', keyFile: '', insecure_skip_tls_verify: false, pass_credentials_all: false }]));
          io.out('"' + name + '" has been added to your repositories\n');
          return 0;
        }
        if (sub === 'list' || sub === 'ls') {
          if (!list.length) throw new HelmError('no repositories to show');
          outFmt(list.map((x) => ({ name: x.name, url: x.url })), () => pad([['NAME', 'URL']].concat(list.map((x) => [x.name, x.url]))));
          return 0;
        }
        if (sub === 'update' || sub === 'up') {
          if (!list.length) throw new HelmError('no repositories found. You must add one before updating');
          io.out('Hang tight while we grab the latest from your chart repositories...\n' + list.filter((x) => !pos.length || pos.includes(x.name)).map((x) => '...Successfully got an update from the "' + x.name + '" chart repository\n').join('') + 'Update Complete. ⎈Happy Helming!⎈\n');
          return 0;
        }
        if (sub === 'remove' || sub === 'rm') {
          for (const n of pos) {
            if (!list.find((x) => x.name === n)) throw new HelmError('no repo named "' + n + '" found');
            saveRepos(repos().filter((x) => x.name !== n));
            io.out('"' + n + '" has been removed from your repositories\n');
          }
          return 0;
        }
        throw new HelmError('unknown command "' + (sub || '') + '" for "helm repo"');
      }
      case 'search': {
        const sub = pos.shift();
        if (sub === 'hub') throw new HelmError(RU('failed to search Artifact Hub: Get "https://artifacthub.io/api/v1/packages/search": dial tcp: lookup artifacthub.io: no such host (в эмуляторе нет интернета; используйте helm search repo)'));
        if (sub !== 'repo') throw new HelmError('unknown command "' + (sub || '') + '" for "helm search"');
        const list = repos();
        if (!list.length) throw new HelmError('no repositories configured');
        const kw = (pos[0] || '').toLowerCase();
        const rows = [['NAME', 'CHART VERSION', 'APP VERSION', 'DESCRIPTION']];
        for (const r of list) for (const [n, ch] of Object.entries(CHARTS)) {
          const full = r.name + '/' + n;
          if (kw && !full.toLowerCase().includes(kw) && !ch.description.toLowerCase().includes(kw)) continue;
          for (const v of F.versions ? ch.versions : ch.versions.slice(0, 1)) {
            if (F.version && !versionMatch(v.version, F.version)) continue;
            rows.push([full, v.version, v.appVersion, ch.description]);
          }
        }
        if (rows.length === 1) {
          io.out('No results found\n');
          return 0;
        }
        io.out(pad(rows));
        return 0;
      }
      case 'show':
      case 'inspect': {
        const sub = pos.shift();
        const ch = resolveChart(pos[0], F.version);
        const meta = chartMeta(ch.name, ch);
        const vals = DV.yaml.stringify(ch.values);
        if (sub === 'values') io.out(vals);
        else if (sub === 'chart') io.out(DV.yaml.stringify(meta));
        else if (sub === 'readme') io.out(readme(ch));
        else if (sub === 'all') io.out(DV.yaml.stringify(meta) + '---\n' + vals + '---\n' + readme(ch));
        else if (sub === 'crds') io.out('');
        else throw new HelmError('unknown command "' + (sub || '') + '" for "helm show"');
        return 0;
      }
      case 'pull':
      case 'fetch': {
        const ch = resolveChart(pos[0], F.version);
        const dest = P(F.untardir || F.destination || '.');
        const base = dest.replace(/\/$/, '') + '/' + ch.name;
        if (F.untar) {
          if (fs.isDir(base)) throw new HelmError('failed to untar: a file or directory with the name ' + base + ' already exists');
          fs.write(base + '/Chart.yaml', DV.yaml.stringify(chartMeta(ch.name, ch)));
          fs.write(base + '/values.yaml', '# Default values for ' + ch.name + '.\n# This is a YAML-formatted file.\n' + DV.yaml.stringify(ch.values));
          fs.write(base + '/README.md', readme(ch));
          fs.write(base + '/.helmignore', '.DS_Store\n.git/\n*.tmp\n');
          for (const t of CHARTS[ch.name].templates) fs.write(base + '/templates/' + t, templateText(ch.name, t));
        } else fs.write(dest.replace(/\/$/, '') + '/' + ch.name + '-' + ch.version + '.tgz', RU('\x1f\x8b(архив чарта ') + ch.name + '-' + ch.version + ')');
        return 0;
      }
      case 'lint': {
        const dir = P(pos[0] || '.');
        const cy = fs.read(dir + '/Chart.yaml');
        io.out('==> Linting ' + (pos[0] || '.') + '\n');
        if (cy === null) {
          io.out('Error unable to check Chart.yaml file in chart: stat ' + dir + '/Chart.yaml: no such file or directory\n\nError: 1 chart(s) linted, 1 chart(s) failed\n');
          return 1;
        }
        let bad = null;
        try {
          DV.yaml.parse(cy);
          DV.yaml.parse(fs.read(dir + '/values.yaml') || '');
        } catch (e) {
          bad = e.message;
        }
        io.out('[INFO] Chart.yaml: icon is recommended\n' + (bad ? '[ERROR] values.yaml: unable to parse YAML: ' + bad + '\n\nError: 1 chart(s) linted, 1 chart(s) failed\n' : '\n1 chart(s) linted, 0 chart(s) failed\n'));
        return bad ? 1 : 0;
      }
      case 'template': {
        let [rel, ref] = pos;
        if (pos.length === 1 || F['generate-name']) {
          ref = pos[pos.length - 1];
          rel = ref.split('/').pop() + '-' + Math.floor(c.time / 1000);
        }
        const ch = resolveChart(ref, F.version);
        const r = render(rel || 'release-name', ns, ch, userValues());
        let objs = r.objs;
        if (F['show-only']) {
          objs = objs.filter((x) => F['show-only'].some((s) => x.file.endsWith(s.replace(/^templates\//, 'templates/'))));
          if (!objs.length) throw new HelmError('could not find template ' + F['show-only'][0] + ' in chart');
        }
        io.out(manifestText(objs));
        return 0;
      }
      case 'install':
      case 'upgrade': {
        needCluster();
        const isUp = cmd === 'upgrade';
        const verb = isUp ? 'UPGRADE' : 'INSTALLATION';
        let rel = pos[0];
        let ref = pos[1];
        if (!isUp && (F['generate-name'] || pos.length === 1)) {
          if (pos.length !== 1) throw new HelmError('INSTALLATION FAILED: expected at most two arguments, unexpected arguments: ' + pos.slice(1).join(', '));
          if (!F['generate-name']) throw new HelmError('INSTALLATION FAILED: must either provide a name or specify --generate-name');
          ref = pos[0];
          rel = ref.split('/').pop() + '-' + Math.floor(c.time / 1000);
        }
        if (!rel || !ref) throw new HelmError('"helm ' + cmd + '" requires 2 arguments\n\nUsage:  helm ' + cmd + ' [' + (isUp ? 'RELEASE' : 'NAME') + '] [CHART] [flags]');
        if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(rel) || rel.length > 53) throw new HelmError(verb + ' FAILED: release name "' + rel + '": invalid release name, must match regex ^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$ and the length must not be longer than 53');
        if (!c.get('Namespace', '', ns)) {
          if (F['create-namespace'] && !F['dry-run']) c.create({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: ns } });
          else if (!F['create-namespace']) throw new HelmError(verb + ' FAILED: create: failed to create: namespaces "' + ns + '" not found');
        }
        const prev = current(c, ns, rel);
        const hist = history(c, ns, rel);
        if (isUp && !prev && !F.install) throw new HelmError('UPGRADE FAILED: "' + rel + '" has no deployed releases');
        if (!isUp && prev) throw new HelmError('INSTALLATION FAILED: cannot reuse a name that is still in use');
        const installing = !prev;
        let ch;
        let uv;
        let r;
        try {
          ch = resolveChart(ref, F.version);
          uv = userValues();
          if (prev && (F['reuse-values'] || F['reset-then-reuse-values'])) uv = deepMerge(prev.config, uv);
          r = render(rel, ns, ch, uv);
        } catch (e) {
          if (e instanceof HelmError && !/FAILED:/.test(e.message)) throw new HelmError(verb + ' FAILED: ' + e.message);
          throw e;
        }
        const version = installing ? (hist.length ? hist[hist.length - 1].version + 1 : 1) : prev.version + 1;
        const relObj = {
          name: rel, namespace: ns, version,
          info: { first_deployed: installing ? c.time : prev.info.first_deployed, last_deployed: c.time, deleted: '', description: installing ? 'Install complete' : 'Upgrade complete', status: 'deployed', notes: r.notes },
          chart: { metadata: chartMeta(ch.name, ch), values: ch.values },
          config: uv,
          manifest: manifestText(r.objs),
          objs: r.objs,
        };
        if (F['dry-run']) {
          relObj.info.status = 'pending-' + (installing ? 'install' : 'upgrade');
          relObj.info.description = 'Dry run complete';
          io.out(statusText(relObj, false).replace('TEST SUITE: None\n', 'TEST SUITE: None\nHOOKS:\nMANIFEST:\n' + relObj.manifest) + 'NOTES:\n' + r.notes);
          return 0;
        }
        try {
          applyObjs(rel, ns, r.objs, prev ? prev.objs : [], { verb, adopt: F['take-ownership'] });
        } catch (e) {
          if (e instanceof K.ApiError) {
            relObj.info.status = 'failed';
            relObj.info.description = 'Release "' + rel + '" failed: ' + e.message;
            saveRelease(c, relObj);
            throw new HelmError(verb + ' FAILED: ' + e.message);
          }
          throw e;
        }
        if (F.wait || F.atomic || F['rollback-on-failure']) {
          if (!waitReady(r.objs, timeoutOf())) {
            relObj.info.status = 'failed';
            relObj.info.description = 'Release "' + rel + '" failed: context deadline exceeded';
            saveRelease(c, relObj);
            if ((F.atomic || F['rollback-on-failure']) && prev) {
              doRollback(prev, 'Rollback to ' + prev.version);
              throw new HelmError((isUp ? 'UPGRADE' : 'INSTALLATION') + ' FAILED: release ' + rel + ' failed, and has been rolled back due to atomic being set: context deadline exceeded');
            }
            if (F.atomic || F['rollback-on-failure']) {
              applyObjs(rel, ns, [], r.objs, {});
              throw new HelmError('INSTALLATION FAILED: release ' + rel + ' failed, and has been uninstalled due to atomic being set: context deadline exceeded');
            }
            throw new HelmError(verb + ' FAILED: context deadline exceeded');
          }
        }
        if (prev) {
          prev.info.status = 'superseded';
          saveRelease(c, prev);
        }
        saveRelease(c, relObj);
        if (isUp && installing) io.out('Release "' + rel + '" does not exist. Installing it now.\n');
        else if (isUp) io.out('Release "' + rel + '" has been upgraded. Happy Helming!\n');
        io.out(statusText(relObj));
        return 0;
      }
      case 'rollback': {
        needCluster();
        const [rel, revArg] = pos;
        if (!rel) throw new HelmError('"helm rollback" requires at least 1 argument');
        const hist = history(c, ns, rel);
        if (!hist.length) throw new HelmError('release: not found');
        const cur = current(c, ns, rel);
        const target = revArg ? hist.find((h) => h.version === Number(revArg)) : hist.filter((h) => cur && h.version < cur.version && ['superseded', 'deployed'].includes(h.info.status)).pop();
        if (!target) throw new HelmError(revArg ? 'release has no ' + revArg + ' version' : 'no revision to roll back to');
        doRollback(target, 'Rollback to ' + target.version);
        io.out('Rollback was a success! Happy Helming!\n');
        return 0;
      }
      case 'uninstall':
      case 'delete':
      case 'del':
      case 'un': {
        needCluster();
        if (!pos.length) throw new HelmError('"helm uninstall" requires at least 1 argument');
        for (const rel of pos) {
          const hist = history(c, ns, rel);
          const cur = current(c, ns, rel);
          if (!cur) {
            if (F['ignore-not-found']) continue;
            throw new HelmError('uninstall: Release not loaded: ' + rel + ': release: not found');
          }
          applyObjs(rel, ns, [], cur.objs, {});
          if (F['keep-history']) {
            cur.info.status = 'uninstalled';
            cur.info.deleted = c.time;
            cur.info.description = 'Uninstallation complete';
            saveRelease(c, cur);
          } else for (const h of hist) c.remove('Secret', ns, 'sh.helm.release.v1.' + rel + '.v' + h.version, { noReconcile: true });
          if (F.wait) for (let i = 0; i < 60 && c.list('Pod', ns).some((p) => (p.metadata.labels || {})['app.kubernetes.io/instance'] === rel); i++) ctx.tick(1);
          io.out('release "' + rel + '" uninstalled\n');
        }
        c.reconcile();
        return 0;
      }
      case 'list':
      case 'ls': {
        needCluster();
        let list = releases(c, F['all-namespaces'] ? null : ns);
        const latest = new Map();
        for (const r of list) latest.set(r.namespace + '/' + r.name, r);
        list = Array.from(latest.values()).filter((r) => {
          const st = r.info.status;
          if (F.all) return true;
          if (F.uninstalled) return st === 'uninstalled';
          if (F.failed) return st === 'failed';
          if (F.pending) return st.startsWith('pending');
          if (F.superseded) return st === 'superseded';
          return st === 'deployed' || st === 'failed';
        });
        if (F.filter) list = list.filter((r) => new RegExp(F.filter).test(r.name));
        if (F.short) {
          io.out(list.map((r) => r.name + '\n').join(''));
          return 0;
        }
        const ch = (r) => r.chart.metadata.name + '-' + r.chart.metadata.version;
        outFmt(list.map((r) => ({ name: r.name, namespace: r.namespace, revision: String(r.version), updated: longStamp(r.info.last_deployed), status: r.info.status, chart: ch(r), app_version: r.chart.metadata.appVersion })), () => pad([['NAME', 'NAMESPACE', 'REVISION', 'UPDATED', 'STATUS', 'CHART', 'APP VERSION']].concat(list.map((r) => [r.name, r.namespace, r.version, longStamp(r.info.last_deployed), r.info.status, ch(r), r.chart.metadata.appVersion]))));
        return 0;
      }
      case 'status': {
        needCluster();
        const rel = pos[0];
        const hist = history(c, ns, rel);
        const r = F.revision ? hist.find((h) => h.version === Number(F.revision)) : hist[hist.length - 1];
        if (!r) throw new HelmError('release: not found');
        io.out(statusText(r, !F['show-desc']));
        return 0;
      }
      case 'history':
      case 'hist': {
        needCluster();
        const hist = history(c, ns, pos[0]);
        if (!hist.length) throw new HelmError('release: not found');
        const shown = F.max ? hist.slice(-Number(F.max)) : hist;
        outFmt(shown.map((r) => ({ revision: r.version, updated: new Date(r.info.last_deployed).toISOString(), status: r.info.status, chart: r.chart.metadata.name + '-' + r.chart.metadata.version, app_version: r.chart.metadata.appVersion, description: r.info.description })), () => pad([['REVISION', 'UPDATED', 'STATUS', 'CHART', 'APP VERSION', 'DESCRIPTION']].concat(shown.map((r) => [r.version, stamp(r.info.last_deployed), r.info.status, r.chart.metadata.name + '-' + r.chart.metadata.version, r.chart.metadata.appVersion, r.info.description]))));
        return 0;
      }
      case 'get': {
        needCluster();
        const sub = pos.shift();
        const hist = history(c, ns, pos[0]);
        const r = F.revision ? hist.find((h) => h.version === Number(F.revision)) : hist[hist.length - 1];
        if (!r) throw new HelmError('release: not found');
        if (sub === 'values') {
          const v = F.all ? deepMerge(r.chart.values, r.config) : r.config;
          if (F.output === 'json') io.out(JSON.stringify(v) + '\n');
          else io.out((F.all ? 'COMPUTED VALUES:\n' : 'USER-SUPPLIED VALUES:\n') + (Object.keys(v).length ? DV.yaml.stringify(v) : 'null\n'));
        } else if (sub === 'manifest') io.out(r.manifest);
        else if (sub === 'notes') io.out('NOTES:\n' + r.info.notes);
        else if (sub === 'hooks') io.out('');
        else if (sub === 'metadata') io.out(pad([['NAME:', r.name]]).replace('\t', ' ') + 'CHART: ' + r.chart.metadata.name + '\nVERSION: ' + r.chart.metadata.version + '\nAPP_VERSION: ' + r.chart.metadata.appVersion + '\nNAMESPACE: ' + r.namespace + '\nREVISION: ' + r.version + '\nSTATUS: ' + r.info.status + '\nDEPLOYED_AT: ' + new Date(r.info.last_deployed).toISOString() + '\n');
        else if (sub === 'all') io.out(statusText(r, false) + 'USER-SUPPLIED VALUES:\n' + (Object.keys(r.config).length ? DV.yaml.stringify(r.config) : 'null\n') + '\nCOMPUTED VALUES:\n' + DV.yaml.stringify(deepMerge(r.chart.values, r.config)) + '\nHOOKS:\nMANIFEST:\n' + r.manifest + '\nNOTES:\n' + r.info.notes);
        else throw new HelmError('unknown command "' + (sub || '') + '" for "helm get"');
        return 0;
      }
      case 'plugin':
      case 'registry':
      case 'dependency':
      case 'dep':
      case 'package':
      case 'create':
      case 'push':
      case 'test':
        throw new HelmError(RU('команда «helm ') + cmd + RU('» в эмуляторе не поддерживается. Доступны: repo, search, show, pull, template, install, upgrade, rollback, uninstall, list, status, history, get, lint'));
      default:
        throw new HelmError('unknown command "' + cmd + '" for "helm"\nRun \'helm --help\' for usage.');
    }

    function doRollback(target, desc) {
      const rel = target.name;
      const hist = history(c, ns, rel);
      const cur = current(c, ns, rel);
      applyObjs(rel, ns, target.objs, cur ? cur.objs : [], { adopt: true });
      if (cur && cur.version !== target.version) {
        cur.info.status = 'superseded';
        saveRelease(c, cur);
      }
      const next = clone(target);
      next.version = hist[hist.length - 1].version + 1;
      next.info.status = 'deployed';
      next.info.description = desc;
      next.info.last_deployed = c.time;
      saveRelease(c, next);
    }
  }

  function versionMatch(v, cons) {
    const m = /^([<>=~^]*)\s*v?([\d.]+)/.exec(String(cons));
    if (!m) return true;
    const a = v.split('.').map(Number);
    const b = m[2].split('.').map(Number);
    const cmp = a[0] - b[0] || (a[1] || 0) - (b[1] || 0) || (a[2] || 0) - (b[2] || 0);
    switch (m[1]) {
      case '>': return cmp > 0;
      case '>=': return cmp >= 0;
      case '<': return cmp < 0;
      case '<=': return cmp <= 0;
      case '^': return a[0] === b[0] && cmp >= 0;
      case '~': return a[0] === b[0] && a[1] === b[1] && cmp >= 0;
      default: return cmp === 0;
    }
  }
  function readme(ch) {
    return '# ' + ch.name + '\n\n' + CHARTS[ch.name].description + RU('.\n\n## Установка\n\n```console\nhelm repo add lab ') + REPO_URL + '\nhelm install my-' + ch.name + ' lab/' + ch.name + ' --version ' + ch.version + RU('\n```\n\n## Параметры\n\nСм. `helm show values lab/') + ch.name + '`.\n';
  }
  function templateText(chart, file) {
    const fn = '{{ include "' + chart + '.fullname" . }}';
    const lb = '    {{- include "' + chart + '.labels" . | nindent 4 }}';
    const T = {
      '_helpers.tpl': '{{- define "' + chart + '.name" -}}\n{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}\n{{- end }}\n\n{{- define "' + chart + '.fullname" -}}\n{{- if .Values.fullnameOverride }}\n{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}\n{{- else }}\n{{- $name := default .Chart.Name .Values.nameOverride }}\n{{- if contains $name .Release.Name }}\n{{- .Release.Name | trunc 63 | trimSuffix "-" }}\n{{- else }}\n{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}\n{{- end }}\n{{- end }}\n{{- end }}\n\n{{- define "' + chart + '.labels" -}}\nhelm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version }}\n{{ include "' + chart + '.selectorLabels" . }}\napp.kubernetes.io/version: {{ .Chart.AppVersion | quote }}\napp.kubernetes.io/managed-by: {{ .Release.Service }}\n{{- end }}\n\n{{- define "' + chart + '.selectorLabels" -}}\napp.kubernetes.io/name: {{ include "' + chart + '.name" . }}\napp.kubernetes.io/instance: {{ .Release.Name }}\n{{- end }}\n',
      'NOTES.txt': '1. Get the application URL by running these commands:\n{{- if .Values.ingress.enabled }}\n  http://{{ .Values.ingress.host }}{{ .Values.ingress.path }}\n{{- end }}\n',
      'deployment.yaml': 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ' + fn + '\n  labels:\n' + lb + '\nspec:\n  replicas: {{ .Values.replicaCount }}\n  selector:\n    matchLabels:\n      {{- include "' + chart + '.selectorLabels" . | nindent 6 }}\n  template:\n    metadata:\n      labels:\n        {{- include "' + chart + '.labels" . | nindent 8 }}\n    spec:\n      containers:\n        - name: {{ .Chart.Name }}\n          image: "{{ .Values.image.repository }}:{{ .Values.image.tag | default .Chart.AppVersion }}"\n          imagePullPolicy: {{ .Values.image.pullPolicy }}\n          {{- with .Values.resources }}\n          resources:\n            {{- toYaml . | nindent 12 }}\n          {{- end }}\n',
      'service.yaml': 'apiVersion: v1\nkind: Service\nmetadata:\n  name: ' + fn + '\n  labels:\n' + lb + '\nspec:\n  type: {{ .Values.service.type }}\n  ports:\n    - port: {{ .Values.service.port }}\n      targetPort: ' + (chart === 'redis' ? 'redis' : 'http') + '\n  selector:\n    {{- include "' + chart + '.selectorLabels" . | nindent 4 }}\n',
      'serviceaccount.yaml': '{{- if .Values.serviceAccount.create -}}\napiVersion: v1\nkind: ServiceAccount\nmetadata:\n  name: {{ default (include "' + chart + '.fullname" .) .Values.serviceAccount.name }}\n  labels:\n' + lb + '\nautomountServiceAccountToken: {{ .Values.serviceAccount.automount }}\n{{- end }}\n',
      'ingress.yaml': '{{- if .Values.ingress.enabled -}}\napiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata:\n  name: ' + fn + '\nspec:\n  ingressClassName: {{ .Values.ingress.className }}\n  rules:\n    - host: {{ .Values.ingress.host | quote }}\n      http:\n        paths:\n          - path: {{ .Values.ingress.path }}\n            pathType: Prefix\n            backend:\n              service:\n                name: ' + fn + '\n                port:\n                  number: {{ .Values.service.port }}\n{{- end }}\n',
      'secret.yaml': '{{- if .Values.auth.enabled }}\napiVersion: v1\nkind: Secret\nmetadata:\n  name: ' + fn + '\ntype: Opaque\ndata:\n  redis-password: {{ required "auth.password is required when auth.enabled=true" .Values.auth.password | b64enc | quote }}\n{{- end }}\n',
      'pvc.yaml': '{{- if .Values.persistence.enabled }}\napiVersion: v1\nkind: PersistentVolumeClaim\nmetadata:\n  name: ' + fn + '-data\nspec:\n  accessModes: [ReadWriteOnce]\n  resources:\n    requests:\n      storage: {{ .Values.persistence.size }}\n{{- end }}\n',
    };
    return (T[file] || '') + (file.endsWith('.yaml') || file.endsWith('.tpl') ? '' : '');
  }

  K.helm = { run, CHARTS, REPO_URL, HELM_VERSION, parseSets, deepMerge };
})(typeof window !== 'undefined' ? window : globalThis);
