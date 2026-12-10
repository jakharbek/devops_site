/* =====================================================================================
 * DV.k8s.gateway — Gateway API v1.4 и контроллер NGINX Gateway Fabric 2.2 в эмуляторе.
 *
 * В кластере заранее стоят CRD Gateway API (GatewayClass, Gateway, HTTPRoute, GRPCRoute,
 * ReferenceGrant) и контроллер в пространстве nginx-gateway с классом «nginx». Как и в NGF 2.x,
 * на каждый Gateway контроллер создаёт свой data plane: Deployment и Service «<gateway>-nginx»
 * (NodePort) в пространстве Gateway. Статусы — по спецификации: GatewayClass Accepted,
 * Gateway Accepted/Programmed и listeners[].attachedRoutes, HTTPRoute parents[] с Accepted и
 * ResolvedRefs (NotAllowedByListeners, NoMatchingListenerHostname, BackendNotFound, RefNotPermitted).
 * Маршрутизация: hostname (с *.), PathPrefix/Exact/RegularExpression, заголовки, method, веса
 * backendRefs, фильтры RequestRedirect, URLRewrite, RequestHeaderModifier.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const U = K.util;
  const C = K.Cluster.prototype;

  const G = 'gateway.networking.k8s.io';
  const CTRL = 'gateway.nginx.org/nginx-gateway-controller';
  const NGF_VER = '2.2.1';
  const DP_IMAGE = 'ghcr.io/nginx/nginx-gateway-fabric/nginx:' + NGF_VER;
  const BUNDLE = 'v1.4.0';

  const open = { type: 'object', 'x-kubernetes-preserve-unknown-fields': true };
  const age = { name: 'Age', type: 'date', jsonPath: '.metadata.creationTimestamp' };
  function crd(kind, plural, short, scope, versions, cols, specSchema) {
    return {
      apiVersion: 'apiextensions.k8s.io/v1', kind: 'CustomResourceDefinition',
      metadata: { name: plural + '.' + G, annotations: { 'gateway.networking.k8s.io/bundle-version': BUNDLE, 'gateway.networking.k8s.io/channel': 'standard' } },
      spec: {
        group: G, scope,
        names: { kind, listKind: kind + 'List', plural, singular: kind.toLowerCase(), shortNames: short, categories: ['gateway-api'] },
        versions: versions.map((v, i) => ({ name: v, served: true, storage: i === 0, subresources: { status: {} }, additionalPrinterColumns: cols, schema: { openAPIV3Schema: { type: 'object', properties: { spec: specSchema || open, status: open } } } })),
      },
    };
  }
  const CRDS = [
    crd('GatewayClass', 'gatewayclasses', ['gc'], 'Cluster', ['v1', 'v1beta1'], [
      { name: 'Controller', type: 'string', jsonPath: '.spec.controllerName' },
      { name: 'Accepted', type: 'string', jsonPath: '.status.conditions[?(@.type=="Accepted")].status' },
      age,
      { name: 'Description', type: 'string', jsonPath: '.spec.description', priority: 1 },
    ], { type: 'object', required: ['controllerName'], properties: { controllerName: { type: 'string', minLength: 1 }, description: { type: 'string' }, parametersRef: open } }),
    crd('Gateway', 'gateways', ['gtw'], 'Namespaced', ['v1', 'v1beta1'], [
      { name: 'Class', type: 'string', jsonPath: '.spec.gatewayClassName' },
      { name: 'Address', type: 'string', jsonPath: '.status.addresses[*].value' },
      { name: 'Programmed', type: 'string', jsonPath: '.status.conditions[?(@.type=="Programmed")].status' },
      age,
    ], { type: 'object', required: ['gatewayClassName', 'listeners'], properties: { gatewayClassName: { type: 'string', minLength: 1 }, listeners: { type: 'array', minItems: 1, maxItems: 64, items: { type: 'object', required: ['name', 'port', 'protocol'], properties: { name: { type: 'string' }, hostname: { type: 'string' }, port: { type: 'integer', minimum: 1, maximum: 65535 }, protocol: { type: 'string' }, tls: open, allowedRoutes: open } } }, addresses: { type: 'array', items: open }, infrastructure: open } }),
    crd('HTTPRoute', 'httproutes', [], 'Namespaced', ['v1', 'v1beta1'], [
      { name: 'Hostnames', type: 'string', jsonPath: '.spec.hostnames' },
      age,
    ], { type: 'object', properties: { parentRefs: { type: 'array', items: open }, hostnames: { type: 'array', items: { type: 'string' } }, rules: { type: 'array', maxItems: 16, items: open } } }),
    crd('GRPCRoute', 'grpcroutes', [], 'Namespaced', ['v1'], [{ name: 'Hostnames', type: 'string', jsonPath: '.spec.hostnames' }, age]),
    crd('ReferenceGrant', 'referencegrants', ['refgrant'], 'Namespaced', ['v1beta1'], [age], { type: 'object', required: ['from', 'to'], properties: { from: { type: 'array', minItems: 1, items: open }, to: { type: 'array', minItems: 1, items: open } } }),
  ];

  /** Установка в bootstrap: CRD, пространство, контроллер, GatewayClass nginx. */
  function install(c, add) {
    for (const x of CRDS) add(JSON.parse(JSON.stringify(x)));
    add({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: 'nginx-gateway' } });
    const labels = { 'app.kubernetes.io/instance': 'ngf', 'app.kubernetes.io/name': 'nginx-gateway' };
    add({ apiVersion: 'v1', kind: 'ServiceAccount', metadata: { name: 'ngf-nginx-gateway-fabric', namespace: 'nginx-gateway' } });
    add({
      apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name: 'ngf-nginx-gateway-fabric', namespace: 'nginx-gateway', labels },
      spec: { replicas: 1, selector: { matchLabels: labels }, template: { metadata: { labels }, spec: { serviceAccountName: 'ngf-nginx-gateway-fabric', containers: [{ name: 'nginx-gateway', image: 'ghcr.io/nginx/nginx-gateway-fabric:' + NGF_VER, args: ['controller', '--gateway-ctlr-name=' + CTRL, '--gatewayclass=nginx'], ports: [{ containerPort: 8443, name: 'agent-grpc', protocol: 'TCP' }, { containerPort: 9113, name: 'metrics', protocol: 'TCP' }] }] } } },
    });
    add({ apiVersion: G + '/v1', kind: 'GatewayClass', metadata: { name: 'nginx', labels: { 'app.kubernetes.io/instance': 'ngf', 'app.kubernetes.io/name': 'nginx-gateway-fabric' } }, spec: { controllerName: CTRL } });
  }

  /* --------------------------------- контроллер --------------------------------- */
  const cond = (type, status, reason, message, gen, t) => ({ lastTransitionTime: t, message, observedGeneration: gen, reason, status, type });
  /** Перенос lastTransitionTime с прежних условий, если статус не менялся. */
  function keepTimes(next, prev) {
    for (const cnd of next || []) {
      const p = (prev || []).find((x) => x.type === cnd.type);
      if (p && p.status === cnd.status && p.reason === cnd.reason) cnd.lastTransitionTime = p.lastTransitionTime;
    }
    return next;
  }
  function hostMatch(pattern, host) {
    if (!pattern) return true;
    if (pattern.startsWith('*.')) return host.endsWith(pattern.slice(1)) && host.split('.').length > pattern.split('.').length - 1;
    return pattern === host;
  }
  /** Пересечение имён listener и маршрута: есть ли общее. */
  function hostsIntersect(lh, routeHosts) {
    if (!lh || !routeHosts || !routeHosts.length) return true;
    return routeHosts.some((h) => hostMatch(lh, h) || hostMatch(h, lh) || (h.startsWith('*.') && lh.startsWith('*.') && (h.endsWith(lh.slice(1)) || lh.endsWith(h.slice(1)))));
  }
  function nsAllowed(c, listener, gw, routeNs) {
    const ar = ((listener.allowedRoutes || {}).namespaces || {});
    const from = ar.from || 'Same';
    if (from === 'All') return true;
    if (from === 'Same') return routeNs === gw.metadata.namespace;
    if (from === 'Selector') {
      const ns = c.get('Namespace', '', routeNs);
      return !!ns && U.matchSelector(ar.selector || {}, ns.metadata.labels || {});
    }
    return false;
  }
  function refGranted(c, fromNs, fromKind, toNs, toKind, toName) {
    return c.list('ReferenceGrant', toNs).some((rg) => (rg.spec.from || []).some((f) => f.namespace === fromNs && f.kind === fromKind && (f.group || '') === G) && (rg.spec.to || []).some((t) => t.kind === toKind && (t.group || '') === '' && (!t.name || t.name === toName)));
  }
  /** Прикрепление маршрута к Gateway: для каждого parentRef — listener'ы, которые его принимают. */
  function attach(c, route, ref) {
    const gwNs = ref.namespace || route.metadata.namespace;
    const gw = c.get('Gateway', gwNs, ref.name);
    if (!gw || (ref.kind && ref.kind !== 'Gateway')) return { gw: null, reason: 'NoMatchingParent', msg: 'Gateway is ignored' };
    let listeners = gw.spec.listeners || [];
    if (ref.sectionName) listeners = listeners.filter((l) => l.name === ref.sectionName);
    if (ref.port) listeners = listeners.filter((l) => l.port === ref.port);
    if (!listeners.length) return { gw, reason: 'NoMatchingParent', msg: 'No listener matches the parentRef' };
    const kindOk = listeners.filter((l) => ['HTTP', 'HTTPS'].includes(l.protocol) && (!(l.allowedRoutes || {}).kinds || l.allowedRoutes.kinds.some((k) => k.kind === route.kind)));
    const nsOk = kindOk.filter((l) => nsAllowed(c, l, gw, route.metadata.namespace));
    if (!nsOk.length) return { gw, reason: 'NotAllowedByListeners', msg: 'Route is not allowed because of listener\'s allowedRoutes configuration' };
    const hostOk = nsOk.filter((l) => hostsIntersect(l.hostname, route.spec.hostnames));
    if (!hostOk.length) return { gw, reason: 'NoMatchingListenerHostname', msg: 'Listener hostname does not match the HTTPRoute hostnames' };
    return { gw, listeners: hostOk };
  }
  function backendProblem(c, route) {
    for (const rule of route.spec.rules || []) {
      for (const b of rule.backendRefs || []) {
        if (b.kind && b.kind !== 'Service') return { reason: 'InvalidKind', msg: 'The kind "' + b.kind + '" is not supported' };
        const ns = b.namespace || route.metadata.namespace;
        if (ns !== route.metadata.namespace && !refGranted(c, route.metadata.namespace, 'HTTPRoute', ns, 'Service', b.name)) return { reason: 'RefNotPermitted', msg: 'spec.rules[].backendRefs[].namespace: Forbidden: Backend ref to Service ' + ns + '/' + b.name + ' not permitted by any ReferenceGrant' };
        const svc = c.get('Service', ns, b.name);
        if (!svc) return { reason: 'BackendNotFound', msg: 'spec.rules[].backendRefs[].name: Not found: "' + b.name + '"' };
        if (b.port === undefined) return { reason: 'UnsupportedValue', msg: 'spec.rules[].backendRefs[].port: Required value: port cannot be empty' };
        if (!(svc.spec.ports || []).some((p) => p.port === b.port)) return { reason: 'BackendNotFound', msg: 'spec.rules[].backendRefs[].port: Not found: no matching port for Service ' + b.name + ' and port ' + b.port };
      }
    }
    return null;
  }

  C.ctlGateway = function () {
    let ch = false;
    const ctrl = this.list('Pod', 'nginx-gateway').find((p) => /^ngf-nginx-gateway-fabric-/.test(p.metadata.name) && this.podIsReady(p));
    if (!ctrl) return false;
    const t = this.now();
    const save = (o, status) => {
      if (JSON.stringify(o.status || {}) === JSON.stringify(status)) return;
      o.status = status;
      this.put(o);
      ch = true;
    };
    // GatewayClass
    const classes = new Map();
    for (const gc of this.list('GatewayClass')) {
      if (gc.spec.controllerName !== CTRL) continue;
      const ok = gc.metadata.name === 'nginx';
      classes.set(gc.metadata.name, ok);
      const gen = gc.metadata.generation || 1;
      const conds = ok ? [cond('Accepted', 'True', 'Accepted', 'GatewayClass is accepted', gen, t), cond('SupportedVersion', 'True', 'SupportedVersion', 'Gateway API CRD versions are supported', gen, t)]
        : [cond('Accepted', 'False', 'GatewayClassConflict', 'The resource is ignored due to a conflicting GatewayClass resource', gen, t)];
      save(gc, { conditions: keepTimes(conds, (gc.status || {}).conditions), supportedFeatures: ok ? [{ name: 'GatewayHTTPListenerIsolation' }, { name: 'HTTPRouteHostRewrite' }, { name: 'HTTPRouteMethodMatching' }, { name: 'HTTPRoutePathRedirect' }, { name: 'HTTPRoutePathRewrite' }, { name: 'HTTPRoutePortRedirect' }, { name: 'HTTPRouteQueryParamMatching' }, { name: 'HTTPRouteRequestMirror' }, { name: 'HTTPRouteResponseHeaderModification' }, { name: 'HTTPRouteSchemeRedirect' }, { name: 'ReferenceGrant' }] : undefined });
    }
    // Gateway: data plane и статус
    const gws = this.list('Gateway').filter((g) => classes.get(g.spec.gatewayClassName));
    const routes = this.list('HTTPRoute');
    for (const gw of gws) {
      const ns = gw.metadata.namespace;
      const name = gw.metadata.name + '-nginx';
      const labels = { 'app.kubernetes.io/instance': 'ngf', 'app.kubernetes.io/managed-by': 'ngf-nginx', 'app.kubernetes.io/name': name, 'gateway.networking.k8s.io/gateway-name': gw.metadata.name };
      const owner = [{ apiVersion: G + '/v1', kind: 'Gateway', name: gw.metadata.name, uid: gw.metadata.uid, controller: true, blockOwnerDeletion: true }];
      const ports = Array.from(new Set((gw.spec.listeners || []).map((l) => l.port)));
      if (!this.get('Deployment', ns, name)) {
        this.create({ apiVersion: 'apps/v1', kind: 'Deployment', metadata: { name, namespace: ns, labels, ownerReferences: owner }, spec: { replicas: 1, selector: { matchLabels: { 'app.kubernetes.io/name': name, 'app.kubernetes.io/instance': 'ngf' } }, template: { metadata: { labels }, spec: { containers: [{ name: 'nginx', image: DP_IMAGE, ports: ports.map((p) => ({ containerPort: p, protocol: 'TCP' })) }] } } } }, { noReconcile: true });
        ch = true;
      }
      let svc = this.get('Service', ns, name);
      const wantPorts = ports.map((p) => ({ name: 'port-' + p, port: p, protocol: 'TCP', targetPort: p }));
      if (!svc) {
        this.create({ apiVersion: 'v1', kind: 'Service', metadata: { name, namespace: ns, labels, ownerReferences: owner }, spec: { type: 'NodePort', selector: { 'app.kubernetes.io/name': name, 'app.kubernetes.io/instance': 'ngf' }, ports: wantPorts, externalTrafficPolicy: 'Local' } }, { noReconcile: true });
        svc = this.get('Service', ns, name);
        ch = true;
      } else if (JSON.stringify(svc.spec.ports.map((p) => p.port)) !== JSON.stringify(ports)) {
        const keep = new Map(svc.spec.ports.map((p) => [p.port, p.nodePort]));
        const next = JSON.parse(JSON.stringify(svc));
        next.spec.ports = wantPorts.map((p) => (keep.get(p.port) ? Object.assign(p, { nodePort: keep.get(p.port) }) : p));
        this.update(next, { noReconcile: true });
        svc = this.get('Service', ns, name);
        ch = true;
      }
      const dp = this.list('Pod', ns).find((p) => (p.metadata.labels || {})['app.kubernetes.io/name'] === name && this.podIsReady(p));
      const gen = gw.metadata.generation || 1;
      const listeners = (gw.spec.listeners || []).map((l) => {
        const lc = [];
        let ok = true;
        let refsOk = true;
        if (!['HTTP', 'HTTPS'].includes(l.protocol)) {
          ok = false;
          lc.push(cond('Accepted', 'False', 'UnsupportedProtocol', 'Protocol "' + l.protocol + '" is not supported, use "HTTP" or "HTTPS"', gen, t));
        }
        if (l.protocol === 'HTTPS') {
          const refs = ((l.tls || {}).certificateRefs) || [];
          const bad = !refs.length || refs.some((r) => {
            const sns = r.namespace || ns;
            const s = this.get('Secret', sns, r.name);
            return !s || s.type !== 'kubernetes.io/tls' || (sns !== ns && !refGranted(this, ns, 'Gateway', sns, 'Secret', r.name));
          });
          if (bad) {
            refsOk = false;
            lc.push(cond('ResolvedRefs', 'False', 'InvalidCertificateRef', 'Secret ' + ((refs[0] || {}).namespace || ns) + '/' + ((refs[0] || {}).name || '') + ' does not exist', gen, t));
          }
        }
        const attached = routes.filter((rt) => (rt.spec.parentRefs || []).some((ref) => {
          const a = attach(this, rt, ref);
          return a.gw === gw && a.listeners && a.listeners.includes(l);
        })).length;
        if (ok) lc.unshift(cond('Accepted', 'True', 'Accepted', 'Listener is accepted', gen, t));
        lc.push(cond('Programmed', ok && refsOk ? 'True' : 'False', ok && refsOk ? 'Programmed' : 'Invalid', ok && refsOk ? 'Listener is programmed' : 'Listener is invalid', gen, t));
        if (refsOk) lc.push(cond('ResolvedRefs', 'True', 'ResolvedRefs', 'All references are resolved', gen, t));
        lc.push(cond('Conflicted', 'False', 'NoConflicts', 'No conflicts', gen, t));
        const prev = ((gw.status || {}).listeners || []).find((x) => x.name === l.name);
        return { attachedRoutes: attached, conditions: keepTimes(lc, prev && prev.conditions), name: l.name, supportedKinds: l.protocol === 'HTTP' || l.protocol === 'HTTPS' ? [{ group: G, kind: 'HTTPRoute' }, { group: G, kind: 'GRPCRoute' }] : [] };
      });
      const conds = [cond('Accepted', 'True', 'Accepted', 'Gateway is accepted', gen, t), dp ? cond('Programmed', 'True', 'Programmed', 'Gateway is programmed', gen, t) : cond('Programmed', 'False', 'Pending', 'Waiting for the data plane to become ready', gen, t)];
      save(gw, { addresses: svc ? [{ type: 'IPAddress', value: svc.spec.clusterIP }] : [], conditions: keepTimes(conds, (gw.status || {}).conditions), listeners });
    }
    // Gateway с чужим или несуществующим классом — статус Unknown/Pending
    for (const gw of this.list('Gateway')) {
      if (classes.get(gw.spec.gatewayClassName)) continue;
      if (this.get('GatewayClass', '', gw.spec.gatewayClassName)) continue;
      const st = { conditions: keepTimes([cond('Accepted', 'Unknown', 'Pending', 'Waiting for controller', gw.metadata.generation || 1, '1970-01-01T00:00:00Z'), cond('Programmed', 'Unknown', 'Pending', 'Waiting for controller', gw.metadata.generation || 1, '1970-01-01T00:00:00Z')], (gw.status || {}).conditions) };
      save(gw, st);
    }
    // HTTPRoute: parents
    for (const rt of routes) {
      const parents = [];
      const gen = rt.metadata.generation || 1;
      const bp = backendProblem(this, rt);
      for (const ref of rt.spec.parentRefs || []) {
        const gwNs = ref.namespace || rt.metadata.namespace;
        const gw = this.get('Gateway', gwNs, ref.name);
        if (gw && !classes.get(gw.spec.gatewayClassName)) continue;
        const a = attach(this, rt, ref);
        const pr = { group: G, kind: 'Gateway', name: ref.name, namespace: gwNs };
        if (ref.sectionName) pr.sectionName = ref.sectionName;
        if (ref.port) pr.port = ref.port;
        const cs = [a.listeners ? cond('Accepted', 'True', 'Accepted', 'The route is accepted', gen, t) : cond('Accepted', 'False', a.reason, a.msg, gen, t),
          bp ? cond('ResolvedRefs', 'False', bp.reason, bp.msg, gen, t) : cond('ResolvedRefs', 'True', 'ResolvedRefs', 'All references are resolved', gen, t)];
        const prev = ((rt.status || {}).parents || []).find((x) => x.parentRef.name === ref.name && x.parentRef.namespace === gwNs);
        parents.push({ conditions: keepTimes(cs, prev && prev.conditions), controllerName: CTRL, parentRef: pr });
      }
      save(rt, { parents });
    }
    return ch;
  };

  /* -------------------------------- маршрутизация -------------------------------- */
  const PAGE = (code, text) => '<html>\r\n<head><title>' + code + ' ' + text + '</title></head>\r\n<body>\r\n<center><h1>' + code + ' ' + text + '</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n';
  function matchScore(m, path, headers, method) {
    const p = m.path || { type: 'PathPrefix', value: '/' };
    const pv = p.value === undefined ? '/' : p.value;
    let ok = false;
    if (p.type === 'Exact') ok = path === pv;
    else if (p.type === 'RegularExpression') ok = new RegExp('^(?:' + pv + ')$').test(path);
    else ok = pv === '/' || path === pv.replace(/\/$/, '') || path.startsWith(pv.replace(/\/$/, '') + '/');
    if (!ok) return null;
    for (const h of m.headers || []) {
      const v = Object.entries(headers).find(([k]) => k.toLowerCase() === h.name.toLowerCase());
      if (!v) return null;
      if (h.type === 'RegularExpression' ? !new RegExp(h.value).test(v[1]) : v[1] !== h.value) return null;
    }
    if (m.method && m.method !== (method || 'GET')) return null;
    for (const q of m.queryParams || []) if (!(headers.__query || {})[q.name] || headers.__query[q.name] !== q.value) return null;
    return [p.type === 'Exact' ? 2 : p.type === 'PathPrefix' ? 1 : 0, pv.length, m.method ? 1 : 0, (m.headers || []).length, (m.queryParams || []).length];
  }
  const better = (a, b) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
  };

  C.gatewayRoute = function (dpPod, port, rawPath, headers) {
    headers = headers || {};
    const gwName = (dpPod.metadata.labels || {})['gateway.networking.k8s.io/gateway-name'];
    const gw = gwName && this.get('Gateway', dpPod.metadata.namespace, gwName);
    if (!gw) return { status: 404, body: PAGE(404, 'Not Found'), server: 'nginx' };
    const [path, qs] = String(rawPath || '/').split('?');
    const query = {};
    for (const kv of (qs || '').split('&').filter(Boolean)) {
      const [k, v] = kv.split('=');
      query[decodeURIComponent(k)] = decodeURIComponent(v || '');
    }
    const host = String(headers.Host || headers.host || '').split(':')[0];
    const listeners = (gw.spec.listeners || []).filter((l) => l.port === port && hostMatch(l.hostname, host));
    let best = null;
    for (const rt of this.list('HTTPRoute')) {
      const okParents = ((rt.status || {}).parents || []).filter((p) => p.parentRef.name === gw.metadata.name && p.parentRef.namespace === gw.metadata.namespace && p.conditions.some((x) => x.type === 'Accepted' && x.status === 'True'));
      if (!okParents.length) continue;
      const atts = (rt.spec.parentRefs || []).map((ref) => attach(this, rt, ref)).filter((a) => a.gw === gw && a.listeners);
      if (!atts.some((a) => a.listeners.some((l) => listeners.includes(l)))) continue;
      if ((rt.spec.hostnames || []).length && !rt.spec.hostnames.some((h) => hostMatch(h, host))) continue;
      (rt.spec.rules || [{}]).forEach((rule, ri) => {
        for (const m of rule.matches && rule.matches.length ? rule.matches : [{}]) {
          const sc = matchScore(m, path, Object.assign({ __query: query }, headers), headers.__method);
          if (!sc) continue;
          if (!best || better(sc, best.sc) || (!better(best.sc, sc) && (rt.metadata._t || 0) < (best.rt.metadata._t || 0))) best = { sc, rt, rule, ri, m };
        }
      });
    }
    if (!best) return { status: 404, body: PAGE(404, 'Not Found'), server: 'nginx' };
    const { rt, rule, m } = best;
    let outPath = path;
    for (const f of rule.filters || []) {
      if (f.type === 'RequestRedirect') {
        const rr = f.requestRedirect || {};
        const code = rr.statusCode || 302;
        let p = path;
        if (rr.path && rr.path.type === 'ReplaceFullPath') p = rr.path.replaceFullPath;
        if (rr.path && rr.path.type === 'ReplacePrefixMatch') p = (rr.path.replacePrefixMatch || '/').replace(/\/$/, '') + path.slice(((m.path || {}).value || '/').replace(/\/$/, '').length) || '/';
        const scheme = rr.scheme || 'http';
        const rport = rr.port || (rr.scheme ? (scheme === 'https' ? 443 : 80) : port);
        const loc = scheme + '://' + (rr.hostname || host || gw.status && gw.status.addresses && gw.status.addresses[0] && gw.status.addresses[0].value) + ((scheme === 'https' && rport === 443) || (scheme === 'http' && rport === 80) ? '' : ':' + rport) + p;
        return { status: code, body: PAGE(code, code === 301 ? 'Moved Permanently' : 'Found'), server: 'nginx', headers: { Location: loc } };
      }
      if (f.type === 'URLRewrite') {
        const ur = f.urlRewrite || {};
        if (ur.path && ur.path.type === 'ReplaceFullPath') outPath = ur.path.replaceFullPath;
        if (ur.path && ur.path.type === 'ReplacePrefixMatch') outPath = ((ur.path.replacePrefixMatch || '/').replace(/\/$/, '') + path.slice(((m.path || {}).value || '/').replace(/\/$/, '').length)) || '/';
        if (ur.hostname) headers = Object.assign({}, headers, { Host: ur.hostname });
      }
      if (f.type === 'RequestHeaderModifier') {
        const hm = f.requestHeaderModifier || {};
        headers = Object.assign({}, headers);
        for (const h of hm.set || []) headers[h.name] = h.value;
        for (const h of hm.add || []) headers[h.name] = headers[h.name] ? headers[h.name] + ',' + h.value : h.value;
        for (const n of hm.remove || []) delete headers[n];
      }
    }
    const backs = (rule.backendRefs || []).filter((b) => (b.weight === undefined ? 1 : b.weight) > 0);
    if (!backs.length || backendProblem(this, rt)) return { status: 500, body: PAGE(500, 'Internal Server Error'), server: 'nginx' };
    const total = backs.reduce((s, b) => s + (b.weight === undefined ? 1 : b.weight), 0);
    let pick = this.rand() * total;
    let b = backs[0];
    for (const x of backs) {
      pick -= x.weight === undefined ? 1 : x.weight;
      if (pick < 0) {
        b = x;
        break;
      }
    }
    const svc = this.get('Service', b.namespace || rt.metadata.namespace, b.name);
    const r = this.viaService({ pod: dpPod }, svc, b.port, 'TCP', { pod: dpPod });
    if (!r.ok) return { status: r.noEndpoints ? 503 : 502, body: PAGE(r.noEndpoints ? 503 : 502, r.noEndpoints ? 'Service Temporarily Unavailable' : 'Bad Gateway'), server: 'nginx' };
    const resp = this.serve(r.pod, r.server, outPath, headers, dpPod.status.podIP);
    return Object.assign({}, resp, { server: 'nginx' });
  };

  K.gateway = { install, CRDS, CTRL, DP_IMAGE, NGF_VER };
})(typeof window !== 'undefined' ? window : globalThis);
