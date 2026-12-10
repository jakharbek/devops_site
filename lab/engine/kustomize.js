/* =====================================================================================
 * DV.k8s.kustomize — сборка kustomization.yaml (kubectl kustomize, kubectl apply -k).
 *
 *   K.kustomize.build(fs, dir) → [объекты]   (ошибка — K.kustomize.Error с текстом как у kustomize)
 *
 * Поддерживается то, что нужно на экзамене и в работе: resources (файлы и каталоги-базы, рекурсивно),
 * namespace, namePrefix, nameSuffix, labels (pairs, includeSelectors, includeTemplates), commonLabels,
 * commonAnnotations, images, replicas, configMapGenerator и secretGenerator (literals, files, envs,
 * behavior, хеш в имени и замена ссылок), generatorOptions, patches (стратегическое слияние и JSON 6902,
 * target по kind/name/namespace/labelSelector), patchesStrategicMerge, patchesJson6902.
 * Порядок вывода — как у kustomize (legacy): Namespace, …, ConfigMap, Secret, Service, Deployment, ….
 * fs — {read(path) → текст | null, isDir(path), list(dir)} с абсолютными путями.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const RU = (s, v) => (K.RU ? K.RU(s, v) : s); // перевод: lab/engine/i18n.js
  const U = K.util;

  class KError extends Error {}
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const norm = (p, cwd) => {
    const parts = [];
    for (const s of (p.startsWith('/') ? p : cwd + '/' + p).split('/')) {
      if (!s || s === '.') continue;
      if (s === '..') parts.pop();
      else parts.push(s);
    }
    return '/' + parts.join('/');
  };
  const NAMES = ['kustomization.yaml', 'kustomization.yml', 'Kustomization'];
  const ORDER = ['Namespace', 'ResourceQuota', 'StorageClass', 'CustomResourceDefinition', 'ServiceAccount', 'PodSecurityPolicy', 'Role', 'ClusterRole', 'RoleBinding', 'ClusterRoleBinding', 'ConfigMap', 'Secret', 'Endpoints', 'Service', 'LimitRange', 'PriorityClass', 'PersistentVolume', 'PersistentVolumeClaim', 'Deployment', 'StatefulSet', 'CronJob', 'PodDisruptionBudget'];
  const LAST = ['MutatingWebhookConfiguration', 'ValidatingWebhookConfiguration'];
  const rank = (k) => (ORDER.includes(k) ? ORDER.indexOf(k) : LAST.includes(k) ? 1000 + LAST.indexOf(k) : 500);
  const CLUSTER = new Set(['Namespace', 'Node', 'PersistentVolume', 'ClusterRole', 'ClusterRoleBinding', 'StorageClass', 'PriorityClass', 'IngressClass', 'RuntimeClass', 'CustomResourceDefinition', 'GatewayClass', 'CertificateSigningRequest']);
  const isCluster = (o) => CLUSTER.has(o.kind) || (K.byKind && K.byKind.get(o.kind) && !K.byKind.get(o.kind).namespaced);

  /** Хеш содержимого генератора: 10 символов, как у kustomize (алфавит без гласных и похожих). */
  function hashOf(obj) {
    const ALPHA = 'bcdfghkmt2456789';
    let h1 = U.hashStr(JSON.stringify(U.sortKeys({ kind: obj.kind, name: obj.metadata.name, data: obj.data || {}, type: obj.type })));
    let h2 = U.hashStr('k' + h1);
    let s = '';
    for (let i = 0; i < 10; i++) {
      const src = i < 5 ? h1 : h2;
      s += ALPHA[(src >>> (i % 5) * 4) & 15];
    }
    return s;
  }
  const b64 = (s) => (typeof Buffer !== 'undefined' ? Buffer.from(s, 'utf8').toString('base64') : root.btoa(unescape(encodeURIComponent(s))));

  function selectorMatch(labels, sel) {
    if (!sel) return true;
    const req = U.parseSelectorString(sel);
    return req ? U.matchSelector(labels || {}, req) : false;
  }
  function targetMatch(o, t) {
    if (!t) return true;
    if (t.kind && t.kind !== o.kind) return false;
    if (t.name && !new RegExp('^(' + t.name + ')$').test(o.metadata.name)) return false;
    if (t.namespace && t.namespace !== o.metadata.namespace) return false;
    if (t.group !== undefined && t.group !== String(o.apiVersion).split('/').slice(0, -1).join('/')) return false;
    if (t.version && t.version !== String(o.apiVersion).split('/').pop()) return false;
    if (t.labelSelector && !selectorMatch(o.metadata.labels, t.labelSelector)) return false;
    if (t.annotationSelector && !selectorMatch(o.metadata.annotations, t.annotationSelector)) return false;
    return true;
  }
  function jsonPatch(doc, ops, where) {
    for (const op of ops) {
      const parts = String(op.path || '').split('/').slice(1).map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~'));
      let cur = doc;
      for (let i = 0; i < parts.length - 1; i++) {
        const k = Array.isArray(cur) ? Number(parts[i]) : parts[i];
        if (cur[k] === undefined) {
          if (op.op === 'add') cur[k] = {};
          else throw new KError('error: ' + where + ': unable to find path ' + op.path);
        }
        cur = cur[k];
      }
      const last = parts[parts.length - 1];
      const key = Array.isArray(cur) ? (last === '-' ? cur.length : Number(last)) : last;
      if (op.op === 'add') {
        if (Array.isArray(cur)) cur.splice(key, 0, clone(op.value));
        else cur[key] = clone(op.value);
      } else if (op.op === 'replace') {
        if (cur[key] === undefined) throw new KError('error: ' + where + ': replace operation does not apply: doc is missing path: ' + op.path);
        cur[key] = clone(op.value);
      } else if (op.op === 'remove') {
        if (cur[key] === undefined) throw new KError('error: ' + where + ': remove operation does not apply: doc is missing path: ' + op.path);
        if (Array.isArray(cur)) cur.splice(key, 1);
        else delete cur[key];
      } else if (op.op === 'test') {
        if (JSON.stringify(cur[key]) !== JSON.stringify(op.value)) throw new KError('error: ' + where + ': testing value ' + op.path + ' failed');
      } else throw new KError('error: ' + where + ': unexpected op: ' + op.op);
    }
    return doc;
  }

  /** Подходящие места ссылок на ConfigMap/Secret в шаблоне пода. */
  function podSpecOf(o) {
    if (o.kind === 'Pod') return o.spec;
    if (o.kind === 'CronJob') return ((((o.spec || {}).jobTemplate || {}).spec || {}).template || {}).spec;
    return ((o.spec || {}).template || {}).spec;
  }
  function renameRefs(o, kind, from, to) {
    const ps = podSpecOf(o);
    if (!ps) return;
    for (const v of ps.volumes || []) {
      if (kind === 'ConfigMap' && v.configMap && v.configMap.name === from) v.configMap.name = to;
      if (kind === 'Secret' && v.secret && v.secret.secretName === from) v.secret.secretName = to;
      for (const s of (v.projected && v.projected.sources) || []) {
        if (kind === 'ConfigMap' && s.configMap && s.configMap.name === from) s.configMap.name = to;
        if (kind === 'Secret' && s.secret && s.secret.name === from) s.secret.name = to;
      }
    }
    for (const ctr of (ps.containers || []).concat(ps.initContainers || [])) {
      for (const ef of ctr.envFrom || []) {
        if (kind === 'ConfigMap' && ef.configMapRef && ef.configMapRef.name === from) ef.configMapRef.name = to;
        if (kind === 'Secret' && ef.secretRef && ef.secretRef.name === from) ef.secretRef.name = to;
      }
      for (const e of ctr.env || []) {
        const vf = e.valueFrom || {};
        if (kind === 'ConfigMap' && vf.configMapKeyRef && vf.configMapKeyRef.name === from) vf.configMapKeyRef.name = to;
        if (kind === 'Secret' && vf.secretKeyRef && vf.secretKeyRef.name === from) vf.secretKeyRef.name = to;
      }
    }
    if (kind === 'Secret') for (const s of ps.imagePullSecrets || []) if (s.name === from) s.name = to;
  }

  function build(fs, dir, seen) {
    seen = seen || [];
    dir = dir.replace(/\/+$/, '') || '/';
    if (seen.includes(dir)) throw new KError('error: cycle detected: ' + seen.concat(dir).join(' -> '));
    if (!fs.isDir(dir)) {
      if (fs.read(dir) !== null && NAMES.includes(dir.split('/').pop())) dir = dir.slice(0, dir.lastIndexOf('/')) || '/';
      else throw new KError('error: must build at directory: not a valid directory: evalsymlink failure on \'' + dir + '\' : lstat ' + dir + ': no such file or directory');
    }
    const kfile = NAMES.map((n) => dir + '/' + n).find((p) => fs.read(p) !== null);
    if (!kfile) throw new KError('error: unable to find one of \'kustomization.yaml\', \'kustomization.yml\' or \'Kustomization\' in directory \'' + dir + '\'');
    let kz;
    try {
      kz = DV.yaml.parse(fs.read(kfile)) || {};
    } catch (e) {
      throw new KError('error: invalid Kustomization: ' + e.message);
    }
    if (typeof kz !== 'object' || Array.isArray(kz)) throw new KError('error: invalid Kustomization: not a map');
    const KNOWN = ['apiVersion', 'kind', 'metadata', 'resources', 'bases', 'components', 'namespace', 'namePrefix', 'nameSuffix', 'labels', 'commonLabels', 'commonAnnotations', 'images', 'replicas', 'configMapGenerator', 'secretGenerator', 'generatorOptions', 'patches', 'patchesStrategicMerge', 'patchesJson6902', 'buildMetadata', 'sortOptions', 'helmCharts', 'crds', 'openapi', 'transformers', 'generators', 'vars', 'replacements'];
    for (const k of Object.keys(kz)) if (!KNOWN.includes(k)) throw new KError('error: invalid Kustomization: json: unknown field "' + k + '"');
    const rel = (p) => norm(p, dir);
    const readText = (p, what) => {
      const t = fs.read(rel(p));
      if (t === null || t === undefined) throw new KError('error: accumulating resources: accumulation err=\'accumulating resources from \'' + p + '\': open ' + rel(p) + ': no such file or directory\'');
      return t;
    };
    let objs = [];
    for (const r of (kz.resources || []).concat(kz.bases || [])) {
      if (/^(https?:\/\/|github\.com|git@)/.test(r)) throw new KError(RU('error: accumulating resources: в эмуляторе нет доступа к удалённым базам (') + r + RU(') — скачайте манифест в каталог'));
      const p = rel(r);
      if (fs.isDir(p)) objs = objs.concat(build(fs, p, seen.concat(dir)));
      else {
        const t = readText(r);
        let docs;
        try {
          docs = DV.yaml.parseAll(t);
        } catch (e) {
          throw new KError('error: accumulating resources: ' + r + ': ' + e.message);
        }
        for (const d of docs) {
          if (!d) continue;
          if (d.kind === 'List' && Array.isArray(d.items)) objs.push(...d.items);
          else objs.push(d);
        }
      }
    }
    for (const o of objs) {
      if (!o.metadata) o.metadata = {};
      if (!o.kind || !o.apiVersion) throw new KError('error: accumulating resources: missing Resource metadata: ' + (o.kind ? 'apiVersion' : 'kind') + ' not set');
    }
    // генераторы
    const gopt = kz.generatorOptions || {};
    const gens = [];
    const gen = (spec, kind) => {
      const o = { apiVersion: 'v1', kind, metadata: { name: spec.name } };
      if (spec.namespace) o.metadata.namespace = spec.namespace;
      const data = {};
      for (const l of spec.literals || []) {
        const i = String(l).indexOf('=');
        if (i < 0) throw new KError('error: invalid literal "' + l + '": expected key=value');
        data[l.slice(0, i)] = l.slice(i + 1).replace(/^(["'])(.*)\1$/, '$2');
      }
      for (const f of spec.files || []) {
        const i = String(f).indexOf('=');
        const key = i >= 0 ? f.slice(0, i) : f.split('/').pop();
        data[key] = readText(i >= 0 ? f.slice(i + 1) : f);
      }
      for (const e of (spec.envs || []).concat(spec.env ? [spec.env] : [])) {
        for (const line of readText(e).split('\n')) {
          const l = line.trim();
          if (!l || l.startsWith('#')) continue;
          const i = l.indexOf('=');
          if (i < 0) throw new KError('error: invalid env line "' + l + '"');
          data[l.slice(0, i)] = l.slice(i + 1);
        }
      }
      const labels = Object.assign({}, gopt.labels, (spec.options || {}).labels);
      const ann = Object.assign({}, gopt.annotations, (spec.options || {}).annotations);
      if (Object.keys(labels).length) o.metadata.labels = labels;
      if (Object.keys(ann).length) o.metadata.annotations = ann;
      if (kind === 'Secret') {
        o.type = spec.type || 'Opaque';
        o.data = {};
        for (const [k, v] of Object.entries(data)) o.data[k] = b64(v);
      } else o.data = data;
      const noHash = (spec.options && spec.options.disableNameSuffixHash !== undefined) ? spec.options.disableNameSuffixHash : !!gopt.disableNameSuffixHash;
      const behavior = spec.behavior || 'create';
      if (behavior !== 'create') {
        const base = objs.find((x) => x.kind === kind && (x.metadata._kzOrig || x.metadata.name) === spec.name);
        if (!base) throw new KError('error: merging from generator ' + spec.name + ': id resid.ResId{Gvk:resid.Gvk{Group:"", Version:"v1", Kind:"' + kind + '"}, Name:"' + spec.name + '"} does not exist; cannot merge or replace');
        if (behavior === 'merge') base.data = Object.assign({}, base.data, o.data);
        else base.data = o.data;
        return;
      }
      o.metadata._kzHash = !noHash;
      gens.push(o);
    };
    for (const g of kz.configMapGenerator || []) gen(g, 'ConfigMap');
    for (const g of kz.secretGenerator || []) gen(g, 'Secret');
    objs = objs.concat(gens);

    // патчи
    const patches = [];
    for (const p of kz.patches || []) {
      const text = p.path ? readText(p.path) : p.patch;
      if (!text) throw new KError('error: patch must specify path or patch');
      let docs;
      try {
        docs = DV.yaml.parseAll(text);
      } catch (e) {
        throw new KError('error: unable to parse patch: ' + e.message);
      }
      for (const d of docs) patches.push({ body: d, target: p.target, name: p.path || 'inline patch' });
    }
    for (const p of kz.patchesStrategicMerge || []) {
      const text = /\n|:/.test(p) && !fs.read(rel(p)) ? p : readText(p);
      for (const d of DV.yaml.parseAll(text)) patches.push({ body: d, name: p });
    }
    for (const p of kz.patchesJson6902 || []) patches.push({ body: p.path ? DV.yaml.parse(readText(p.path)) : DV.yaml.parse(p.patch), target: p.target, name: p.path || 'patch' });
    for (const p of patches) {
      if (Array.isArray(p.body)) {
        if (!p.target) throw new KError('error: patch ' + p.name + ': JSON 6902 patch requires target');
        const hit = objs.filter((o) => targetMatch(o, p.target));
        if (!hit.length && p.target.name) throw new KError('error: no matches for target ' + JSON.stringify(p.target));
        for (const o of hit) jsonPatch(o, p.body, p.name);
        continue;
      }
      const body = p.body || {};
      const hit = p.target ? objs.filter((o) => targetMatch(o, p.target)) : objs.filter((o) => o.kind === body.kind && o.metadata.name === (body.metadata || {}).name && (!(body.metadata || {}).namespace || body.metadata.namespace === o.metadata.namespace));
      if (!hit.length) throw new KError('error: no resource matches strategic merge patch "' + (body.kind || '') + '.' + (String(body.apiVersion || '').split('/').pop() || 'v1') + '.' + ((body.apiVersion || '').includes('/') ? body.apiVersion.split('/')[0] : '[noGrp]') + '/' + ((body.metadata || {}).name || '') + '.[noNs]": no matches for Id ' + (body.kind || '') + '.' + String(body.apiVersion || 'v1').split('/').pop() + '.[noGrp]/' + ((body.metadata || {}).name || '') + '.[noNs]; failed to find unique target for patch');
      for (const o of hit) {
        const patch = clone(body);
        if (p.target) {
          delete patch.apiVersion;
          delete patch.kind;
          if (patch.metadata) delete patch.metadata.name;
        }
        const merged = K.smp(o, patch);
        for (const k of Object.keys(o)) delete o[k];
        Object.assign(o, merged);
      }
    }

    // images, replicas
    for (const im of kz.images || []) {
      const touch = (ctr) => {
        const [nm, tag] = (() => {
          const s = ctr.image || '';
          const at = s.indexOf('@');
          const base = at >= 0 ? s.slice(0, at) : s;
          const i = base.lastIndexOf(':');
          return i > base.lastIndexOf('/') ? [base.slice(0, i), base.slice(i + 1)] : [base, null];
        })();
        if (nm !== im.name) return;
        let next = im.newName || nm;
        if (im.digest) next += '@' + im.digest;
        else if (im.newTag) next += ':' + im.newTag;
        else if (tag) next += ':' + tag;
        ctr.image = next;
      };
      for (const o of objs) {
        const ps = podSpecOf(o);
        if (ps) for (const ctr of (ps.containers || []).concat(ps.initContainers || [])) touch(ctr);
      }
    }
    for (const r of kz.replicas || []) {
      for (const o of objs) if (o.metadata.name === r.name && ['Deployment', 'StatefulSet', 'ReplicaSet'].includes(o.kind)) o.spec = Object.assign(o.spec || {}, { replicas: r.count });
    }

    // метки и аннотации
    const labelSets = [];
    if (kz.commonLabels) labelSets.push({ pairs: kz.commonLabels, includeSelectors: true, includeTemplates: true });
    for (const l of kz.labels || []) labelSets.push(l);
    for (const ls of labelSets) {
      for (const o of objs) {
        o.metadata.labels = Object.assign({}, o.metadata.labels, ls.pairs);
        const tpl = ls.includeSelectors || ls.includeTemplates;
        if (tpl) {
          const ps = o.kind === 'CronJob' ? ((o.spec || {}).jobTemplate || {}).spec : o.spec;
          if (ps && ps.template) ps.template.metadata = Object.assign(ps.template.metadata || {}, { labels: Object.assign({}, (ps.template.metadata || {}).labels, ls.pairs) });
        }
        if (ls.includeSelectors) {
          if (o.kind === 'Service' && o.spec) o.spec.selector = Object.assign({}, o.spec.selector, ls.pairs);
          else if (o.spec && o.spec.selector && ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job'].includes(o.kind)) o.spec.selector.matchLabels = Object.assign({}, o.spec.selector.matchLabels, ls.pairs);
          else if (o.kind === 'PodDisruptionBudget' && o.spec && o.spec.selector) o.spec.selector.matchLabels = Object.assign({}, o.spec.selector.matchLabels, ls.pairs);
          else if (o.kind === 'NetworkPolicy' && o.spec && o.spec.podSelector) o.spec.podSelector.matchLabels = Object.assign({}, o.spec.podSelector.matchLabels, ls.pairs);
        }
      }
    }
    if (kz.commonAnnotations) {
      for (const o of objs) {
        o.metadata.annotations = Object.assign({}, o.metadata.annotations, kz.commonAnnotations);
        const ps = o.spec;
        if (ps && ps.template) ps.template.metadata = Object.assign(ps.template.metadata || {}, { annotations: Object.assign({}, (ps.template.metadata || {}).annotations, kz.commonAnnotations) });
      }
    }

    // имена: префикс/суффикс, хеш генераторов, ссылки
    const renames = [];
    for (const o of objs) {
      const orig = o.metadata._kzOrig || o.metadata.name;
      let name = o.metadata.name;
      if ((kz.namePrefix || kz.nameSuffix) && !['Namespace', 'CustomResourceDefinition'].includes(o.kind)) name = (kz.namePrefix || '') + name + (kz.nameSuffix || '');
      if (name !== o.metadata.name) renames.push({ kind: o.kind, from: o.metadata.name, to: name });
      o.metadata._kzOrig = orig;
      o.metadata.name = name;
    }
    if (kz.namespace) {
      for (const o of objs) {
        if (o.kind === 'Namespace') continue;
        if (!isCluster(o)) o.metadata.namespace = kz.namespace;
        if ((o.kind === 'RoleBinding' || o.kind === 'ClusterRoleBinding') && o.subjects) for (const s of o.subjects) if (s.kind === 'ServiceAccount' && (!s.namespace || s.namespace === 'default')) s.namespace = kz.namespace;
      }
    }
    for (const o of objs) {
      if (o.metadata._kzHash && !seen.length) {
        const name = o.metadata.name + '-' + hashOf(o);
        renames.push({ kind: o.kind, from: o.metadata.name, to: name });
        o.metadata.name = name;
      }
    }
    for (const rn of renames) {
      for (const o of objs) {
        if (rn.kind === 'ConfigMap' || rn.kind === 'Secret') renameRefs(o, rn.kind, rn.from, rn.to);
        if (rn.kind === 'ServiceAccount') {
          const ps = podSpecOf(o);
          if (ps && ps.serviceAccountName === rn.from) ps.serviceAccountName = rn.to;
          for (const s of o.subjects || []) if (s.kind === 'ServiceAccount' && s.name === rn.from) s.name = rn.to;
        }
        if ((rn.kind === 'Role' || rn.kind === 'ClusterRole') && o.roleRef && o.roleRef.kind === rn.kind && o.roleRef.name === rn.from) o.roleRef.name = rn.to;
        if (rn.kind === 'PersistentVolumeClaim') {
          const ps = podSpecOf(o);
          for (const v of (ps && ps.volumes) || []) if (v.persistentVolumeClaim && v.persistentVolumeClaim.claimName === rn.from) v.persistentVolumeClaim.claimName = rn.to;
        }
        if (rn.kind === 'Service' && o.kind === 'Ingress') {
          const fix = (b) => b && b.service && b.service.name === rn.from && (b.service.name = rn.to);
          fix((o.spec || {}).defaultBackend);
          for (const rule of (o.spec || {}).rules || []) for (const p of (rule.http || {}).paths || []) fix(p.backend);
        }
      }
    }
    // уникальность
    const ids = new Set();
    for (const o of objs) {
      const id = o.kind + '|' + (o.metadata.namespace || '') + '|' + o.metadata.name;
      if (ids.has(id)) throw new KError('error: accumulating resources: may not add resource with an already registered id: ' + o.kind + '.' + String(o.apiVersion).split('/').pop() + '.' + (String(o.apiVersion).includes('/') ? o.apiVersion.split('/')[0] : '[noGrp]') + '/' + o.metadata.name + '.' + (o.metadata.namespace || '[noNs]'));
      ids.add(id);
    }
    if (seen.length) return objs; // база: служебные поля нужны верхнему уровню
    const res = objs.map((o, i) => ({ o, i })).sort((a, b) => rank(a.o.kind) - rank(b.o.kind) || (rank(a.o.kind) === 500 ? a.o.kind.localeCompare(b.o.kind) : 0) || a.i - b.i).map((x) => x.o);
    for (const o of res) {
      delete o.metadata._kzOrig;
      delete o.metadata._kzHash;
    }
    return res;
  }

  /** Текст для kubectl kustomize: документы через ---, ключи по алфавиту. */
  function render(objs) {
    return objs.map((o) => DV.yaml.stringify(U.sortKeys(o))).join('---\n');
  }

  K.kustomize = { build: (fs, dir) => build(fs, dir), render, Error: KError, hashOf };
})(typeof window !== 'undefined' ? window : globalThis);
