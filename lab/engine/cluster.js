/* =====================================================================================
 * DV.k8s.Cluster — модель кластера Kubernetes в браузере.
 *
 * Хранилище объектов API (как etcd за API-сервером), значения по умолчанию, проверка
 * манифестов и допуск (admission: namespace, ServiceAccount, LimitRange, ResourceQuota,
 * Pod Security Admission, RuntimeClass), контроллеры (Deployment → ReplicaSet → Pod,
 * StatefulSet, DaemonSet, Job, CronJob, Endpoints, PV/PVC, HPA, сборщик мусора, namespace),
 * планировщик (nodeSelector, affinity, taints, ресурсы, cordon) и RBAC.
 *
 * Жизнь контейнеров, kubelet, сеть, узлы и control plane — в runtime.js (дополняет прототип).
 * Время модельное: c.tick(сек) двигает часы, kubelet и контроллеры. Всё детерминировано.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const RU = (s, v) => (K.RU ? K.RU(s, v) : s); // перевод: lab/engine/i18n.js
  const U = K.util;
  const { clone } = U;

  /* --------------------------------- ресурсы API ------------------------------------- */
  // [Kind, plural, короткие имена, группа, версии, в namespace]
  const RES_LIST = [
    ['Pod', 'pods', ['po'], '', ['v1'], true],
    ['Service', 'services', ['svc'], '', ['v1'], true],
    ['Endpoints', 'endpoints', ['ep'], '', ['v1'], true],
    ['EndpointSlice', 'endpointslices', [], 'discovery.k8s.io', ['v1'], true],
    ['Namespace', 'namespaces', ['ns'], '', ['v1'], false],
    ['Node', 'nodes', ['no'], '', ['v1'], false],
    ['ConfigMap', 'configmaps', ['cm'], '', ['v1'], true],
    ['Secret', 'secrets', [], '', ['v1'], true],
    ['ServiceAccount', 'serviceaccounts', ['sa'], '', ['v1'], true],
    ['PersistentVolume', 'persistentvolumes', ['pv'], '', ['v1'], false],
    ['PersistentVolumeClaim', 'persistentvolumeclaims', ['pvc'], '', ['v1'], true],
    ['Event', 'events', ['ev'], '', ['v1'], true],
    ['ResourceQuota', 'resourcequotas', ['quota'], '', ['v1'], true],
    ['LimitRange', 'limitranges', ['limits'], '', ['v1'], true],
    ['Deployment', 'deployments', ['deploy'], 'apps', ['v1'], true],
    ['ReplicaSet', 'replicasets', ['rs'], 'apps', ['v1'], true],
    ['StatefulSet', 'statefulsets', ['sts'], 'apps', ['v1'], true],
    ['DaemonSet', 'daemonsets', ['ds'], 'apps', ['v1'], true],
    ['Job', 'jobs', [], 'batch', ['v1'], true],
    ['CronJob', 'cronjobs', ['cj'], 'batch', ['v1'], true],
    ['HorizontalPodAutoscaler', 'horizontalpodautoscalers', ['hpa'], 'autoscaling', ['v2', 'v1'], true],
    ['Ingress', 'ingresses', ['ing'], 'networking.k8s.io', ['v1'], true],
    ['IngressClass', 'ingressclasses', [], 'networking.k8s.io', ['v1'], false],
    ['NetworkPolicy', 'networkpolicies', ['netpol'], 'networking.k8s.io', ['v1'], true],
    ['Role', 'roles', [], 'rbac.authorization.k8s.io', ['v1'], true],
    ['RoleBinding', 'rolebindings', [], 'rbac.authorization.k8s.io', ['v1'], true],
    ['ClusterRole', 'clusterroles', [], 'rbac.authorization.k8s.io', ['v1'], false],
    ['ClusterRoleBinding', 'clusterrolebindings', [], 'rbac.authorization.k8s.io', ['v1'], false],
    ['StorageClass', 'storageclasses', ['sc'], 'storage.k8s.io', ['v1'], false],
    ['PriorityClass', 'priorityclasses', ['pc'], 'scheduling.k8s.io', ['v1'], false],
    ['PodDisruptionBudget', 'poddisruptionbudgets', ['pdb'], 'policy', ['v1'], true],
    ['RuntimeClass', 'runtimeclasses', [], 'node.k8s.io', ['v1'], false],
    ['CustomResourceDefinition', 'customresourcedefinitions', ['crd', 'crds'], 'apiextensions.k8s.io', ['v1'], false],
    ['CertificateSigningRequest', 'certificatesigningrequests', ['csr'], 'certificates.k8s.io', ['v1'], false],
  ];
  const RES = RES_LIST.map(([kind, plural, short, group, versions, namespaced]) => ({ kind, plural, short, group, versions, namespaced, singular: kind.toLowerCase() }));
  const byKind = new Map(RES.map((r) => [r.kind, r]));
  /** Ресурс по имени из командной строки: pods, pod, po, deployments.apps, Deployment… */
  function resource(name) {
    const n = String(name || '').toLowerCase();
    const [base, ...grp] = n.split('.');
    const g = grp.join('.');
    return RES.find((r) => (r.plural === base || r.singular === base || r.short.includes(base) || r.kind.toLowerCase() === base) && (!g || r.group === g || (g && r.group.startsWith(g)))) || null;
  }
  const qualified = (r) => r.plural + (r.group ? '.' + r.group : '');
  const apiVersionOf = (r) => (r.group ? r.group + '/' : '') + r.versions[0];

  /* --------------------------------- ошибки API -------------------------------------- */
  class ApiError extends Error {
    constructor(reason, message, code) {
      super(message);
      this.reason = reason;
      this.code = code || { NotFound: 404, AlreadyExists: 409, Forbidden: 403, Invalid: 422, BadRequest: 400, Conflict: 409, NoKind: 0 }[reason] || 500;
    }
  }
  const notFound = (r, name) => new ApiError('NotFound', qualified(r) + ' "' + name + '" not found');

  /* ------------------------- CustomResourceDefinition ------------------------------ */
  /** Виды из CRD живут в общем реестре RES/byKind с пометкой crd: имя CRD. */
  function syncCrds(c) {
    for (let i = RES.length - 1; i >= 0; i--) {
      if (RES[i].crd) {
        if (byKind.get(RES[i].kind) === RES[i]) byKind.delete(RES[i].kind);
        RES.splice(i, 1);
      }
    }
    if (!c) return;
    for (const crd of c.objs.values()) {
      if (crd.kind !== 'CustomResourceDefinition' || !crd.spec || !crd.spec.names) continue;
      const s = crd.spec;
      const n = s.names;
      if (byKind.has(n.kind)) continue;
      const vers = (s.versions || []).filter((v) => v.served !== false).sort((a, b) => (b.storage ? 1 : 0) - (a.storage ? 1 : 0)).map((v) => v.name);
      const r = { kind: n.kind, plural: n.plural, short: n.shortNames || [], group: s.group, versions: vers, namespaced: s.scope !== 'Cluster', singular: n.singular || n.kind.toLowerCase(), crd: crd.metadata.name, categories: n.categories || [] };
      RES.push(r);
      byKind.set(n.kind, r);
    }
  }
  function crdStatus(o, c) {
    const t = c.now();
    o.status = {
      acceptedNames: Object.assign({ singular: o.spec.names.singular || o.spec.names.kind.toLowerCase(), listKind: o.spec.names.kind + 'List' }, o.spec.names),
      conditions: [
        { lastTransitionTime: t, message: 'no conflicts found', reason: 'NoConflicts', status: 'True', type: 'NamesAccepted' },
        { lastTransitionTime: t, message: 'the initial names have been accepted', reason: 'InitialNamesAccepted', status: 'True', type: 'Established' },
      ],
      storedVersions: (o.spec.versions || []).filter((v) => v.storage).map((v) => v.name),
    };
  }
  function crdErrors(o, old, e) {
    const s = o.spec || {};
    const n = s.names || {};
    if (!s.group) e.push('spec.group: Required value');
    else if (!s.group.includes('.')) e.push('spec.group: Invalid value: "' + s.group + '": should be a domain with at least one dot');
    if (!n.plural) e.push('spec.names.plural: Required value');
    if (!n.kind) e.push('spec.names.kind: Required value');
    if (!n.listKind && n.kind) n.listKind = n.kind + 'List';
    if (n.plural && /[A-Z]/.test(n.plural)) e.push('spec.names.plural: Invalid value: "' + n.plural + '": a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters');
    if (!['Namespaced', 'Cluster'].includes(s.scope)) e.push('spec.scope: ' + (s.scope ? 'Unsupported value: "' + s.scope + '": supported values: "Cluster", "Namespaced"' : 'Required value'));
    if (n.plural && s.group && o.metadata.name !== n.plural + '.' + s.group) e.push('metadata.name: Invalid value: "' + o.metadata.name + '": must be spec.names.plural+"."+spec.group');
    const vs = s.versions || [];
    if (!vs.length) e.push('spec.versions: Invalid value: null: must have exactly one version marked as storage version');
    else if (vs.filter((v) => v.storage).length !== 1) e.push('spec.versions: Invalid value: ' + JSON.stringify(vs.map((v) => ({ name: v.name, served: v.served, storage: v.storage }))).slice(0, 120) + ': must have exactly one version marked as storage version');
    vs.forEach((v, i) => {
      if (v.served === undefined) e.push('spec.versions[' + i + '].served: Required value');
      if (v.storage === undefined) e.push('spec.versions[' + i + '].storage: Required value');
      if (!v.schema || !v.schema.openAPIV3Schema) e.push('spec.versions[' + i + '].schema.openAPIV3Schema: Required value: schemas are required');
      else if (v.schema.openAPIV3Schema.type !== 'object') e.push('spec.versions[' + i + '].schema.openAPIV3Schema.type: Required value: must not be empty at the root');
    });
    if (old && old.spec.names && n.kind !== old.spec.names.kind) e.push('spec.names.kind: Invalid value: "' + n.kind + '": field is immutable');
    if (old && s.scope !== old.spec.scope) e.push('spec.scope: Invalid value: "' + s.scope + '": field is immutable');
  }
  /** Проверка по openAPIV3Schema: type, required, enum, min/max, pattern; лишние поля отбрасываются. */
  function schemaCheck(v, sch, path, e, root) {
    if (!sch || v === undefined) return;
    const at = path || '<root>';
    const tOf = (x) => (x === null ? 'null' : Array.isArray(x) ? 'array' : Number.isInteger(x) ? 'integer' : typeof x);
    const t = tOf(v);
    if (v === null && sch.nullable) return;
    if (sch['x-kubernetes-int-or-string'] && (t === 'integer' || t === 'string')) return;
    if (sch.type) {
      const ok = sch.type === t || (sch.type === 'number' && t === 'integer');
      if (!ok) {
        e.push(at + ': Invalid value: "' + t + '": ' + at + ' in body must be of type ' + sch.type + ': "' + t + '"');
        return;
      }
    }
    if (sch.enum && !sch.enum.some((x) => JSON.stringify(x) === JSON.stringify(v))) e.push(at + ': Unsupported value: ' + JSON.stringify(v) + ': supported values: ' + sch.enum.map((x) => JSON.stringify(x)).join(', '));
    if (typeof v === 'number') {
      if (sch.minimum !== undefined && v < sch.minimum) e.push(at + ': Invalid value: ' + v + ': ' + at + ' in body should be greater than or equal to ' + sch.minimum);
      if (sch.maximum !== undefined && v > sch.maximum) e.push(at + ': Invalid value: ' + v + ': ' + at + ' in body should be less than or equal to ' + sch.maximum);
    }
    if (typeof v === 'string') {
      if (sch.pattern && !new RegExp(sch.pattern).test(v)) e.push(at + ': Invalid value: "' + v + '": ' + at + ' in body should match \'' + sch.pattern + '\'');
      if (sch.minLength !== undefined && v.length < sch.minLength) e.push(at + ': Invalid value: "' + v + '": ' + at + ' in body should be at least ' + sch.minLength + ' chars long');
      if (sch.maxLength !== undefined && v.length > sch.maxLength) e.push(at + ': Too long: may not be more than ' + sch.maxLength + ' bytes');
    }
    if (Array.isArray(v)) {
      if (sch.minItems !== undefined && v.length < sch.minItems) e.push(at + ': Invalid value: ' + v.length + ': ' + at + ' in body should have at least ' + sch.minItems + ' items');
      if (sch.maxItems !== undefined && v.length > sch.maxItems) e.push(at + ': Too many: ' + v.length + ': must have at most ' + sch.maxItems + ' items');
      if (sch.items) v.forEach((x, i) => schemaCheck(x, sch.items, path + '[' + i + ']', e));
    }
    if (t === 'object') {
      for (const req of sch.required || []) if (v[req] === undefined) e.push((path ? path + '.' : '') + req + ': Required value');
      if (sch.properties) {
        for (const k of Object.keys(v)) {
          if (sch.properties[k]) schemaCheck(v[k], sch.properties[k], (path ? path + '.' : '') + k, e);
          else if (!sch['x-kubernetes-preserve-unknown-fields'] && !sch.additionalProperties && !(root && k === 'status')) delete v[k];
        }
      } else if (sch.additionalProperties && typeof sch.additionalProperties === 'object') for (const k of Object.keys(v)) schemaCheck(v[k], sch.additionalProperties, (path ? path + '.' : '') + k, e);
      for (const [k, ps] of Object.entries(sch.properties || {})) if (v[k] === undefined && ps.default !== undefined) v[k] = JSON.parse(JSON.stringify(ps.default));
    }
  }
  /** «The Pod "web" is invalid: …» — одна ошибка или список в квадратных скобках. */
  function invalid(kind, name, errs) {
    const r = byKind.get(kind);
    const label = kind + (r && r.group ? '.' + r.group : '');
    return new ApiError('Invalid', 'The ' + label + ' "' + name + '" is invalid: ' + (errs.length === 1 ? errs[0] : '[' + errs.join(', ') + ']'));
  }

  /* --------------------------------- Cluster ----------------------------------------- */
  const T0 = Date.UTC(2026, 11, 10, 9, 0, 0);
  class Cluster {
    constructor(seed = 1) {
      syncCrds(null);
      this.seed = seed;
      this.seq = 0;
      this.time = T0;
      this.objs = new Map();
      this.rv = 1000;
      this.sim = {}; // uid пода → состояние контейнеров (runtime.js)
      this.hosts = {}; // узлы: ip, файловая система, kubelet (runtime.js)
      this.portsUsed = {};
      this.ipSeq = { svc: 0 };
      this.audit = [];
    }

    /* ---------- имена и время ---------- */
    rand() {
      this.seq += 1;
      // хеш последовательных строк плохо перемешан — пропускаем через шаг Mulberry32
      return U.rng(U.hashStr(this.seed + ':' + this.seq))();
    }
    suffix(n = 5) {
      let s = '';
      for (let i = 0; i < n; i++) s += U.ALPHA[Math.floor(this.rand() * U.ALPHA.length)];
      return s;
    }
    uid() {
      const hex = () => Math.floor(this.rand() * 65536).toString(16).padStart(4, '0');
      return hex() + hex() + '-' + hex() + '-4' + hex().slice(1) + '-a' + hex().slice(1) + '-' + hex() + hex() + hex();
    }
    now() {
      return U.iso(this.time);
    }

    /* ---------- хранилище ---------- */
    static key(kind, ns, name) {
      return kind + '|' + (ns || '') + '|' + name;
    }
    get(kind, ns, name) {
      const r = byKind.get(kind);
      return this.objs.get(Cluster.key(kind, r && r.namespaced ? ns || 'default' : '', name)) || null;
    }
    list(kind, ns, selector) {
      const out = [];
      for (const o of this.objs.values()) {
        if (o.kind !== kind) continue;
        if (ns && o.metadata.namespace !== ns) continue;
        if (selector && !U.matchSelector(selector, o.metadata.labels)) continue;
        out.push(o);
      }
      return out.sort((a, b) => (a.metadata.namespace || '').localeCompare(b.metadata.namespace || '') || a.metadata.name.localeCompare(b.metadata.name));
    }
    put(o) {
      this.rv += 1;
      o.metadata.resourceVersion = String(this.rv);
      this.objs.set(Cluster.key(o.kind, o.metadata.namespace, o.metadata.name), o);
      if (o.kind === 'CustomResourceDefinition') {
        if (!o.status || !o.status.conditions) crdStatus(o, this);
        this.syncCrds();
      }
      return o;
    }
    /** Регистрирует виды из CustomResourceDefinition этого кластера (и убирает чужие). */
    syncCrds() {
      syncCrds(this);
    }
    drop(o) {
      this.objs.delete(Cluster.key(o.kind, o.metadata.namespace, o.metadata.name));
      if (o.kind === 'Pod') delete this.sim[o.metadata.uid];
      if (o.kind === 'Service') for (const p of o.spec.ports || []) if (p.nodePort) delete this.portsUsed[p.nodePort];
      if (o.kind === 'CustomResourceDefinition') {
        const r = byKind.get(o.spec.names.kind);
        if (r && r.crd === o.metadata.name) for (const x of Array.from(this.objs.values())) if (x.kind === r.kind) this.objs.delete(Cluster.key(x.kind, x.metadata.namespace, x.metadata.name));
        this.syncCrds();
      }
    }
    namespaces() {
      return this.list('Namespace').map((n) => n.metadata.name);
    }

    /* ---------- события ---------- */
    event(obj, type, reason, message, source) {
      if (!obj || !obj.metadata) return;
      const ns = obj.metadata.namespace || 'default';
      for (const e of this.objs.values()) {
        if (e.kind === 'Event' && e.involvedObject.uid === obj.metadata.uid && e.reason === reason && e.message === message) {
          e.count += 1;
          e.lastTimestamp = this.now();
          e._last = this.time;
          return;
        }
      }
      const name = obj.metadata.name + '.' + (U.hashStr(this.seq + reason + message).toString(16) + '0000000000000000').slice(0, 16);
      this.seq += 1;
      this.put({
        apiVersion: 'v1', kind: 'Event',
        metadata: { name, namespace: ns, uid: this.uid(), creationTimestamp: this.now() },
        involvedObject: { kind: obj.kind, name: obj.metadata.name, namespace: obj.metadata.namespace, uid: obj.metadata.uid, apiVersion: obj.apiVersion },
        type, reason, message, count: 1, source: { component: source || 'kubelet' },
        firstTimestamp: this.now(), lastTimestamp: this.now(), _first: this.time, _last: this.time, _n: this.seq,
      });
    }
    eventsFor(obj) {
      return this.list('Event').filter((e) => e.involvedObject.uid === obj.metadata.uid).sort((a, b) => a._first - b._first || (a._n || 0) - (b._n || 0));
    }

    /* =================================================================================
     * Создание, изменение, удаление — путь запроса через API-сервер:
     * разбор вида → строгая схема → значения по умолчанию → проверка → допуск → запись.
     * ================================================================================= */
    resolveKind(obj) {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new ApiError('BadRequest', 'Object \'Kind\' is missing in \'' + JSON.stringify(obj) + '\'');
      if (!obj.kind) throw new ApiError('BadRequest', 'Object \'Kind\' is missing in \'' + JSON.stringify(obj).slice(0, 200) + '\'');
      if (!obj.apiVersion) throw new ApiError('BadRequest', 'Object \'apiVersion\' is missing in \'' + JSON.stringify(obj).slice(0, 200) + '\'');
      const r = byKind.get(obj.kind);
      const [g, v] = String(obj.apiVersion).includes('/') ? String(obj.apiVersion).split('/') : ['', obj.apiVersion];
      if (!r || r.group !== g || !r.versions.includes(v)) {
        const e = new ApiError('NoKind', 'no matches for kind "' + obj.kind + '" in version "' + obj.apiVersion + '"');
        e.noKind = true;
        throw e;
      }
      return r;
    }

    /** Строгая проверка полей: опечатка в имени поля — ошибка, как в настоящем kubectl. */
    decode(obj, r) {
      const res = K.schema.validate(obj);
      const head = obj.kind + ' in version "' + String(obj.apiVersion).split('/').pop() + '" cannot be handled as a ' + obj.kind + ': ';
      if (res.type) throw new ApiError('BadRequest', head + res.type);
      if (res.unknown.length) throw new ApiError('BadRequest', head + 'strict decoding error: ' + res.unknown.map((u) => 'unknown field "' + u + '"').join(', '));
      void r;
    }

    create(input, opt = {}) {
      if (!this.apiUp()) throw this.apiDown();
      const obj = strip(clone(input));
      const r = this.resolveKind(obj);
      this.decode(obj, r);
      obj.metadata = obj.metadata || {};
      if (!obj.metadata.name && obj.metadata.generateName) obj.metadata.name = obj.metadata.generateName + this.suffix(5);
      if (r.namespaced) obj.metadata.namespace = obj.metadata.namespace || opt.namespace || 'default';
      else delete obj.metadata.namespace;
      if (opt.namespace && r.namespaced && input.metadata && input.metadata.namespace && input.metadata.namespace !== opt.namespace && opt.explicitNs) {
        throw new ApiError('BadRequest', 'the namespace from the provided object "' + input.metadata.namespace + '" does not match the namespace "' + opt.namespace + '". You must pass \'--namespace=' + input.metadata.namespace + '\' to perform this operation.');
      }
      const name = obj.metadata.name;
      if (!name) throw invalid(obj.kind, '', ['metadata.name: Required value: name or generateName is required']);
      if (r.namespaced) {
        const ns = this.get('Namespace', '', obj.metadata.namespace);
        if (!ns) throw new ApiError('NotFound', 'namespaces "' + obj.metadata.namespace + '" not found');
        if (ns.metadata.deletionTimestamp) throw new ApiError('Forbidden', qualified(r) + ' "' + name + '" is forbidden: unable to create new content in namespace ' + ns.metadata.name + ' because it is being terminated');
      }
      if (this.get(obj.kind, obj.metadata.namespace, name)) throw new ApiError('AlreadyExists', qualified(r) + ' "' + name + '" already exists');
      this.defaults(obj);
      const errs = this.validate(obj, null);
      if (errs.length) throw invalid(obj.kind, name, errs);
      const warnings = [];
      this.admit(obj, warnings, opt);
      if (opt.dryRun) return { obj, warnings };
      obj.metadata.uid = this.uid();
      obj.metadata.creationTimestamp = this.now();
      obj.metadata._t = this.time;
      if (obj.spec && !['Pod', 'Service', 'PersistentVolumeClaim', 'PersistentVolume', 'Node', 'Namespace'].includes(obj.kind)) obj.metadata.generation = 1;
      this.afterCreate(obj);
      this.put(obj);
      if (!opt.noReconcile) this.reconcile();
      return { obj: this.get(obj.kind, obj.metadata.namespace, name) || obj, warnings };
    }

    /** Замена объекта целиком (apply, edit, replace, patch). Проверяет неизменяемые поля. */
    update(input, opt = {}) {
      if (!this.apiUp()) throw this.apiDown();
      const obj = strip(clone(input));
      const r = this.resolveKind(obj);
      this.decode(obj, r);
      obj.metadata = obj.metadata || {};
      if (r.namespaced) obj.metadata.namespace = obj.metadata.namespace || opt.namespace || 'default';
      const old = this.get(obj.kind, obj.metadata.namespace, obj.metadata.name);
      if (!old) throw notFound(r, obj.metadata.name);
      if (obj.metadata.resourceVersion && obj.metadata.resourceVersion !== old.metadata.resourceVersion && opt.checkRv) {
        throw new ApiError('Conflict', 'Operation cannot be fulfilled on ' + qualified(r) + ' "' + old.metadata.name + '": the object has been modified; please apply your changes to the latest version and try again');
      }
      // служебные поля сохраняются
      for (const k of ['uid', 'creationTimestamp', '_t', 'ownerReferences', 'generation', 'deletionTimestamp']) if (old.metadata[k] !== undefined && (obj.metadata[k] === undefined || k === 'uid' || k === '_t' || k === 'creationTimestamp')) obj.metadata[k] = old.metadata[k];
      if (!obj.status && old.status) obj.status = clone(old.status);
      // служебные поля модели (начинаются с _) переходят от старого объекта
      for (const k of Object.keys(old)) if (k[0] === '_') obj[k] = old[k];
      for (const k of Object.keys(old.metadata)) if (k[0] === '_') obj.metadata[k] = old.metadata[k];
      this.defaults(obj, old);
      const errs = this.validate(obj, old);
      if (errs.length) throw invalid(obj.kind, obj.metadata.name, errs);
      const warnings = [];
      this.admit(obj, warnings, Object.assign({ update: true, old }, opt));
      const cmpView = (x) => {
        const v = strip(clone(x));
        delete v.metadata.resourceVersion;
        delete v.metadata.managedFields;
        delete v.metadata.generation;
        return JSON.stringify(U.sortKeys(v));
      };
      const changed = cmpView(obj) !== cmpView(old);
      if (opt.dryRun) return { obj, warnings, changed };
      if (changed) {
        if (obj.spec !== undefined && JSON.stringify(obj.spec) !== JSON.stringify(old.spec) && old.metadata.generation) obj.metadata.generation = old.metadata.generation + 1;
        this.afterUpdate(obj, old);
        this.put(obj);
        if (!opt.noReconcile) this.reconcile();
      }
      return { obj: this.get(obj.kind, obj.metadata.namespace, obj.metadata.name), warnings, changed };
    }

    /** Удаление. Под уходит в Terminating и исчезает после остановки контейнеров. */
    remove(kind, ns, name, opt = {}) {
      if (!this.apiUp()) throw this.apiDown();
      const r = byKind.get(kind);
      const o = this.get(kind, ns, name);
      if (!o) throw notFound(r, name);
      if (kind === 'Namespace' && ['default', 'kube-system', 'kube-public', 'kube-node-lease'].includes(name)) throw new ApiError('Forbidden', 'namespaces "' + name + '" is forbidden: this namespace may not be deleted');
      if (opt.dryRun) return o;
      if (kind === 'Pod') {
        const grace = opt.force && opt.grace === 0 ? 0 : opt.grace !== undefined && opt.grace !== null ? opt.grace : o.spec.terminationGracePeriodSeconds;
        if (grace === 0 || !o.spec.nodeName || this.podStopsNow(o)) this.drop(o);
        else if (!o.metadata.deletionTimestamp) {
          o.metadata.deletionTimestamp = U.iso(this.time + grace * 1000);
          o.metadata.deletionGracePeriodSeconds = grace;
          o.metadata._del = this.time + Math.min(grace, this.podStopSeconds(o)) * 1000;
          this.event(o, 'Normal', 'Killing', 'Stopping container ' + o.spec.containers.map((c) => c.name).join(', '), 'kubelet');
          this.put(o);
        }
      } else if (kind === 'Namespace') {
        o.metadata.deletionTimestamp = this.now();
        o.status = { phase: 'Terminating' };
        this.put(o);
      } else {
        this.drop(o);
        if (kind === 'PersistentVolumeClaim') this.releasePvc(o);
        if (opt.cascade === 'orphan') {
          for (const x of this.objs.values()) if ((x.metadata.ownerReferences || []).some((ref) => ref.uid === o.metadata.uid)) x.metadata.ownerReferences = x.metadata.ownerReferences.filter((ref) => ref.uid !== o.metadata.uid);
        }
      }
      if (!opt.noReconcile) this.reconcile();
      return o;
    }

    /* =================================================================================
     * Значения по умолчанию — как у API-сервера.
     * ================================================================================= */
    defaults(o, old) {
      const md = o.metadata;
      if (o.kind === 'CertificateSigningRequest' && o.spec && !old) {
        if (!o.spec.username) o.spec.username = (this._requester && this._requester.name) || 'kubernetes-admin';
        if (!o.spec.groups) o.spec.groups = (this._requester && this._requester.groups) || ['kubeadm:cluster-admins', 'system:authenticated'];
      }
      if (md.labels === null) delete md.labels;
      if (md.annotations === null) delete md.annotations;
      const podSpecDefaults = (s, isTemplate) => {
        if (!s || typeof s !== 'object') return;
        if (!s.restartPolicy) s.restartPolicy = 'Always';
        if (!s.dnsPolicy) s.dnsPolicy = 'ClusterFirst';
        if (!s.schedulerName) s.schedulerName = 'default-scheduler';
        if (s.terminationGracePeriodSeconds === undefined) s.terminationGracePeriodSeconds = 30;
        if (!s.securityContext) s.securityContext = {};
        for (const c of [].concat(s.containers || [], s.initContainers || [])) {
          if (!c || typeof c !== 'object') continue;
          if (!c.imagePullPolicy && c.image) c.imagePullPolicy = /:latest$/.test(c.image) || !/:[^/]+$/.test(c.image) ? 'Always' : 'IfNotPresent';
          if (!c.terminationMessagePath) c.terminationMessagePath = '/dev/termination-log';
          if (!c.terminationMessagePolicy) c.terminationMessagePolicy = 'File';
          if (!c.resources) c.resources = {};
          for (const p of c.ports || []) if (p && !p.protocol) p.protocol = 'TCP';
          for (const pr of [c.livenessProbe, c.readinessProbe, c.startupProbe]) {
            if (!pr) continue;
            if (pr.periodSeconds === undefined) pr.periodSeconds = 10;
            if (pr.timeoutSeconds === undefined) pr.timeoutSeconds = 1;
            if (pr.successThreshold === undefined) pr.successThreshold = 1;
            if (pr.failureThreshold === undefined) pr.failureThreshold = 3;
            if (pr.httpGet && !pr.httpGet.scheme) pr.httpGet.scheme = 'HTTP';
            if (pr.httpGet && !pr.httpGet.path) pr.httpGet.path = '/';
          }
        }
        if (!isTemplate && s.enableServiceLinks === undefined) s.enableServiceLinks = true;
        if (!isTemplate && s.priority === undefined) s.priority = 0;
        if (!isTemplate && !s.serviceAccountName) s.serviceAccountName = s.serviceAccount || 'default';
        if (!isTemplate && !s.serviceAccount) s.serviceAccount = s.serviceAccountName;
      };
      const k = o.kind;
      if (k === 'Pod') {
        podSpecDefaults(o.spec, false);
        if (!old) {
          const tol = o.spec.tolerations || (o.spec.tolerations = []);
          for (const key of ['node.kubernetes.io/not-ready', 'node.kubernetes.io/unreachable'])
            if (!tol.some((t) => t.key === key)) tol.push({ effect: 'NoExecute', key, operator: 'Exists', tolerationSeconds: 300 });
        }
        if (!o.status) o.status = { phase: 'Pending', qosClass: this.qos(o) };
      }
      const tplOwner = { Deployment: 1, ReplicaSet: 1, StatefulSet: 1, DaemonSet: 1, Job: 1 };
      if (tplOwner[k] && o.spec && o.spec.template) podSpecDefaults(o.spec.template.spec, true);
      if (k === 'CronJob' && o.spec && o.spec.jobTemplate && o.spec.jobTemplate.spec && o.spec.jobTemplate.spec.template) podSpecDefaults(o.spec.jobTemplate.spec.template.spec, true);
      if (k === 'Deployment' && o.spec) {
        if (o.spec.replicas === undefined) o.spec.replicas = 1;
        if (!o.spec.strategy || !o.spec.strategy.type) o.spec.strategy = Object.assign({ type: 'RollingUpdate' }, o.spec.strategy);
        if (o.spec.strategy.type === 'RollingUpdate' && !o.spec.strategy.rollingUpdate) o.spec.strategy.rollingUpdate = { maxSurge: '25%', maxUnavailable: '25%' };
        if (o.spec.revisionHistoryLimit === undefined) o.spec.revisionHistoryLimit = 10;
        if (o.spec.progressDeadlineSeconds === undefined) o.spec.progressDeadlineSeconds = 600;
      }
      if ((k === 'ReplicaSet' || k === 'StatefulSet') && o.spec && o.spec.replicas === undefined) o.spec.replicas = 1;
      if (k === 'StatefulSet' && o.spec && !o.spec.podManagementPolicy) o.spec.podManagementPolicy = 'OrderedReady';
      if (k === 'Job' && o.spec) {
        if (o.spec.backoffLimit === undefined) o.spec.backoffLimit = 6;
        if (o.spec.completions === undefined) o.spec.completions = 1;
        if (o.spec.parallelism === undefined) o.spec.parallelism = 1;
        if (!o.spec.completionMode) o.spec.completionMode = 'NonIndexed';
        if (o.spec.template && !(o.spec.template.metadata && o.spec.template.metadata.labels && o.spec.template.metadata.labels['job-name'])) {
          o.spec.template.metadata = o.spec.template.metadata || {};
          o.spec.template.metadata.labels = Object.assign({}, o.spec.template.metadata.labels, { 'batch.kubernetes.io/job-name': md.name, 'job-name': md.name });
        }
        if (!o.spec.selector) o.spec.selector = { matchLabels: { 'batch.kubernetes.io/job-name': md.name } };
      }
      if (k === 'CronJob' && o.spec) {
        if (!o.spec.concurrencyPolicy) o.spec.concurrencyPolicy = 'Allow';
        if (o.spec.suspend === undefined) o.spec.suspend = false;
        if (o.spec.successfulJobsHistoryLimit === undefined) o.spec.successfulJobsHistoryLimit = 3;
        if (o.spec.failedJobsHistoryLimit === undefined) o.spec.failedJobsHistoryLimit = 1;
        const js = o.spec.jobTemplate && o.spec.jobTemplate.spec;
        if (js && js.backoffLimit === undefined) js.backoffLimit = 6;
      }
      if (k === 'Service' && o.spec) {
        if (!o.spec.type) o.spec.type = 'ClusterIP';
        if (!o.spec.sessionAffinity) o.spec.sessionAffinity = 'None';
        for (const p of o.spec.ports || []) {
          if (!p || typeof p !== 'object') continue;
          if (!p.protocol) p.protocol = 'TCP';
          if (p.targetPort === undefined && p.port !== undefined) p.targetPort = p.port;
        }
        if (old) {
          o.spec.clusterIP = old.spec.clusterIP;
          o.spec.clusterIPs = old.spec.clusterIPs;
          for (const p of o.spec.ports || []) {
            const op = (old.spec.ports || []).find((x) => x.port === p.port && x.nodePort);
            if (!p.nodePort && op && (o.spec.type === 'NodePort' || o.spec.type === 'LoadBalancer')) p.nodePort = op.nodePort;
          }
        }
        if (o.spec.type !== 'ExternalName') {
          if (!o.spec.ipFamilies) o.spec.ipFamilies = ['IPv4'];
          if (!o.spec.ipFamilyPolicy) o.spec.ipFamilyPolicy = 'SingleStack';
          if (!o.spec.internalTrafficPolicy) o.spec.internalTrafficPolicy = 'Cluster';
        }
        if ((o.spec.type === 'NodePort' || o.spec.type === 'LoadBalancer') && !o.spec.externalTrafficPolicy) o.spec.externalTrafficPolicy = 'Cluster';
      }
      if (k === 'Secret') {
        if (!o.type) o.type = 'Opaque';
        if (o.stringData) {
          o.data = Object.assign({}, o.data || {});
          for (const [kk, v] of Object.entries(o.stringData)) o.data[kk] = U.b64enc(String(v));
          delete o.stringData;
        }
      }
      if (k === 'Namespace') {
        md.labels = Object.assign({}, md.labels, { 'kubernetes.io/metadata.name': md.name });
        if (!o.spec) o.spec = { finalizers: ['kubernetes'] };
        if (!o.status) o.status = { phase: 'Active' };
      }
      if (k === 'PersistentVolumeClaim' && o.spec) {
        if (!o.spec.volumeMode) o.spec.volumeMode = 'Filesystem';
        if (o.spec.storageClassName === undefined && !old) {
          const def = this.list('StorageClass').find((sc) => (sc.metadata.annotations || {})['storageclass.kubernetes.io/is-default-class'] === 'true');
          if (def) o.spec.storageClassName = def.metadata.name;
        }
        if (!o.status) o.status = { phase: 'Pending' };
      }
      if (k === 'PersistentVolume' && o.spec) {
        if (!o.spec.persistentVolumeReclaimPolicy) o.spec.persistentVolumeReclaimPolicy = 'Retain';
        if (!o.spec.volumeMode) o.spec.volumeMode = 'Filesystem';
        if (!o.status) o.status = { phase: 'Available' };
      }
      if (k === 'StorageClass') {
        if (!o.reclaimPolicy) o.reclaimPolicy = 'Delete';
        if (!o.volumeBindingMode) o.volumeBindingMode = 'Immediate';
      }
      if (k === 'NetworkPolicy' && o.spec) {
        if (!o.spec.podSelector) o.spec.podSelector = {};
        if (!o.spec.policyTypes) o.spec.policyTypes = o.spec.egress ? ['Ingress', 'Egress'] : ['Ingress'];
        for (const rule of [].concat(o.spec.ingress || [], o.spec.egress || [])) for (const p of (rule && rule.ports) || []) if (p && !p.protocol) p.protocol = 'TCP';
      }
      if (k === 'Ingress' && o.spec) for (const rule of o.spec.rules || []) for (const p of (rule.http && rule.http.paths) || []) if (p && !p.path && p.pathType !== 'ImplementationSpecific') p.path = '/';
      if (k === 'HorizontalPodAutoscaler' && o.spec && o.spec.minReplicas === undefined) o.spec.minReplicas = 1;
      if (k === 'PriorityClass' && o.preemptionPolicy === undefined) o.preemptionPolicy = 'PreemptLowerPriority';
      if (k === 'RoleBinding' || k === 'ClusterRoleBinding') for (const s of o.subjects || []) if (s && s.kind !== 'ServiceAccount' && !s.apiGroup) s.apiGroup = 'rbac.authorization.k8s.io';
    }

    qos(pod) {
      const cs = (pod.spec && pod.spec.containers) || [];
      let any = false;
      let guaranteed = cs.length > 0;
      for (const c of cs) {
        const r = c.resources || {};
        const l = r.limits || {};
        const q = r.requests || {};
        if (Object.keys(l).length || Object.keys(q).length) any = true;
        for (const res of ['cpu', 'memory']) {
          if (!l[res]) guaranteed = false;
          else if (q[res] && U.parseQuantity(q[res]) !== U.parseQuantity(l[res])) guaranteed = false;
        }
      }
      return guaranteed ? 'Guaranteed' : any ? 'Burstable' : 'BestEffort';
    }

    /* =================================================================================
     * Проверка (validation) — сообщения дословно как у API-сервера.
     * ================================================================================= */
    validate(o, old) {
      const e = [];
      const md = o.metadata;
      const r = byKind.get(o.kind);
      const nameRe = ['Namespace', 'Service'].includes(o.kind) ? U.DNS1123_LABEL : ['Role', 'ClusterRole', 'RoleBinding', 'ClusterRoleBinding'].includes(o.kind) ? /^[^/%]+$/ : U.DNS1123_SUB;
      if (!old && !nameRe.test(md.name)) {
        const what = nameRe === U.DNS1123_LABEL ? "a lowercase RFC 1123 label must consist of lower case alphanumeric characters or '-', and must start and end with an alphanumeric character (e.g. 'my-name',  or '123-abc', regex used for validation is '[a-z0-9]([-a-z0-9]*[a-z0-9])?')" : "a lowercase RFC 1123 subdomain must consist of lower case alphanumeric characters, '-' or '.', and must start and end with an alphanumeric character (e.g. 'example.com', regex used for validation is '[a-z0-9]([-a-z0-9]*[a-z0-9])?(\\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*')";
        e.push('metadata.name: Invalid value: "' + md.name + '": ' + what);
      }
      const labelErrs = (labels, path) => {
        for (const [k, v] of Object.entries(labels || {})) {
          if (!U.LABEL_KEY.test(k)) e.push(path + ': Invalid value: "' + k + '": name part must consist of alphanumeric characters, \'-\', \'_\' or \'.\', and must start and end with an alphanumeric character');
          if (typeof v === 'string' && (v.length > 63 || !U.LABEL_VALUE.test(v))) e.push(path + ': Invalid value: "' + v + '": a valid label must be an empty string or consist of alphanumeric characters, \'-\', \'_\' or \'.\', and must start and end with an alphanumeric character');
        }
      };
      labelErrs(md.labels, 'metadata.labels');
      if (o.kind === 'CustomResourceDefinition') crdErrors(o, old, e);
      if (r && r.crd) {
        const crd = this.get('CustomResourceDefinition', '', r.crd);
        const ver = crd && crd.spec.versions.find((v) => v.name === String(o.apiVersion).split('/').pop());
        const sch = ver && ver.schema && ver.schema.openAPIV3Schema;
        if (sch) {
          const top = Object.assign({}, o);
          delete top.apiVersion;
          delete top.kind;
          delete top.metadata;
          schemaCheck(top, sch, '', e, true);
          // неизвестные поля структурная схема молча отбрасывает
          for (const k of Object.keys(o)) if (!['apiVersion', 'kind', 'metadata'].includes(k) && !(k in top)) delete o[k];
          Object.assign(o, top);
        }
      }
      const podSpec = (s, p, tplOnly) => {
        if (!s) return e.push(p + ': Required value');
        const cs = s.containers;
        if (!cs || !cs.length) e.push(p + '.containers: Required value');
        const names = new Set();
        const vols = new Set((s.volumes || []).map((v) => v && v.name));
        (s.volumes || []).forEach((v, i) => {
          if (!v || !v.name) e.push(p + '.volumes[' + i + '].name: Required value');
          const types = ['emptyDir', 'hostPath', 'configMap', 'secret', 'persistentVolumeClaim', 'projected', 'downwardAPI', 'nfs', 'csi', 'ephemeral', 'image'].filter((t) => v && v[t] !== undefined);
          if (v && !types.length) e.push(p + '.volumes[' + i + ']: Required value: must specify a volume type');
          if (types.length > 1) e.push(p + '.volumes[' + i + '].' + types[1] + ': Forbidden: may not specify more than 1 volume type');
          if (v && v.configMap && !v.configMap.name) e.push(p + '.volumes[' + i + '].configMap.name: Required value');
          if (v && v.secret && !v.secret.secretName) e.push(p + '.volumes[' + i + '].secret.secretName: Required value');
          if (v && v.persistentVolumeClaim && !v.persistentVolumeClaim.claimName) e.push(p + '.volumes[' + i + '].persistentVolumeClaim.claimName: Required value');
          if (v && v.hostPath && !v.hostPath.path) e.push(p + '.volumes[' + i + '].hostPath.path: Required value');
        });
        const checkC = (c, cp) => {
          if (!c || typeof c !== 'object') return;
          if (!c.name) e.push(cp + '.name: Required value');
          else if (!U.DNS1123_LABEL.test(c.name)) e.push(cp + '.name: Invalid value: "' + c.name + '": a lowercase RFC 1123 label must consist of lower case alphanumeric characters or \'-\', and must start and end with an alphanumeric character');
          else if (names.has(c.name)) e.push(cp + '.name: Duplicate value: "' + c.name + '"');
          names.add(c.name);
          if (!c.image) e.push(cp + '.image: Required value');
          (c.ports || []).forEach((pt, j) => {
            if (!pt || !pt.containerPort) e.push(cp + '.ports[' + j + '].containerPort: Required value');
            else if (pt.containerPort < 1 || pt.containerPort > 65535) e.push(cp + '.ports[' + j + '].containerPort: Invalid value: ' + pt.containerPort + ': must be between 1 and 65535, inclusive');
            if (pt && pt.name && !/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(pt.name)) e.push(cp + '.ports[' + j + '].name: Invalid value: "' + pt.name + '": must contain only alpha-numeric characters (a-z, 0-9), and hyphens (-)');
            if (pt && pt.name && pt.name.length > 15) e.push(cp + '.ports[' + j + '].name: Invalid value: "' + pt.name + '": must be no more than 15 characters');
          });
          (c.volumeMounts || []).forEach((vm, j) => {
            if (!vm || !vm.name) return e.push(cp + '.volumeMounts[' + j + '].name: Required value');
            if (!vols.has(vm.name) && !/^kube-api-access-/.test(vm.name)) e.push(cp + '.volumeMounts[' + j + '].name: Not found: "' + vm.name + '"');
            if (!vm.mountPath) e.push(cp + '.volumeMounts[' + j + '].mountPath: Required value');
          });
          (c.env || []).forEach((ev, j) => {
            if (!ev || !ev.name) e.push(cp + '.env[' + j + '].name: Required value');
            if (ev && ev.valueFrom && ev.value !== undefined) e.push(cp + '.env[' + j + '].valueFrom: Invalid value: "": may not be specified when `value` is not empty');
            const ref = ev && ev.valueFrom && (ev.valueFrom.configMapKeyRef || ev.valueFrom.secretKeyRef);
            if (ref && !ref.key) e.push(cp + '.env[' + j + '].valueFrom.' + (ev.valueFrom.configMapKeyRef ? 'configMapKeyRef' : 'secretKeyRef') + '.key: Required value');
          });
          const res = c.resources || {};
          for (const kind of ['limits', 'requests']) for (const [rk, rv] of Object.entries(res[kind] || {})) {
            if (!U.validQuantity(rv)) e.push(cp + '.resources.' + kind + '[' + rk + ']: Invalid value: "' + rv + '": quantities must match the regular expression \'^([+-]?[0-9.]+)([eEinumkKMGTP]*[-+]?[0-9]*)$\'');
          }
          for (const rk of ['cpu', 'memory']) {
            const l = res.limits && res.limits[rk];
            const q = res.requests && res.requests[rk];
            if (l && q && U.validQuantity(l) && U.validQuantity(q) && U.parseQuantity(q) > U.parseQuantity(l)) e.push(cp + '.resources.requests: Invalid value: "' + q + '": must be less than or equal to ' + rk + ' limit of ' + l);
          }
          for (const pn of ['livenessProbe', 'readinessProbe', 'startupProbe']) {
            const pr = c[pn];
            if (!pr) continue;
            const hs = ['httpGet', 'tcpSocket', 'exec', 'grpc'].filter((h) => pr[h]);
            if (!hs.length) e.push(cp + '.' + pn + ': Required value: must specify a handler type');
            if (hs.length > 1) e.push(cp + '.' + pn + '.' + hs[1] + ': Forbidden: may not specify more than 1 handler type');
            if (pn !== 'readinessProbe' && pr.successThreshold > 1) e.push(cp + '.' + pn + '.successThreshold: Invalid value: ' + pr.successThreshold + ': must be 1');
          }
        };
        (cs || []).forEach((c, i) => checkC(c, p + '.containers[' + i + ']'));
        (s.initContainers || []).forEach((c, i) => checkC(c, p + '.initContainers[' + i + ']'));
        if (s.restartPolicy && !['Always', 'OnFailure', 'Never'].includes(s.restartPolicy)) e.push(p + '.restartPolicy: Unsupported value: "' + s.restartPolicy + '": supported values: "Always", "OnFailure", "Never"');
        (s.tolerations || []).forEach((t, i) => {
          if (t && t.operator === 'Exists' && t.value) e.push(p + '.tolerations[' + i + '].operator: Invalid value: "' + t.value + '": value must be empty when `operator` is \'Exists\'');
          if (t && t.operator && !['Exists', 'Equal'].includes(t.operator)) e.push(p + '.tolerations[' + i + '].operator: Unsupported value: "' + t.operator + '": supported values: "Equal", "Exists"');
          if (t && t.effect && !['NoSchedule', 'PreferNoSchedule', 'NoExecute'].includes(t.effect)) e.push(p + '.tolerations[' + i + '].effect: Unsupported value: "' + t.effect + '": supported values: "NoSchedule", "PreferNoSchedule", "NoExecute"');
        });
        void tplOnly;
      };
      const selTpl = (spec, p) => {
        if (!spec.selector) return e.push(p + '.selector: Required value');
        if (U.emptySelector(spec.selector)) e.push(p + '.selector: Invalid value: v1.LabelSelector{MatchLabels:map[string]string(nil), MatchExpressions:[]v1.LabelSelectorRequirement(nil)}: empty selector is invalid for deployment');
        if (!spec.template) return e.push(p + '.template: Required value');
        const tl = (spec.template.metadata || {}).labels || {};
        if (!U.emptySelector(spec.selector) && !U.matchSelector(spec.selector, tl)) {
          e.push(p + '.template.metadata.labels: Invalid value: map[string]string{' + Object.entries(tl).map(([k, v]) => '"' + k + '":"' + v + '"').join(', ') + '}: `selector` does not match template `labels`');
        }
        podSpec(spec.template.spec, p + '.template.spec', true);
      };
      const s = o.spec;
      switch (o.kind) {
        case 'Pod':
          podSpec(s, 'spec');
          if (old) {
            const a = clone(old.spec);
            const b = clone(s);
            for (const x of [a, b]) {
              (x.containers || []).forEach((c) => delete c.image);
              (x.initContainers || []).forEach((c) => delete c.image);
              delete x.activeDeadlineSeconds;
              delete x.tolerations;
              delete x.nodeName;
              delete x.terminationGracePeriodSeconds;
            }
            if (JSON.stringify(U.sortKeys(a)) !== JSON.stringify(U.sortKeys(b))) {
              e.push('spec: Forbidden: pod updates may not change fields other than `spec.containers[*].image`,`spec.initContainers[*].image`,`spec.activeDeadlineSeconds`,`spec.tolerations` (only additions to existing tolerations),`spec.terminationGracePeriodSeconds` (allow it to be set to 1 if it was previously negative)');
            }
          }
          break;
        case 'Deployment':
        case 'ReplicaSet':
        case 'DaemonSet':
        case 'StatefulSet':
          if (!s) {
            e.push('spec: Required value');
            break;
          }
          selTpl(s, 'spec');
          if (s.replicas !== undefined && s.replicas < 0) e.push('spec.replicas: Invalid value: ' + s.replicas + ': must be greater than or equal to 0');
          if (s.template && s.template.spec && s.template.spec.restartPolicy && s.template.spec.restartPolicy !== 'Always') e.push('spec.template.spec.restartPolicy: Unsupported value: "' + s.template.spec.restartPolicy + '": supported values: "Always"');
          if (old && old.spec.selector && JSON.stringify(U.sortKeys(old.spec.selector)) !== JSON.stringify(U.sortKeys(s.selector || {}))) {
            e.push('spec.selector: Invalid value: v1.LabelSelector{MatchLabels:map[string]string{' + Object.entries((s.selector || {}).matchLabels || {}).map(([k, v]) => '"' + k + '":"' + v + '"').join(', ') + '}, MatchExpressions:[]v1.LabelSelectorRequirement(nil)}: field is immutable');
          }
          if (o.kind === 'StatefulSet' && old && old.spec.serviceName !== s.serviceName) e.push("spec: Forbidden: updates to statefulset spec for fields other than 'replicas', 'ordinals', 'template', 'updateStrategy', 'persistentVolumeClaimRetentionPolicy' and 'minReadySeconds' are forbidden");
          break;
        case 'Job':
          if (!s || !s.template) {
            e.push('spec.template: Required value');
            break;
          }
          podSpec(s.template.spec, 'spec.template.spec', true);
          if (s.template.spec && !['OnFailure', 'Never'].includes(s.template.spec.restartPolicy)) e.push('spec.template.spec.restartPolicy: Required value: valid values: "OnFailure", "Never"');
          if (old && JSON.stringify(U.sortKeys(old.spec.template)) !== JSON.stringify(U.sortKeys(s.template))) e.push('spec.template: Invalid value: core.PodTemplateSpec{...}: field is immutable');
          break;
        case 'CronJob': {
          if (!s) {
            e.push('spec: Required value');
            break;
          }
          if (!s.schedule) e.push('spec.schedule: Required value');
          else if (!U.parseCron(s.schedule)) {
            const n = String(s.schedule).trim().split(/\s+/).length;
            e.push('spec.schedule: Invalid value: "' + s.schedule + '": ' + (n !== 5 && !String(s.schedule).startsWith('@') ? 'expected exactly 5 fields, found ' + n + ': ' + s.schedule : 'invalid schedule format'));
          }
          const t = s.jobTemplate && s.jobTemplate.spec && s.jobTemplate.spec.template;
          if (!t) e.push('spec.jobTemplate.spec.template: Required value');
          else {
            podSpec(t.spec, 'spec.jobTemplate.spec.template.spec', true);
            if (t.spec && !['OnFailure', 'Never'].includes(t.spec.restartPolicy)) e.push('spec.jobTemplate.spec.template.spec.restartPolicy: Required value: valid values: "OnFailure", "Never"');
          }
          break;
        }
        case 'Service': {
          if (!s) break;
          if (!['ClusterIP', 'NodePort', 'LoadBalancer', 'ExternalName'].includes(s.type)) e.push('spec.type: Unsupported value: "' + s.type + '": supported values: "ClusterIP", "ExternalName", "LoadBalancer", "NodePort"');
          if (s.type !== 'ExternalName' && !(s.ports || []).length && s.clusterIP !== 'None') e.push('spec.ports: Required value');
          const seen = new Set();
          (s.ports || []).forEach((p, i) => {
            if (!p || !p.port) return e.push('spec.ports[' + i + '].port: Required value');
            if (p.port < 1 || p.port > 65535) e.push('spec.ports[' + i + '].port: Invalid value: ' + p.port + ': must be between 1 and 65535, inclusive');
            if ((s.ports || []).length > 1 && !p.name) e.push('spec.ports[' + i + '].name: Required value');
            if (p.name && seen.has(p.name)) e.push('spec.ports[' + i + '].name: Duplicate value: "' + p.name + '"');
            seen.add(p.name);
            if (p.nodePort !== undefined) {
              if (s.type === 'ClusterIP') e.push('spec.ports[' + i + '].nodePort: Forbidden: may not be used when `type` is \'ClusterIP\'');
              else if (p.nodePort < 30000 || p.nodePort > 32767) e.push('spec.ports[' + i + '].nodePort: Invalid value: ' + p.nodePort + ': provided port is not in the valid range. The range of valid ports is 30000-32767');
              else {
                const owner = this.portsUsed[p.nodePort];
                if (owner && owner !== md.namespace + '/' + md.name) e.push('spec.ports[' + i + '].nodePort: Invalid value: ' + p.nodePort + ': provided port is already allocated');
              }
            }
          });
          if (old && old.spec.clusterIP && s.clusterIP && s.clusterIP !== old.spec.clusterIP) e.push('spec.clusterIPs[0]: Invalid value: []string{"' + s.clusterIP + '"}: may not change once set');
          break;
        }
        case 'ConfigMap':
        case 'Secret':
          if (old && old.immutable && (JSON.stringify(old.data) !== JSON.stringify(o.data) || o.immutable !== true)) e.push('data: Forbidden: field is immutable when `immutable` is set');
          if (o.kind === 'Secret') for (const [k, v] of Object.entries(o.data || {})) if (U.b64dec(v) === null) e.push('data[' + k + ']: Invalid value: "<secret contents redacted>": illegal base64 data');
          break;
        case 'CertificateSigningRequest': {
          const sp = o.spec || {};
          if (!sp.request) e.push('spec.request: Required value');
          else {
            const t = U.b64dec(sp.request);
            if (t === null) e.push('spec.request: Invalid value: "' + String(sp.request).slice(0, 20) + '…": illegal base64 data');
            else if (!/-----BEGIN CERTIFICATE REQUEST-----/.test(t)) e.push('spec.request: Invalid value: []byte{0x' + Array.from(t.slice(0, 4)).map((ch) => ch.charCodeAt(0).toString(16)).join(', 0x') + ', ...}: PEM block type must be CERTIFICATE REQUEST');
          }
          if (!sp.signerName) e.push('spec.signerName: Required value');
          if (!(sp.usages || []).length) e.push('spec.usages: Required value');
          if (sp.expirationSeconds !== undefined && sp.expirationSeconds < 600) e.push('spec.expirationSeconds: Invalid value: ' + sp.expirationSeconds + ': may not specify a duration less than 600 seconds (10 minutes)');
          if (old && JSON.stringify(old.spec) !== JSON.stringify(o.spec)) e.push('spec: Forbidden: field is immutable');
          break;
        }
        case 'Role':
        case 'ClusterRole':
          (o.rules || []).forEach((rule, i) => {
            if (!rule || !(rule.verbs || []).length) e.push('rules[' + i + '].verbs: Required value: verbs must contain at least one value');
            if (rule && !rule.nonResourceURLs && !(rule.resources || []).length) e.push('rules[' + i + '].resources: Required value: resource rules must supply at least one resource');
            if (rule && rule.resources && !rule.apiGroups) e.push('rules[' + i + '].apiGroups: Required value: resource rules must supply at least one api group');
          });
          break;
        case 'RoleBinding':
        case 'ClusterRoleBinding':
          if (!o.roleRef || !o.roleRef.name) e.push('roleRef.name: Required value');
          else if (!['Role', 'ClusterRole'].includes(o.roleRef.kind) || (o.kind === 'ClusterRoleBinding' && o.roleRef.kind === 'Role')) e.push('roleRef.kind: Unsupported value: "' + o.roleRef.kind + '": supported values: "ClusterRole"' + (o.kind === 'RoleBinding' ? ', "Role"' : ''));
          if (old && JSON.stringify(old.roleRef) !== JSON.stringify(o.roleRef)) e.push('roleRef: Invalid value: rbac.RoleRef{APIGroup:"rbac.authorization.k8s.io", Kind:"' + o.roleRef.kind + '", Name:"' + o.roleRef.name + '"}: cannot change roleRef');
          (o.subjects || []).forEach((sub, i) => {
            if (!sub || !['User', 'Group', 'ServiceAccount'].includes(sub.kind)) e.push('subjects[' + i + '].kind: Unsupported value: "' + (sub && sub.kind) + '": supported values: "ServiceAccount", "User", "Group"');
            else if (sub.kind === 'ServiceAccount' && !sub.namespace && o.kind === 'ClusterRoleBinding') e.push('subjects[' + i + '].namespace: Required value');
            if (sub && !sub.name) e.push('subjects[' + i + '].name: Required value');
          });
          break;
        case 'PersistentVolume':
          if (!s) break;
          if (!s.capacity || !s.capacity.storage) e.push('spec.capacity: Required value');
          if (!(s.accessModes || []).length) e.push('spec.accessModes: Required value');
          (s.accessModes || []).forEach((m) => {
            if (!['ReadWriteOnce', 'ReadOnlyMany', 'ReadWriteMany', 'ReadWriteOncePod'].includes(m)) e.push('spec.accessModes: Unsupported value: "' + m + '": supported values: "ReadOnlyMany", "ReadWriteMany", "ReadWriteOnce", "ReadWriteOncePod"');
          });
          if (!['hostPath', 'local', 'nfs', 'csi'].some((t) => s[t])) e.push('spec: Required value: must specify a volume type');
          break;
        case 'PersistentVolumeClaim':
          if (!s) break;
          if (!(s.accessModes || []).length) e.push('spec.accessModes: Required value: at least 1 access mode is required');
          (s.accessModes || []).forEach((m) => {
            if (!['ReadWriteOnce', 'ReadOnlyMany', 'ReadWriteMany', 'ReadWriteOncePod'].includes(m)) e.push('spec.accessModes: Unsupported value: "' + m + '": supported values: "ReadOnlyMany", "ReadWriteMany", "ReadWriteOnce", "ReadWriteOncePod"');
          });
          if (!(s.resources && s.resources.requests && s.resources.requests.storage)) e.push('spec.resources[storage]: Required value');
          if (old) {
            const a = clone(old.spec);
            const b = clone(s);
            const oldReq = U.parseQuantity(a.resources.requests.storage);
            const newReq = U.parseQuantity((b.resources && b.resources.requests && b.resources.requests.storage) || 0);
            delete a.resources;
            delete b.resources;
            delete a.volumeName;
            delete b.volumeName;
            if (JSON.stringify(U.sortKeys(a)) !== JSON.stringify(U.sortKeys(b))) e.push('spec: Forbidden: spec is immutable after creation except resources.requests and volumeAttributesClassName for bound claims');
            else if (newReq !== oldReq) {
              const sc = this.get('StorageClass', '', old.spec.storageClassName || '');
              if (newReq < oldReq) e.push('spec.resources.requests.storage: Forbidden: field can not be less than status.capacity');
              else if (!sc || !sc.allowVolumeExpansion) e.push('spec: Forbidden: only dynamically provisioned pvc can be resized and the storageclass that provisions the pvc must support resize');
            }
          }
          break;
        case 'Ingress':
          if (!s) break;
          (s.rules || []).forEach((rule, i) => {
            ((rule && rule.http && rule.http.paths) || []).forEach((p, j) => {
              const pp = 'spec.rules[' + i + '].http.paths[' + j + ']';
              if (!p.pathType) e.push(pp + '.pathType: Required value: pathType must be specified');
              else if (!['Exact', 'Prefix', 'ImplementationSpecific'].includes(p.pathType)) e.push(pp + '.pathType: Unsupported value: "' + p.pathType + '": supported values: "Exact", "ImplementationSpecific", "Prefix"');
              if (p.path && p.path[0] !== '/') e.push(pp + '.path: Invalid value: "' + p.path + '": must be an absolute path');
              const svc = p.backend && p.backend.service;
              if (!p.backend) e.push(pp + '.backend: Required value');
              else if (svc && !(svc.port && (svc.port.number || svc.port.name))) e.push(pp + '.backend.service.port: Invalid value: "": port name or number is required');
            });
          });
          break;
        case 'NetworkPolicy':
          if (!s) break;
          (s.policyTypes || []).forEach((t, i) => {
            if (!['Ingress', 'Egress'].includes(t)) e.push('spec.policyTypes[' + i + ']: Unsupported value: "' + t + '": supported values: "Ingress", "Egress"');
          });
          break;
        case 'HorizontalPodAutoscaler':
          if (!s) break;
          if (!s.maxReplicas) e.push('spec.maxReplicas: Required value');
          if (s.minReplicas > s.maxReplicas) e.push('spec.maxReplicas: Invalid value: ' + s.maxReplicas + ': must be greater than or equal to `minReplicas`');
          break;
        case 'PriorityClass':
          if (o.value === undefined) e.push('value: Required value');
          if (old && old.value !== o.value) e.push('value: Forbidden: may not be changed in an update.');
          break;
        case 'RuntimeClass':
          if (!o.handler) e.push('handler: Required value');
          break;
        case 'StorageClass':
          if (!o.provisioner) e.push('provisioner: Required value');
          if (old && old.provisioner !== o.provisioner) e.push('provisioner: Forbidden: updates to provisioner are forbidden.');
          break;
        case 'Node':
          for (const t of (s && s.taints) || []) if (!['NoSchedule', 'PreferNoSchedule', 'NoExecute'].includes(t.effect)) e.push('spec.taints[0].effect: Unsupported value: "' + t.effect + '": supported values: "NoSchedule", "PreferNoSchedule", "NoExecute"');
          break;
        default:
      }
      void r;
      return e;
    }

    /* =================================================================================
     * Допуск (admission) — namespace, ServiceAccount, LimitRange, ResourceQuota,
     * Pod Security Admission, RuntimeClass, PriorityClass.
     * ================================================================================= */
    admit(o, warnings, opt) {
      const ns = o.metadata.namespace;
      const pods = o.kind === 'Pod' ? [{ spec: o.spec, meta: o.metadata, path: 'spec' }] : [];
      const tpl = o.kind === 'CronJob' ? o.spec.jobTemplate && o.spec.jobTemplate.spec && o.spec.jobTemplate.spec.template : o.spec && o.spec.template;
      if (o.kind === 'Pod') {
        if (!opt.update) {
          const saName = o.spec.serviceAccountName;
          const sa = this.get('ServiceAccount', ns, saName);
          if (!sa && this.componentUp('kube-controller-manager')) throw new ApiError('Forbidden', 'pods "' + o.metadata.name + '" is forbidden: error looking up service account ' + ns + '/' + saName + ': serviceaccount "' + saName + '" not found');
          const auto = o.spec.automountServiceAccountToken !== undefined ? o.spec.automountServiceAccountToken : !(sa && sa.automountServiceAccountToken === false);
          if (auto && !(o.spec.volumes || []).some((v) => /^kube-api-access-/.test(v.name))) {
            const vn = 'kube-api-access-' + this.suffix(5);
            o.spec.volumes = (o.spec.volumes || []).concat([{ name: vn, projected: { defaultMode: 420, sources: [{ serviceAccountToken: { expirationSeconds: 3607, path: 'token' } }, { configMap: { name: 'kube-root-ca.crt', items: [{ key: 'ca.crt', path: 'ca.crt' }] } }, { downwardAPI: { items: [{ path: 'namespace', fieldRef: { apiVersion: 'v1', fieldPath: 'metadata.namespace' } }] } }] } }]);
            for (const c of o.spec.containers) c.volumeMounts = (c.volumeMounts || []).concat([{ name: vn, mountPath: '/var/run/secrets/kubernetes.io/serviceaccount', readOnly: true }]);
          }
          this.limitRangeDefaults(o);
          o.status.qosClass = this.qos(o);
          if (o.spec.runtimeClassName && !this.get('RuntimeClass', '', o.spec.runtimeClassName)) throw new ApiError('Forbidden', 'pods "' + o.metadata.name + '" is forbidden: pod rejected: RuntimeClass "' + o.spec.runtimeClassName + '" not found');
          if (o.spec.priorityClassName) {
            const pc = this.get('PriorityClass', '', o.spec.priorityClassName);
            if (!pc) throw new ApiError('Forbidden', 'pods "' + o.metadata.name + '" is forbidden: no PriorityClass with name ' + o.spec.priorityClassName + ' was found');
            o.spec.priority = pc.value;
          }
          this.quotaCheck(o);
        }
      }
      // Pod Security Admission: под — отказ, контроллер — предупреждение
      const nsObj = ns ? this.get('Namespace', '', ns) : null;
      const lab = (nsObj && nsObj.metadata.labels) || {};
      const enforce = lab['pod-security.kubernetes.io/enforce'];
      const warn = lab['pod-security.kubernetes.io/warn'];
      if (o.kind === 'Pod' && !opt.update) {
        if (enforce && enforce !== 'privileged') {
          const v = K.psa.check(o.spec, enforce);
          if (v.length) throw new ApiError('Forbidden', 'pods "' + o.metadata.name + '" is forbidden: violates PodSecurity "' + enforce + ':latest": ' + v.join(', '));
        }
        if (warn && warn !== 'privileged') {
          const v = K.psa.check(o.spec, warn);
          if (v.length) warnings.push('would violate PodSecurity "' + warn + ':latest": ' + v.join(', '));
        }
      } else if (tpl && tpl.spec && (enforce || warn)) {
        const level = enforce && enforce !== 'privileged' ? enforce : warn;
        if (level && level !== 'privileged') {
          const v = K.psa.check(tpl.spec, level);
          if (v.length) warnings.push('would violate PodSecurity "' + level + ':latest": ' + v.join(', '));
        }
      }
      if (o.kind === 'Namespace' && opt.update) {
        const ne = (o.metadata.labels || {})['pod-security.kubernetes.io/enforce'];
        const oe = ((opt.old && opt.old.metadata.labels) || {})['pod-security.kubernetes.io/enforce'];
        if (ne && ne !== oe && ne !== 'privileged') {
          for (const p of this.list('Pod', o.metadata.name)) {
            const v = K.psa.check(p.spec, ne);
            if (v.length) warnings.push('existing pods in namespace "' + o.metadata.name + '" violate the new PodSecurity enforce level "' + ne + ':latest"', p.metadata.name + ': ' + v.map((x) => x.split(' (')[0]).join(', '));
          }
        }
      }
      void pods;
    }

    limitRangeDefaults(pod) {
      for (const lr of this.list('LimitRange', pod.metadata.namespace)) {
        for (const lim of lr.spec.limits || []) {
          if (lim.type !== 'Container') continue;
          for (const c of pod.spec.containers) {
            c.resources = c.resources || {};
            if (lim.default) c.resources.limits = Object.assign({}, lim.default, c.resources.limits || {});
            if (lim.defaultRequest || lim.default) c.resources.requests = Object.assign({}, lim.defaultRequest || lim.default, c.resources.requests || {});
            for (const res of ['cpu', 'memory']) {
              const v = c.resources.limits && c.resources.limits[res];
              if (lim.max && lim.max[res] && v && U.parseQuantity(v) > U.parseQuantity(lim.max[res])) {
                throw new ApiError('Forbidden', 'pods "' + pod.metadata.name + '" is forbidden: maximum ' + res + ' usage per Container is ' + lim.max[res] + ', but limit is ' + v);
              }
            }
          }
        }
      }
    }

    /** ResourceQuota: обязательные requests/limits и превышение. */
    quotaCheck(pod) {
      for (const q of this.list('ResourceQuota', pod.metadata.namespace)) {
        const hard = q.spec.hard || {};
        const need = [];
        const sum = (key) => {
          const [kind, res] = key.split('.');
          return pod.spec.containers.reduce((a, c) => a + U.parseQuantity(((c.resources || {})[kind] || {})[res] || 0), 0);
        };
        for (const key of ['limits.cpu', 'limits.memory', 'requests.cpu', 'requests.memory', 'cpu', 'memory']) {
          if (hard[key] === undefined) continue;
          const k2 = key.includes('.') ? key : 'requests.' + key;
          const [kind, res] = k2.split('.');
          const missing = pod.spec.containers.filter((c) => !((c.resources || {})[kind] || {})[res]).map((c) => c.name);
          if (missing.length) need.push(key + ' for: ' + missing.join(','));
        }
        if (need.length) throw new ApiError('Forbidden', 'pods "' + pod.metadata.name + '" is forbidden: failed quota: ' + q.metadata.name + ': must specify ' + need.join('; '));
        const used = this.quotaUsed(q);
        const over = [];
        const req = [];
        const lim = [];
        const usedS = [];
        for (const [key, h] of Object.entries(hard)) {
          let add = 0;
          if (key === 'pods' || key === 'count/pods') add = 1;
          else if (/^(limits|requests)\.(cpu|memory)$/.test(key) || key === 'cpu' || key === 'memory') add = sum(key.includes('.') ? key : 'requests.' + key);
          else continue;
          const u = used[key] || 0;
          const H = U.parseQuantity(h);
          if (u + add > H) {
            over.push(key);
            const f = (v) => (/cpu/.test(key) ? U.fmtCpu(v) : /memory/.test(key) ? U.fmtMem(v) : String(v));
            req.push(key + '=' + f(add));
            usedS.push(key + '=' + f(u));
            lim.push(key + '=' + h);
          }
        }
        if (over.length) throw new ApiError('Forbidden', 'pods "' + pod.metadata.name + '" is forbidden: exceeded quota: ' + q.metadata.name + ', requested: ' + req.join(',') + ', used: ' + usedS.join(',') + ', limited: ' + lim.join(','));
      }
    }
    quotaUsed(q) {
      const used = {};
      const pods = this.list('Pod', q.metadata.namespace).filter((p) => !['Succeeded', 'Failed'].includes(p.status.phase));
      for (const key of Object.keys(q.spec.hard || {})) {
        if (key === 'pods' || key === 'count/pods') used[key] = pods.length;
        else if (/^(limits|requests)\.(cpu|memory)$/.test(key) || key === 'cpu' || key === 'memory') {
          const [kind, res] = (key.includes('.') ? key : 'requests.' + key).split('.');
          used[key] = pods.reduce((a, p) => a + p.spec.containers.reduce((b, c) => b + U.parseQuantity(((c.resources || {})[kind] || {})[res] || 0), 0), 0);
        } else if (/^count\//.test(key) || ['services', 'configmaps', 'secrets', 'persistentvolumeclaims'].includes(key)) {
          const rr = resource(key.replace(/^count\//, '').split('.')[0]);
          used[key] = rr ? this.list(rr.kind, q.metadata.namespace).length : 0;
        }
      }
      return used;
    }

    afterCreate(o) {
      if (o.kind === 'Service') this.allocService(o);
      if (o.kind === 'CustomResourceDefinition') crdStatus(o, this);
      if (o.kind === 'Namespace') {
        /* ServiceAccount default и kube-root-ca.crt создают контроллеры */
      }
    }
    afterUpdate(o, old) {
      if (o.kind === 'Service') this.allocService(o, old);
      if (o.kind === 'Node' && old.spec.unschedulable !== o.spec.unschedulable) {
        this.event(o, 'Normal', o.spec.unschedulable ? 'NodeNotSchedulable' : 'NodeSchedulable', 'Node ' + o.metadata.name + ' status is now: ' + (o.spec.unschedulable ? 'NodeNotSchedulable' : 'NodeSchedulable'), 'node-controller');
      }
      if (o.kind === 'Deployment' && JSON.stringify(old.spec.template) !== JSON.stringify(o.spec.template)) {
        o.metadata.annotations = o.metadata.annotations || {};
      }
    }
    allocService(o, old) {
      const s = o.spec;
      if (s.type === 'ExternalName') return;
      if (!s.clusterIP) {
        this.ipSeq.svc += 1;
        const n = 100 + ((U.hashStr(o.metadata.namespace + '/' + o.metadata.name) + this.ipSeq.svc * 7919) % 60000);
        s.clusterIP = '10.96.' + Math.floor(n / 250) % 256 + '.' + ((n % 250) + 2);
      }
      if (s.clusterIP !== 'None') s.clusterIPs = [s.clusterIP];
      else s.clusterIPs = ['None'];
      if (old) for (const p of old.spec.ports || []) if (p.nodePort) delete this.portsUsed[p.nodePort];
      if (s.type === 'NodePort' || s.type === 'LoadBalancer') {
        for (const p of s.ports || []) {
          if (!p.nodePort) {
            let n = 30000 + (U.hashStr(o.metadata.name + p.port + this.seq) % 2768);
            while (this.portsUsed[n]) n = n + 1 > 32767 ? 30000 : n + 1;
            p.nodePort = n;
          }
          this.portsUsed[p.nodePort] = o.metadata.namespace + '/' + o.metadata.name;
        }
      } else for (const p of s.ports || []) delete p.nodePort;
      if (s.type === 'LoadBalancer' && !o.status) o.status = { loadBalancer: {} };
    }

    /* =================================================================================
     * Контроллеры (kube-controller-manager). reconcile() доводит состояние до желаемого.
     * ================================================================================= */
    reconcile() {
      if (!this.apiUp()) return;
      for (let i = 0; i < 12; i++) {
        let changed = false;
        if (this.componentUp('kube-controller-manager')) {
          changed = this.ctlNamespaces() || changed;
          changed = this.ctlGc() || changed;
          changed = this.ctlDeployments() || changed;
          changed = this.ctlReplicaSets() || changed;
          changed = this.ctlStatefulSets() || changed;
          changed = this.ctlDaemonSets() || changed;
          changed = this.ctlJobs() || changed;
          changed = this.ctlPv() || changed;
          changed = this.ctlEndpoints() || changed;
          changed = this.ctlSlices() || changed;
          changed = this.ctlCsr() || changed;
        }
        if (this.ctlGateway) changed = this.ctlGateway() || changed;
        if (this.componentUp('kube-scheduler')) changed = this.schedule() || changed;
        if (!changed) break;
      }
    }

    owned(kind, owner) {
      const out = [];
      for (const o of this.objs.values()) if (o.kind === kind && (o.metadata.ownerReferences || []).some((r) => r.uid === owner.metadata.uid)) out.push(o);
      return out;
    }
    ownerRef(o) {
      return { apiVersion: o.apiVersion, kind: o.kind, name: o.metadata.name, uid: o.metadata.uid, controller: true, blockOwnerDeletion: true };
    }
    /** Под из шаблона: метки, владелец, значения по умолчанию, допуск (через create). */
    podFromTemplate(owner, tpl, name, extraLabels, extra = {}) {
      const pod = {
        apiVersion: 'v1', kind: 'Pod',
        metadata: Object.assign({}, clone(tpl.metadata || {}), { name, namespace: owner.metadata.namespace, ownerReferences: [this.ownerRef(owner)] }),
        spec: clone(tpl.spec),
      };
      pod.metadata.labels = Object.assign({}, (tpl.metadata || {}).labels, extraLabels || {});
      delete pod.metadata.creationTimestamp;
      Object.assign(pod.spec, extra);
      try {
        this.create(pod, { noReconcile: true });
        this.event(owner, 'Normal', 'SuccessfulCreate', 'Created pod: ' + name, owner.kind === 'ReplicaSet' ? 'replicaset-controller' : owner.kind.toLowerCase() + '-controller');
        return true;
      } catch (err) {
        this.event(owner, 'Warning', 'FailedCreate', 'Error creating: ' + err.message, owner.kind === 'ReplicaSet' ? 'replicaset-controller' : owner.kind.toLowerCase() + '-controller');
        owner._createErr = err.message;
        return false;
      }
    }
    podIsReady(p) {
      return !p.metadata.deletionTimestamp && (p.status.conditions || []).some((c) => c.type === 'Ready' && c.status === 'True');
    }
    podActive(p) {
      return !p.metadata.deletionTimestamp && !['Succeeded', 'Failed'].includes(p.status.phase);
    }

    ctlNamespaces() {
      let ch = false;
      for (const ns of this.list('Namespace')) {
        const n = ns.metadata.name;
        if (ns.metadata.deletionTimestamp) {
          let left = 0;
          for (const o of Array.from(this.objs.values())) {
            if (o.metadata.namespace !== n) continue;
            if (o.kind === 'Pod') {
              if (!o.metadata.deletionTimestamp) this.remove('Pod', n, o.metadata.name, { noReconcile: true });
              if (this.get('Pod', n, o.metadata.name)) left++;
            } else this.drop(o);
          }
          if (!left) {
            this.drop(ns);
            ch = true;
          }
          continue;
        }
        if (!this.get('ServiceAccount', n, 'default')) {
          this.put({ apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'default', namespace: n, uid: this.uid(), creationTimestamp: this.now(), _t: this.time } });
          ch = true;
        }
        if (!this.get('ConfigMap', n, 'kube-root-ca.crt')) {
          this.put({ apiVersion: 'v1', kind: 'ConfigMap', metadata: { name: 'kube-root-ca.crt', namespace: n, uid: this.uid(), creationTimestamp: this.now(), _t: this.time, annotations: { 'kubernetes.io/description': 'Contains a CA bundle that can be used to verify the kube-apiserver when using internal endpoints such as the internal service IP or kubernetes.default.svc. No other usage is guaranteed across distributions of Kubernetes clusters.' } }, data: { 'ca.crt': RU('-----BEGIN CERTIFICATE-----\nMIIDBTCCAe2gAwIBAgIIK8s…(эмулятор)\n-----END CERTIFICATE-----\n') } });
          ch = true;
        }
      }
      return ch;
    }

    /** Сборщик мусора: объект, чей владелец исчез, удаляется (каскадное удаление). */
    ctlGc() {
      let ch = false;
      const uids = new Set(Array.from(this.objs.values()).map((o) => o.metadata.uid));
      for (const o of Array.from(this.objs.values())) {
        const refs = o.metadata.ownerReferences || [];
        if (refs.length && refs.every((r) => !uids.has(r.uid))) {
          if (o.kind === 'Pod') {
            if (!o.metadata.deletionTimestamp) {
              this.remove('Pod', o.metadata.namespace, o.metadata.name, { noReconcile: true });
              ch = true;
            }
          } else {
            this.drop(o);
            ch = true;
          }
        }
      }
      return ch;
    }

    ctlDeployments() {
      let ch = false;
      for (const d of this.list('Deployment')) {
        const tpl = d.spec.template;
        const hash = U.templateHash(tpl);
        const rss = this.owned('ReplicaSet', d);
        let cur = rss.find((rs) => rs.metadata.labels['pod-template-hash'] === hash);
        const maxRev = rss.reduce((m, rs) => Math.max(m, Number((rs.metadata.annotations || {})['deployment.kubernetes.io/revision'] || 0)), 0);
        if (!cur) {
          const labels = Object.assign({}, tpl.metadata.labels, { 'pod-template-hash': hash });
          const rsTpl = clone(tpl);
          rsTpl.metadata.labels = labels;
          const ann = { 'deployment.kubernetes.io/desired-replicas': String(d.spec.replicas), 'deployment.kubernetes.io/max-replicas': String(d.spec.replicas + 1), 'deployment.kubernetes.io/revision': String(maxRev + 1) };
          const cause = (d.metadata.annotations || {})['kubernetes.io/change-cause'];
          if (cause) ann['kubernetes.io/change-cause'] = cause;
          cur = {
            apiVersion: 'apps/v1', kind: 'ReplicaSet',
            metadata: { name: d.metadata.name + '-' + hash, namespace: d.metadata.namespace, labels, annotations: ann, ownerReferences: [this.ownerRef(d)], uid: this.uid(), creationTimestamp: this.now(), _t: this.time, generation: 1 },
            spec: { replicas: 0, selector: { matchLabels: Object.assign({}, d.spec.selector.matchLabels, { 'pod-template-hash': hash }), matchExpressions: d.spec.selector.matchExpressions }, template: rsTpl },
            status: { replicas: 0 },
          };
          if (!cur.spec.selector.matchExpressions) delete cur.spec.selector.matchExpressions;
          this.put(cur);
          this.event(d, 'Normal', 'ScalingReplicaSet', 'Scaled up replica set ' + cur.metadata.name + ' from 0 to ' + Math.min(d.spec.replicas, 1), 'deployment-controller');
          d._rolloutStart = this.time;
          ch = true;
        } else if ((cur.metadata.annotations || {})['deployment.kubernetes.io/revision'] !== String(maxRev) && rss.length > 1 && !d._revFixed) {
          // откат (rollout undo) — шаблон совпал со старым RS: он получает новый номер ревизии
          if (Number(cur.metadata.annotations['deployment.kubernetes.io/revision']) < maxRev && d._undo) {
            cur.metadata.annotations['deployment.kubernetes.io/revision'] = String(maxRev + 1);
            delete d._undo;
            ch = true;
          }
        }
        const old = rss.filter((rs) => rs !== cur);
        const desired = d.spec.paused ? null : d.spec.replicas;
        if (desired === null) continue;
        const pct = (v, base, up) => (typeof v === 'string' && v.endsWith('%') ? (up ? Math.ceil : Math.floor)((Number(v.slice(0, -1)) / 100) * base) : Number(v));
        const avail = (rs) => this.owned('Pod', rs).filter((p) => this.podIsReady(p)).length;
        const setRs = (rs, n) => {
          if (rs.spec.replicas === n) return;
          this.event(d, 'Normal', 'ScalingReplicaSet', 'Scaled ' + (n > rs.spec.replicas ? 'up' : 'down') + ' replica set ' + rs.metadata.name + ' from ' + rs.spec.replicas + ' to ' + n, 'deployment-controller');
          rs.spec.replicas = n;
          rs.metadata.annotations = Object.assign({}, rs.metadata.annotations, { 'deployment.kubernetes.io/desired-replicas': String(desired) });
          this.put(rs);
          ch = true;
        };
        if (d.spec.strategy.type === 'Recreate') {
          for (const rs of old) setRs(rs, 0);
          const oldPods = old.reduce((a, rs) => a + this.owned('Pod', rs).length, 0);
          if (!oldPods) setRs(cur, desired);
        } else {
          let surge = pct(d.spec.strategy.rollingUpdate.maxSurge, desired, true);
          let unavail = pct(d.spec.strategy.rollingUpdate.maxUnavailable, desired, false);
          if (surge === 0 && unavail === 0) unavail = 1;
          const oldTotal = old.reduce((a, rs) => a + rs.spec.replicas, 0);
          if (!old.some((rs) => rs.spec.replicas > 0)) setRs(cur, desired);
          else {
            // масштабирование вверх нового RS в пределах maxSurge
            const maxTotal = desired + surge;
            const up = Math.min(desired, Math.max(cur.spec.replicas, maxTotal - oldTotal));
            if (up > cur.spec.replicas) setRs(cur, up);
            // масштабирование вниз старых в пределах maxUnavailable
            const minAvail = desired - unavail;
            const totalAvail = avail(cur) + old.reduce((a, rs) => a + avail(rs), 0);
            let canDown = totalAvail - minAvail;
            // сначала — старые поды, которые и так не готовы
            for (const rs of old.sort((a, b) => a.metadata._t - b.metadata._t)) {
              const notReady = rs.spec.replicas - avail(rs);
              let n = Math.min(rs.spec.replicas, Math.max(0, notReady));
              if (canDown > 0) {
                const extra = Math.min(rs.spec.replicas - n, canDown);
                n += extra;
                canDown -= extra;
              }
              if (n > 0 && cur.spec.replicas + oldTotal > desired - unavail) setRs(rs, rs.spec.replicas - n);
            }
            if (cur.spec.replicas > desired) setRs(cur, desired);
          }
        }
        // лишние старые RS сверх revisionHistoryLimit
        const empties = old.filter((rs) => rs.spec.replicas === 0 && !this.owned('Pod', rs).length).sort((a, b) => a.metadata._t - b.metadata._t);
        while (empties.length > d.spec.revisionHistoryLimit) {
          this.drop(empties.shift());
          ch = true;
        }
        // статус
        const allRs = this.owned('ReplicaSet', d);
        const pods = allRs.flatMap((rs) => this.owned('Pod', rs)).filter((p) => !p.metadata.deletionTimestamp);
        const ready = pods.filter((p) => this.podIsReady(p)).length;
        const updated = this.owned('Pod', cur).filter((p) => !p.metadata.deletionTimestamp).length;
        const st = { observedGeneration: d.metadata.generation, replicas: pods.length, updatedReplicas: updated, readyReplicas: ready || undefined, availableReplicas: ready || undefined, unavailableReplicas: Math.max(0, d.spec.replicas - ready) || undefined };
        const complete = updated === d.spec.replicas && pods.length === d.spec.replicas && ready === d.spec.replicas && allRs.every((rs) => rs === cur || rs.spec.replicas === 0);
        const avOk = ready >= d.spec.replicas - pct(d.spec.strategy.rollingUpdate ? d.spec.strategy.rollingUpdate.maxUnavailable : 0, d.spec.replicas, false);
        const stalled = !complete && d._rolloutStart && this.time - d._rolloutStart > d.spec.progressDeadlineSeconds * 1000;
        st.conditions = [
          { type: 'Available', status: avOk ? 'True' : 'False', reason: avOk ? 'MinimumReplicasAvailable' : 'MinimumReplicasUnavailable', message: avOk ? 'Deployment has minimum availability.' : 'Deployment does not have minimum availability.' },
          { type: 'Progressing', status: stalled ? 'False' : 'True', reason: stalled ? 'ProgressDeadlineExceeded' : complete ? 'NewReplicaSetAvailable' : 'ReplicaSetUpdated', message: stalled ? 'ReplicaSet "' + cur.metadata.name + '" has timed out progressing.' : complete ? 'ReplicaSet "' + cur.metadata.name + '" has successfully progressed.' : 'ReplicaSet "' + cur.metadata.name + '" is progressing.' },
        ];
        if (complete) d._rolloutStart = null;
        for (const k of Object.keys(st)) if (st[k] === undefined) delete st[k];
        if (JSON.stringify(st) !== JSON.stringify(d.status)) {
          d.status = st;
          this.put(d);
        }
        d.metadata.annotations = Object.assign({}, d.metadata.annotations, { 'deployment.kubernetes.io/revision': (cur.metadata.annotations || {})['deployment.kubernetes.io/revision'] });
      }
      return ch;
    }

    ctlReplicaSets() {
      let ch = false;
      for (const rs of this.list('ReplicaSet')) {
        const pods = this.list('Pod', rs.metadata.namespace).filter((p) => (p.metadata.ownerReferences || []).some((r) => r.uid === rs.metadata.uid));
        const live = pods.filter((p) => !p.metadata.deletionTimestamp && !['Succeeded', 'Failed'].includes(p.status.phase));
        const want = rs.spec.replicas;
        if (live.length < want) {
          const base = rs.metadata.name + '-';
          for (let i = live.length; i < want; i++) {
            if (!this.podFromTemplate(rs, rs.spec.template, base + this.suffix(5))) break;
            ch = true;
          }
        } else if (live.length > want) {
          // сначала удаляются не запущенные, потом самые молодые
          const order = live.slice().sort((a, b) => Number(this.podIsReady(a)) - Number(this.podIsReady(b)) || Number(!!a.spec.nodeName) - Number(!!b.spec.nodeName) || b.metadata._t - a.metadata._t);
          for (const p of order.slice(0, live.length - want)) {
            this.remove('Pod', p.metadata.namespace, p.metadata.name, { noReconcile: true });
            this.event(rs, 'Normal', 'SuccessfulDelete', 'Deleted pod: ' + p.metadata.name, 'replicaset-controller');
            ch = true;
          }
        }
        const now = this.list('Pod', rs.metadata.namespace).filter((p) => (p.metadata.ownerReferences || []).some((r) => r.uid === rs.metadata.uid) && !p.metadata.deletionTimestamp);
        const ready = now.filter((p) => this.podIsReady(p)).length;
        const st = { replicas: now.length, fullyLabeledReplicas: now.length, readyReplicas: ready, availableReplicas: ready, observedGeneration: rs.metadata.generation };
        if (!ready) {
          delete st.readyReplicas;
          delete st.availableReplicas;
        }
        if (JSON.stringify(st) !== JSON.stringify(rs.status)) {
          rs.status = st;
          this.put(rs);
        }
      }
      return ch;
    }

    ctlStatefulSets() {
      let ch = false;
      for (const s of this.list('StatefulSet')) {
        const ns = s.metadata.namespace;
        const want = s.spec.replicas;
        const ordered = s.spec.podManagementPolicy !== 'Parallel';
        for (let i = 0; i < want; i++) {
          const name = s.metadata.name + '-' + i;
          const p = this.get('Pod', ns, name);
          if (p) {
            if (ordered && !this.podIsReady(p)) break;
            continue;
          }
          for (const vct of s.spec.volumeClaimTemplates || []) {
            const pvcName = vct.metadata.name + '-' + name;
            if (!this.get('PersistentVolumeClaim', ns, pvcName)) {
              try {
                this.create({ apiVersion: 'v1', kind: 'PersistentVolumeClaim', metadata: { name: pvcName, namespace: ns, labels: clone(s.spec.selector.matchLabels) }, spec: clone(vct.spec) }, { noReconcile: true });
                this.event(s, 'Normal', 'SuccessfulCreate', 'create Claim ' + pvcName + ' Pod ' + name + ' in StatefulSet ' + s.metadata.name + ' success', 'statefulset-controller');
              } catch (e) {
                this.event(s, 'Warning', 'FailedCreate', 'create Claim ' + pvcName + ' failed error: ' + e.message, 'statefulset-controller');
              }
            }
          }
          const tpl = clone(s.spec.template);
          tpl.spec.volumes = (tpl.spec.volumes || []).concat((s.spec.volumeClaimTemplates || []).map((v) => ({ name: v.metadata.name, persistentVolumeClaim: { claimName: v.metadata.name + '-' + name } })));
          const extra = { hostname: name };
          if (s.spec.serviceName) extra.subdomain = s.spec.serviceName;
          if (this.podFromTemplate(s, tpl, name, { 'statefulset.kubernetes.io/pod-name': name, 'apps.kubernetes.io/pod-index': String(i), 'controller-revision-hash': s.metadata.name + '-' + U.templateHash(s.spec.template) }, extra)) ch = true;
          if (ordered) break;
        }
        // уменьшение — с конца
        const pods = this.owned('Pod', s).filter((p) => !p.metadata.deletionTimestamp).sort((a, b) => Number(b.metadata.name.split('-').pop()) - Number(a.metadata.name.split('-').pop()));
        for (const p of pods) {
          if (Number(p.metadata.name.split('-').pop()) >= want) {
            this.remove('Pod', ns, p.metadata.name, { noReconcile: true });
            ch = true;
            if (ordered) break;
          }
        }
        const all = this.owned('Pod', s).filter((p) => !p.metadata.deletionTimestamp);
        const ready = all.filter((p) => this.podIsReady(p)).length;
        const st = { replicas: all.length, readyReplicas: ready, currentReplicas: all.length, updatedReplicas: all.length, availableReplicas: ready, observedGeneration: s.metadata.generation };
        if (JSON.stringify(st) !== JSON.stringify(s.status)) {
          s.status = st;
          this.put(s);
        }
      }
      return ch;
    }

    ctlDaemonSets() {
      let ch = false;
      for (const ds of this.list('DaemonSet')) {
        const ns = ds.metadata.namespace;
        const pods = this.owned('Pod', ds).filter((p) => !p.metadata.deletionTimestamp);
        const tol = (ds.spec.template.spec.tolerations || []).concat([
          { key: 'node.kubernetes.io/not-ready', operator: 'Exists', effect: 'NoExecute' },
          { key: 'node.kubernetes.io/unreachable', operator: 'Exists', effect: 'NoExecute' },
          { key: 'node.kubernetes.io/disk-pressure', operator: 'Exists', effect: 'NoSchedule' },
          { key: 'node.kubernetes.io/memory-pressure', operator: 'Exists', effect: 'NoSchedule' },
          { key: 'node.kubernetes.io/unschedulable', operator: 'Exists', effect: 'NoSchedule' },
        ]);
        let desired = 0;
        for (const node of this.list('Node')) {
          const fits = this.taintsOk(node, tol, true) && U.matchMap(ds.spec.template.spec.nodeSelector, node.metadata.labels) && this.affinityOk(node, ds.spec.template.spec.affinity);
          const mine = pods.filter((p) => p.spec.nodeName === node.metadata.name);
          if (fits) {
            desired++;
            if (!mine.length) {
              const tpl = clone(ds.spec.template);
              tpl.spec.tolerations = tol;
              const hash = U.templateHash(ds.spec.template).slice(0, 9);
              if (this.podFromTemplate(ds, tpl, ds.metadata.name + '-' + this.suffix(5), { 'controller-revision-hash': hash, 'pod-template-generation': String(ds.metadata.generation || 1) }, { nodeName: node.metadata.name })) ch = true;
            }
          } else
            for (const p of mine) {
              this.remove('Pod', ns, p.metadata.name, { noReconcile: true });
              ch = true;
            }
        }
        const all = this.owned('Pod', ds).filter((p) => !p.metadata.deletionTimestamp);
        const ready = all.filter((p) => this.podIsReady(p)).length;
        const st = { desiredNumberScheduled: desired, currentNumberScheduled: all.length, numberReady: ready, numberAvailable: ready, updatedNumberScheduled: all.length, numberMisscheduled: 0, observedGeneration: ds.metadata.generation };
        if (JSON.stringify(st) !== JSON.stringify(ds.status)) {
          ds.status = st;
          this.put(ds);
        }
      }
      return ch;
    }

    ctlJobs() {
      let ch = false;
      for (const j of this.list('Job')) {
        const st = j.status || (j.status = {});
        if (st.completionTime || (st.conditions || []).some((c) => c.type === 'Failed' && c.status === 'True')) continue;
        if (j.spec.suspend) continue;
        if (!st.startTime) {
          st.startTime = this.now();
          ch = true;
        }
        const pods = this.owned('Pod', j);
        const succeeded = pods.filter((p) => p.status.phase === 'Succeeded').length;
        const failedPods = pods.filter((p) => p.status.phase === 'Failed').length;
        const restarts = pods.reduce((a, p) => a + (p.status.containerStatuses || []).reduce((b, c) => b + c.restartCount, 0), 0);
        const failed = failedPods + (j.spec.template.spec.restartPolicy === 'OnFailure' ? restarts : 0);
        const active = pods.filter((p) => this.podActive(p));
        if (failed > j.spec.backoffLimit) {
          for (const p of active) this.remove('Pod', p.metadata.namespace, p.metadata.name, { noReconcile: true });
          st.conditions = [{ type: 'FailureTarget', status: 'True', reason: 'BackoffLimitExceeded', message: 'Job has reached the specified backoff limit' }, { type: 'Failed', status: 'True', reason: 'BackoffLimitExceeded', message: 'Job has reached the specified backoff limit' }];
          st.failed = failedPods;
          st.active = 0;
          this.event(j, 'Warning', 'BackoffLimitExceeded', 'Job has reached the specified backoff limit', 'job-controller');
          this.put(j);
          ch = true;
          continue;
        }
        if (succeeded >= j.spec.completions) {
          st.succeeded = succeeded;
          st.active = undefined;
          delete st.active;
          st.completionTime = this.now();
          st._done = this.time;
          st.conditions = [{ type: 'SuccessCriteriaMet', status: 'True', reason: 'CompletionsReached', message: 'Reached expected number of succeeded pods' }, { type: 'Complete', status: 'True', reason: 'CompletionsReached', message: 'Reached expected number of succeeded pods' }];
          st.ready = 0;
          this.event(j, 'Normal', 'Completed', 'Job completed', 'job-controller');
          this.put(j);
          ch = true;
          continue;
        }
        const need = Math.min(j.spec.parallelism, j.spec.completions - succeeded) - active.length;
        for (let i = 0; i < need; i++) {
          if (this.podFromTemplate(j, j.spec.template, j.metadata.name + '-' + this.suffix(5), { 'batch.kubernetes.io/controller-uid': j.metadata.uid, 'controller-uid': j.metadata.uid })) ch = true;
        }
        const ns2 = { active: active.length + Math.max(0, need) || undefined, succeeded: succeeded || undefined, failed: failedPods || undefined };
        for (const [k, v] of Object.entries(ns2)) {
          if (v === undefined) delete st[k];
          else st[k] = v;
        }
        st.ready = active.filter((p) => this.podIsReady(p)).length;
      }
      // TTL после завершения
      for (const j of this.list('Job')) if (j.spec.ttlSecondsAfterFinished !== undefined && j.status && j.status._done && this.time - j.status._done >= j.spec.ttlSecondsAfterFinished * 1000) {
        this.drop(j);
        ch = true;
      }
      return ch;
    }

    /** CronJob: в начале каждой модельной минуты по расписанию создаётся Job. */
    cronTick(from, to) {
      if (!this.componentUp('kube-controller-manager') || !this.apiUp()) return;
      for (const cj of this.list('CronJob')) {
        if (cj.spec.suspend) continue;
        const c = U.parseCron(cj.spec.schedule);
        if (!c) continue;
        let m = Math.floor(from / 60000) * 60000 + 60000;
        for (; m <= to; m += 60000) {
          if (!U.cronMatch(c, m)) continue;
          const active = this.owned('Job', cj).filter((j) => !(j.status && (j.status.completionTime || (j.status.conditions || []).some((x) => x.type === 'Failed'))));
          if (cj.spec.concurrencyPolicy === 'Forbid' && active.length) continue;
          if (cj.spec.concurrencyPolicy === 'Replace') for (const j of active) this.remove('Job', j.metadata.namespace, j.metadata.name, { noReconcile: true });
          const name = cj.metadata.name + '-' + Math.floor(m / 60000);
          this.createJobFrom(cj, name);
          cj.status = Object.assign({}, cj.status, { lastScheduleTime: U.iso(m) });
          this.put(cj);
          // история
          const done = this.owned('Job', cj).filter((j) => j.status && j.status.completionTime).sort((a, b) => a.metadata._t - b.metadata._t);
          while (done.length > cj.spec.successfulJobsHistoryLimit) {
            const j = done.shift();
            this.remove('Job', j.metadata.namespace, j.metadata.name, { noReconcile: true });
          }
        }
      }
    }
    createJobFrom(cj, name, manual) {
      const js = clone(cj.spec.jobTemplate);
      const job = { apiVersion: 'batch/v1', kind: 'Job', metadata: Object.assign({}, js.metadata || {}, { name, namespace: cj.metadata.namespace, ownerReferences: manual ? undefined : [this.ownerRef(cj)] }), spec: js.spec };
      if (manual) job.metadata.annotations = Object.assign({}, job.metadata.annotations, { 'cronjob.kubernetes.io/instantiate': 'manual' });
      if (!manual) this.event(cj, 'Normal', 'SuccessfulCreate', 'Created job ' + name, 'cronjob-controller');
      return this.create(job, { noReconcile: true }).obj;
    }

    /** Связывание PVC ↔ PV и динамическое выделение томов (local-path). */
    ctlPv() {
      let ch = false;
      for (const pvc of this.list('PersistentVolumeClaim')) {
        if (pvc.status.phase === 'Bound') continue;
        const req = U.parseQuantity(pvc.spec.resources.requests.storage);
        const scName = pvc.spec.storageClassName || '';
        const sc = scName ? this.get('StorageClass', '', scName) : null;
        const pvs = this.list('PersistentVolume').filter((pv) => pv.status.phase === 'Available' && (pv.spec.storageClassName || '') === scName && (!pvc.spec.volumeName || pvc.spec.volumeName === pv.metadata.name) && pvc.spec.accessModes.every((m) => pv.spec.accessModes.includes(m)) && U.parseQuantity(pv.spec.capacity.storage) >= req && (!pvc.spec.selector || U.matchSelector(pvc.spec.selector, pv.metadata.labels)) && (!pv.spec.claimRef || (pv.spec.claimRef.name === pvc.metadata.name && pv.spec.claimRef.namespace === pvc.metadata.namespace)));
        pvs.sort((a, b) => U.parseQuantity(a.spec.capacity.storage) - U.parseQuantity(b.spec.capacity.storage));
        let pv = pvs[0];
        if (!pv && sc && sc.provisioner !== 'kubernetes.io/no-provisioner') {
          const consumer = this.list('Pod', pvc.metadata.namespace).find((p) => (p.spec.volumes || []).some((v) => v.persistentVolumeClaim && v.persistentVolumeClaim.claimName === pvc.metadata.name));
          if (sc.volumeBindingMode === 'WaitForFirstConsumer' && !(consumer && consumer._wantNode)) {
            if (!pvc._waitEv) {
              this.event(pvc, 'Normal', 'WaitForFirstConsumer', 'waiting for first consumer to be created before binding', 'persistentvolume-controller');
              pvc._waitEv = true;
            }
            continue;
          }
          if (!this.provisionerUp(sc)) {
            this.event(pvc, 'Normal', 'ExternalProvisioning', 'Waiting for a volume to be created either by the external provisioner \'' + sc.provisioner + '\' or manually by the system administrator. If volume creation is delayed, please verify that the provisioner is running and correctly registered.', 'persistentvolume-controller');
            continue;
          }
          const name = 'pvc-' + pvc.metadata.uid;
          pv = {
            apiVersion: 'v1', kind: 'PersistentVolume',
            metadata: { name, uid: this.uid(), creationTimestamp: this.now(), _t: this.time, annotations: { 'pv.kubernetes.io/provisioned-by': sc.provisioner, 'local.path.provisioner/selected-node': (consumer && consumer._wantNode) || 'node01' }, finalizers: ['kubernetes.io/pv-protection'] },
            spec: { capacity: { storage: pvc.spec.resources.requests.storage }, accessModes: pvc.spec.accessModes.slice(), persistentVolumeReclaimPolicy: sc.reclaimPolicy || 'Delete', storageClassName: scName, volumeMode: 'Filesystem', hostPath: { path: '/opt/local-path-provisioner/' + name + '_' + pvc.metadata.namespace + '_' + pvc.metadata.name, type: 'DirectoryOrCreate' }, nodeAffinity: { required: { nodeSelectorTerms: [{ matchExpressions: [{ key: 'kubernetes.io/hostname', operator: 'In', values: [(consumer && consumer._wantNode) || 'node01'] }] }] } } },
            status: { phase: 'Available' },
          };
          this.put(pv);
          this.event(pvc, 'Normal', 'ProvisioningSucceeded', 'Successfully provisioned volume ' + name, sc.provisioner + '_local-path-provisioner');
        }
        if (!pv) {
          if (!pvc._failEv) {
            this.event(pvc, 'Warning', 'ProvisioningFailed', scName && !sc ? 'storageclass.storage.k8s.io "' + scName + '" not found' : 'no persistent volumes available for this claim and no storage class is set', 'persistentvolume-controller');
            pvc._failEv = true;
          }
          continue;
        }
        pv.spec.claimRef = { apiVersion: 'v1', kind: 'PersistentVolumeClaim', name: pvc.metadata.name, namespace: pvc.metadata.namespace, uid: pvc.metadata.uid, resourceVersion: pvc.metadata.resourceVersion };
        pv.status = { phase: 'Bound' };
        this.put(pv);
        pvc.spec.volumeName = pv.metadata.name;
        pvc.status = { phase: 'Bound', accessModes: pv.spec.accessModes.slice(), capacity: { storage: pv.spec.capacity.storage } };
        pvc.metadata.annotations = Object.assign({}, pvc.metadata.annotations, { 'pv.kubernetes.io/bind-completed': 'yes', 'pv.kubernetes.io/bound-by-controller': 'yes' });
        this.put(pvc);
        ch = true;
      }
      return ch;
    }
    provisionerUp(sc) {
      if (sc.provisioner !== 'rancher.io/local-path') return true;
      return this.list('Pod', 'local-path-storage').some((p) => this.podIsReady(p));
    }
    releasePvc(pvc) {
      const pv = pvc.spec.volumeName && this.get('PersistentVolume', '', pvc.spec.volumeName);
      if (!pv) return;
      if (pv.spec.persistentVolumeReclaimPolicy === 'Delete') this.drop(pv);
      else {
        pv.status = { phase: 'Released' };
        this.put(pv);
      }
    }

    /** Endpoints: готовые поды под селектором сервиса. */
    ctlEndpoints() {
      let ch = false;
      for (const svc of this.list('Service')) {
        if (!svc.spec.selector) continue;
        const ns = svc.metadata.namespace;
        const pods = this.list('Pod', ns).filter((p) => U.matchMap(svc.spec.selector, p.metadata.labels) && p.status.podIP && !p.metadata.deletionTimestamp);
        const ready = pods.filter((p) => this.podIsReady(p) || svc.spec.publishNotReadyAddresses);
        const notReady = pods.filter((p) => !ready.includes(p));
        const ports = (svc.spec.ports || []).map((sp) => ({ name: sp.name, port: this.targetPortNum(ready[0] || pods[0], sp.targetPort), protocol: sp.protocol }));
        const addr = (p) => ({ ip: p.status.podIP, nodeName: p.spec.nodeName, targetRef: { kind: 'Pod', name: p.metadata.name, namespace: ns, uid: p.metadata.uid } });
        const subsets = pods.length ? [{ addresses: ready.length ? ready.map(addr) : undefined, notReadyAddresses: notReady.length ? notReady.map(addr) : undefined, ports: ports.map((p) => { const o = { port: p.port, protocol: p.protocol }; if (p.name) o.name = p.name; return o; }) }] : undefined;
        if (subsets) for (const s of subsets) for (const k of Object.keys(s)) if (s[k] === undefined) delete s[k];
        const ep = this.get('Endpoints', ns, svc.metadata.name);
        const body = { apiVersion: 'v1', kind: 'Endpoints', metadata: { name: svc.metadata.name, namespace: ns, labels: Object.assign({}, svc.metadata.labels) }, subsets };
        if (!subsets) delete body.subsets;
        if (!ep) {
          body.metadata.uid = this.uid();
          body.metadata.creationTimestamp = this.now();
          body.metadata._t = this.time;
          this.put(body);
          ch = true;
        } else if (JSON.stringify(ep.subsets) !== JSON.stringify(body.subsets)) {
          ep.subsets = body.subsets;
          if (!ep.subsets) delete ep.subsets;
          this.put(ep);
          ch = true;
        }
      }
      for (const ep of this.list('Endpoints')) {
        const svc = this.get('Service', ep.metadata.namespace, ep.metadata.name);
        if (!svc && ep.metadata.name !== 'kubernetes') {
          this.drop(ep);
          ch = true;
        }
      }
      return ch;
    }
    /** EndpointSlice: зеркало Endpoints (discovery.k8s.io/v1), имя — сервис + суффикс. */
    /** Подписывающий контроллер CSR (kube-controller-manager): одобренный запрос kube-apiserver-client получает сертификат. */
    ctlCsr() {
      let changed = false;
      for (const o of this.list('CertificateSigningRequest')) {
        const st = o.status || {};
        const conds = st.conditions || [];
        if (st.certificate || !conds.some((x) => x.type === 'Approved' && x.status === 'True') || conds.some((x) => x.type === 'Denied' || x.type === 'Failed')) continue;
        if (!['kubernetes.io/kube-apiserver-client', 'kubernetes.io/kube-apiserver-client-kubelet', 'kubernetes.io/kubelet-serving'].includes(o.spec.signerName)) continue;
        const subj = U.pemSubject(U.b64dec(o.spec.request) || '') || [['CN', o.metadata.name]];
        // подписанный сертификат: сначала O, затем CN — как выдаёт kube-controller-manager
        const ordered = subj.filter((x) => x[0] !== 'CN').concat(subj.filter((x) => x[0] === 'CN'));
        o.status = Object.assign({}, st, { certificate: U.b64enc(U.pem('crt', ordered.map((x) => x[0] + '=' + x[1]).join(', '), o.metadata.uid)) });
        this.put(o);
        changed = true;
      }
      return changed;
    }
    ctlSlices() {
      let ch = false;
      const want = new Map();
      for (const ep of this.list('Endpoints')) {
        const ns = ep.metadata.namespace;
        const svcName = ep.metadata.name;
        let h = U.hashStr(ns + '/' + svcName + '/slice');
        let sfx = '';
        for (let i = 0; i < 5; i++) {
          sfx += U.ALPHA[h % U.ALPHA.length];
          h = (Math.floor(h / U.ALPHA.length) ^ Math.imul(h, 2654435761)) >>> 0;
        }
        const name = svcName === 'kubernetes' && ns === 'default' ? 'kubernetes' : svcName + '-' + sfx;
        const endpoints = [];
        let ports = null;
        for (const ss of ep.subsets || []) {
          if (!ports) ports = (ss.ports || []).map((p) => { const o = { name: p.name || '', port: p.port, protocol: p.protocol || 'TCP' }; return o; });
          const add = (a, ready) => {
            const e = { addresses: [a.ip], conditions: { ready, serving: ready, terminating: false } };
            if (a.nodeName) e.nodeName = a.nodeName;
            if (a.targetRef) e.targetRef = Object.assign({}, a.targetRef);
            endpoints.push(e);
          };
          for (const a of ss.addresses || []) add(a, true);
          for (const a of ss.notReadyAddresses || []) add(a, false);
        }
        const labels = Object.assign({}, ep.metadata.labels);
        delete labels['endpointslice.kubernetes.io/skip-mirror'];
        labels['kubernetes.io/service-name'] = svcName;
        labels['endpointslice.kubernetes.io/managed-by'] = 'endpointslice-controller.k8s.io';
        const body = { addressType: 'IPv4', apiVersion: 'discovery.k8s.io/v1', kind: 'EndpointSlice', metadata: { name, namespace: ns, labels, generateName: name === 'kubernetes' ? undefined : svcName + '-' }, endpoints: endpoints.length ? endpoints : null, ports };
        if (!body.metadata.generateName) delete body.metadata.generateName;
        want.set(ns + '/' + name, true);
        const cur = this.get('EndpointSlice', ns, name);
        if (!cur) {
          body.metadata.uid = this.uid();
          body.metadata.creationTimestamp = ep.metadata.creationTimestamp;
          body.metadata._t = ep.metadata._t;
          this.put(body);
          ch = true;
        } else if (JSON.stringify([cur.endpoints, cur.ports, cur.metadata.labels]) !== JSON.stringify([body.endpoints, body.ports, body.metadata.labels])) {
          cur.endpoints = body.endpoints;
          cur.ports = body.ports;
          cur.metadata.labels = body.metadata.labels;
          this.put(cur);
          ch = true;
        }
      }
      for (const sl of this.list('EndpointSlice')) {
        if (!want.has(sl.metadata.namespace + '/' + sl.metadata.name) && (sl.metadata.labels || {})['endpointslice.kubernetes.io/managed-by'] === 'endpointslice-controller.k8s.io') {
          this.drop(sl);
          ch = true;
        }
      }
      return ch;
    }
    /** targetPort по имени — номер порта контейнера с этим именем. */
    targetPortNum(pod, tp) {
      if (typeof tp === 'number') return tp;
      if (!pod) return tp;
      for (const c of pod.spec.containers) for (const p of c.ports || []) if (p.name === tp) return p.containerPort;
      return tp;
    }

    /* =================================================================================
     * Планировщик (kube-scheduler)
     * ================================================================================= */
    taintsOk(node, tolerations, ignoreNoExecuteOnly) {
      const bad = [];
      for (const t of node.spec.taints || []) {
        if (t.effect === 'PreferNoSchedule') continue;
        const ok = (tolerations || []).some((tol) => (!tol.key && tol.operator === 'Exists') || (tol.key === t.key && (tol.operator === 'Exists' || (tol.value || '') === (t.value || '')) && (!tol.effect || tol.effect === t.effect)));
        if (!ok) bad.push(t);
      }
      void ignoreNoExecuteOnly;
      return bad.length ? false : true;
    }
    untolerated(node, tolerations) {
      return (node.spec.taints || []).find((t) => t.effect !== 'PreferNoSchedule' && !(tolerations || []).some((tol) => (!tol.key && tol.operator === 'Exists') || (tol.key === t.key && (tol.operator === 'Exists' || (tol.value || '') === (t.value || '')) && (!tol.effect || tol.effect === t.effect))));
    }
    affinityOk(node, aff) {
      const na = aff && aff.nodeAffinity && aff.nodeAffinity.requiredDuringSchedulingIgnoredDuringExecution;
      if (!na) return true;
      return (na.nodeSelectorTerms || []).some((term) => U.matchSelector({ matchExpressions: term.matchExpressions || [] }, node.metadata.labels) && (term.matchFields || []).every((f) => U.matchSelector({ matchExpressions: [Object.assign({}, f, { key: 'name' })] }, { name: node.metadata.name })));
    }
    podAffinityOk(node, pod) {
      const a = pod.spec.affinity || {};
      const topo = (key) => node.metadata.labels[key];
      const others = this.list('Pod').filter((p) => p.spec.nodeName && p !== pod && !p.metadata.deletionTimestamp);
      const nodeOf = (p) => this.get('Node', '', p.spec.nodeName);
      const terms = (x) => (x && x.requiredDuringSchedulingIgnoredDuringExecution) || [];
      for (const t of terms(a.podAffinity)) {
        const nss = t.namespaces && t.namespaces.length ? t.namespaces : [pod.metadata.namespace];
        const match = others.filter((p) => nss.includes(p.metadata.namespace) && U.matchSelector(t.labelSelector, p.metadata.labels));
        if (!match.some((p) => nodeOf(p) && nodeOf(p).metadata.labels[t.topologyKey] === topo(t.topologyKey))) return 'affinity';
      }
      for (const t of terms(a.podAntiAffinity)) {
        const nss = t.namespaces && t.namespaces.length ? t.namespaces : [pod.metadata.namespace];
        const match = others.filter((p) => nss.includes(p.metadata.namespace) && U.matchSelector(t.labelSelector, p.metadata.labels));
        if (match.some((p) => nodeOf(p) && nodeOf(p).metadata.labels[t.topologyKey] === topo(t.topologyKey))) return 'anti';
      }
      return null;
    }
    podRequests(p) {
      const r = { cpu: 0, memory: 0 };
      for (const c of p.spec.containers) {
        const q = (c.resources && c.resources.requests) || {};
        r.cpu += U.parseQuantity(q.cpu || 0);
        r.memory += U.parseQuantity(q.memory || 0);
      }
      return r;
    }
    nodeAllocated(name) {
      const r = { cpu: 0, memory: 0, pods: 0 };
      for (const p of this.list('Pod')) {
        if (p.spec.nodeName !== name || ['Succeeded', 'Failed'].includes(p.status.phase)) continue;
        const q = this.podRequests(p);
        r.cpu += q.cpu;
        r.memory += q.memory;
        r.pods++;
      }
      return r;
    }

    schedule() {
      let ch = false;
      const nodes = this.list('Node');
      for (const p of this.list('Pod')) {
        if (p.spec.nodeName || p.metadata.deletionTimestamp || p.spec.schedulerName !== 'default-scheduler') continue;
        const reasons = {};
        const add = (r) => (reasons[r] = (reasons[r] || 0) + 1);
        const req = this.podRequests(p);
        // PVC: должен существовать; Immediate — связан
        let pvcProblem = null;
        for (const v of p.spec.volumes || []) {
          if (!v.persistentVolumeClaim) continue;
          const pvc = this.get('PersistentVolumeClaim', p.metadata.namespace, v.persistentVolumeClaim.claimName);
          if (!pvc) pvcProblem = 'persistentvolumeclaim "' + v.persistentVolumeClaim.claimName + '" not found';
          else if (pvc.status.phase !== 'Bound') {
            const sc = pvc.spec.storageClassName && this.get('StorageClass', '', pvc.spec.storageClassName);
            if (!(sc && sc.volumeBindingMode === 'WaitForFirstConsumer')) pvcProblem = 'pod has unbound immediate PersistentVolumeClaims';
          }
        }
        let best = null;
        let bestScore = Infinity;
        if (!pvcProblem)
          for (const n of nodes) {
            const cond = (n.status.conditions || []).find((c) => c.type === 'Ready');
            if (n.spec.unschedulable) {
              add("node(s) were unschedulable");
              continue;
            }
            const t = this.untolerated(n, p.spec.tolerations);
            if (t) {
              add('node(s) had untolerated taint {' + t.key + ': ' + (t.value || '') + '}');
              continue;
            }
            if (!cond || cond.status !== 'True') {
              add("node(s) had untolerated taint {node.kubernetes.io/not-ready: }");
              continue;
            }
            if (!U.matchMap(p.spec.nodeSelector, n.metadata.labels) || !this.affinityOk(n, p.spec.affinity)) {
              add("node(s) didn't match Pod's node affinity/selector");
              continue;
            }
            const pa = this.podAffinityOk(n, p);
            if (pa) {
              add(pa === 'anti' ? "node(s) didn't match pod anti-affinity rules" : "node(s) didn't match pod affinity rules");
              continue;
            }
            // том, привязанный к узлу (local-path)
            let volNode = null;
            for (const v of p.spec.volumes || []) {
              const pvc = v.persistentVolumeClaim && this.get('PersistentVolumeClaim', p.metadata.namespace, v.persistentVolumeClaim.claimName);
              const pv = pvc && pvc.spec.volumeName && this.get('PersistentVolume', '', pvc.spec.volumeName);
              const term = pv && pv.spec.nodeAffinity && pv.spec.nodeAffinity.required.nodeSelectorTerms[0];
              if (term) volNode = term.matchExpressions[0].values[0];
            }
            if (volNode && volNode !== n.metadata.name) {
              add("node(s) had volume node affinity conflict");
              continue;
            }
            const used = this.nodeAllocated(n.metadata.name);
            const alloc = n.status.allocatable;
            if (req.cpu && used.cpu + req.cpu > U.parseQuantity(alloc.cpu)) {
              add('Insufficient cpu');
              continue;
            }
            if (req.memory && used.memory + req.memory > U.parseQuantity(alloc.memory)) {
              add('Insufficient memory');
              continue;
            }
            if (used.pods + 1 > Number(alloc.pods)) {
              add('Too many pods');
              continue;
            }
            const score = used.pods * 10 + used.cpu / U.parseQuantity(alloc.cpu);
            if (score < bestScore) {
              best = n;
              bestScore = score;
            }
          }
        if (best) {
          p.spec.nodeName = best.metadata.name;
          p._wantNode = best.metadata.name;
          p.status.conditions = [{ type: 'PodScheduled', status: 'True', lastTransitionTime: this.now() }];
          this.put(p);
          this.event(p, 'Normal', 'Scheduled', 'Successfully assigned ' + p.metadata.namespace + '/' + p.metadata.name + ' to ' + best.metadata.name, 'default-scheduler');
          // WaitForFirstConsumer: под выбрал узел — теперь можно выделять том
          for (const v of p.spec.volumes || []) if (v.persistentVolumeClaim) ch = true;
          ch = true;
        } else {
          const total = nodes.length;
          const msg = pvcProblem
            ? (pvcProblem.startsWith('pod has') ? '0/' + total + ' nodes are available: ' + pvcProblem + '. preemption: 0/' + total + ' nodes are available: ' + total + ' Preemption is not helpful for scheduling.' : pvcProblem)
            : '0/' + total + ' nodes are available: ' + Object.entries(reasons).sort((a, b) => a[0].localeCompare(b[0])).map(([r, n]) => n + ' ' + r).join(', ') + '. preemption: 0/' + total + ' nodes are available: ' + total + ' Preemption is not helpful for scheduling.';
          const cond = { type: 'PodScheduled', status: 'False', reason: 'Unschedulable', message: msg, lastTransitionTime: this.now() };
          const prev = (p.status.conditions || [])[0];
          if (!prev || prev.message !== msg) {
            p.status.conditions = [cond];
            this.put(p);
            this.event(p, 'Warning', 'FailedScheduling', msg, 'default-scheduler');
          }
        }
      }
      return ch;
    }

    /* =================================================================================
     * RBAC: может ли субъект выполнить действие.
     * ================================================================================= */
    /** user: {name, groups}. attrs: {verb, resource, subresource, group, ns, name}. */
    can(user, attrs) {
      if ((user.groups || []).includes('system:masters')) return { allowed: true, by: 'system:masters' };
      const subjMatch = (s, ns) => {
        if (s.kind === 'User') return s.name === user.name;
        if (s.kind === 'Group') return (user.groups || []).includes(s.name);
        if (s.kind === 'ServiceAccount') return user.name === 'system:serviceaccount:' + (s.namespace || ns) + ':' + s.name;
        return false;
      };
      const ruleMatch = (rule) => {
        const res = attrs.subresource ? attrs.resource + '/' + attrs.subresource : attrs.resource;
        return (rule.verbs || []).some((v) => v === '*' || v === attrs.verb) && (rule.apiGroups || []).some((g) => g === '*' || g === attrs.group) && (rule.resources || []).some((r) => r === '*' || r === res || (r.endsWith('/*') && attrs.subresource && r === attrs.resource + '/*')) && (!(rule.resourceNames || []).length || (attrs.name && rule.resourceNames.includes(attrs.name)));
      };
      for (const b of this.list('ClusterRoleBinding')) {
        if (!(b.subjects || []).some((s) => subjMatch(s, ''))) continue;
        const r = this.get('ClusterRole', '', b.roleRef.name);
        if (r && (r.rules || []).some(ruleMatch)) return { allowed: true, by: 'ClusterRoleBinding/' + b.metadata.name };
      }
      if (attrs.ns)
        for (const b of this.list('RoleBinding', attrs.ns)) {
          if (!(b.subjects || []).some((s) => subjMatch(s, attrs.ns))) continue;
          const r = b.roleRef.kind === 'ClusterRole' ? this.get('ClusterRole', '', b.roleRef.name) : this.get('Role', attrs.ns, b.roleRef.name);
          if (r && (r.rules || []).some(ruleMatch)) return { allowed: true, by: 'RoleBinding/' + b.metadata.name };
        }
      return { allowed: false };
    }
    /** Пользователь из --as / --as-group; ServiceAccount — system:serviceaccount:ns:name. */
    static user(as, groups) {
      if (!as) return { name: 'kubernetes-admin', groups: ['kubeadm:cluster-admins', 'system:masters', 'system:authenticated'] };
      const g = (groups || []).slice();
      const m = /^system:serviceaccount:([^:]+):(.+)$/.exec(as);
      if (m) g.push('system:serviceaccounts', 'system:serviceaccounts:' + m[1]);
      g.push('system:authenticated');
      return { name: as, groups: g };
    }

    /* =================================================================================
     * Сохранение: состояние кластера целиком (для localStorage и задач).
     * ================================================================================= */
    toJSON() {
      return { v: 1, seed: this.seed, seq: this.seq, time: this.time, rv: this.rv, objs: Array.from(this.objs.values()), sim: this.sim, hosts: this.hosts, portsUsed: this.portsUsed, ipSeq: this.ipSeq, cp: this.cp };
    }
    static fromJSON(j) {
      const c = new Cluster(j.seed);
      c.seq = j.seq;
      c.time = j.time;
      c.rv = j.rv;
      for (const o of j.objs) c.objs.set(Cluster.key(o.kind, o.metadata.namespace, o.metadata.name), o);
      c.sim = j.sim;
      c.hosts = j.hosts;
      c.portsUsed = j.portsUsed || {};
      c.ipSeq = j.ipSeq || { svc: 0 };
      c.cp = j.cp;
      c.syncCrds();
      return c;
    }
    clone() {
      return Cluster.fromJSON(clone(this.toJSON()));
    }
  }

  /** Убирает служебные поля (начинаются с _) — для сравнения и вывода. */
  function strip(o) {
    if (Array.isArray(o)) return o.map(strip);
    if (o && typeof o === 'object') {
      const r = {};
      for (const [k, v] of Object.entries(o)) if (k[0] !== '_' && v !== undefined) r[k] = strip(v);
      return r;
    }
    return o;
  }
  /** Объект для вывода (-o yaml/json, edit): без служебных полей, metadata без managedFields. */
  function publicView(o) {
    const r = strip(clone(o));
    return r;
  }

  /* =================================================================================
   * Pod Security Standards (baseline, restricted) — проверки и сообщения PSA.
   * ================================================================================= */
  K.psa = {
    check(spec, level) {
      const out = [];
      const all = [].concat(spec.initContainers || [], spec.containers || []);
      const names = (pred) => all.filter(pred).map((c) => '"' + c.name + '"');
      const list = (a) => (a.length === 1 ? 'container ' + a[0] : 'containers ' + a.join(', '));
      const psc = spec.securityContext || {};
      const sc = (c) => c.securityContext || {};
      // baseline
      const priv = names((c) => sc(c).privileged);
      if (priv.length) out.push('privileged (' + list(priv) + ' must not set securityContext.privileged=true)');
      const hostNs = [];
      if (spec.hostNetwork) hostNs.push('hostNetwork=true');
      if (spec.hostPID) hostNs.push('hostPID=true');
      if (spec.hostIPC) hostNs.push('hostIPC=true');
      if (hostNs.length) out.push('host namespaces (' + hostNs.join(', ') + ')');
      const hp = (spec.volumes || []).filter((v) => v.hostPath).map((v) => '"' + v.name + '"');
      if (hp.length) out.push('hostPath volumes (volume' + (hp.length > 1 ? 's ' : ' ') + hp.join(', ') + ')');
      const ports = [];
      for (const c of all) for (const p of c.ports || []) if (p.hostPort) ports.push(p.hostPort);
      if (ports.length) out.push('hostPort (' + list(names((c) => (c.ports || []).some((p) => p.hostPort))) + ' uses hostPort ' + ports.join(', ') + ')');
      const BASE_CAPS = ['AUDIT_WRITE', 'CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'KILL', 'MKNOD', 'NET_BIND_SERVICE', 'SETFCAP', 'SETGID', 'SETPCAP', 'SETUID', 'SYS_CHROOT'];
      const capBad = [];
      for (const c of all) for (const cap of (sc(c).capabilities && sc(c).capabilities.add) || []) if (!BASE_CAPS.includes(cap) && !(level === 'restricted' && cap === 'NET_BIND_SERVICE')) capBad.push([c.name, cap]);
      if (capBad.length) out.push('non-default capabilities (' + list([...new Set(capBad.map((x) => '"' + x[0] + '"'))]) + ' must not include ' + capBad.map((x) => '"' + x[1] + '"').join(', ') + ' in securityContext.capabilities.add)');
      const seccompBad = (p) => p && p.type === 'Unconfined';
      if (seccompBad(psc.seccompProfile) || all.some((c) => seccompBad(sc(c).seccompProfile))) out.push('seccompProfile (pod or containers must not set securityContext.seccompProfile.type to "Unconfined")');
      if (level !== 'restricted') return out;
      // restricted
      const ape = names((c) => sc(c).allowPrivilegeEscalation !== false);
      if (ape.length) out.push('allowPrivilegeEscalation != false (' + list(ape) + ' must set securityContext.allowPrivilegeEscalation=false)');
      const caps = names((c) => !((sc(c).capabilities && sc(c).capabilities.drop) || []).includes('ALL'));
      if (caps.length) out.push('unrestricted capabilities (' + list(caps) + ' must set securityContext.capabilities.drop=["ALL"])');
      const nonRoot = names((c) => !(sc(c).runAsNonRoot === true || (psc.runAsNonRoot === true && sc(c).runAsNonRoot !== false)));
      if (nonRoot.length) out.push('runAsNonRoot != true (pod or ' + list(nonRoot) + ' must set securityContext.runAsNonRoot=true)');
      const r0 = psc.runAsUser === 0 || all.some((c) => sc(c).runAsUser === 0);
      if (r0) out.push('runAsUser=0 (pod and containers must not set runAsUser=0)');
      const okSeccomp = (p) => p && (p.type === 'RuntimeDefault' || p.type === 'Localhost');
      const sec = names((c) => !(okSeccomp(sc(c).seccompProfile) || (okSeccomp(psc.seccompProfile) && !sc(c).seccompProfile)));
      if (sec.length) out.push('seccompProfile (pod or ' + list(sec) + ' must set securityContext.seccompProfile.type to "RuntimeDefault" or "Localhost")');
      const vtypes = (spec.volumes || []).filter((v) => !['configMap', 'csi', 'downwardAPI', 'emptyDir', 'ephemeral', 'persistentVolumeClaim', 'projected', 'secret', 'image'].some((t) => v[t] !== undefined) && !v.hostPath);
      if (vtypes.length) out.push('restricted volume types (volume' + (vtypes.length > 1 ? 's ' : ' ') + vtypes.map((v) => '"' + v.name + '"').join(', ') + ' uses restricted volume type)');
      return out;
    },
  };

  K.RES = RES;
  K.syncCrds = syncCrds;
  K.byKind = byKind;
  K.resource = resource;
  K.qualified = qualified;
  K.apiVersionOf = apiVersionOf;
  K.ApiError = ApiError;
  K.Cluster = Cluster;
  K.strip = strip;
  K.publicView = publicView;
  K.T0 = T0;
})(typeof window !== 'undefined' ? window : globalThis);
