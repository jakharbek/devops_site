/* =====================================================================================
 * DV.k8s.print — вывод kubectl: таблицы get (колонки как в kubectl v1.37), describe,
 * JSONPath и custom-columns. Только чтение состояния кластера.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const U = K.util;

  const none = (v) => (v === undefined || v === null || v === '' ? '<none>' : v);
  const ageOf = (c, o) => U.age(c.time - Date.parse(o.metadata.creationTimestamp || U.iso(c.time)));
  const sinceIso = (c, iso) => (iso ? U.age(c.time - Date.parse(iso)) : '<unknown>');
  const labelsStr = (m) => (m && Object.keys(m).length ? Object.entries(m).sort().map(([k, v]) => k + '=' + v).join(',') : '<none>');
  const selStr = (sel) => {
    const s = U.selectorString(sel || {});
    return s || '<none>';
  };
  const RFC1123 = (iso) => {
    const d = new Date(iso);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const mons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return days[d.getUTCDay()] + ', ' + String(d.getUTCDate()).padStart(2, '0') + ' ' + mons[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ' ' + d.toISOString().slice(11, 19) + ' +0000';
  };

  /* ------------------------------ статус пода (kubectl) ------------------------------ */
  function podStatus(p) {
    const st = p.status || {};
    let reason = st.reason || st.phase || 'Pending';
    let initializing = false;
    const inits = st.initContainerStatuses || [];
    for (let i = 0; i < inits.length; i++) {
      const s = inits[i].state || {};
      if (s.terminated && s.terminated.exitCode === 0) continue;
      const sidecar = ((p.spec.initContainers || [])[i] || {}).restartPolicy === 'Always';
      if (sidecar && s.running && inits[i].started) continue;
      initializing = true;
      if (s.terminated) reason = 'Init:' + (s.terminated.reason || 'ExitCode:' + s.terminated.exitCode);
      else if (s.waiting && s.waiting.reason && s.waiting.reason !== 'PodInitializing') reason = 'Init:' + s.waiting.reason;
      else reason = 'Init:' + i + '/' + (p.spec.initContainers || []).length;
      break;
    }
    if (!initializing) {
      let hasRunning = false;
      const cs = (st.containerStatuses || []).slice().reverse();
      for (const c of cs) {
        const s = c.state || {};
        if (s.waiting && s.waiting.reason) reason = s.waiting.reason;
        else if (s.terminated && s.terminated.reason) reason = s.terminated.reason;
        else if (s.terminated) reason = s.terminated.signal ? 'Signal:' + s.terminated.signal : 'ExitCode:' + s.terminated.exitCode;
        else if (s.running && c.ready) hasRunning = true;
      }
      if (reason === 'Completed' && hasRunning) {
        const rd = (st.conditions || []).find((x) => x.type === 'Ready');
        reason = rd && rd.status === 'True' ? 'Running' : 'NotReady';
      }
    }
    if (p.metadata.deletionTimestamp) reason = st.reason === 'NodeLost' ? 'Unknown' : 'Terminating';
    return reason;
  }
  function podRestarts(c, p) {
    let n = 0;
    let last = 0;
    for (const s of [...(p.status.initContainerStatuses || []), ...(p.status.containerStatuses || [])]) {
      n += s.restartCount || 0;
      const t = s.lastState && s.lastState.terminated && s.lastState.terminated.finishedAt;
      if (t) last = Math.max(last, Date.parse(t));
    }
    return n && last ? n + ' (' + U.age(c.time - last) + ' ago)' : String(n);
  }
  function podReady(p) {
    const cs = p.status.containerStatuses || [];
    const sidecars = (p.spec.initContainers || []).filter((c) => c.restartPolicy === 'Always');
    const sideReady = (p.status.initContainerStatuses || []).filter((s) => s.ready && sidecars.some((c) => c.name === s.name)).length;
    return cs.filter((s) => s.ready).length + sideReady + '/' + (p.spec.containers.length + sidecars.length);
  }

  function svcPorts(s) {
    const ps = (s.spec.ports || []).map((p) => p.port + (p.nodePort ? ':' + p.nodePort : '') + '/' + (p.protocol || 'TCP'));
    return ps.length ? ps.join(',') : '<none>';
  }
  function svcExternal(s) {
    if (s.spec.type === 'ExternalName') return s.spec.externalName;
    if ((s.spec.externalIPs || []).length) return s.spec.externalIPs.join(',');
    if (s.spec.type === 'LoadBalancer') {
      const ing = ((s.status || {}).loadBalancer || {}).ingress || [];
      return ing.length ? ing.map((x) => x.ip || x.hostname).join(',') : '<pending>';
    }
    return '<none>';
  }
  function nodeStatus(n) {
    const r = (n.status.conditions || []).find((x) => x.type === 'Ready');
    let s = r ? (r.status === 'True' ? 'Ready' : r.status === 'False' ? 'NotReady' : 'Unknown') : 'Unknown';
    if (n.spec.unschedulable) s += ',SchedulingDisabled';
    return s;
  }
  function nodeRoles(n) {
    const r = Object.keys(n.metadata.labels || {}).filter((k) => k.startsWith('node-role.kubernetes.io/')).map((k) => k.slice(24));
    return r.length ? r.sort().join(',') : '<none>';
  }
  function jobStatus(j) {
    const cs = (j.status || {}).conditions || [];
    const has = (t) => cs.some((x) => x.type === t && x.status === 'True');
    if (has('Complete')) return 'Complete';
    if (has('Failed')) return 'Failed';
    if (has('FailureTarget')) return 'FailureTarget';
    if (has('SuccessCriteriaMet')) return 'SuccessCriteriaMet';
    if (j.spec.suspend) return 'Suspended';
    return 'Running';
  }
  function jobDuration(c, j) {
    const s = (j.status || {}).startTime;
    if (!s) return '';
    const e = (j.status || {}).completionTime;
    return U.age((e ? Date.parse(e) : c.time) - Date.parse(s));
  }
  function containersCols(tpl) {
    const cs = (tpl && tpl.spec && tpl.spec.containers) || [];
    return [cs.map((x) => x.name).join(','), cs.map((x) => x.image).join(',')];
  }
  function accessModes(m) {
    const map = { ReadWriteOnce: 'RWO', ReadOnlyMany: 'ROX', ReadWriteMany: 'RWX', ReadWriteOncePod: 'RWOP' };
    return (m || []).map((x) => map[x] || x).join(',');
  }
  function hpaTargets(c, h) {
    const ms = (h.spec.metrics || []);
    if (!ms.length) return '<unknown>/80%';
    return ms.map((m) => {
      const t = m.resource && m.resource.target;
      const cur = ((h.status || {}).currentMetrics || []).find((x) => x.resource && x.resource.name === m.resource.name);
      const curV = cur && cur.resource.current.averageUtilization !== undefined ? cur.resource.current.averageUtilization + '%' : '<unknown>';
      return (m.resource ? m.resource.name + ': ' : '') + curV + '/' + (t && t.averageUtilization !== undefined ? t.averageUtilization + '%' : t && t.averageValue ? t.averageValue : '?');
    }).join(', ');
  }
  function eventObject(e) {
    const r = K.byKind.get(e.involvedObject.kind);
    return (r ? r.singular : String(e.involvedObject.kind).toLowerCase()) + '/' + e.involvedObject.name;
  }
  function eventAge(c, e) {
    const last = U.age(c.time - (e._last || Date.parse(e.lastTimestamp)));
    if (e.count > 1) return last + ' (x' + e.count + ' over ' + U.age(c.time - (e._first || Date.parse(e.firstTimestamp))) + ')';
    return last;
  }

  /* ------------------------------ колонки get по видам -------------------------------- */
  // Каждая запись: head → [колонки], row(c, o) → [значения]; wide — дополнительные колонки.
  const COLS = {
    Pod: {
      head: ['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE'],
      row: (c, p) => [p.metadata.name, podReady(p), podStatus(p), podRestarts(c, p), ageOf(c, p)],
      wide: ['IP', 'NODE', 'NOMINATED NODE', 'READINESS GATES'],
      wrow: (c, p) => [p.status.podIP || '<none>', p.spec.nodeName || '<none>', '<none>', '<none>'],
    },
    Service: {
      head: ['NAME', 'TYPE', 'CLUSTER-IP', 'EXTERNAL-IP', 'PORT(S)', 'AGE'],
      row: (c, s) => [s.metadata.name, s.spec.type, s.spec.clusterIP || 'None', svcExternal(s), svcPorts(s), ageOf(c, s)],
      wide: ['SELECTOR'],
      wrow: (c, s) => [labelsStr(s.spec.selector)],
    },
    Endpoints: {
      head: ['NAME', 'ENDPOINTS', 'AGE'],
      row: (c, e) => {
        const list = [];
        for (const ss of e.subsets || []) for (const a of ss.addresses || []) for (const p of ss.ports || []) list.push(a.ip + ':' + p.port);
        const shown = list.slice(0, 3).join(',') + (list.length > 3 ? ' + ' + (list.length - 3) + ' more...' : '');
        return [e.metadata.name, shown || '<none>', ageOf(c, e)];
      },
    },
    CustomResourceDefinition: { head: ['NAME', 'CREATED AT'], row: (c, o) => [o.metadata.name, o.metadata.creationTimestamp] },
    EndpointSlice: {
      head: ['NAME', 'ADDRESSTYPE', 'PORTS', 'ENDPOINTS', 'AGE'],
      row: (c, e) => {
        const ips = [];
        for (const x of e.endpoints || []) ips.push(...(x.addresses || []));
        const ports = (e.ports || []).map((p) => p.port).join(',');
        const shown = ips.slice(0, 3).join(',') + (ips.length > 3 ? ' + ' + (ips.length - 3) + ' more...' : '');
        return [e.metadata.name, e.addressType, ports || '<unset>', shown || '<unset>', ageOf(c, e)];
      },
    },
    Namespace: { head: ['NAME', 'STATUS', 'AGE'], row: (c, n) => [n.metadata.name, (n.status || {}).phase || 'Active', ageOf(c, n)] },
    Node: {
      head: ['NAME', 'STATUS', 'ROLES', 'AGE', 'VERSION'],
      row: (c, n) => [n.metadata.name, nodeStatus(n), nodeRoles(n), ageOf(c, n), n.status.nodeInfo.kubeletVersion],
      wide: ['INTERNAL-IP', 'EXTERNAL-IP', 'OS-IMAGE', 'KERNEL-VERSION', 'CONTAINER-RUNTIME'],
      wrow: (c, n) => [(n.status.addresses.find((a) => a.type === 'InternalIP') || {}).address, '<none>', n.status.nodeInfo.osImage, n.status.nodeInfo.kernelVersion, n.status.nodeInfo.containerRuntimeVersion],
    },
    ConfigMap: { head: ['NAME', 'DATA', 'AGE'], row: (c, m) => [m.metadata.name, Object.keys(m.data || {}).length + Object.keys(m.binaryData || {}).length, ageOf(c, m)] },
    Secret: { head: ['NAME', 'TYPE', 'DATA', 'AGE'], row: (c, s) => [s.metadata.name, s.type || 'Opaque', Object.keys(s.data || {}).length, ageOf(c, s)] },
    ServiceAccount: { head: ['NAME', 'SECRETS', 'AGE'], row: (c, s) => [s.metadata.name, (s.secrets || []).length, ageOf(c, s)] },
    PersistentVolume: {
      head: ['NAME', 'CAPACITY', 'ACCESS MODES', 'RECLAIM POLICY', 'STATUS', 'CLAIM', 'STORAGECLASS', 'VOLUMEATTRIBUTESCLASS', 'REASON', 'AGE'],
      row: (c, v) => [v.metadata.name, (v.spec.capacity || {}).storage, accessModes(v.spec.accessModes), v.spec.persistentVolumeReclaimPolicy, (v.status || {}).phase, v.spec.claimRef ? v.spec.claimRef.namespace + '/' + v.spec.claimRef.name : '', v.spec.storageClassName || '', '<unset>', '', ageOf(c, v)],
      wide: ['VOLUMEMODE'],
      wrow: (c, v) => [v.spec.volumeMode || 'Filesystem'],
    },
    PersistentVolumeClaim: {
      head: ['NAME', 'STATUS', 'VOLUME', 'CAPACITY', 'ACCESS MODES', 'STORAGECLASS', 'VOLUMEATTRIBUTESCLASS', 'AGE'],
      row: (c, v) => {
        const bound = (v.status || {}).phase === 'Bound';
        return [v.metadata.name, (v.status || {}).phase, v.spec.volumeName || '', bound ? ((v.status.capacity || {}).storage || '') : '', bound ? accessModes(v.status.accessModes || v.spec.accessModes) : '', v.spec.storageClassName || '', '<unset>', ageOf(c, v)];
      },
      wide: ['VOLUMEMODE'],
      wrow: (c, v) => [v.spec.volumeMode || 'Filesystem'],
    },
    Event: {
      head: ['LAST SEEN', 'TYPE', 'REASON', 'OBJECT', 'MESSAGE'],
      row: (c, e) => [U.age(c.time - (e._last || Date.parse(e.lastTimestamp))), e.type, e.reason, eventObject(e), e.message],
      wide: null,
    },
    ResourceQuota: {
      head: ['NAME', 'AGE', 'REQUEST', 'LIMIT'],
      row: (c, q) => {
        const hard = q.spec.hard || {};
        const used = (q.status || {}).used || {};
        const req = [];
        const lim = [];
        for (const k of Object.keys(hard).sort()) (k.startsWith('limits.') ? lim : req).push(k + ': ' + (used[k] || '0') + '/' + hard[k]);
        return [q.metadata.name, ageOf(c, q), req.join(', '), lim.join(', ')];
      },
    },
    LimitRange: { head: ['NAME', 'CREATED AT'], row: (c, l) => [l.metadata.name, l.metadata.creationTimestamp] },
    Deployment: {
      head: ['NAME', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'AGE'],
      row: (c, d) => [d.metadata.name, ((d.status || {}).readyReplicas || 0) + '/' + d.spec.replicas, (d.status || {}).updatedReplicas || 0, (d.status || {}).availableReplicas || 0, ageOf(c, d)],
      wide: ['CONTAINERS', 'IMAGES', 'SELECTOR'],
      wrow: (c, d) => [...containersCols(d.spec.template), selStr(d.spec.selector)],
    },
    ReplicaSet: {
      head: ['NAME', 'DESIRED', 'CURRENT', 'READY', 'AGE'],
      row: (c, r) => [r.metadata.name, r.spec.replicas, (r.status || {}).replicas || 0, (r.status || {}).readyReplicas || 0, ageOf(c, r)],
      wide: ['CONTAINERS', 'IMAGES', 'SELECTOR'],
      wrow: (c, r) => [...containersCols(r.spec.template), selStr(r.spec.selector)],
    },
    StatefulSet: {
      head: ['NAME', 'READY', 'AGE'],
      row: (c, s) => [s.metadata.name, ((s.status || {}).readyReplicas || 0) + '/' + s.spec.replicas, ageOf(c, s)],
      wide: ['CONTAINERS', 'IMAGES'],
      wrow: (c, s) => containersCols(s.spec.template),
    },
    DaemonSet: {
      head: ['NAME', 'DESIRED', 'CURRENT', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'NODE SELECTOR', 'AGE'],
      row: (c, d) => {
        const st = d.status || {};
        return [d.metadata.name, st.desiredNumberScheduled || 0, st.currentNumberScheduled || 0, st.numberReady || 0, st.updatedNumberScheduled || 0, st.numberAvailable || 0, labelsStr(d.spec.template.spec.nodeSelector), ageOf(c, d)];
      },
      wide: ['CONTAINERS', 'IMAGES', 'SELECTOR'],
      wrow: (c, d) => [...containersCols(d.spec.template), selStr(d.spec.selector)],
    },
    Job: {
      head: ['NAME', 'STATUS', 'COMPLETIONS', 'DURATION', 'AGE'],
      row: (c, j) => [j.metadata.name, jobStatus(j), ((j.status || {}).succeeded || 0) + '/' + (j.spec.completions === undefined || j.spec.completions === null ? 1 : j.spec.completions), jobDuration(c, j), ageOf(c, j)],
      wide: ['CONTAINERS', 'IMAGES', 'SELECTOR'],
      wrow: (c, j) => [...containersCols(j.spec.template), selStr(j.spec.selector)],
    },
    CronJob: {
      head: ['NAME', 'SCHEDULE', 'TIMEZONE', 'SUSPEND', 'ACTIVE', 'LAST SCHEDULE', 'AGE'],
      row: (c, j) => [j.metadata.name, j.spec.schedule, j.spec.timeZone || '<none>', j.spec.suspend ? 'True' : 'False', ((j.status || {}).active || []).length, (j.status || {}).lastScheduleTime ? sinceIso(c, j.status.lastScheduleTime) : '<none>', ageOf(c, j)],
      wide: ['CONTAINERS', 'IMAGES', 'SELECTOR'],
      wrow: (c, j) => [...containersCols(j.spec.jobTemplate.spec.template), '<none>'],
    },
    HorizontalPodAutoscaler: {
      head: ['NAME', 'REFERENCE', 'TARGETS', 'MINPODS', 'MAXPODS', 'REPLICAS', 'AGE'],
      row: (c, h) => [h.metadata.name, h.spec.scaleTargetRef.kind + '/' + h.spec.scaleTargetRef.name, hpaTargets(c, h), h.spec.minReplicas || 1, h.spec.maxReplicas, (h.status || {}).currentReplicas || 0, ageOf(c, h)],
    },
    Ingress: {
      head: ['NAME', 'CLASS', 'HOSTS', 'ADDRESS', 'PORTS', 'AGE'],
      row: (c, i) => {
        const hosts = (i.spec.rules || []).map((r) => r.host || '*');
        const addr = (((i.status || {}).loadBalancer || {}).ingress || []).map((x) => x.ip || x.hostname).join(',');
        return [i.metadata.name, i.spec.ingressClassName || '<none>', hosts.length ? hosts.join(',') : '*', addr, (i.spec.tls || []).length ? '80, 443' : '80', ageOf(c, i)];
      },
    },
    IngressClass: { head: ['NAME', 'CONTROLLER', 'PARAMETERS', 'AGE'], row: (c, i) => [i.metadata.name, i.spec.controller, '<none>', ageOf(c, i)] },
    NetworkPolicy: { head: ['NAME', 'POD-SELECTOR', 'AGE'], row: (c, n) => [n.metadata.name, U.selectorString(n.spec.podSelector || {}) || '<none>', ageOf(c, n)] },
    CertificateSigningRequest: {
      head: ['NAME', 'AGE', 'SIGNERNAME', 'REQUESTOR', 'REQUESTEDDURATION', 'CONDITION'],
      row: (c, o) => {
        const conds = (o.status || {}).conditions || [];
        const types = conds.filter((x) => x.status !== 'False').map((x) => x.type);
        if ((o.status || {}).certificate) types.push('Issued');
        return [o.metadata.name, ageOf(c, o), o.spec.signerName, o.spec.username || '', o.spec.expirationSeconds ? U.humanSec(o.spec.expirationSeconds) : '<none>', types.length ? types.join(',') : 'Pending'];
      },
    },
    Role: { head: ['NAME', 'CREATED AT'], row: (c, r) => [r.metadata.name, r.metadata.creationTimestamp] },
    ClusterRole: { head: ['NAME', 'CREATED AT'], row: (c, r) => [r.metadata.name, r.metadata.creationTimestamp] },
    RoleBinding: {
      head: ['NAME', 'ROLE', 'AGE'],
      row: (c, b) => [b.metadata.name, b.roleRef.kind + '/' + b.roleRef.name, ageOf(c, b)],
      wide: ['USERS', 'GROUPS', 'SERVICEACCOUNTS'],
      wrow: (c, b) => bindingSubjects(b),
    },
    ClusterRoleBinding: {
      head: ['NAME', 'ROLE', 'AGE'],
      row: (c, b) => [b.metadata.name, b.roleRef.kind + '/' + b.roleRef.name, ageOf(c, b)],
      wide: ['USERS', 'GROUPS', 'SERVICEACCOUNTS'],
      wrow: (c, b) => bindingSubjects(b),
    },
    StorageClass: {
      head: ['NAME', 'PROVISIONER', 'RECLAIMPOLICY', 'VOLUMEBINDINGMODE', 'ALLOWVOLUMEEXPANSION', 'AGE'],
      row: (c, s) => [s.metadata.name + ((s.metadata.annotations || {})['storageclass.kubernetes.io/is-default-class'] === 'true' ? ' (default)' : ''), s.provisioner, s.reclaimPolicy || 'Delete', s.volumeBindingMode || 'Immediate', s.allowVolumeExpansion ? 'true' : 'false', ageOf(c, s)],
    },
    PriorityClass: { head: ['NAME', 'VALUE', 'GLOBAL-DEFAULT', 'AGE', 'PREEMPTIONPOLICY'], row: (c, p) => [p.metadata.name, p.value, p.globalDefault ? 'true' : 'false', ageOf(c, p), p.preemptionPolicy || 'PreemptLowerPriority'] },
    PodDisruptionBudget: {
      head: ['NAME', 'MIN AVAILABLE', 'MAX UNAVAILABLE', 'ALLOWED DISRUPTIONS', 'AGE'],
      row: (c, p) => [p.metadata.name, p.spec.minAvailable !== undefined ? p.spec.minAvailable : 'N/A', p.spec.maxUnavailable !== undefined ? p.spec.maxUnavailable : 'N/A', (p.status || {}).disruptionsAllowed || 0, ageOf(c, p)],
    },
    RuntimeClass: { head: ['NAME', 'HANDLER', 'AGE'], row: (c, r) => [r.metadata.name, r.handler, ageOf(c, r)] },
  };
  function bindingSubjects(b) {
    const s = b.subjects || [];
    const pick = (k) => s.filter((x) => x.kind === k).map((x) => (k === 'ServiceAccount' ? (x.namespace || '') + '/' + x.name : x.name)).join(', ');
    return [pick('User'), pick('Group'), pick('ServiceAccount')];
  }

  /**
   * Таблица get. opt: {wide, showKind, allNs, showLabels, labelCols:[], noHeaders, sortBy}
   * Возвращает строку без завершающего перевода строки.
   */
  /** Колонки ресурса из CRD: additionalPrinterColumns версии хранения (Age — как дата → возраст). */
  function crdCols(c, r) {
    const crd = c.get('CustomResourceDefinition', '', r.crd);
    const ver = crd && (crd.spec.versions.find((v) => v.storage) || crd.spec.versions[0]);
    const cols = ver && ver.additionalPrinterColumns;
    if (!cols || !cols.length) return null;
    const main = cols.filter((x) => !x.priority);
    const wide = cols.filter((x) => x.priority);
    const val = (cc, o, col) => {
      const v = jpEval(jpSteps(col.jsonPath.startsWith('.') ? col.jsonPath : '.' + col.jsonPath), [o]);
      if (!v.length || v[0] === null || v[0] === undefined) return '';
      if (col.type === 'date') return U.age(cc.time - Date.parse(v[0]));
      return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(',');
    };
    return {
      head: ['NAME'].concat(main.map((x) => x.name.toUpperCase())),
      row: (cc, o) => [o.metadata.name].concat(main.map((col) => val(cc, o, col))),
      wide: wide.length ? wide.map((x) => x.name.toUpperCase()) : undefined,
      wrow: wide.length ? (cc, o) => wide.map((col) => val(cc, o, col)) : undefined,
    };
  }
  function table(c, kind, items, opt = {}) {
    const r = K.byKind.get(kind);
    const def = COLS[kind] || (r && r.crd && crdCols(c, r)) || { head: ['NAME', 'AGE'], row: (cc, o) => [o.metadata.name, ageOf(cc, o)] };
    let head = def.head.slice();
    if (opt.wide && def.wide) head = head.concat(def.wide);
    if (opt.allNs && r && r.namespaced) head.unshift('NAMESPACE');
    for (const l of opt.labelCols || []) head.push(l.split('/').pop().toUpperCase());
    if (opt.showLabels) head.push('LABELS');
    const rows = items.map((o) => {
      let row = def.row(c, o).map((v) => (v === undefined || v === null ? '' : v));
      if (opt.wide && def.wrow) row = row.concat(def.wrow(c, o));
      if (opt.showKind) row[0] = (r ? r.singular + (r.group ? '.' + r.group : '') : kind.toLowerCase()) + '/' + row[0];
      if (opt.allNs && r && r.namespaced) row.unshift(o.metadata.namespace);
      for (const l of opt.labelCols || []) row.push((o.metadata.labels || {})[l] || '');
      if (opt.showLabels) row.push(labelsStr(o.metadata.labels));
      return row;
    });
    return U.table(opt.noHeaders ? null : head, rows);
  }

  /* =================================================================================
   * JSONPath (подмножество kubectl): {.a.b}, [*], [0], [-1:], [?(@.x=="y")], {range}{end},
   * литералы "\n" и "\t", несколько выражений подряд.
   * ================================================================================= */
  function jpTokens(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      if (src[i] === '{') {
        let depth = 1;
        let j = i + 1;
        let q = null;
        while (j < src.length && depth) {
          const ch = src[j];
          if (q) {
            if (ch === q) q = null;
          } else if (ch === '"' || ch === "'") q = ch;
          else if (ch === '{') depth++;
          else if (ch === '}') depth--;
          j++;
        }
        if (depth) throw new Error('unclosed action');
        out.push({ expr: src.slice(i + 1, j - 1).trim() });
        i = j;
      } else {
        let j = i;
        while (j < src.length && src[j] !== '{') j++;
        out.push({ text: src.slice(i, j) });
        i = j;
      }
    }
    return out;
  }
  /** Разбор пути .a.b[0][*]['x'] → шаги. */
  function jpSteps(path) {
    const steps = [];
    let i = 0;
    const s = path.trim();
    if (s[0] === '@' || s[0] === '$') i = 1;
    while (i < s.length) {
      if (s[i] === '.') {
        if (s[i + 1] === '.') {
          i += 2;
          let j = i;
          while (j < s.length && /[\w-]/.test(s[j])) j++;
          steps.push({ deep: s.slice(i, j) });
          i = j;
          continue;
        }
        i++;
        let j = i;
        while (j < s.length && s[j] !== '.' && s[j] !== '[') j++;
        const key = s.slice(i, j);
        if (key === '*') steps.push({ all: true });
        else if (key) steps.push({ key });
        i = j;
      } else if (s[i] === '[') {
        let depth = 1;
        let j = i + 1;
        let q = null;
        while (j < s.length && depth) {
          const ch = s[j];
          if (q) {
            if (ch === q) q = null;
          } else if (ch === '"' || ch === "'") q = ch;
          else if (ch === '[') depth++;
          else if (ch === ']') depth--;
          j++;
        }
        const inner = s.slice(i + 1, j - 1).trim();
        i = j;
        if (inner === '*') steps.push({ all: true });
        else if (/^\?\(/.test(inner)) steps.push({ filter: inner.slice(2, -1) });
        else if (/^['"]/.test(inner)) steps.push({ keys: inner.split(',').map((x) => x.trim().slice(1, -1)) });
        else if (inner.includes(':')) {
          const [a, b] = inner.split(':');
          steps.push({ slice: [a === '' ? null : Number(a), b === '' || b === undefined ? null : Number(b)] });
        } else if (inner.includes(',')) steps.push({ idxs: inner.split(',').map(Number) });
        else steps.push({ idx: Number(inner) });
      } else throw new Error('unrecognized character in action: U+' + s.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0') + " '" + s[i] + "'");
    }
    return steps;
  }
  function jpFilter(expr, item) {
    const m = /^(@[\w.\-[\]'"]*)\s*(==|!=|<=|>=|<|>|=~)\s*(.+)$/.exec(expr.trim());
    if (!m) {
      const v = jpEval(jpSteps(expr.trim()), [item]);
      return v.length > 0 && v[0] !== undefined && v[0] !== false;
    }
    const left = jpEval(jpSteps(m[1]), [item]);
    let right = m[3].trim();
    if (/^['"]/.test(right)) right = right.slice(1, -1);
    else if (!isNaN(Number(right))) right = Number(right);
    else if (right === 'true' || right === 'false') right = right === 'true';
    if (!left.length) return false;
    const l = left[0];
    switch (m[2]) {
      case '==': return l == right; // eslint-disable-line eqeqeq
      case '!=': return l != right; // eslint-disable-line eqeqeq
      case '<': return l < right;
      case '>': return l > right;
      case '<=': return l <= right;
      case '>=': return l >= right;
      default: return false;
    }
  }
  function jpEval(steps, cur) {
    for (const st of steps) {
      const next = [];
      for (const v of cur) {
        if (v === undefined || v === null) continue;
        if (st.key !== undefined) {
          if (typeof v === 'object' && !Array.isArray(v) && st.key in v) next.push(v[st.key]);
        } else if (st.all) {
          if (Array.isArray(v)) next.push(...v);
          else if (typeof v === 'object') next.push(...Object.values(v));
        } else if (st.idx !== undefined) {
          if (Array.isArray(v)) {
            const k = st.idx < 0 ? v.length + st.idx : st.idx;
            if (k < 0 || k >= v.length) throw new Error('array index out of bounds: index ' + st.idx + ', length ' + v.length);
            next.push(v[k]);
          }
        } else if (st.idxs) {
          if (Array.isArray(v)) for (const k of st.idxs) if (v[k] !== undefined) next.push(v[k]);
        } else if (st.slice) {
          if (Array.isArray(v)) {
            let [a, b] = st.slice;
            if (a === null) a = 0;
            if (b === null) b = v.length;
            if (a < 0) a = Math.max(0, v.length + a);
            if (b < 0) b = v.length + b;
            next.push(...v.slice(a, b));
          }
        } else if (st.keys) {
          for (const k of st.keys) if (v && typeof v === 'object' && k in v) next.push(v[k]);
        } else if (st.filter) {
          const arr = Array.isArray(v) ? v : [v];
          for (const it of arr) if (jpFilter(st.filter, it)) next.push(it);
        } else if (st.deep !== undefined) {
          const walk = (x) => {
            if (x && typeof x === 'object') {
              if (!Array.isArray(x) && st.deep in x) next.push(x[st.deep]);
              for (const y of Object.values(x)) walk(y);
            }
          };
          walk(v);
        }
      }
      cur = next;
    }
    return cur;
  }
  const jpStr = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
  /** Выполнить шаблон JSONPath. Ошибки — как у kubectl: «error: error executing jsonpath …». */
  function jsonpath(tpl, data) {
    let toks;
    try {
      toks = jpTokens(tpl);
    } catch (e) {
      throw new Error('error parsing jsonpath ' + tpl + ', ' + e.message);
    }
    let out = '';
    const run = (list, ctx) => {
      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        if (t.text !== undefined) {
          out += t.text;
          continue;
        }
        const e = t.expr;
        if (/^range\s/.test(e)) {
          // ищем парный {end}
          let depth = 1;
          let j = i + 1;
          for (; j < list.length; j++) {
            if (list[j].expr !== undefined && /^range\s/.test(list[j].expr)) depth++;
            if (list[j].expr === 'end' && --depth === 0) break;
          }
          if (j >= list.length) throw new Error('error parsing jsonpath ' + tpl + ', not in range, nothing to end');
          const items = jpEval(jpSteps(e.replace(/^range\s+/, '')), [ctx]);
          const body = list.slice(i + 1, j);
          for (const it of items) run(body, it);
          i = j;
          continue;
        }
        if (e === 'end') throw new Error('error parsing jsonpath ' + tpl + ', not in range, nothing to end');
        if (/^"(.*)"$/.test(e) || /^'(.*)'$/.test(e)) {
          out += e.slice(1, -1).replace(/\\n/g, '\n').replace(/\\t/g, '\t');
          continue;
        }
        let vals;
        try {
          vals = jpEval(jpSteps(e), [ctx]);
        } catch (err) {
          throw new Error('error executing jsonpath "' + tpl + '": Error executing template: ' + err.message + '. Printing more information for debugging the template:\n\ttemplate was:\n\t\t' + tpl + '\n\tobject given to jsonpath engine was:\n\t\t' + JSON.stringify(ctx).slice(0, 300) + '\n\n');
        }
        out += vals.map(jpStr).join(' ');
      }
    };
    run(toks, data);
    return out;
  }
  /** Значение по пути custom-columns (.metadata.name, без фигурных скобок). */
  function jpValue(path, obj) {
    const p = path.trim().replace(/^\{|\}$/g, '');
    const v = jpEval(jpSteps(p.startsWith('.') || p.startsWith('[') || p.startsWith('@') || p.startsWith('$') ? p : '.' + p), [obj]);
    if (!v.length) return '<none>';
    return v.map((x) => (x && typeof x === 'object' ? (Array.isArray(x) ? (x.length ? JSON.stringify(x).replace(/"/g, '').replace(/^\[|\]$/g, '') : '<none>') : 'map[' + Object.entries(x).map(([k, y]) => k + ':' + jpStr(y)).join(' ') + ']') : String(x))).join(',');
  }

  /* =================================================================================
   * describe
   * ================================================================================= */
  class Doc {
    constructor() {
      this.lines = [];
    }
    kv(k, v, ind = 0) {
      this.lines.push({ ind, k, v: v === undefined || v === null || v === '' ? '<none>' : String(v) });
    }
    raw(s, ind = 0) {
      this.lines.push({ ind, raw: s });
    }
    head(k, ind = 0) {
      this.lines.push({ ind, k, v: '', head: true });
    }
    map(k, m, ind = 0) {
      const e = Object.entries(m || {}).sort();
      if (!e.length) return this.kv(k, '<none>', ind);
      e.forEach(([a, b], i) => this.lines.push(i === 0 ? { ind, k, v: a + '=' + b } : { ind, k: '', cont: true, v: a + '=' + b }));
    }
    list(k, arr, ind = 0) {
      if (!arr || !arr.length) return this.kv(k, '<none>', ind);
      arr.forEach((a, i) => this.lines.push(i === 0 ? { ind, k, v: a } : { ind, k: '', cont: true, v: a }));
    }
    render() {
      // как tabwriter в kubectl: значения выравниваются в пределах подряд идущих строк «ключ: значение»
      // любого отступа; строка-заголовок («Containers:») или «сырая» строка прерывает блок
      const out = [];
      let i = 0;
      const cell = (l) => !l.raw && !l.head;
      while (i < this.lines.length) {
        if (!cell(this.lines[i])) {
          const l = this.lines[i];
          out.push(' '.repeat(l.ind * 2) + (l.raw !== undefined ? l.raw : l.k + ':'));
          i++;
          continue;
        }
        let j = i;
        while (j < this.lines.length && cell(this.lines[j])) j++;
        const block = this.lines.slice(i, j);
        const w = Math.max(...block.map((l) => l.ind * 2 + (l.cont ? 0 : l.k.length + 1)));
        for (const l of block) {
          const pad = ' '.repeat(l.ind * 2);
          if (l.cont) out.push(' '.repeat(w + 2) + l.v);
          else out.push((pad + l.k + ':').padEnd(w + 2) + l.v);
        }
        i = j;
      }
      return out.join('\n');
    }
  }
  function eventsBlock(c, obj) {
    const ev = c.eventsFor(obj);
    if (!ev.length) return 'Events:  <none>';
    const rows = ev.slice(-30).map((e) => [e.type, e.reason, eventAge(c, e), (e.source && e.source.component) || 'kubelet', e.message]);
    const head = ['Type', 'Reason', 'Age', 'From', 'Message'];
    const dash = head.map((h) => '-'.repeat(h.length));
    const all = [head, dash, ...rows];
    const w = head.map((_, i) => Math.max(...all.map((r) => String(r[i]).length)));
    return 'Events:\n' + all.map((r) => '  ' + r.map((x, i) => (i === r.length - 1 ? String(x) : String(x).padEnd(w[i] + 2))).join('')).join('\n');
  }
  function probeStr(p) {
    let s;
    if (p.httpGet) s = 'http-get ' + (p.httpGet.scheme || 'HTTP').toLowerCase() + '://' + (p.httpGet.host || '') + ':' + p.httpGet.port + (p.httpGet.path || '/');
    else if (p.tcpSocket) s = 'tcp-socket :' + p.tcpSocket.port;
    else if (p.exec) s = 'exec [' + (p.exec.command || []).join(' ') + ']';
    else if (p.grpc) s = 'grpc <pod>:' + p.grpc.port + ' ' + (p.grpc.service || '');
    else s = 'unknown';
    return s + ' delay=' + (p.initialDelaySeconds || 0) + 's timeout=' + (p.timeoutSeconds || 1) + 's period=' + (p.periodSeconds || 10) + 's #success=' + (p.successThreshold || 1) + ' #failure=' + (p.failureThreshold || 3);
  }
  function envLines(c, pod, ctr) {
    const out = [];
    for (const e of ctr.env || []) {
      if (e.value !== undefined) out.push(e.name + ':  ' + e.value);
      else if (e.valueFrom && e.valueFrom.secretKeyRef) out.push(e.name + ':  <set to the key \'' + e.valueFrom.secretKeyRef.key + '\' in secret \'' + e.valueFrom.secretKeyRef.name + '\'>' + (e.valueFrom.secretKeyRef.optional ? '  Optional: true' : '  Optional: false'));
      else if (e.valueFrom && e.valueFrom.configMapKeyRef) out.push(e.name + ':  <set to the key \'' + e.valueFrom.configMapKeyRef.key + '\' of config map \'' + e.valueFrom.configMapKeyRef.name + '\'>' + (e.valueFrom.configMapKeyRef.optional ? '  Optional: true' : '  Optional: false'));
      else if (e.valueFrom && e.valueFrom.fieldRef) out.push(e.name + ':   (' + (e.valueFrom.fieldRef.apiVersion || 'v1') + ':' + e.valueFrom.fieldRef.fieldPath + ')');
      else if (e.valueFrom && e.valueFrom.resourceFieldRef) out.push(e.name + ':  ' + e.valueFrom.resourceFieldRef.resource);
      else out.push(e.name + ':  ');
    }
    void c;
    void pod;
    return out;
  }
  function stateLines(d, label, st, ind) {
    if (!st) return d.kv(label, 'Waiting', ind);
    if (st.running) {
      d.kv(label, 'Running', ind);
      d.kv('Started', RFC1123(st.running.startedAt), ind + 1);
    } else if (st.waiting) {
      d.kv(label, 'Waiting', ind);
      d.kv('Reason', st.waiting.reason, ind + 1);
      if (st.waiting.message && label === 'State' && st.waiting.reason !== 'ContainerCreating' && st.waiting.reason !== 'PodInitializing') d.kv('Message', st.waiting.message, ind + 1);
    } else if (st.terminated) {
      d.kv(label, 'Terminated', ind);
      d.kv('Reason', st.terminated.reason || 'Error', ind + 1);
      if (st.terminated.message) d.kv('Message', st.terminated.message, ind + 1);
      d.kv('Exit Code', st.terminated.exitCode, ind + 1);
      d.kv('Started', RFC1123(st.terminated.startedAt), ind + 1);
      d.kv('Finished', RFC1123(st.terminated.finishedAt), ind + 1);
    }
  }
  function resLines(d, r, ind) {
    for (const k of ['limits', 'requests']) {
      const m = (r || {})[k];
      if (!m || !Object.keys(m).length) continue;
      d.head(k[0].toUpperCase() + k.slice(1), ind);
      for (const [a, b] of Object.entries(m).sort()) d.kv(a, b, ind + 1);
    }
  }
  function containerBlock(d, c, pod, ctr, status, ind) {
    d.head(ctr.name, ind);
    const i2 = ind + 1;
    if (status && status.containerID) d.kv('Container ID', status.containerID, i2);
    else d.kv('Container ID', '', i2);
    d.kv('Image', ctr.image, i2);
    d.kv('Image ID', status ? status.imageID : '', i2);
    const ports = (ctr.ports || []).map((p) => p.containerPort + '/' + (p.protocol || 'TCP') + (p.name ? ' (' + p.name + ')' : ''));
    d.kv(ports.length > 1 ? 'Ports' : 'Port', ports.length ? ports.join(', ') : '<none>', i2);
    d.kv(ports.length > 1 ? 'Host Ports' : 'Host Port', ports.length ? (ctr.ports || []).map((p) => (p.hostPort || 0) + '/' + (p.protocol || 'TCP')).join(', ') : '<none>', i2);
    if (ctr.command) {
      d.head('Command', i2);
      for (const x of ctr.command) d.raw('  ' + x, i2);
    }
    if (ctr.args) {
      d.head('Args', i2);
      for (const x of ctr.args) d.raw('  ' + x, i2);
    }
    stateLines(d, 'State', status && status.state, i2);
    if (status && status.lastState && Object.keys(status.lastState).length) stateLines(d, 'Last State', status.lastState, i2);
    d.kv('Ready', status && status.ready ? 'True' : 'False', i2);
    d.kv('Restart Count', status ? status.restartCount : 0, i2);
    resLines(d, ctr.resources, i2);
    if (ctr.livenessProbe) d.kv('Liveness', probeStr(ctr.livenessProbe), i2);
    if (ctr.readinessProbe) d.kv('Readiness', probeStr(ctr.readinessProbe), i2);
    if (ctr.startupProbe) d.kv('Startup', probeStr(ctr.startupProbe), i2);
    if ((ctr.envFrom || []).length) {
      d.head('Environment Variables from', i2);
      for (const e of ctr.envFrom) {
        if (e.configMapRef) d.raw('  ' + e.configMapRef.name + '  ConfigMap  Optional: ' + !!e.configMapRef.optional, i2);
        if (e.secretRef) d.raw('  ' + e.secretRef.name + '  Secret  Optional: ' + !!e.secretRef.optional, i2);
      }
    }
    const env = envLines(c, pod, ctr);
    if (env.length) {
      d.head('Environment', i2);
      for (const l of env) d.raw('  ' + l, i2);
    } else d.kv('Environment', '<none>', i2);
    const mounts = (ctr.volumeMounts || []).map((m) => m.mountPath + ' from ' + m.name + ' (' + (m.readOnly ? 'ro' : 'rw') + (m.subPath ? ',path="' + m.subPath + '"' : '') + ')');
    if (mounts.length) {
      d.head('Mounts', i2);
      for (const l of mounts) d.raw('  ' + l, i2);
    } else d.kv('Mounts', '<none>', i2);
  }
  function volumeBlock(d, v) {
    d.head(v.name, 1);
    const i = 2;
    if (v.projected) {
      d.kv('Type', 'Projected (a volume that contains injected data from multiple sources)', i);
      d.kv('TokenExpirationSeconds', 3607, i);
      d.kv('ConfigMapName', 'kube-root-ca.crt', i);
      d.kv('Optional', 'false', i);
      d.kv('DownwardAPI', 'true', i);
    } else if (v.emptyDir) {
      d.kv('Type', 'EmptyDir (a temporary directory that shares a pod\'s lifetime)', i);
      d.kv('Medium', v.emptyDir.medium || '', i);
      d.kv('SizeLimit', v.emptyDir.sizeLimit || '<unset>', i);
    } else if (v.configMap) {
      d.kv('Type', 'ConfigMap (a volume populated by a ConfigMap)', i);
      d.kv('Name', v.configMap.name, i);
      d.kv('Optional', String(!!v.configMap.optional), i);
    } else if (v.secret) {
      d.kv('Type', 'Secret (a volume populated by a Secret)', i);
      d.kv('SecretName', v.secret.secretName, i);
      d.kv('Optional', String(!!v.secret.optional), i);
    } else if (v.persistentVolumeClaim) {
      d.kv('Type', 'PersistentVolumeClaim (a reference to a PersistentVolumeClaim in the same namespace)', i);
      d.kv('ClaimName', v.persistentVolumeClaim.claimName, i);
      d.kv('ReadOnly', String(!!v.persistentVolumeClaim.readOnly), i);
    } else if (v.hostPath) {
      d.kv('Type', 'HostPath (bare host directory volume)', i);
      d.kv('Path', v.hostPath.path, i);
      d.kv('HostPathType', v.hostPath.type || '', i);
    } else d.kv('Type', Object.keys(v).filter((k) => k !== 'name')[0] || 'unknown', i);
  }
  function tolerationsList(t) {
    return (t || []).map((x) => (x.key || '') + (x.value ? '=' + x.value : '') + (x.effect ? ':' + x.effect : '') + (x.operator === 'Exists' && x.key ? ' op=Exists' : !x.key ? ' op=Exists' : '') + (x.tolerationSeconds !== undefined ? ' for ' + x.tolerationSeconds + 's' : ''));
  }
  function metaBlock(d, o, ns) {
    d.kv('Name', o.metadata.name);
    if (ns) d.kv('Namespace', o.metadata.namespace);
    d.map('Labels', o.metadata.labels);
    d.map('Annotations', Object.fromEntries(Object.entries(o.metadata.annotations || {}).filter(([k]) => k !== 'kubectl.kubernetes.io/last-applied-configuration')));
  }

  const DESCRIBE = {
    Pod(c, p) {
      const d = new Doc();
      d.kv('Name', p.metadata.name);
      d.kv('Namespace', p.metadata.namespace);
      d.kv('Priority', p.spec.priority || 0);
      if (p.spec.priorityClassName) d.kv('Priority Class Name', p.spec.priorityClassName);
      if (p.spec.runtimeClassName) d.kv('Runtime Class Name', p.spec.runtimeClassName);
      d.kv('Service Account', p.spec.serviceAccountName || 'default');
      const node = p.spec.nodeName ? p.spec.nodeName + '/' + ((c.hosts[p.spec.nodeName] || {}).ip || '') : '<none>';
      d.kv('Node', node);
      if (p.status.startTime) d.kv('Start Time', RFC1123(p.status.startTime));
      d.map('Labels', p.metadata.labels);
      d.map('Annotations', p.metadata.annotations);
      d.kv('Status', p.metadata.deletionTimestamp ? 'Terminating (lasts ' + U.age(Date.parse(p.metadata.deletionTimestamp) - c.time + 0) + ')' : p.status.phase);
      if (p.metadata.deletionTimestamp) d.kv('Termination Grace Period', (p.metadata.deletionGracePeriodSeconds || 30) + 's');
      if (p.status.reason) d.kv('Reason', p.status.reason);
      if (p.status.message) d.kv('Message', p.status.message);
      d.kv('IP', p.status.podIP || '');
      if (p.status.podIP) {
        d.head('IPs');
        d.kv('IP', p.status.podIP, 1);
      } else d.kv('IPs', '<none>');
      const ref = (p.metadata.ownerReferences || [])[0];
      if (ref) d.kv('Controlled By', ref.kind + '/' + ref.name);
      if ((p.spec.initContainers || []).length) {
        d.head('Init Containers');
        for (const ic of p.spec.initContainers) containerBlock(d, c, p, ic, (p.status.initContainerStatuses || []).find((s) => s.name === ic.name), 1);
      }
      d.head('Containers');
      for (const ctr of p.spec.containers) containerBlock(d, c, p, ctr, (p.status.containerStatuses || []).find((s) => s.name === ctr.name), 1);
      const conds = p.status.conditions || [];
      if (conds.length) {
        d.raw('Conditions:');
        const order = ['PodReadyToStartContainers', 'Initialized', 'Ready', 'ContainersReady', 'PodScheduled'];
        const sorted = conds.slice().sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
        const w = Math.max(4, ...sorted.map((x) => x.type.length)) + 3;
        d.raw('  ' + 'Type'.padEnd(w) + 'Status');
        for (const x of sorted) d.raw('  ' + x.type.padEnd(w) + x.status + ' ');
      }
      if ((p.spec.volumes || []).length) {
        d.head('Volumes');
        for (const v of p.spec.volumes) volumeBlock(d, v);
      } else d.kv('Volumes', '<none>');
      d.kv('QoS Class', p.status.qosClass || c.qos(p));
      d.map('Node-Selectors', p.spec.nodeSelector);
      d.list('Tolerations', tolerationsList(p.spec.tolerations));
      return d.render() + '\n' + eventsBlock(c, p);
    },
    Deployment(c, dp) {
      const d = new Doc();
      metaBlock(d, dp, true);
      d.kv('CreationTimestamp', RFC1123(dp.metadata.creationTimestamp));
      d.map('Labels', dp.metadata.labels);
      d.lines.splice(2, 1);
      d.kv('Selector', U.selectorString(dp.spec.selector));
      const st = dp.status || {};
      d.kv('Replicas', dp.spec.replicas + ' desired | ' + (st.updatedReplicas || 0) + ' updated | ' + (st.replicas || 0) + ' total | ' + (st.availableReplicas || 0) + ' available | ' + (st.unavailableReplicas || 0) + ' unavailable');
      d.kv('StrategyType', dp.spec.strategy.type);
      d.kv('MinReadySeconds', dp.spec.minReadySeconds || 0);
      if (dp.spec.strategy.rollingUpdate) d.kv('RollingUpdateStrategy', dp.spec.strategy.rollingUpdate.maxUnavailable + ' max unavailable, ' + dp.spec.strategy.rollingUpdate.maxSurge + ' max surge');
      podTemplate(d, c, dp.spec.template);
      conditionsTable(d, st.conditions, ['Type', 'Status', 'Reason']);
      const rss = c.owned('ReplicaSet', dp);
      const hash = U.templateHash(dp.spec.template);
      const cur = rss.find((r) => r.metadata.labels['pod-template-hash'] === hash);
      const old = rss.filter((r) => r !== cur && r.spec.replicas > 0);
      d.kv('OldReplicaSets', old.length ? old.map((r) => r.metadata.name + ' (' + ((r.status || {}).replicas || 0) + '/' + r.spec.replicas + ' replicas created)').join(', ') : '<none>');
      d.kv('NewReplicaSet', cur ? cur.metadata.name + ' (' + ((cur.status || {}).replicas || 0) + '/' + cur.spec.replicas + ' replicas created)' : '<none>');
      return d.render() + '\n' + eventsBlock(c, dp);
    },
    ReplicaSet(c, rs) {
      const d = new Doc();
      metaBlock(d, rs, true);
      d.lines.splice(2, 0, { ind: 0, k: 'Selector', v: U.selectorString(rs.spec.selector) });
      const ref = (rs.metadata.ownerReferences || [])[0];
      if (ref) d.kv('Controlled By', ref.kind + '/' + ref.name);
      d.kv('Replicas', ((rs.status || {}).replicas || 0) + ' current / ' + rs.spec.replicas + ' desired');
      const pods = c.owned('Pod', rs);
      const cnt = (ph) => pods.filter((p) => p.status.phase === ph).length;
      d.kv('Pods Status', cnt('Running') + ' Running / ' + cnt('Pending') + ' Waiting / ' + cnt('Succeeded') + ' Succeeded / ' + cnt('Failed') + ' Failed');
      podTemplate(d, c, rs.spec.template);
      return d.render() + '\n' + eventsBlock(c, rs);
    },
    Service(c, s) {
      const d = new Doc();
      metaBlock(d, s, true);
      d.map('Selector', s.spec.selector);
      d.kv('Type', s.spec.type);
      d.kv('IP Family Policy', s.spec.ipFamilyPolicy || 'SingleStack');
      d.kv('IP Families', (s.spec.ipFamilies || ['IPv4']).join(','));
      d.kv('IP', s.spec.clusterIP || 'None');
      d.kv('IPs', s.spec.clusterIP || 'None');
      if (s.spec.type === 'ExternalName') d.kv('External Name', s.spec.externalName);
      const ep = c.get('Endpoints', s.metadata.namespace, s.metadata.name);
      for (const p of s.spec.ports || []) {
        d.kv('Port', (p.name || '<unset>') + '  ' + p.port + '/' + (p.protocol || 'TCP'));
        d.kv('TargetPort', p.targetPort + '/' + (p.protocol || 'TCP'));
        if (p.nodePort) d.kv('NodePort', (p.name || '<unset>') + '  ' + p.nodePort + '/' + (p.protocol || 'TCP'));
        const addrs = [];
        for (const ss of (ep && ep.subsets) || []) {
          const pp = (ss.ports || []).find((x) => (x.name || '') === (p.name || '')) || (ss.ports || [])[0];
          for (const a of ss.addresses || []) if (pp) addrs.push(a.ip + ':' + pp.port);
        }
        d.kv('Endpoints', addrs.join(','));
      }
      d.kv('Session Affinity', s.spec.sessionAffinity || 'None');
      if (s.spec.type === 'NodePort' || s.spec.type === 'LoadBalancer') d.kv('External Traffic Policy', s.spec.externalTrafficPolicy || 'Cluster');
      d.kv('Internal Traffic Policy', s.spec.internalTrafficPolicy || 'Cluster');
      return d.render() + '\n' + eventsBlock(c, s);
    },
    Node(c, n) {
      const d = new Doc();
      d.kv('Name', n.metadata.name);
      d.kv('Roles', nodeRoles(n));
      d.map('Labels', n.metadata.labels);
      d.map('Annotations', n.metadata.annotations);
      d.kv('CreationTimestamp', RFC1123(n.metadata.creationTimestamp));
      d.list('Taints', (n.spec.taints || []).map((t) => t.key + (t.value ? '=' + t.value : '') + ':' + t.effect));
      d.kv('Unschedulable', n.spec.unschedulable ? 'true' : 'false');
      d.raw('Conditions:');
      const hb = U.iso(c.time - (Math.floor(c.time / 1000) % 37) * 1000);
      const rows = (n.status.conditions || []).map((x) => [x.type, x.status, RFC1123(x.status === 'Unknown' ? x.lastHeartbeatTime || x.lastTransitionTime : hb), RFC1123(x.lastTransitionTime), x.reason, x.message]);
      const head = ['Type', 'Status', 'LastHeartbeatTime', 'LastTransitionTime', 'Reason', 'Message'];
      const all = [head, head.map((h) => '-'.repeat(h.length)), ...rows];
      const w = head.map((_, i) => Math.max(...all.map((r) => String(r[i]).length)));
      for (const r of all) d.raw('  ' + r.map((x, i) => (i === r.length - 1 ? x : String(x).padEnd(w[i] + 2))).join(''));
      d.head('Addresses');
      for (const a of n.status.addresses || []) d.kv(a.type, a.address, 1);
      for (const k of ['capacity', 'allocatable']) {
        d.head(k[0].toUpperCase() + k.slice(1));
        for (const [a, b] of Object.entries(n.status[k] || {}).sort()) d.kv(a, b, 1);
      }
      d.head('System Info');
      const ni = n.status.nodeInfo || {};
      for (const [a, b] of [['Machine ID', ni.machineID], ['System UUID', ni.systemUUID], ['Boot ID', ni.bootID], ['Kernel Version', ni.kernelVersion], ['OS Image', ni.osImage], ['Operating System', ni.operatingSystem], ['Architecture', ni.architecture], ['Container Runtime Version', ni.containerRuntimeVersion], ['Kubelet Version', ni.kubeletVersion]]) d.kv(a, b, 1);
      d.kv('PodCIDR', n.spec.podCIDR);
      d.kv('PodCIDRs', (n.spec.podCIDRs || [n.spec.podCIDR]).join(','));
      const pods = c.list('Pod').filter((p) => p.spec.nodeName === n.metadata.name && !['Succeeded', 'Failed'].includes(p.status.phase));
      const alloc = n.status.allocatable || {};
      const cpuA = U.parseQuantity(alloc.cpu || '0');
      const memA = U.parseQuantity(alloc.memory || '0');
      let lines = ['Namespace', 'Name', 'CPU Requests', 'CPU Limits', 'Memory Requests', 'Memory Limits', 'Age'];
      const pr = pods.map((p) => {
        const r = sumRes(p);
        const pc = (v, base) => ' (' + (base ? Math.round((v / base) * 100) : 0) + '%)';
        return [p.metadata.namespace, p.metadata.name, U.fmtCpu(r.rc) + pc(r.rc, cpuA), U.fmtCpu(r.lc) + pc(r.lc, cpuA), U.fmtMem(r.rm) + pc(r.rm, memA), U.fmtMem(r.lm) + pc(r.lm, memA), ageOf(c, p)];
      });
      d.raw('Non-terminated Pods:          (' + pods.length + ' in total)');
      const all2 = [lines, lines.map((h) => '-'.repeat(h.length)), ...pr];
      const w2 = lines.map((_, i) => Math.max(...all2.map((r) => String(r[i]).length)));
      for (const r of all2) d.raw('  ' + r.map((x, i) => (i === r.length - 1 ? x : String(x).padEnd(w2[i] + 2))).join(''));
      const tot = pods.reduce((a, p) => {
        const r = sumRes(p);
        return { rc: a.rc + r.rc, lc: a.lc + r.lc, rm: a.rm + r.rm, lm: a.lm + r.lm };
      }, { rc: 0, lc: 0, rm: 0, lm: 0 });
      d.raw('Allocated resources:');
      d.raw('  (Total limits may be over 100 percent, i.e., overcommitted.)');
      lines = [['Resource', 'Requests', 'Limits'], ['--------', '--------', '------'], ['cpu', U.fmtCpu(tot.rc) + ' (' + Math.round((tot.rc / cpuA) * 100) + '%)', U.fmtCpu(tot.lc) + ' (' + Math.round((tot.lc / cpuA) * 100) + '%)'], ['memory', U.fmtMem(tot.rm) + ' (' + Math.round((tot.rm / memA) * 100) + '%)', U.fmtMem(tot.lm) + ' (' + Math.round((tot.lm / memA) * 100) + '%)'], ['ephemeral-storage', '0 (0%)', '0 (0%)']];
      const w3 = [0, 1, 2].map((i) => Math.max(...lines.map((r) => r[i].length)));
      for (const r of lines) d.raw('  ' + r.map((x, i) => (i === 2 ? x : x.padEnd(w3[i] + 2))).join(''));
      return d.render() + '\n' + eventsBlock(c, n);
    },
    PersistentVolumeClaim(c, v) {
      const d = new Doc();
      metaBlock(d, v, true);
      d.lines.splice(2, 0, { ind: 0, k: 'StorageClass', v: v.spec.storageClassName || '' });
      d.lines.splice(3, 0, { ind: 0, k: 'Status', v: (v.status || {}).phase });
      d.lines.splice(4, 0, { ind: 0, k: 'Volume', v: v.spec.volumeName || '' });
      d.list('Finalizers', ['[kubernetes.io/pvc-protection]']);
      d.kv('Capacity', ((v.status || {}).capacity || {}).storage || '');
      d.kv('Access Modes', accessModes((v.status || {}).accessModes || []) || '');
      d.kv('VolumeMode', v.spec.volumeMode || 'Filesystem');
      const users = c.list('Pod', v.metadata.namespace).filter((p) => (p.spec.volumes || []).some((x) => x.persistentVolumeClaim && x.persistentVolumeClaim.claimName === v.metadata.name)).map((p) => p.metadata.name);
      d.kv('Used By', users.length ? users.join(', ') : '<none>');
      return d.render() + '\n' + eventsBlock(c, v);
    },
    PersistentVolume(c, v) {
      const d = new Doc();
      metaBlock(d, v, false);
      d.list('Finalizers', ['[kubernetes.io/pv-protection]']);
      d.kv('StorageClass', v.spec.storageClassName || '');
      d.kv('Status', (v.status || {}).phase);
      d.kv('Claim', v.spec.claimRef ? v.spec.claimRef.namespace + '/' + v.spec.claimRef.name : '');
      d.kv('Reclaim Policy', v.spec.persistentVolumeReclaimPolicy);
      d.kv('Access Modes', accessModes(v.spec.accessModes));
      d.kv('VolumeMode', v.spec.volumeMode || 'Filesystem');
      d.kv('Capacity', (v.spec.capacity || {}).storage);
      d.kv('Node Affinity', v.spec.nodeAffinity ? 'Required Terms: ' + JSON.stringify(v.spec.nodeAffinity.required) : '<none>');
      d.kv('Message', '');
      d.head('Source');
      if (v.spec.hostPath) {
        d.kv('Type', 'HostPath (bare host directory volume)', 1);
        d.kv('Path', v.spec.hostPath.path, 1);
        d.kv('HostPathType', v.spec.hostPath.type || '', 1);
      } else if (v.spec.local) {
        d.kv('Type', 'LocalVolume (a persistent volume backed by local storage on a node)', 1);
        d.kv('Path', v.spec.local.path, 1);
      } else if (v.spec.nfs) {
        d.kv('Type', 'NFS (an NFS mount that lasts the lifetime of a pod)', 1);
        d.kv('Server', v.spec.nfs.server, 1);
        d.kv('Path', v.spec.nfs.path, 1);
      }
      return d.render() + '\n' + eventsBlock(c, v);
    },
    NetworkPolicy(c, n) {
      const d = new Doc();
      metaBlock(d, n, true);
      d.kv('Created on', n.metadata.creationTimestamp.replace('T', ' ').replace('Z', ' +0000 UTC'));
      d.head('Spec');
      d.kv('PodSelector', (U.selectorString(n.spec.podSelector || {}) || '<none>') + (U.emptySelector(n.spec.podSelector) ? ' (Allowing the specific traffic to all pods in this namespace)' : ''), 1);
      const types = n.spec.policyTypes || ['Ingress'];
      const peers = (list, word, ind) => {
        for (const peer of list || []) {
          if (peer.ipBlock) {
            d.raw(word + ':', ind);
            d.raw('  IPBlock:', ind);
            d.raw('    CIDR: ' + peer.ipBlock.cidr, ind);
            d.raw('    Except: ' + (peer.ipBlock.except || []).join(', '), ind);
          } else {
            if (peer.namespaceSelector) d.raw(word + ':\n' + '  '.repeat(ind + 1) + 'NamespaceSelector: ' + (U.selectorString(peer.namespaceSelector) || '<none>'), ind);
            if (peer.podSelector) d.raw((peer.namespaceSelector ? '  ' : word + ':\n' + '  '.repeat(ind + 1)) + 'PodSelector: ' + (U.selectorString(peer.podSelector) || '<none>'), ind);
          }
        }
      };
      if (types.includes('Ingress')) {
        d.raw('Allowing ingress traffic:', 1);
        if (!(n.spec.ingress || []).length) d.raw('  <none> (Selected pods are isolated for ingress connectivity)', 1);
        for (const r of n.spec.ingress || []) {
          d.raw('  To Port: ' + ((r.ports || []).length ? r.ports.map((p) => (p.port || '<any>') + '/' + (p.protocol || 'TCP')).join(', ') : '<any> (traffic allowed to all ports)'), 1);
          if (!(r.from || []).length) d.raw('  From: <any> (traffic not restricted by source)', 1);
          else peers(r.from, '  From', 1);
          d.raw('  ----------', 1);
        }
      } else d.raw('Not affecting ingress traffic', 1);
      if (types.includes('Egress')) {
        d.raw('Allowing egress traffic:', 1);
        if (!(n.spec.egress || []).length) d.raw('  <none> (Selected pods are isolated for egress connectivity)', 1);
        for (const r of n.spec.egress || []) {
          d.raw('  To Port: ' + ((r.ports || []).length ? r.ports.map((p) => (p.port || '<any>') + '/' + (p.protocol || 'TCP')).join(', ') : '<any> (traffic allowed to all ports)'), 1);
          if (!(r.to || []).length) d.raw('  To: <any> (traffic not restricted by destination)', 1);
          else peers(r.to, '  To', 1);
          d.raw('  ----------', 1);
        }
      } else d.raw('Not affecting egress traffic', 1);
      d.kv('Policy Types', types.join(', '), 1);
      return d.render();
    },
    Ingress(c, i) {
      const d = new Doc();
      metaBlock(d, i, true);
      d.lines.splice(2, 0);
      d.kv('Ingress Class', i.spec.ingressClassName || '<none>');
      const addr = (((i.status || {}).loadBalancer || {}).ingress || []).map((x) => x.ip).join(',');
      d.kv('Address', addr);
      const be = i.spec.defaultBackend;
      d.kv('Default backend', be && be.service ? be.service.name + ':' + (be.service.port.number || be.service.port.name) : '<default>');
      d.raw('Rules:');
      d.raw('  Host        Path  Backends');
      d.raw('  ----        ----  --------');
      for (const r of i.spec.rules || []) {
        d.raw('  ' + (r.host || '*'));
        for (const p of (r.http || {}).paths || []) {
          const svc = p.backend.service;
          const ep = svc && c.get('Endpoints', i.metadata.namespace, svc.name);
          const ips = [];
          for (const ss of (ep && ep.subsets) || []) for (const a of ss.addresses || []) for (const pp of ss.ports || []) ips.push(a.ip + ':' + pp.port);
          d.raw('              ' + (p.path || '/') + '   ' + (svc ? svc.name + ':' + (svc.port.number || svc.port.name) + ' (' + (ips.join(',') || (ep ? '' : '<error: endpoints "' + svc.name + '" not found>')) + ')' : ''));
        }
      }
      return d.render() + '\n' + eventsBlock(c, i);
    },
    Secret(c, s) {
      const d = new Doc();
      metaBlock(d, s, true);
      d.raw('');
      d.kv('Type', s.type || 'Opaque');
      d.raw('');
      d.raw('Data');
      d.raw('====');
      for (const [k, v] of Object.entries(s.data || {}).sort()) d.raw(k + ':  ' + (U.b64dec(v) || '').length + ' bytes');
      return d.render();
    },
    ConfigMap(c, m) {
      const d = new Doc();
      metaBlock(d, m, true);
      d.raw('');
      d.raw('Data');
      d.raw('====');
      for (const [k, v] of Object.entries(m.data || {}).sort()) {
        d.raw(k + ':');
        d.raw('----');
        d.raw(String(v).replace(/\n$/, ''));
        d.raw('');
      }
      d.raw('');
      d.raw('BinaryData');
      d.raw('====');
      d.raw('');
      return d.render() + '\n' + eventsBlock(c, m);
    },
    Role(c, r) {
      return describeRules(c, r);
    },
    ClusterRole(c, r) {
      return describeRules(c, r);
    },
    RoleBinding(c, b) {
      return describeBinding(c, b);
    },
    ClusterRoleBinding(c, b) {
      return describeBinding(c, b);
    },
    Namespace(c, n) {
      const d = new Doc();
      metaBlock(d, n, false);
      d.kv('Status', (n.status || {}).phase || 'Active');
      const qs = c.list('ResourceQuota', n.metadata.name);
      const lrs = c.list('LimitRange', n.metadata.name);
      let s = d.render();
      if (!qs.length) s += '\n\nNo resource quota.';
      else for (const q of qs) s += '\n\nResource Quotas\n  Name:  ' + q.metadata.name + '\n' + quotaTable(q, '  ');
      if (!lrs.length) s += '\n\nNo LimitRange resource.';
      return s;
    },
    ResourceQuota(c, q) {
      const d = new Doc();
      d.kv('Name', q.metadata.name);
      d.kv('Namespace', q.metadata.namespace);
      return d.render() + '\n' + quotaTable(q, '');
    },
  };
  function quotaTable(q, pad) {
    const rows = [['Resource', 'Used', 'Hard'], ['--------', '----', '----']];
    for (const k of Object.keys(q.spec.hard || {}).sort()) rows.push([k, ((q.status || {}).used || {})[k] || '0', q.spec.hard[k]]);
    const w = [0, 1].map((i) => Math.max(...rows.map((r) => r[i].length)));
    return rows.map((r) => pad + r[0].padEnd(w[0] + 2) + r[1].padEnd(w[1] + 2) + r[2]).join('\n');
  }
  function describeRules(c, r) {
    const d = new Doc();
    d.kv('Name', r.metadata.name);
    d.map('Labels', r.metadata.labels);
    d.map('Annotations', r.metadata.annotations);
    d.raw('PolicyRule:');
    const rows = [['Resources', 'Non-Resource URLs', 'Resource Names', 'Verbs'], ['---------', '-----------------', '--------------', '-----']];
    for (const rule of r.rules || []) {
      const res = (rule.resources || []).length ? rule.resources.flatMap((x) => (rule.apiGroups || ['']).map((g) => x + (g ? '.' + g : ''))) : [''];
      for (const x of res) rows.push([x, '[' + (rule.nonResourceURLs || []).join(' ') + ']', '[' + (rule.resourceNames || []).join(' ') + ']', '[' + (rule.verbs || []).join(' ') + ']']);
    }
    const w = [0, 1, 2].map((i) => Math.max(...rows.map((x) => x[i].length)));
    for (const x of rows) d.raw('  ' + x.map((v, i) => (i === 3 ? v : v.padEnd(w[i] + 2))).join(''));
    return d.render();
  }
  function describeBinding(c, b) {
    const d = new Doc();
    d.kv('Name', b.metadata.name);
    d.map('Labels', b.metadata.labels);
    d.map('Annotations', b.metadata.annotations);
    d.raw('Role:');
    d.raw('  Kind:  ' + b.roleRef.kind);
    d.raw('  Name:  ' + b.roleRef.name);
    d.raw('Subjects:');
    const rows = [['Kind', 'Name', 'Namespace'], ['----', '----', '---------']];
    for (const s of b.subjects || []) rows.push([s.kind, s.name, s.namespace || '']);
    const w = [0, 1].map((i) => Math.max(...rows.map((x) => x[i].length)));
    for (const x of rows) d.raw('  ' + x[0].padEnd(w[0] + 2) + x[1].padEnd(w[1] + 2) + x[2]);
    return d.render();
  }
  function sumRes(p) {
    const r = { rc: 0, lc: 0, rm: 0, lm: 0 };
    for (const ctr of p.spec.containers) {
      const res = ctr.resources || {};
      r.rc += U.parseQuantity((res.requests || {}).cpu || '0') || 0;
      r.lc += U.parseQuantity((res.limits || {}).cpu || '0') || 0;
      r.rm += U.parseQuantity((res.requests || {}).memory || '0') || 0;
      r.lm += U.parseQuantity((res.limits || {}).memory || '0') || 0;
    }
    return r;
  }
  function conditionsTable(d, conds, head) {
    if (!(conds || []).length) return;
    d.raw('Conditions:');
    const rows = [head, head.map((h) => '-'.repeat(h.length)), ...conds.map((x) => [x.type, x.status, x.reason || ''])];
    const w = [0, 1].map((i) => Math.max(...rows.map((r) => String(r[i]).length)));
    for (const r of rows) d.raw('  ' + String(r[0]).padEnd(w[0] + 2) + String(r[1]).padEnd(w[1] + 2) + r[2]);
  }
  function podTemplate(d, c, tpl) {
    d.head('Pod Template');
    d.map('Labels', (tpl.metadata || {}).labels, 1);
    if ((tpl.metadata || {}).annotations) d.map('Annotations', tpl.metadata.annotations, 1);
    if ((tpl.spec.serviceAccountName || '') !== '') d.kv('Service Account', tpl.spec.serviceAccountName, 1);
    if ((tpl.spec.initContainers || []).length) {
      d.head('Init Containers', 1);
      for (const ctr of tpl.spec.initContainers) templateContainer(d, ctr, 2);
    }
    d.head('Containers', 1);
    for (const ctr of tpl.spec.containers) templateContainer(d, ctr, 2);
    if ((tpl.spec.volumes || []).length) {
      d.head('Volumes', 1);
      for (const v of tpl.spec.volumes) {
        d.head(v.name, 2);
        d.kv('Type', v.emptyDir ? 'EmptyDir (a temporary directory that shares a pod\'s lifetime)' : v.configMap ? 'ConfigMap (a volume populated by a ConfigMap)' : v.secret ? 'Secret (a volume populated by a Secret)' : v.persistentVolumeClaim ? 'PersistentVolumeClaim (a reference to a PersistentVolumeClaim in the same namespace)' : v.hostPath ? 'HostPath (bare host directory volume)' : 'Unknown', 3);
      }
    } else d.kv('Volumes', '<none>', 1);
    d.map('Node-Selectors', tpl.spec.nodeSelector, 1);
    d.list('Tolerations', tolerationsList(tpl.spec.tolerations), 1);
    void c;
  }
  function templateContainer(d, ctr, ind) {
    d.head(ctr.name, ind);
    d.kv('Image', ctr.image, ind + 1);
    const ports = (ctr.ports || []).map((p) => p.containerPort + '/' + (p.protocol || 'TCP'));
    d.kv('Port', ports.length ? ports.join(', ') : '<none>', ind + 1);
    d.kv('Host Port', ports.length ? (ctr.ports || []).map((p) => (p.hostPort || 0) + '/' + (p.protocol || 'TCP')).join(', ') : '<none>', ind + 1);
    if (ctr.command) {
      d.head('Command', ind + 1);
      for (const x of ctr.command) d.raw('  ' + x, ind + 1);
    }
    if (ctr.args) {
      d.head('Args', ind + 1);
      for (const x of ctr.args) d.raw('  ' + x, ind + 1);
    }
    resLines(d, ctr.resources, ind + 1);
    if (ctr.livenessProbe) d.kv('Liveness', probeStr(ctr.livenessProbe), ind + 1);
    if (ctr.readinessProbe) d.kv('Readiness', probeStr(ctr.readinessProbe), ind + 1);
    const env = envLines(null, null, ctr);
    if (env.length) {
      d.head('Environment', ind + 1);
      for (const l of env) d.raw('  ' + l, ind + 1);
    } else d.kv('Environment', '<none>', ind + 1);
    const mounts = (ctr.volumeMounts || []).map((m) => m.mountPath + ' from ' + m.name + ' (' + (m.readOnly ? 'ro' : 'rw') + ')');
    if (mounts.length) {
      d.head('Mounts', ind + 1);
      for (const l of mounts) d.raw('  ' + l, ind + 1);
    } else d.kv('Mounts', '<none>', ind + 1);
  }

  /** Общий describe: метаданные, затем поля spec/status в виде «ключ: значение». */
  function describeGeneric(c, o) {
    const r = K.byKind.get(o.kind);
    const d = new Doc();
    metaBlock(d, o, r && r.namespaced);
    // ключи как у kubectl: creationTimestamp → Creation Timestamp
    const cap = (k) => (k === 'uid' ? 'UID' : k === 'apiVersion' ? 'API Version' : k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/^./, (x) => x.toUpperCase()));
    const walk = (v, key, ind) => {
      if (v === undefined || v === null) return;
      if (Array.isArray(v)) {
        if (!v.length) return;
        d.head(cap(key), ind);
        for (const x of v) {
          if (x !== null && typeof x === 'object' && !Array.isArray(x)) for (const [k, y] of Object.entries(x)) walk(y, k, ind + 1);
          else if (Array.isArray(x)) walk(x, '-', ind + 1);
          else d.raw(String(x), ind + 1);
        }
      } else if (typeof v === 'object') {
        if (key !== null) {
          if (!Object.keys(v).length) return d.kv(cap(key), '', ind);
          d.head(cap(key), ind);
        }
        for (const [k, x] of Object.entries(v)) walk(x, k, key === null ? ind : ind + 1);
      } else d.kv(cap(key), v === '' ? '' : v, ind);
    };
    if (r && r.crd) {
      d.kv('API Version', o.apiVersion);
      d.kv('Kind', o.kind);
      const md = {};
      for (const k of ['creationTimestamp', 'deletionTimestamp', 'finalizers', 'generation', 'ownerReferences', 'resourceVersion', 'uid']) if (o.metadata[k] !== undefined) md[k] = o.metadata[k];
      walk(md, 'metadata', 0);
    }
    const body = Object.assign({}, o);
    for (const k of ['apiVersion', 'kind', 'metadata']) delete body[k];
    walk(K.strip(body), null, 0);
    return d.render() + '\n' + eventsBlock(c, o);
  }
  function describe(c, o) {
    const f = DESCRIBE[o.kind];
    return f ? f(c, o) : describeGeneric(c, o);
  }

  K.print = { table, COLS, podStatus, podRestarts, podReady, nodeStatus, jsonpath, jpValue, describe, eventsBlock, RFC1123, labelsStr, eventObject, eventAge, sumRes, svcPorts };
})(typeof window !== 'undefined' ? window : globalThis);
