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
  const VALUE = new Set(('clusterip output-directory namespaces types namespace output selector filename container image replicas port target-port type name labels env restart ' +
    'from-literal from-file from-env-file from schedule verb resource resource-name role clusterrole user group serviceaccount hard value ' +
    'description tcp node-port cert key docker-server docker-username docker-password docker-email rule class default-backend min-available ' +
    'max-unavailable tail since timeout grace-period cascade to-revision revision min max cpu-percent cpu memory as as-group sort-by ' +
    'field-selector label-columns for kubeconfig context dry-run patch request-timeout protocol external-ip cluster-ip limits requests ' +
    'containers subresource duration overrides image-pull-policy preemption-policy cluster raw validate field-manager template ' +
    'section option prependarg appendarg policy allowlist-entry kuberc external-name copy-to set-image profile target address api-prefix accept-hosts reject-paths pod-running-timeout since-time limit-bytes max-log-requests chunk-size output-version show-kind zone api-group verbs kustomize ' +
    'server certificate-authority client-certificate client-key token username password tls-server-name proxy-url').split(' '));
  const BOOL = new Set(('create-annotation all-namespaces show-labels watch stdin tty rm force all overwrite record ignore-daemonsets delete-emptydir-data ' +
    'no-headers recursive previous command expose quiet help global-default local list follow current wait server-side prune ' +
    'save-config minify raw-output timestamps prefix flatten allow-missing-template-keys disable-eviction ignore-not-found ' +
    'include-uninitialized privileged keep-annotations client short insecure-skip-tls-verify watch-only no-preemption show-managed-fields ' +
    'export dry-run-bool attach use-openapi-print-columns namespaced enable-helm load-restrictor embed-certs set-raw-bytes remove-extra-permissions remove-extra-subjects name-only share-processes same-node keep-labels').split(' '));
  const REPEAT = new Set(['option', 'prependarg', 'appendarg', 'allowlist-entry', 'filename', 'from-literal', 'from-file', 'env', 'tcp', 'rule', 'verb', 'resource', 'resource-name', 'user', 'group', 'serviceaccount', 'label-columns', 'labels-arr']);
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
    if (cmd === 'proxy') short.p = 'port';
    if (cmd === 'exec' || cmd === 'attach' || cmd === 'run' || cmd === 'debug') short.c = 'container';
    if (cmd === 'set') short.c = 'containers';
    if (cmd === 'set') short.e = 'env';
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
        if (k === 'command' && cmd === 'kuberc') {
          if (eq > 0) set(k, a.slice(eq + 1));
          else set(k, argv[++i]);
          continue;
        }
        if (k === 'prefix' && cmd === 'set') {
          set(k, eq > 0 ? a.slice(eq + 1) : argv[++i]);
          continue;
        }
        if (k === 'containers' && cmd === 'top') {
          set(k, eq > 0 ? a.slice(eq + 1) !== 'false' : true);
          continue;
        }
        if (k === 'raw' && cmd === 'config') {
          set(k, eq > 0 ? a.slice(eq + 1) !== 'false' : true);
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
   * kubeconfig: файлы $KUBECONFIG (через «:») или --kubeconfig, слияние, текущий контекст,
   * учётные данные → пользователь кластера. Запись — как у kubectl: ключи по алфавиту,
   * пустые списки — null; новые записи — в первый файл, изменения — в файл, где запись есть.
   * ================================================================================= */
  const KC_DEFAULT = '/root/.kube/config';
  const KC_LISTS = { clusters: 'cluster', contexts: 'context', users: 'user' };
  const ADMIN_CERT = 'LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0tCk1JSURLVENDQWhHZ0F3SUJBZ0lJ';
  const LAB_SERVERS = /^https:\/\/(172\.30\.1\.2|controlplane|kubernetes|kubernetes\.default(\.svc)?|10\.96\.0\.1)(:6443|:443)?\/?$/;
  function kcEmpty() {
    return { apiVersion: 'v1', clusters: null, contexts: null, 'current-context': '', kind: 'Config', users: null };
  }
  function kcParse(text) {
    let o = null;
    try {
      o = DV.yaml.parse(text || '');
    } catch (e) {
      o = null;
    }
    if (!o || typeof o !== 'object' || Array.isArray(o)) o = kcEmpty();
    for (const k of Object.keys(KC_LISTS)) if (!Array.isArray(o[k])) o[k] = o[k] ? [] : null;
    return o;
  }
  function kcFiles(fs, env, flag, cwd) {
    const list = flag ? [flag] : ((env && env.KUBECONFIG) || KC_DEFAULT).split(':').filter(Boolean);
    return list.map((p) => {
      const path = K.norm(p, cwd || '/root');
      const text = fs ? fs.read(path) : null;
      return { name: p, path, text, obj: text !== null ? kcParse(text) : null };
    });
  }
  /** Слитый взгляд на файлы: первое вхождение имени побеждает (как в kubectl). */
  function kcMerge(files) {
    const m = kcEmpty();
    m.preferences = undefined;
    for (const f of files) {
      if (!f.obj) continue;
      if (!m['current-context'] && f.obj['current-context']) m['current-context'] = f.obj['current-context'];
      if (f.obj.preferences && !m.preferences) m.preferences = f.obj.preferences;
      for (const k of Object.keys(KC_LISTS)) {
        for (const it of f.obj[k] || []) {
          if (!it || !it.name) continue;
          if (!m[k]) m[k] = [];
          if (!m[k].some((x) => x.name === it.name)) m[k].push(clone(it));
        }
      }
    }
    return m;
  }
  function kcText(o) {
    const w = clone(o);
    for (const k of Object.keys(KC_LISTS)) if (Array.isArray(w[k]) && !w[k].length) w[k] = null;
    if (w['current-context'] === undefined) w['current-context'] = '';
    return DV.yaml.stringify(w);
  }
  const kcFind = (o, list, name) => ((o && o[list]) || []).find((x) => x.name === name);
  /** Сертификат клиента → {cn, o[]} по метке эмулятора «CN=…» (и «O=…»). */
  function certSubject(pem) {
    const cn = /CN=([^,)\n/]+)/.exec(pem || '');
    if (!cn) return null;
    const orgs = [];
    const re = /\bO=([^,)\n/]+)/g;
    let m;
    while ((m = re.exec(pem))) orgs.push(m[1].trim());
    return { cn: cn[1].trim(), o: orgs };
  }
  /**
   * Контекст и учётные данные: {name, ns, server, user (null — администратор), authErr, ctxErr}.
   * over: --context, --cluster, --user, --server из командной строки.
   */
  function kcResolve(c, merged, fs, over, cwd) {
    const name = over.context || merged['current-context'] || '';
    const r = { name, ns: '', server: '', user: null, authErr: null, ctxErr: null, userName: '' };
    const cx = name ? kcFind(merged, 'contexts', name) : null;
    if (over.context && !cx) {
      r.ctxErr = 'Error in configuration: context was not found for specified context: ' + over.context;
      return r;
    }
    const ctxv = (cx && cx.context) || {};
    r.ns = ctxv.namespace || '';
    const clName = over.cluster || ctxv.cluster;
    const cl = clName ? kcFind(merged, 'clusters', clName) : null;
    r.server = over.server || (cl && cl.cluster && cl.cluster.server) || '';
    if (over.cluster && !cl) r.ctxErr = 'error: no server found for cluster "' + over.cluster + '"';
    const uName = over.user || ctxv.user;
    r.userName = uName || '';
    const ue = uName ? kcFind(merged, 'users', uName) : null;
    if (over.user && !ue) {
      r.ctxErr = 'error: auth info "' + over.user + '" does not exist';
      return r;
    }
    const u = over.token ? { token: over.token } : (ue && ue.user) || {};
    const read = (p) => (fs ? fs.read(K.norm(p, cwd || '/root')) : null);
    if (String(u['client-certificate-data'] || '').startsWith(ADMIN_CERT)) return r;
    if (u.token) {
      const parts = String(u.token).split('.');
      let sub = '';
      try {
        sub = JSON.parse(U.b64dec(parts[1] || '')).sub || '';
      } catch (e) {
        sub = '';
      }
      const m = /^system:serviceaccount:([^:]+):(.+)$/.exec(sub);
      if (m && c.get('ServiceAccount', m[1], m[2])) r.user = K.Cluster.user(sub);
      else r.authErr = 'error: You must be logged in to the server (Unauthorized)';
      return r;
    }
    let pem = null;
    if (u['client-certificate-data']) {
      try {
        pem = U.b64dec(u['client-certificate-data']);
      } catch (e) {
        pem = null;
      }
    } else if (u['client-certificate']) {
      pem = read(u['client-certificate']);
      if (pem === null) {
        r.authErr = 'error: unable to read client-cert ' + u['client-certificate'] + ' for ' + uName + ' due to open ' + u['client-certificate'] + ': no such file or directory';
        return r;
      }
    }
    if (pem !== null) {
      const s = certSubject(pem);
      const issued = s && /MIIDJzCCAg\+gAwIBAgIIX/.test(pem); // подписан CA кластера (метка сертификатов эмулятора)
      if (!s || !issued) r.authErr = 'error: You must be logged in to the server (Unauthorized)';
      else if (s.cn !== 'kubernetes-admin') r.user = K.Cluster.user(s.cn, s.o);
      return r;
    }
    if (u.username) {
      r.authErr = 'error: You must be logged in to the server (Unauthorized)';
      return r;
    }
    r.authErr = 'error: You must be logged in to the server (the server has asked for the client to provide credentials)';
    return r;
  }

  /* Тексты настоящего kubectl v1.37.4 (сняты с бинарника): kubectl completion <оболочка> и kubectl options. */
  const KTEXT = {"bash":"\n# Copyright 2016 The Kubernetes Authors.\n#\n# Licensed under the Apache License, Version 2.0 (the \"License\");\n# you may not use this file except in compliance with the License.\n# You may obtain a copy of the License at\n#\n#     http://www.apache.org/licenses/LICENSE-2.0\n#\n# Unless required by applicable law or agreed to in writing, software\n# distributed under the License is distributed on an \"AS IS\" BASIS,\n# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.\n# See the License for the specific language governing permissions and\n# limitations under the License.\n# bash completion V2 for kubectl                              -*- shell-script -*-\n\n__kubectl_debug()\n{\n    if [[ -n ${BASH_COMP_DEBUG_FILE-} ]]; then\n        echo \"$*\" >> \"${BASH_COMP_DEBUG_FILE}\"\n    fi\n}\n\n# Macs have bash3 for which the bash-completion package doesn't include\n# _init_completion. This is a minimal version of that function.\n__kubectl_init_completion()\n{\n    COMPREPLY=()\n    _get_comp_words_by_ref \"$@\" cur prev words cword\n}\n\n# This function calls the kubectl program to obtain the completion\n# results and the directive.  It fills the 'out' and 'directive' vars.\n__kubectl_get_completion_results() {\n    local requestComp lastParam lastChar args\n\n    # Prepare the command to request completions for the program.\n    # Calling ${words[0]} instead of directly kubectl allows handling aliases\n    args=(\"${words[@]:1}\")\n    requestComp=\"${words[0]} __complete ${args[*]}\"\n\n    lastParam=${words[$((${#words[@]}-1))]}\n    lastChar=${lastParam:$((${#lastParam}-1)):1}\n    __kubectl_debug \"lastParam ${lastParam}, lastChar ${lastChar}\"\n\n    if [[ -z ${cur} && ${lastChar} != = ]]; then\n        # If the last parameter is complete (there is a space following it)\n        # We add an extra empty parameter so we can indicate this to the go method.\n        __kubectl_debug \"Adding extra empty parameter\"\n        requestComp=\"${requestComp} ''\"\n    fi\n\n    # When completing a flag with an = (e.g., kubectl -n=<TAB>)\n    # bash focuses on the part after the =, so we need to remove\n    # the flag part from $cur\n    if [[ ${cur} == -*=* ]]; then\n        cur=\"${cur#*=}\"\n    fi\n\n    __kubectl_debug \"Calling ${requestComp}\"\n    # Use eval to handle any environment variables and such\n    out=$(eval \"${requestComp}\" 2>/dev/null)\n\n    # Extract the directive integer at the very end of the output following a colon (:)\n    directive=${out##*:}\n    # Remove the directive\n    out=${out%:*}\n    if [[ ${directive} == \"${out}\" ]]; then\n        # There is not directive specified\n        directive=0\n    fi\n    __kubectl_debug \"The completion directive is: ${directive}\"\n    __kubectl_debug \"The completions are: ${out}\"\n}\n\n__kubectl_process_completion_results() {\n    local shellCompDirectiveError=1\n    local shellCompDirectiveNoSpace=2\n    local shellCompDirectiveNoFileComp=4\n    local shellCompDirectiveFilterFileExt=8\n    local shellCompDirectiveFilterDirs=16\n    local shellCompDirectiveKeepOrder=32\n\n    if (((directive & shellCompDirectiveError) != 0)); then\n        # Error code.  No completion.\n        __kubectl_debug \"Received error from custom completion go code\"\n        return\n    else\n        if (((directive & shellCompDirectiveNoSpace) != 0)); then\n            if [[ $(type -t compopt) == builtin ]]; then\n                __kubectl_debug \"Activating no space\"\n                compopt -o nospace\n            else\n                __kubectl_debug \"No space directive not supported in this version of bash\"\n            fi\n        fi\n        if (((directive & shellCompDirectiveKeepOrder) != 0)); then\n            if [[ $(type -t compopt) == builtin ]]; then\n                # no sort isn't supported for bash less than < 4.4\n                if [[ ${BASH_VERSINFO[0]} -lt 4 || ( ${BASH_VERSINFO[0]} -eq 4 && ${BASH_VERSINFO[1]} -lt 4 ) ]]; then\n                    __kubectl_debug \"No sort directive not supported in this version of bash\"\n                else\n                    __kubectl_debug \"Activating keep order\"\n                    compopt -o nosort\n                fi\n            else\n                __kubectl_debug \"No sort directive not supported in this version of bash\"\n            fi\n        fi\n        if (((directive & shellCompDirectiveNoFileComp) != 0)); then\n            if [[ $(type -t compopt) == builtin ]]; then\n                __kubectl_debug \"Activating no file completion\"\n                compopt +o default\n            else\n                __kubectl_debug \"No file completion directive not supported in this version of bash\"\n            fi\n        fi\n    fi\n\n    # Separate activeHelp from normal completions\n    local completions=()\n    local activeHelp=()\n    __kubectl_extract_activeHelp\n\n    if (((directive & shellCompDirectiveFilterFileExt) != 0)); then\n        # File extension filtering\n        local fullFilter=\"\" filter filteringCmd\n\n        # Do not use quotes around the $completions variable or else newline\n        # characters will be kept.\n        for filter in ${completions[*]}; do\n            fullFilter+=\"$filter|\"\n        done\n\n        filteringCmd=\"_filedir $fullFilter\"\n        __kubectl_debug \"File filtering command: $filteringCmd\"\n        $filteringCmd\n    elif (((directive & shellCompDirectiveFilterDirs) != 0)); then\n        # File completion for directories only\n\n        local subdir\n        subdir=${completions[0]}\n        if [[ -n $subdir ]]; then\n            __kubectl_debug \"Listing directories in $subdir\"\n            pushd \"$subdir\" >/dev/null 2>&1 && _filedir -d && popd >/dev/null 2>&1 || return\n        else\n            __kubectl_debug \"Listing directories in .\"\n            _filedir -d\n        fi\n    else\n        __kubectl_handle_completion_types\n    fi\n\n    __kubectl_handle_special_char \"$cur\" :\n    __kubectl_handle_special_char \"$cur\" =\n\n    # Print the activeHelp statements before we finish\n    __kubectl_handle_activeHelp\n}\n\n__kubectl_handle_activeHelp() {\n    # Print the activeHelp statements\n    if ((${#activeHelp[*]} != 0)); then\n        if [ -z $COMP_TYPE ]; then\n            # Bash v3 does not set the COMP_TYPE variable.\n            printf \"\\n\";\n            printf \"%s\\n\" \"${activeHelp[@]}\"\n            printf \"\\n\"\n            __kubectl_reprint_commandLine\n            return\n        fi\n\n        # Only print ActiveHelp on the second TAB press\n        if [ $COMP_TYPE -eq 63 ]; then\n            printf \"\\n\"\n            printf \"%s\\n\" \"${activeHelp[@]}\"\n\n            if ((${#COMPREPLY[*]} == 0)); then\n                # When there are no completion choices from the program, file completion\n                # may kick in if the program has not disabled it; in such a case, we want\n                # to know if any files will match what the user typed, so that we know if\n                # there will be completions presented, so that we know how to handle ActiveHelp.\n                # To find out, we actually trigger the file completion ourselves;\n                # the call to _filedir will fill COMPREPLY if files match.\n                if (((directive & shellCompDirectiveNoFileComp) == 0)); then\n                    __kubectl_debug \"Listing files\"\n                    _filedir\n                fi\n            fi\n\n            if ((${#COMPREPLY[*]} != 0)); then\n                # If there are completion choices to be shown, print a delimiter.\n                # Re-printing the command-line will automatically be done\n                # by the shell when it prints the completion choices.\n                printf -- \"--\"\n            else\n                # When there are no completion choices at all, we need\n                # to re-print the command-line since the shell will\n                # not be doing it itself.\n                __kubectl_reprint_commandLine\n            fi\n        elif [ $COMP_TYPE -eq 37 ] || [ $COMP_TYPE -eq 42 ]; then\n            # For completion type: menu-complete/menu-complete-backward and insert-completions\n            # the completions are immediately inserted into the command-line, so we first\n            # print the activeHelp message and reprint the command-line since the shell won't.\n            printf \"\\n\"\n            printf \"%s\\n\" \"${activeHelp[@]}\"\n\n            __kubectl_reprint_commandLine\n        fi\n    fi\n}\n\n__kubectl_reprint_commandLine() {\n    # The prompt format is only available from bash 4.4.\n    # We test if it is available before using it.\n    if (x=${PS1@P}) 2> /dev/null; then\n        printf \"%s\" \"${PS1@P}${COMP_LINE[@]}\"\n    else\n        # Can't print the prompt.  Just print the\n        # text the user had typed, it is workable enough.\n        printf \"%s\" \"${COMP_LINE[@]}\"\n    fi\n}\n\n# Separate activeHelp lines from real completions.\n# Fills the $activeHelp and $completions arrays.\n__kubectl_extract_activeHelp() {\n    local activeHelpMarker=\"_activeHelp_ \"\n    local endIndex=${#activeHelpMarker}\n\n    while IFS='' read -r comp; do\n        [[ -z $comp ]] && continue\n\n        if [[ ${comp:0:endIndex} == $activeHelpMarker ]]; then\n            comp=${comp:endIndex}\n            __kubectl_debug \"ActiveHelp found: $comp\"\n            if [[ -n $comp ]]; then\n                activeHelp+=(\"$comp\")\n            fi\n        else\n            # Not an activeHelp line but a normal completion\n            completions+=(\"$comp\")\n        fi\n    done <<<\"${out}\"\n}\n\n__kubectl_handle_completion_types() {\n    __kubectl_debug \"__kubectl_handle_completion_types: COMP_TYPE is $COMP_TYPE\"\n\n    case $COMP_TYPE in\n    37|42)\n        # Type: menu-complete/menu-complete-backward and insert-completions\n        # If the user requested inserting one completion at a time, or all\n        # completions at once on the command-line we must remove the descriptions.\n        # https://github.com/spf13/cobra/issues/1508\n\n        # If there are no completions, we don't need to do anything\n        (( ${#completions[@]} == 0 )) && return 0\n\n        local tab=$'\\t'\n\n        # Strip any description and escape the completion to handled special characters\n        IFS=$'\\n' read -ra completions -d '' < <(printf \"%q\\n\" \"${completions[@]%%$tab*}\")\n\n        # Only consider the completions that match\n        IFS=$'\\n' read -ra COMPREPLY -d '' < <(IFS=$'\\n'; compgen -W \"${completions[*]}\" -- \"${cur}\")\n\n        # compgen looses the escaping so we need to escape all completions again since they will\n        # all be inserted on the command-line.\n        IFS=$'\\n' read -ra COMPREPLY -d '' < <(printf \"%q\\n\" \"${COMPREPLY[@]}\")\n        ;;\n\n    *)\n        # Type: complete (normal completion)\n        __kubectl_handle_standard_completion_case\n        ;;\n    esac\n}\n\n__kubectl_handle_standard_completion_case() {\n    local tab=$'\\t'\n\n    # If there are no completions, we don't need to do anything\n    (( ${#completions[@]} == 0 )) && return 0\n\n    # Short circuit to optimize if we don't have descriptions\n    if [[ \"${completions[*]}\" != *$tab* ]]; then\n        # First, escape the completions to handle special characters\n        IFS=$'\\n' read -ra completions -d '' < <(printf \"%q\\n\" \"${completions[@]}\")\n        # Only consider the completions that match what the user typed\n        IFS=$'\\n' read -ra COMPREPLY -d '' < <(IFS=$'\\n'; compgen -W \"${completions[*]}\" -- \"${cur}\")\n\n        # compgen looses the escaping so, if there is only a single completion, we need to\n        # escape it again because it will be inserted on the command-line.  If there are multiple\n        # completions, we don't want to escape them because they will be printed in a list\n        # and we don't want to show escape characters in that list.\n        if (( ${#COMPREPLY[@]} == 1 )); then\n            COMPREPLY[0]=$(printf \"%q\" \"${COMPREPLY[0]}\")\n        fi\n        return 0\n    fi\n\n    local longest=0\n    local compline\n    # Look for the longest completion so that we can format things nicely\n    while IFS='' read -r compline; do\n        [[ -z $compline ]] && continue\n\n        # Before checking if the completion matches what the user typed,\n        # we need to strip any description and escape the completion to handle special\n        # characters because those escape characters are part of what the user typed.\n        # Don't call \"printf\" in a sub-shell because it will be much slower\n        # since we are in a loop.\n        printf -v comp \"%q\" \"${compline%%$tab*}\" &>/dev/null || comp=$(printf \"%q\" \"${compline%%$tab*}\")\n\n        # Only consider the completions that match\n        [[ $comp == \"$cur\"* ]] || continue\n\n        # The completions matches.  Add it to the list of full completions including\n        # its description.  We don't escape the completion because it may get printed\n        # in a list if there are more than one and we don't want show escape characters\n        # in that list.\n        COMPREPLY+=(\"$compline\")\n\n        # Strip any description before checking the length, and again, don't escape\n        # the completion because this length is only used when printing the completions\n        # in a list and we don't want show escape characters in that list.\n        comp=${compline%%$tab*}\n        if ((${#comp}>longest)); then\n            longest=${#comp}\n        fi\n    done < <(printf \"%s\\n\" \"${completions[@]}\")\n\n    # If there is a single completion left, remove the description text and escape any special characters\n    if ((${#COMPREPLY[*]} == 1)); then\n        __kubectl_debug \"COMPREPLY[0]: ${COMPREPLY[0]}\"\n        COMPREPLY[0]=$(printf \"%q\" \"${COMPREPLY[0]%%$tab*}\")\n        __kubectl_debug \"Removed description from single completion, which is now: ${COMPREPLY[0]}\"\n    else\n        # Format the descriptions\n        __kubectl_format_comp_descriptions $longest\n    fi\n}\n\n__kubectl_handle_special_char()\n{\n    local comp=\"$1\"\n    local char=$2\n    if [[ \"$comp\" == *${char}* && \"$COMP_WORDBREAKS\" == *${char}* ]]; then\n        local word=${comp%\"${comp##*${char}}\"}\n        local idx=${#COMPREPLY[*]}\n        while ((--idx >= 0)); do\n            COMPREPLY[idx]=${COMPREPLY[idx]#\"$word\"}\n        done\n    fi\n}\n\n__kubectl_format_comp_descriptions()\n{\n    local tab=$'\\t'\n    local comp desc maxdesclength\n    local longest=$1\n\n    local i ci\n    for ci in ${!COMPREPLY[*]}; do\n        comp=${COMPREPLY[ci]}\n        # Properly format the description string which follows a tab character if there is one\n        if [[ \"$comp\" == *$tab* ]]; then\n            __kubectl_debug \"Original comp: $comp\"\n            desc=${comp#*$tab}\n            comp=${comp%%$tab*}\n\n            # $COLUMNS stores the current shell width.\n            # Remove an extra 4 because we add 2 spaces and 2 parentheses.\n            maxdesclength=$(( COLUMNS - longest - 4 ))\n\n            # Make sure we can fit a description of at least 8 characters\n            # if we are to align the descriptions.\n            if ((maxdesclength > 8)); then\n                # Add the proper number of spaces to align the descriptions\n                for ((i = ${#comp} ; i < longest ; i++)); do\n                    comp+=\" \"\n                done\n            else\n                # Don't pad the descriptions so we can fit more text after the completion\n                maxdesclength=$(( COLUMNS - ${#comp} - 4 ))\n            fi\n\n            # If there is enough space for any description text,\n            # truncate the descriptions that are too long for the shell width\n            if ((maxdesclength > 0)); then\n                if ((${#desc} > maxdesclength)); then\n                    desc=${desc:0:$(( maxdesclength - 1 ))}\n                    desc+=\"…\"\n                fi\n                comp+=\"  ($desc)\"\n            fi\n            COMPREPLY[ci]=$comp\n            __kubectl_debug \"Final comp: $comp\"\n        fi\n    done\n}\n\n__start_kubectl()\n{\n    local cur prev words cword split\n\n    COMPREPLY=()\n\n    # Call _init_completion from the bash-completion package\n    # to prepare the arguments properly\n    if declare -F _init_completion >/dev/null 2>&1; then\n        _init_completion -n =: || return\n    else\n        __kubectl_init_completion -n =: || return\n    fi\n\n    __kubectl_debug\n    __kubectl_debug \"========= starting completion logic ==========\"\n    __kubectl_debug \"cur is ${cur}, words[*] is ${words[*]}, #words[@] is ${#words[@]}, cword is $cword\"\n\n    # The user could have moved the cursor backwards on the command-line.\n    # We need to trigger completion from the $cword location, so we need\n    # to truncate the command-line ($words) up to the $cword location.\n    words=(\"${words[@]:0:$cword+1}\")\n    __kubectl_debug \"Truncated words[*]: ${words[*]},\"\n\n    local out directive\n    __kubectl_get_completion_results\n    __kubectl_process_completion_results\n}\n\nif [[ $(type -t compopt) = \"builtin\" ]]; then\n    complete -o default -F __start_kubectl kubectl\nelse\n    complete -o default -o nospace -F __start_kubectl kubectl\nfi\n\n# ex: ts=4 sw=4 et filetype=sh\n","zsh":"#compdef kubectl\ncompdef _kubectl kubectl\n\n# Copyright 2016 The Kubernetes Authors.\n#\n# Licensed under the Apache License, Version 2.0 (the \"License\");\n# you may not use this file except in compliance with the License.\n# You may obtain a copy of the License at\n#\n#     http://www.apache.org/licenses/LICENSE-2.0\n#\n# Unless required by applicable law or agreed to in writing, software\n# distributed under the License is distributed on an \"AS IS\" BASIS,\n# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.\n# See the License for the specific language governing permissions and\n# limitations under the License.\n#compdef kubectl\ncompdef _kubectl kubectl\n\n# zsh completion for kubectl                              -*- shell-script -*-\n\n__kubectl_debug()\n{\n    local file=\"$BASH_COMP_DEBUG_FILE\"\n    if [[ -n ${file} ]]; then\n        echo \"$*\" >> \"${file}\"\n    fi\n}\n\n_kubectl()\n{\n    local shellCompDirectiveError=1\n    local shellCompDirectiveNoSpace=2\n    local shellCompDirectiveNoFileComp=4\n    local shellCompDirectiveFilterFileExt=8\n    local shellCompDirectiveFilterDirs=16\n    local shellCompDirectiveKeepOrder=32\n\n    local lastParam lastChar flagPrefix requestComp out directive comp lastComp noSpace keepOrder\n    local -a completions\n\n    __kubectl_debug \"\\n========= starting completion logic ==========\"\n    __kubectl_debug \"CURRENT: ${CURRENT}, words[*]: ${words[*]}\"\n\n    # The user could have moved the cursor backwards on the command-line.\n    # We need to trigger completion from the $CURRENT location, so we need\n    # to truncate the command-line ($words) up to the $CURRENT location.\n    # (We cannot use $CURSOR as its value does not work when a command is an alias.)\n    words=(\"${=words[1,CURRENT]}\")\n    __kubectl_debug \"Truncated words[*]: ${words[*]},\"\n\n    lastParam=${words[-1]}\n    lastChar=${lastParam[-1]}\n    __kubectl_debug \"lastParam: ${lastParam}, lastChar: ${lastChar}\"\n\n    # For zsh, when completing a flag with an = (e.g., kubectl -n=<TAB>)\n    # completions must be prefixed with the flag\n    setopt local_options BASH_REMATCH\n    if [[ \"${lastParam}\" =~ '-.*=' ]]; then\n        # We are dealing with a flag with an =\n        flagPrefix=\"-P ${BASH_REMATCH}\"\n    fi\n\n    # Prepare the command to obtain completions\n    requestComp=\"${words[1]} __complete ${words[2,-1]}\"\n    if [ \"${lastChar}\" = \"\" ]; then\n        # If the last parameter is complete (there is a space following it)\n        # We add an extra empty parameter so we can indicate this to the go completion code.\n        __kubectl_debug \"Adding extra empty parameter\"\n        requestComp=\"${requestComp} \\\"\\\"\"\n    fi\n\n    __kubectl_debug \"About to call: eval ${requestComp}\"\n\n    # Use eval to handle any environment variables and such\n    out=$(eval ${requestComp} 2>/dev/null)\n    __kubectl_debug \"completion output: ${out}\"\n\n    # Extract the directive integer following a : from the last line\n    local lastLine\n    while IFS='\\n' read -r line; do\n        lastLine=${line}\n    done < <(printf \"%s\\n\" \"${out[@]}\")\n    __kubectl_debug \"last line: ${lastLine}\"\n\n    if [ \"${lastLine[1]}\" = : ]; then\n        directive=${lastLine[2,-1]}\n        # Remove the directive including the : and the newline\n        local suffix\n        (( suffix=${#lastLine}+2))\n        out=${out[1,-$suffix]}\n    else\n        # There is no directive specified.  Leave $out as is.\n        __kubectl_debug \"No directive found.  Setting do default\"\n        directive=0\n    fi\n\n    __kubectl_debug \"directive: ${directive}\"\n    __kubectl_debug \"completions: ${out}\"\n    __kubectl_debug \"flagPrefix: ${flagPrefix}\"\n\n    if [ $((directive & shellCompDirectiveError)) -ne 0 ]; then\n        __kubectl_debug \"Completion received error. Ignoring completions.\"\n        return\n    fi\n\n    local activeHelpMarker=\"_activeHelp_ \"\n    local endIndex=${#activeHelpMarker}\n    local startIndex=$((${#activeHelpMarker}+1))\n    local hasActiveHelp=0\n    while IFS='\\n' read -r comp; do\n        # Check if this is an activeHelp statement (i.e., prefixed with $activeHelpMarker)\n        if [ \"${comp[1,$endIndex]}\" = \"$activeHelpMarker\" ];then\n            __kubectl_debug \"ActiveHelp found: $comp\"\n            comp=\"${comp[$startIndex,-1]}\"\n            if [ -n \"$comp\" ]; then\n                compadd -x \"${comp}\"\n                __kubectl_debug \"ActiveHelp will need delimiter\"\n                hasActiveHelp=1\n            fi\n\n            continue\n        fi\n\n        if [ -n \"$comp\" ]; then\n            # If requested, completions are returned with a description.\n            # The description is preceded by a TAB character.\n            # For zsh's _describe, we need to use a : instead of a TAB.\n            # We first need to escape any : as part of the completion itself.\n            comp=${comp//:/\\\\:}\n\n            local tab=\"$(printf '\\t')\"\n            comp=${comp//$tab/:}\n\n            __kubectl_debug \"Adding completion: ${comp}\"\n            completions+=${comp}\n            lastComp=$comp\n        fi\n    done < <(printf \"%s\\n\" \"${out[@]}\")\n\n    # Add a delimiter after the activeHelp statements, but only if:\n    # - there are completions following the activeHelp statements, or\n    # - file completion will be performed (so there will be choices after the activeHelp)\n    if [ $hasActiveHelp -eq 1 ]; then\n        if [ ${#completions} -ne 0 ] || [ $((directive & shellCompDirectiveNoFileComp)) -eq 0 ]; then\n            __kubectl_debug \"Adding activeHelp delimiter\"\n            compadd -x \"--\"\n            hasActiveHelp=0\n        fi\n    fi\n\n    if [ $((directive & shellCompDirectiveNoSpace)) -ne 0 ]; then\n        __kubectl_debug \"Activating nospace.\"\n        noSpace=\"-S ''\"\n    fi\n\n    if [ $((directive & shellCompDirectiveKeepOrder)) -ne 0 ]; then\n        __kubectl_debug \"Activating keep order.\"\n        keepOrder=\"-V\"\n    fi\n\n    if [ $((directive & shellCompDirectiveFilterFileExt)) -ne 0 ]; then\n        # File extension filtering\n        local filteringCmd\n        filteringCmd='_files'\n        for filter in ${completions[@]}; do\n            if [ ${filter[1]} != '*' ]; then\n                # zsh requires a glob pattern to do file filtering\n                filter=\"\\*.$filter\"\n            fi\n            filteringCmd+=\" -g $filter\"\n        done\n        filteringCmd+=\" ${flagPrefix}\"\n\n        __kubectl_debug \"File filtering command: $filteringCmd\"\n        _arguments '*:filename:'\"$filteringCmd\"\n    elif [ $((directive & shellCompDirectiveFilterDirs)) -ne 0 ]; then\n        # File completion for directories only\n        local subdir\n        subdir=\"${completions[1]}\"\n        if [ -n \"$subdir\" ]; then\n            __kubectl_debug \"Listing directories in $subdir\"\n            pushd \"${subdir}\" >/dev/null 2>&1\n        else\n            __kubectl_debug \"Listing directories in .\"\n        fi\n\n        local result\n        _arguments '*:dirname:_files -/'\" ${flagPrefix}\"\n        result=$?\n        if [ -n \"$subdir\" ]; then\n            popd >/dev/null 2>&1\n        fi\n        return $result\n    else\n        __kubectl_debug \"Calling _describe\"\n        if eval _describe $keepOrder \"completions\" completions $flagPrefix $noSpace; then\n            __kubectl_debug \"_describe found some completions\"\n\n            # Return the success of having called _describe\n            return 0\n        else\n            __kubectl_debug \"_describe did not find completions.\"\n            __kubectl_debug \"Checking if we should do file completion.\"\n            if [ $((directive & shellCompDirectiveNoFileComp)) -ne 0 ]; then\n                __kubectl_debug \"deactivating file completion\"\n\n                # We must return an error code here to let zsh know that there were no\n                # completions found by _describe; this is what will trigger other\n                # matching algorithms to attempt to find completions.\n                # For example zsh can match letters in the middle of words.\n                return 1\n            else\n                # Perform file completion\n                __kubectl_debug \"Activating file completion\"\n\n                # We must return the result of this command, so it must be the\n                # last command, or else we must store its result to return it.\n                _arguments '*:filename:_files'\" ${flagPrefix}\"\n            fi\n        fi\n    fi\n}\n\n# don't run the completion function when being source-ed or eval-ed\nif [ \"$funcstack[1]\" = \"_kubectl\" ]; then\n    _kubectl\nfi\n","fish":"\n# Copyright 2016 The Kubernetes Authors.\n#\n# Licensed under the Apache License, Version 2.0 (the \"License\");\n# you may not use this file except in compliance with the License.\n# You may obtain a copy of the License at\n#\n#     http://www.apache.org/licenses/LICENSE-2.0\n#\n# Unless required by applicable law or agreed to in writing, software\n# distributed under the License is distributed on an \"AS IS\" BASIS,\n# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.\n# See the License for the specific language governing permissions and\n# limitations under the License.\n# fish completion for kubectl                              -*- shell-script -*-\n\nfunction __kubectl_debug\n    set -l file \"$BASH_COMP_DEBUG_FILE\"\n    if test -n \"$file\"\n        echo \"$argv\" >> $file\n    end\nend\n\nfunction __kubectl_perform_completion\n    __kubectl_debug \"Starting __kubectl_perform_completion\"\n\n    # Extract all args except the last one\n    set -l args (commandline -opc)\n    # Extract the last arg and escape it in case it is a space\n    set -l lastArg (string escape -- (commandline -ct))\n\n    __kubectl_debug \"args: $args\"\n    __kubectl_debug \"last arg: $lastArg\"\n\n    # Disable ActiveHelp which is not supported for fish shell\n    set -l requestComp \"KUBECTL_ACTIVE_HELP=0 $args[1] __complete $args[2..-1] $lastArg\"\n\n    __kubectl_debug \"Calling $requestComp\"\n    set -l results (eval $requestComp 2> /dev/null)\n\n    # Some programs may output extra empty lines after the directive.\n    # Let's ignore them or else it will break completion.\n    # Ref: https://github.com/spf13/cobra/issues/1279\n    for line in $results[-1..1]\n        if test (string trim -- $line) = \"\"\n            # Found an empty line, remove it\n            set results $results[1..-2]\n        else\n            # Found non-empty line, we have our proper output\n            break\n        end\n    end\n\n    set -l comps $results[1..-2]\n    set -l directiveLine $results[-1]\n\n    # For Fish, when completing a flag with an = (e.g., <program> -n=<TAB>)\n    # completions must be prefixed with the flag\n    set -l flagPrefix (string match -r -- '-.*=' \"$lastArg\")\n\n    __kubectl_debug \"Comps: $comps\"\n    __kubectl_debug \"DirectiveLine: $directiveLine\"\n    __kubectl_debug \"flagPrefix: $flagPrefix\"\n\n    for comp in $comps\n        printf \"%s%s\\n\" \"$flagPrefix\" \"$comp\"\n    end\n\n    printf \"%s\\n\" \"$directiveLine\"\nend\n\n# this function limits calls to __kubectl_perform_completion, by caching the result behind $__kubectl_perform_completion_once_result\nfunction __kubectl_perform_completion_once\n    __kubectl_debug \"Starting __kubectl_perform_completion_once\"\n\n    if test -n \"$__kubectl_perform_completion_once_result\"\n        __kubectl_debug \"Seems like a valid result already exists, skipping __kubectl_perform_completion\"\n        return 0\n    end\n\n    set --global __kubectl_perform_completion_once_result (__kubectl_perform_completion)\n    if test -z \"$__kubectl_perform_completion_once_result\"\n        __kubectl_debug \"No completions, probably due to a failure\"\n        return 1\n    end\n\n    __kubectl_debug \"Performed completions and set __kubectl_perform_completion_once_result\"\n    return 0\nend\n\n# this function is used to clear the $__kubectl_perform_completion_once_result variable after completions are run\nfunction __kubectl_clear_perform_completion_once_result\n    __kubectl_debug \"\"\n    __kubectl_debug \"========= clearing previously set __kubectl_perform_completion_once_result variable ==========\"\n    set --erase __kubectl_perform_completion_once_result\n    __kubectl_debug \"Successfully erased the variable __kubectl_perform_completion_once_result\"\nend\n\nfunction __kubectl_requires_order_preservation\n    __kubectl_debug \"\"\n    __kubectl_debug \"========= checking if order preservation is required ==========\"\n\n    __kubectl_perform_completion_once\n    if test -z \"$__kubectl_perform_completion_once_result\"\n        __kubectl_debug \"Error determining if order preservation is required\"\n        return 1\n    end\n\n    set -l directive (string sub --start 2 $__kubectl_perform_completion_once_result[-1])\n    __kubectl_debug \"Directive is: $directive\"\n\n    set -l shellCompDirectiveKeepOrder 32\n    set -l keeporder (math (math --scale 0 $directive / $shellCompDirectiveKeepOrder) % 2)\n    __kubectl_debug \"Keeporder is: $keeporder\"\n\n    if test $keeporder -ne 0\n        __kubectl_debug \"This does require order preservation\"\n        return 0\n    end\n\n    __kubectl_debug \"This doesn't require order preservation\"\n    return 1\nend\n\n\n# This function does two things:\n# - Obtain the completions and store them in the global __kubectl_comp_results\n# - Return false if file completion should be performed\nfunction __kubectl_prepare_completions\n    __kubectl_debug \"\"\n    __kubectl_debug \"========= starting completion logic ==========\"\n\n    # Start fresh\n    set --erase __kubectl_comp_results\n\n    __kubectl_perform_completion_once\n    __kubectl_debug \"Completion results: $__kubectl_perform_completion_once_result\"\n\n    if test -z \"$__kubectl_perform_completion_once_result\"\n        __kubectl_debug \"No completion, probably due to a failure\"\n        # Might as well do file completion, in case it helps\n        return 1\n    end\n\n    set -l directive (string sub --start 2 $__kubectl_perform_completion_once_result[-1])\n    set --global __kubectl_comp_results $__kubectl_perform_completion_once_result[1..-2]\n\n    __kubectl_debug \"Completions are: $__kubectl_comp_results\"\n    __kubectl_debug \"Directive is: $directive\"\n\n    set -l shellCompDirectiveError 1\n    set -l shellCompDirectiveNoSpace 2\n    set -l shellCompDirectiveNoFileComp 4\n    set -l shellCompDirectiveFilterFileExt 8\n    set -l shellCompDirectiveFilterDirs 16\n\n    if test -z \"$directive\"\n        set directive 0\n    end\n\n    set -l compErr (math (math --scale 0 $directive / $shellCompDirectiveError) % 2)\n    if test $compErr -eq 1\n        __kubectl_debug \"Received error directive: aborting.\"\n        # Might as well do file completion, in case it helps\n        return 1\n    end\n\n    set -l filefilter (math (math --scale 0 $directive / $shellCompDirectiveFilterFileExt) % 2)\n    set -l dirfilter (math (math --scale 0 $directive / $shellCompDirectiveFilterDirs) % 2)\n    if test $filefilter -eq 1; or test $dirfilter -eq 1\n        __kubectl_debug \"File extension filtering or directory filtering not supported\"\n        # Do full file completion instead\n        return 1\n    end\n\n    set -l nospace (math (math --scale 0 $directive / $shellCompDirectiveNoSpace) % 2)\n    set -l nofiles (math (math --scale 0 $directive / $shellCompDirectiveNoFileComp) % 2)\n\n    __kubectl_debug \"nospace: $nospace, nofiles: $nofiles\"\n\n    # If we want to prevent a space, or if file completion is NOT disabled,\n    # we need to count the number of valid completions.\n    # To do so, we will filter on prefix as the completions we have received\n    # may not already be filtered so as to allow fish to match on different\n    # criteria than the prefix.\n    if test $nospace -ne 0; or test $nofiles -eq 0\n        set -l prefix (commandline -t | string escape --style=regex)\n        __kubectl_debug \"prefix: $prefix\"\n\n        set -l completions (string match -r -- \"^$prefix.*\" $__kubectl_comp_results)\n        set --global __kubectl_comp_results $completions\n        __kubectl_debug \"Filtered completions are: $__kubectl_comp_results\"\n\n        # Important not to quote the variable for count to work\n        set -l numComps (count $__kubectl_comp_results)\n        __kubectl_debug \"numComps: $numComps\"\n\n        if test $numComps -eq 1; and test $nospace -ne 0\n            # We must first split on \\t to get rid of the descriptions to be\n            # able to check what the actual completion will be.\n            # We don't need descriptions anyway since there is only a single\n            # real completion which the shell will expand immediately.\n            set -l split (string split --max 1 \\t $__kubectl_comp_results[1])\n\n            # Fish won't add a space if the completion ends with any\n            # of the following characters: @=/:.,\n            set -l lastChar (string sub -s -1 -- $split)\n            if not string match -r -q \"[@=/:.,]\" -- \"$lastChar\"\n                # In other cases, to support the \"nospace\" directive we trick the shell\n                # by outputting an extra, longer completion.\n                __kubectl_debug \"Adding second completion to perform nospace directive\"\n                set --global __kubectl_comp_results $split[1] $split[1].\n                __kubectl_debug \"Completions are now: $__kubectl_comp_results\"\n            end\n        end\n\n        if test $numComps -eq 0; and test $nofiles -eq 0\n            # To be consistent with bash and zsh, we only trigger file\n            # completion when there are no other completions\n            __kubectl_debug \"Requesting file completion\"\n            return 1\n        end\n    end\n\n    return 0\nend\n\n# Since Fish completions are only loaded once the user triggers them, we trigger them ourselves\n# so we can properly delete any completions provided by another script.\n# Only do this if the program can be found, or else fish may print some errors; besides,\n# the existing completions will only be loaded if the program can be found.\nif type -q \"kubectl\"\n    # The space after the program name is essential to trigger completion for the program\n    # and not completion of the program name itself.\n    # Also, we use '> /dev/null 2>&1' since '&>' is not supported in older versions of fish.\n    complete --do-complete \"kubectl \" > /dev/null 2>&1\nend\n\n# Remove any pre-existing completions for the program since we will be handling all of them.\ncomplete -c kubectl -e\n\n# this will get called after the two calls below and clear the $__kubectl_perform_completion_once_result global\ncomplete -c kubectl -n '__kubectl_clear_perform_completion_once_result'\n# The call to __kubectl_prepare_completions will setup __kubectl_comp_results\n# which provides the program's completion choices.\n# If this doesn't require order preservation, we don't use the -k flag\ncomplete -c kubectl -n 'not __kubectl_requires_order_preservation && __kubectl_prepare_completions' -f -a '$__kubectl_comp_results'\n# otherwise we use the -k flag\ncomplete -k -c kubectl -n '__kubectl_requires_order_preservation && __kubectl_prepare_completions' -f -a '$__kubectl_comp_results'\n","powershell":"\n# Copyright 2016 The Kubernetes Authors.\n#\n# Licensed under the Apache License, Version 2.0 (the \"License\");\n# you may not use this file except in compliance with the License.\n# You may obtain a copy of the License at\n#\n#     http://www.apache.org/licenses/LICENSE-2.0\n#\n# Unless required by applicable law or agreed to in writing, software\n# distributed under the License is distributed on an \"AS IS\" BASIS,\n# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.\n# See the License for the specific language governing permissions and\n# limitations under the License.\n# powershell completion for kubectl                              -*- shell-script -*-\n\nfunction __kubectl_debug {\n    if ($env:BASH_COMP_DEBUG_FILE) {\n        \"$args\" | Out-File -Append -FilePath \"$env:BASH_COMP_DEBUG_FILE\"\n    }\n}\n\nfilter __kubectl_escapeStringWithSpecialChars {\n    $_ -replace '\\s|#|@|\\$|;|,|''|\\{|\\}|\\(|\\)|\"|`|\\||<|>|&','`$&'\n}\n\n[scriptblock]${__kubectlCompleterBlock} = {\n    param(\n            $WordToComplete,\n            $CommandAst,\n            $CursorPosition\n        )\n\n    # Get the current command line and convert into a string\n    $Command = $CommandAst.CommandElements\n    $Command = \"$Command\"\n\n    __kubectl_debug \"\"\n    __kubectl_debug \"========= starting completion logic ==========\"\n    __kubectl_debug \"WordToComplete: $WordToComplete Command: $Command CursorPosition: $CursorPosition\"\n\n    # The user could have moved the cursor backwards on the command-line.\n    # We need to trigger completion from the $CursorPosition location, so we need\n    # to truncate the command-line ($Command) up to the $CursorPosition location.\n    # Make sure the $Command is longer then the $CursorPosition before we truncate.\n    # This happens because the $Command does not include the last space.\n    if ($Command.Length -gt $CursorPosition) {\n        $Command=$Command.Substring(0,$CursorPosition)\n    }\n    __kubectl_debug \"Truncated command: $Command\"\n\n    $ShellCompDirectiveError=1\n    $ShellCompDirectiveNoSpace=2\n    $ShellCompDirectiveNoFileComp=4\n    $ShellCompDirectiveFilterFileExt=8\n    $ShellCompDirectiveFilterDirs=16\n    $ShellCompDirectiveKeepOrder=32\n\n    # Prepare the command to request completions for the program.\n    # Split the command at the first space to separate the program and arguments.\n    $Program,$Arguments = $Command.Split(\" \",2)\n\n    $RequestComp=\"$Program __complete $Arguments\"\n    __kubectl_debug \"RequestComp: $RequestComp\"\n\n    # we cannot use $WordToComplete because it\n    # has the wrong values if the cursor was moved\n    # so use the last argument\n    if ($WordToComplete -ne \"\" ) {\n        $WordToComplete = $Arguments.Split(\" \")[-1]\n    }\n    __kubectl_debug \"New WordToComplete: $WordToComplete\"\n\n\n    # Check for flag with equal sign\n    $IsEqualFlag = ($WordToComplete -Like \"--*=*\" )\n    if ( $IsEqualFlag ) {\n        __kubectl_debug \"Completing equal sign flag\"\n        # Remove the flag part\n        $Flag,$WordToComplete = $WordToComplete.Split(\"=\",2)\n    }\n\n    if ( $WordToComplete -eq \"\" -And ( -Not $IsEqualFlag )) {\n        # If the last parameter is complete (there is a space following it)\n        # We add an extra empty parameter so we can indicate this to the go method.\n        __kubectl_debug \"Adding extra empty parameter\"\n        # PowerShell 7.2+ changed the way how the arguments are passed to executables,\n        # so for pre-7.2 or when Legacy argument passing is enabled we need to use\n        # `\"`\" to pass an empty argument, a \"\" or '' does not work!!!\n        if ($PSVersionTable.PsVersion -lt [version]'7.2.0' -or\n            ($PSVersionTable.PsVersion -lt [version]'7.3.0' -and -not [ExperimentalFeature]::IsEnabled(\"PSNativeCommandArgumentPassing\")) -or\n            (($PSVersionTable.PsVersion -ge [version]'7.3.0' -or [ExperimentalFeature]::IsEnabled(\"PSNativeCommandArgumentPassing\")) -and\n              $PSNativeCommandArgumentPassing -eq 'Legacy')) {\n             $RequestComp=\"$RequestComp\" + ' `\"`\"'\n        } else {\n             $RequestComp=\"$RequestComp\" + ' \"\"'\n        }\n    }\n\n    __kubectl_debug \"Calling $RequestComp\"\n    # First disable ActiveHelp which is not supported for Powershell\n    ${env:KUBECTL_ACTIVE_HELP}=0\n\n    #call the command store the output in $out and redirect stderr and stdout to null\n    # $Out is an array contains each line per element\n    Invoke-Expression -OutVariable out \"$RequestComp\" 2>&1 | Out-Null\n\n    # get directive from last line\n    [int]$Directive = $Out[-1].TrimStart(':')\n    if ($Directive -eq \"\") {\n        # There is no directive specified\n        $Directive = 0\n    }\n    __kubectl_debug \"The completion directive is: $Directive\"\n\n    # remove directive (last element) from out\n    $Out = $Out | Where-Object { $_ -ne $Out[-1] }\n    __kubectl_debug \"The completions are: $Out\"\n\n    if (($Directive -band $ShellCompDirectiveError) -ne 0 ) {\n        # Error code.  No completion.\n        __kubectl_debug \"Received error from custom completion go code\"\n        return\n    }\n\n    $Longest = 0\n    [Array]$Values = $Out | ForEach-Object {\n        #Split the output in name and description\n        $Name, $Description = $_.Split(\"`t\",2)\n        __kubectl_debug \"Name: $Name Description: $Description\"\n\n        # Look for the longest completion so that we can format things nicely\n        if ($Longest -lt $Name.Length) {\n            $Longest = $Name.Length\n        }\n\n        # Set the description to a one space string if there is none set.\n        # This is needed because the CompletionResult does not accept an empty string as argument\n        if (-Not $Description) {\n            $Description = \" \"\n        }\n        New-Object -TypeName PSCustomObject -Property @{\n            Name = \"$Name\"\n            Description = \"$Description\"\n        }\n    }\n\n\n    $Space = \" \"\n    if (($Directive -band $ShellCompDirectiveNoSpace) -ne 0 ) {\n        # remove the space here\n        __kubectl_debug \"ShellCompDirectiveNoSpace is called\"\n        $Space = \"\"\n    }\n\n    if ((($Directive -band $ShellCompDirectiveFilterFileExt) -ne 0 ) -or\n       (($Directive -band $ShellCompDirectiveFilterDirs) -ne 0 ))  {\n        __kubectl_debug \"ShellCompDirectiveFilterFileExt ShellCompDirectiveFilterDirs are not supported\"\n\n        # return here to prevent the completion of the extensions\n        return\n    }\n\n    $Values = $Values | Where-Object {\n        # filter the result\n        $_.Name -like \"$WordToComplete*\"\n\n        # Join the flag back if we have an equal sign flag\n        if ( $IsEqualFlag ) {\n            __kubectl_debug \"Join the equal sign flag back to the completion value\"\n            $_.Name = $Flag + \"=\" + $_.Name\n        }\n    }\n\n    # we sort the values in ascending order by name if keep order isn't passed\n    if (($Directive -band $ShellCompDirectiveKeepOrder) -eq 0 ) {\n        $Values = $Values | Sort-Object -Property Name\n    }\n\n    if (($Directive -band $ShellCompDirectiveNoFileComp) -ne 0 ) {\n        __kubectl_debug \"ShellCompDirectiveNoFileComp is called\"\n\n        if ($Values.Length -eq 0) {\n            # Just print an empty string here so the\n            # shell does not start to complete paths.\n            # We cannot use CompletionResult here because\n            # it does not accept an empty string as argument.\n            \"\"\n            return\n        }\n    }\n\n    # Get the current mode\n    $Mode = (Get-PSReadLineKeyHandler | Where-Object {$_.Key -eq \"Tab\" }).Function\n    __kubectl_debug \"Mode: $Mode\"\n\n    $Values | ForEach-Object {\n\n        # store temporary because switch will overwrite $_\n        $comp = $_\n\n        # PowerShell supports three different completion modes\n        # - TabCompleteNext (default windows style - on each key press the next option is displayed)\n        # - Complete (works like bash)\n        # - MenuComplete (works like zsh)\n        # You set the mode with Set-PSReadLineKeyHandler -Key Tab -Function <mode>\n\n        # CompletionResult Arguments:\n        # 1) CompletionText text to be used as the auto completion result\n        # 2) ListItemText   text to be displayed in the suggestion list\n        # 3) ResultType     type of completion result\n        # 4) ToolTip        text for the tooltip with details about the object\n\n        switch ($Mode) {\n\n            # bash like\n            \"Complete\" {\n\n                if ($Values.Length -eq 1) {\n                    __kubectl_debug \"Only one completion left\"\n\n                    # insert space after value\n                    $CompletionText = $($comp.Name | __kubectl_escapeStringWithSpecialChars) + $Space\n                    if ($ExecutionContext.SessionState.LanguageMode -eq \"FullLanguage\"){\n                        [System.Management.Automation.CompletionResult]::new($CompletionText, \"$($comp.Name)\", 'ParameterValue', \"$($comp.Description)\")\n                    } else {\n                        $CompletionText\n                    }\n\n                } else {\n                    # Add the proper number of spaces to align the descriptions\n                    while($comp.Name.Length -lt $Longest) {\n                        $comp.Name = $comp.Name + \" \"\n                    }\n\n                    # Check for empty description and only add parentheses if needed\n                    if ($($comp.Description) -eq \" \" ) {\n                        $Description = \"\"\n                    } else {\n                        $Description = \"  ($($comp.Description))\"\n                    }\n\n                    $CompletionText = \"$($comp.Name)$Description\"\n                    if ($ExecutionContext.SessionState.LanguageMode -eq \"FullLanguage\"){\n                        [System.Management.Automation.CompletionResult]::new($CompletionText, \"$($comp.Name)$Description\", 'ParameterValue', \"$($comp.Description)\")\n                    } else {\n                        $CompletionText\n                    }\n                }\n             }\n\n            # zsh like\n            \"MenuComplete\" {\n                # insert space after value\n                # MenuComplete will automatically show the ToolTip of\n                # the highlighted value at the bottom of the suggestions.\n\n                $CompletionText = $($comp.Name | __kubectl_escapeStringWithSpecialChars) + $Space\n                if ($ExecutionContext.SessionState.LanguageMode -eq \"FullLanguage\"){\n                    [System.Management.Automation.CompletionResult]::new($CompletionText, \"$($comp.Name)\", 'ParameterValue', \"$($comp.Description)\")\n                } else {\n                    $CompletionText\n                }\n            }\n\n            # TabCompleteNext and in case we get something unknown\n            Default {\n                # Like MenuComplete but we don't want to add a space here because\n                # the user need to press space anyway to get the completion.\n                # Description will not be shown because that's not possible with TabCompleteNext\n\n                $CompletionText = $($comp.Name | __kubectl_escapeStringWithSpecialChars)\n                if ($ExecutionContext.SessionState.LanguageMode -eq \"FullLanguage\"){\n                    [System.Management.Automation.CompletionResult]::new($CompletionText, \"$($comp.Name)\", 'ParameterValue', \"$($comp.Description)\")\n                } else {\n                    $CompletionText\n                }\n            }\n        }\n\n    }\n}\n\nRegister-ArgumentCompleter -CommandName 'kubectl' -ScriptBlock ${__kubectlCompleterBlock}\n","options":"The following options can be passed to any command:\n\n    --as='':\n\tUsername to impersonate for the operation. User could be a regular user or a service account in a namespace.\n\n    --as-group=[]:\n\tGroup to impersonate for the operation, this flag can be repeated to specify multiple groups.\n\n    --as-uid='':\n\tUID to impersonate for the operation.\n\n    --as-user-extra=[]:\n\tUser extras to impersonate for the operation, this flag can be repeated to specify multiple values for the same key.\n\n    --cache-dir='/root/.kube/cache':\n\tDefault cache directory\n\n    --certificate-authority='':\n\tPath to a cert file for the certificate authority\n\n    --client-certificate='':\n\tPath to a client certificate file for TLS\n\n    --client-key='':\n\tPath to a client key file for TLS\n\n    --cluster='':\n\tThe name of the kubeconfig cluster to use\n\n    --context='':\n\tThe name of the kubeconfig context to use\n\n    --disable-compression=false:\n\tIf true, opt-out of response compression for all requests to the server\n\n    --insecure-skip-tls-verify=false:\n\tIf true, the server's certificate will not be checked for validity. This will make your HTTPS connections insecure\n\n    --kubeconfig='':\n\tPath to the kubeconfig file to use for CLI requests.\n\n    --kuberc='':\n\tPath to the kuberc file to use for preferences. This can be disabled by exporting KUBECTL_KUBERC=false feature gate or turning off the feature KUBERC=off.\n\n    --log-flush-frequency=5s:\n\tMaximum number of seconds between log flushes\n\n    --match-server-version=false:\n\tRequire server version to match client version\n\n    -n, --namespace='':\n\tIf present, the namespace scope for this CLI request\n\n    --password='':\n\tPassword for basic authentication to the API server\n\n    --profile='none':\n\tName of profile to capture. One of (none|cpu|heap|goroutine|threadcreate|block|mutex|trace)\n\n    --profile-output='profile.pprof':\n\tName of the file to write the profile to\n\n    --proxy-url='':\n\tProxy URL to use for requests to the API server\n\n    --request-timeout='0':\n\tThe length of time to wait before giving up on a single server request. Non-zero values should contain a corresponding time unit (e.g. 1s, 2m, 3h). A value of zero means don't timeout requests.\n\n    -s, --server='':\n\tThe address and port of the Kubernetes API server\n\n    --tls-server-name='':\n\tServer name to use for server certificate validation. If it is not provided, the hostname used to contact the server is used\n\n    --token='':\n\tBearer token for authentication to the API server\n\n    --user='':\n\tThe name of the kubeconfig user to use\n\n    --username='':\n\tUsername for basic authentication to the API server\n\n    -v, --v=0:\n\tnumber for the log level verbosity\n\n    --vmodule=:\n\tcomma-separated list of pattern=N settings for file-filtered logging (only works for the default text log format)\n\n    --warnings-as-errors=false:\n\tTreat warnings received from the server as errors and exit with a non-zero exit code\n\n"};

  /* ------------------------------ плагины kubectl: файлы kubectl-* в $PATH ------------------------------ */
  const KNOWN_CMDS = ('create expose run set explain get edit delete rollout scale autoscale certificate cluster-info top cordon uncordon drain taint ' +
    'describe logs attach exec port-forward proxy cp auth debug events diff apply patch replace wait kustomize label annotate completion api-resources ' +
    'api-versions config plugin version options kuberc alpha help').split(' ');
  function pluginsOnPath(c, fs, ctx) {
    if (!fs) return [];
    const dirs = String((ctx.env && ctx.env.PATH) || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin').split(':').filter(Boolean);
    const exec = ((c.sim.exec || {})[ctx.host || 'controlplane']) || {};
    const out = [];
    const seen = {};
    for (const d of dirs) {
      const dir = K.norm(d, ctx.cwd || '/root');
      if (!fs.isDir(dir)) continue;
      for (const n of fs.list(dir).sort()) {
        if (!/^kubectl-./.test(n)) continue;
        const path = (dir === '/' ? '' : dir) + '/' + n;
        if (fs.isDir(path)) continue;
        const p = { name: n, path, exec: !!exec[path] };
        if (seen[n]) p.shadow = seen[n];
        else seen[n] = path;
        out.push(p);
      }
    }
    return out;
  }
  /** Плагин для argv: самое длинное совпадение kubectl-a-b-c (дефисы в имени команды — «_»). */
  function findPlugin(c, fs, ctx, argv) {
    const words = [];
    for (const a of argv) {
      if (a.startsWith('-')) break;
      words.push(a.replace(/-/g, '_'));
    }
    const list = pluginsOnPath(c, fs, ctx).filter((p) => p.exec && !p.shadow);
    for (let n = words.length; n > 0; n--) {
      const name = 'kubectl-' + words.slice(0, n).join('-');
      const p = list.find((x) => x.name === name);
      if (p) return { plugin: p, args: argv.slice(n) };
    }
    return null;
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
      const kcur = KC && KC.cur;
      if (kcur && kcur.server && !LAB_SERVERS.test(kcur.server)) {
        const hp = kcur.server.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
        const host = /:\d+$/.test(hp) ? hp : hp + ':443';
        throw new Fail('Unable to connect to the server: dial tcp ' + host + ': i/o timeout');
      }
      if (kcur && kcur.authErr && !(F && (F.as || F['as-group']))) throw new Fail(kcur.authErr);
      if (!c.apiUp()) {
        const t = new Date(c.time);
        const stamp = 'E' + String(t.getUTCMonth() + 1).padStart(2, '0') + String(t.getUTCDate()).padStart(2, '0') + ' ' + t.toISOString().slice(11, 23) + '000   ' + (4000 + (c.seq % 900));
        const host = 'https://172.30.1.2:6443';
        for (let i = 0; i < 5; i++) err(stamp + ' memcache.go:265] "Unhandled Error" err="couldn\'t get current server API group list: Get \\"' + host + '/api?timeout=32s\\": dial tcp 172.30.1.2:6443: connect: connection refused"\n');
        throw new Fail('The connection to the server 172.30.1.2:6443 was refused - did you specify the right host or port?');
      }
    };

    // справка команды: kubectl create clusterrole -h, … --help, kubectl help rollout undo
    {
      const dd = argv.indexOf('--');
      const head = dd < 0 ? argv : argv.slice(0, dd);
      const words = cmd === 'help' ? argv.slice(1).filter((a) => !a.startsWith('-')) : head.includes('-h') || head.includes('--help') ? head.filter((a) => !a.startsWith('-')) : null;
      const text = words && words.length ? cmdHelp(words) : null;
      if (text) {
        out(text);
        return 0;
      }
    }
    if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
      out(HELP);
      return 0;
    }
    if (cmd === 'version' && argv.includes('--client') && !argv.some((a) => /^(-o|--output)/.test(a))) {
      ctx._log = { cmd, pos: [], flags: ['client'] };
      out('Client Version: ' + K.K8S_VERSION + '\nKustomize Version: v5.7.1\n');
      return 0;
    }
    // плагин: kubectl foo → kubectl-foo в $PATH (встроенные команды важнее)
    if (cmd && !KNOWN_CMDS.includes(cmd) && !cmd.startsWith('-') && ctx.runScript) {
      const pl = findPlugin(c, fs, ctx, argv);
      if (pl) {
        ctx._log = { cmd, pos: argv.slice(1, 4).filter((a) => !a.startsWith('-')), flags: [], plugin: pl.plugin.path };
        return ctx.runScript(pl.plugin.path, pl.args);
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
    ctx._log = { cmd, pos: A.pos.slice(0, 3), flags: Object.keys(F).sort() };
    // kubeconfig: $KUBECONFIG или --kubeconfig; без файла (или без текущего контекста) kubectl идёт на localhost:8080
    const KC = { files: kcFiles(fs, ctx.env, F.kubeconfig, ctx.cwd) };
    KC.merged = kcMerge(KC.files);
    const noKc = !KC.files.some((f) => f.obj);
    if (F.kubeconfig && cmd !== 'config' && !KC.files[0].obj) {
      err('error: stat ' + F.kubeconfig + ': no such file or directory\n');
      return 1;
    }
    KC.cur = kcResolve(c, KC.merged, fs, { context: cmd === 'config' ? null : F.context, cluster: F.cluster && cmd !== 'config' && !['create', 'set'].includes(cmd) ? F.cluster : null, user: cmd === 'config' || ['create', 'set'].includes(cmd) ? null : F.user, token: cmd === 'config' ? null : F.token, server: cmd === 'config' ? null : F.server }, ctx.cwd);
    const local = ['completion', 'options', 'config', 'kuberc', 'plugin', 'help'].includes(cmd) || !cmd || (cmd === 'version' && F.client) || (cmd === 'kustomize');
    if (!local && KC.cur.ctxErr) {
      err(KC.cur.ctxErr + '\n');
      return 1;
    }
    if (!local && (noKc || !KC.cur.server)) {
      const t = new Date(c.time);
      const stamp = 'E' + String(t.getUTCMonth() + 1).padStart(2, '0') + String(t.getUTCDate()).padStart(2, '0') + ' ' + t.toISOString().slice(11, 23) + '000    ' + (2000 + (c.seq % 900));
      for (let i = 0; i < 5; i++) err(stamp + ' memcache.go:265] "Unhandled Error" err="couldn\'t get current server API group list: Get \\"http://localhost:8080/api?timeout=32s\\": dial tcp 127.0.0.1:8080: connect: connection refused"\n');
      err('The connection to the server localhost:8080 was refused - did you specify the right host or port?\n');
      return 1;
    }
    if (KC.cur.user) user = KC.cur.user;
    c._requester = user || null; // для CSR: spec.username — кто отправил запрос
    if (cmd !== 'config') session.ns = KC.cur.ns || 'default';
    if (F.as || F['as-group']) user = K.Cluster.user(F.as, F['as-group'] ? [].concat(F['as-group']) : []);
    const nsFlag = F.namespace;
    const ns = nsFlag || (cmd === 'config' ? session.ns : KC.cur.ns) || 'default';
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
    /** Группы без имён (kubectl scale deploy -l …, rollout restart deployment): имена — по -l, --all или все объекты типа. */
    const fillNames = (groups, whole) => {
      for (const g of groups) {
        if (g.names.length || !(F.selector || F.all || whole)) continue;
        g.names = listObj(g.r, ns, F.selector).map((o) => o.metadata.name);
        g.filled = true;
      }
      return groups;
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
          } else if (collected.length || ((fmt === 'yaml' || fmt === 'json') && !notFoundErrs.length)) printObjs(collected, fmt, // ничего не найдено по именам — только ошибка, как у kubectl
             { single: groups.length === 1 && groups[0].names.length === 1 && !groups[0].all });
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
            if (map[type] !== 'ExternalName' && !ports.length && !(map[type] === 'ClusterIP' && (F['cluster-ip'] || F.clusterip) === 'None')) fail('error: at least one tcp port specifier must be provided');
            const s = { apiVersion: 'v1', kind: 'Service', metadata: { labels: { app: nm }, name: nm }, spec: { ports: ports.length ? ports : undefined, selector: { app: nm }, type: map[type] }, status: { loadBalancer: {} } };
            if (map[type] === 'ExternalName') {
              if (!F['external-name']) fail('error: required flag(s) "external-name" not set');
              s.spec = { externalName: F['external-name'] || F.externalname, type: 'ExternalName' };
            }
            if (F['cluster-ip'] || F.clusterip) s.spec.clusterIP = F['cluster-ip'] || F.clusterip;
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
            let dur = 3600;
            if (F.duration !== undefined) {
              const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(String(F.duration));
              if (!m || !String(F.duration)) fail('error: invalid argument "' + F.duration + '" for "--duration" flag: time: invalid duration "' + F.duration + '"');
              dur = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
              if (dur < 600) fail('error: failed to create token: TokenRequest.authentication.k8s.io "' + name + '" is invalid: spec.expirationSeconds: Invalid value: ' + dur + ': may not specify a duration less than 10 minutes');
            }
            const sa = c.get('ServiceAccount', ns, name);
            const now = Math.floor(c.time / 1000);
            const jti = U.hashStr(name + c.time + c.seq).toString(16).padStart(8, '0');
            const body = U.b64enc(JSON.stringify({ aud: ['https://kubernetes.default.svc.cluster.local'], exp: now + dur, iat: now, iss: 'https://kubernetes.default.svc.cluster.local', jti: jti + '-6c61-4b2a-9f1e-' + jti + '2d3e', 'kubernetes.io': { namespace: ns, serviceaccount: { name, uid: sa.metadata.uid } }, nbf: now, sub: 'system:serviceaccount:' + ns + ':' + name })).replace(/=+$/, '');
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
        if (F.stdin && F.attach !== false) {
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
        const LA = 'kubectl.kubernetes.io/last-applied-configuration';
        if (A.pos[0] === 'set-last-applied') {
          if (!F.filename) fail('error: must specify --filename to set last-applied-configuration\nSee \'kubectl apply set-last-applied -h\' for help and examples');
          const files = readFiles();
          apiCheck();
          for (const f of files) for (const d of docsOf(f)) {
            const r = K.byKind.get(d.kind);
            const o = r && c.get(r.kind, nsOfDoc(d), d.metadata.name);
            if (!o) fail('Error from server (NotFound): ' + (r ? K.qualified(r) : d.kind) + ' "' + d.metadata.name + '" not found');
            const ann = o.metadata.annotations || {};
            if (!ann[LA] && !F['create-annotation']) fail('error: no last-applied-configuration annotation found on resource: ' + d.metadata.name + ', to create the annotation, run the command with --create-annotation');
            const clean = JSON.parse(JSON.stringify(d));
            if (clean.metadata && clean.metadata.annotations) {
              delete clean.metadata.annotations[LA];
              if (!Object.keys(clean.metadata.annotations).length) delete clean.metadata.annotations;
            }
            if (F['dry-run'] && F['dry-run'] !== 'none') {
              out(refOf(o) + ' configured (dry run)\n');
              continue;
            }
            authz('patch', r, nsOfDoc(d), o.metadata.name);
            const upd = JSON.parse(JSON.stringify(o));
            upd.metadata.annotations = Object.assign({}, upd.metadata.annotations, { [LA]: JSON.stringify(clean) + '\n' });
            c.update(upd, { namespace: nsOfDoc(d) });
            out(refOf(o) + ' configured\n');
          }
          return 0;
        }
        if (A.pos[0] === 'edit-last-applied' || A.pos[0] === 'view-last-applied') {
          const g = A.pos.length > 1 ? targets(A.pos.slice(1))[0] : null;
          if (!g) fail('error: one or more resources must be specified as <resource> <name> or <resource>/<name>');
          apiCheck();
          const o = getObj(g.r, g.names[0], ns);
          const la = (o.metadata.annotations || {})[LA];
          if (!la) fail('error: no last-applied-configuration annotation found on resource: ' + o.metadata.name);
          if (A.pos[0] === 'view-last-applied') {
            out(F.output === 'json' ? JSON.stringify(JSON.parse(la), null, 2) + '\n' : DV.yaml.stringify(JSON.parse(la)));
            return 0;
          }
          authz('patch', g.r, ns, o.metadata.name);
          const header = '# Please edit the \'last-applied-configuration\' annotations below.\n# Lines beginning with a \'#\' will be ignored, and an empty file will abort the edit.\n#\n';
          const original = DV.yaml.stringify(JSON.parse(la));
          const tmp = '/tmp/kubectl-edit-' + (U.hashStr(o.metadata.uid + c.time + 'la') % 9000000000 + 1000000000) + '.yaml';
          const save = (text) => {
            const body = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
            if (!body.trim()) return { done: 'Edit cancelled, no changes made.\n', isErr: true };
            let obj;
            try {
              obj = DV.yaml.parse(body);
            } catch (e) {
              return { reopen: header + '# The edited file had a syntax error: error converting YAML to JSON: ' + e.message + '\n#\n' + body };
            }
            if (JSON.stringify(U.sortKeys(obj)) === JSON.stringify(U.sortKeys(DV.yaml.parse(original)))) return { done: 'Edit cancelled, no changes made.\n' };
            const live = c.get(g.r.kind, ns, o.metadata.name);
            if (!live) return { done: 'Error from server (NotFound): ' + K.qualified(g.r) + ' "' + o.metadata.name + '" not found\n', isErr: true };
            const upd = JSON.parse(JSON.stringify(live));
            upd.metadata.annotations = Object.assign({}, upd.metadata.annotations, { [LA]: JSON.stringify(obj) + '\n' });
            c.update(upd, { namespace: ns });
            return { done: refOf(live) + ' edited\n' };
          };
          ctx.interactive({ type: 'edit', path: tmp, text: header + original, save, original: header + original });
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
        fillNames(groups);
        if (groups.length && groups.every((g) => !g.names.length)) fail(F.selector || F.all ? 'error: no objects passed to scale' : 'error: resource(s) were provided, but no name was specified');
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
          const pairs = rest.filter((x) => /=/.test(x)).concat([].concat(F.env || []));
          const removes = rest.filter((x) => /^[A-Za-z_][\w]*-$/.test(x)).map((x) => x.slice(0, -1));
          const groups = targets(tgt, { allowAll: false });
          apiCheck();
          for (const g of groups) for (const nm of g.names) {
            const o = getObj(g.r, nm, ns);
            const next = clone(o);
            const spec = o.kind === 'Pod' ? next.spec : next.spec.template.spec;
            if (F.list) {
              for (const ctr of spec.containers) {
                if (F.containers && F.containers !== '*' && F.containers !== ctr.name) continue;
                out('# ' + o.kind + ' ' + o.metadata.name + ', container ' + ctr.name + '\n');
                for (const e of ctr.env || []) {
                  if (e.value !== undefined) out(e.name + '=' + e.value + '\n');
                  else if (e.valueFrom && e.valueFrom.configMapKeyRef) out('# ' + e.name + ' from configmap ' + e.valueFrom.configMapKeyRef.name + ', key ' + e.valueFrom.configMapKeyRef.key + '\n');
                  else if (e.valueFrom && e.valueFrom.secretKeyRef) out('# ' + e.name + ' from secret ' + e.valueFrom.secretKeyRef.name + ', key ' + e.valueFrom.secretKeyRef.key + '\n');
                  else if (e.valueFrom && e.valueFrom.fieldRef) out('# ' + e.name + ' from field path ' + e.valueFrom.fieldRef.fieldPath + '\n');
                }
              }
              continue;
            }
            const fromVars = [];
            if (F.from) {
              const m = /^(configmap|cm|secret)\/(.+)$/.exec(F.from);
              if (!m) fail('error: unknown resource type "' + F.from + '"');
              const isSec = m[1] === 'secret';
              const src = c.get(isSec ? 'Secret' : 'ConfigMap', ns, m[2]);
              if (!src) fail('Error from server (NotFound): ' + (isSec ? 'secrets' : 'configmaps') + ' "' + m[2] + '" not found');
              const want = F.keys ? String(F.keys).split(',') : null;
              const pfx = typeof F.prefix === 'string' ? F.prefix : '';
              for (const key of Object.keys(Object.assign({}, src.data, src.binaryData)).sort()) {
                if (want && !want.includes(key)) continue;
                const ref = { key, name: m[2] };
                fromVars.push({ name: pfx + key.replace(/[^A-Za-z0-9_]/g, '_').toUpperCase(), valueFrom: isSec ? { secretKeyRef: ref } : { configMapKeyRef: ref } });
              }
            }
            for (const ctr of spec.containers) {
              if (F.containers && F.containers !== '*' && F.containers !== ctr.name) continue;
              ctr.env = (ctr.env || []).filter((e) => !removes.includes(e.name));
              for (const fv of fromVars) {
                const i = ctr.env.findIndex((e) => e.name === fv.name);
                if (i >= 0) ctr.env[i] = clone(fv);
                else ctr.env.push(clone(fv));
              }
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
        if (sub === 'selector') {
          const tgt = rest.filter((x) => !/=/.test(x));
          const pairs = rest.filter((x) => /=/.test(x));
          if (!pairs.length && !F.all) fail('error: one selector is required');
          const groups = targets(tgt, { allowAll: false });
          if (!groups.length) fail('error: you must specify resources by --filename when --local is set.\nExample resource specifications include:\n   \'-f rsrc.yaml\'\n   \'--filename=rsrc.json\'');
          apiCheck();
          const sel = {};
          for (const p of pairs.flatMap((x) => x.split(','))) {
            const [k, v] = p.split('=');
            if (!U.LABEL_KEY.test(k) || !U.LABEL_VALUE.test(v || '')) fail('error: invalid selector "' + p + '"');
            sel[k] = v || '';
          }
          for (const g of groups) for (const nm of g.names) {
            const o = getObj(g.r, nm, ns);
            if (o.kind !== 'Service') fail('error: the selector of ' + refOf(o).split('/')[0] + ' is immutable and cannot be changed with kubectl set selector; use kubectl set selector only for services');
            const next = clone(o);
            next.spec.selector = sel;
            c.update(next, { namespace: ns });
            out(refOf(o) + ' selector updated\n');
          }
          return 0;
        }
        if (sub === 'subject') {
          const groups = targets(rest, { allowAll: false });
          if (!groups.length || !groups[0].names.length) fail('error: you must specify resources by --filename when --local is set.');
          const users = [].concat(F.user || []);
          const grps = [].concat(F.group || []);
          const sas = [].concat(F.serviceaccount || []);
          if (!users.length && !grps.length && !sas.length) fail('error: you must specify at least one value of user, group or serviceaccount');
          for (const s of sas) if (!/^[^:]+:[^:]+$/.test(s)) fail('error: serviceaccount must be <namespace>:<name>');
          apiCheck();
          for (const g of groups) for (const nm of g.names) {
            if (!['RoleBinding', 'ClusterRoleBinding'].includes(g.r.kind)) fail('error: can not set subjects for ' + g.r.plural);
            const o = getObj(g.r, nm, ns);
            const next = clone(o);
            const subj = next.subjects || [];
            const add = (x) => {
              if (!subj.some((y) => y.kind === x.kind && y.name === x.name && (y.namespace || '') === (x.namespace || ''))) subj.push(x);
            };
            for (const u of users) add({ apiGroup: 'rbac.authorization.k8s.io', kind: 'User', name: u });
            for (const gr of grps) add({ apiGroup: 'rbac.authorization.k8s.io', kind: 'Group', name: gr });
            for (const s of sas) add({ kind: 'ServiceAccount', name: s.split(':')[1], namespace: s.split(':')[0] });
            next.subjects = subj;
            c.update(next, { namespace: ns });
            out(refOf(o) + ' subjects updated\n');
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
        if (!groups.length) fail('error: required resource not specified');
        apiCheck();
        if (['restart', 'pause', 'resume'].includes(sub)) fillNames(groups, true);
        if (!groups[0].names.length) fail('error: required resource not specified');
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
          if (F.output) {
            const ui = { username: u.name, groups: u.groups.slice() };
            if (/^system:serviceaccount:/.test(u.name)) {
              const [, sns, sname] = /^system:serviceaccount:([^:]+):(.+)$/.exec(u.name);
              const sa = c.get('ServiceAccount', sns, sname);
              if (sa) ui.uid = sa.metadata.uid;
            }
            const obj = { kind: 'SelfSubjectReview', apiVersion: 'authentication.k8s.io/v1', metadata: { creationTimestamp: U.iso(c.time) }, status: { userInfo: ui } };
            printObjs([obj], F.output, { single: true, raw: true });
            return 0;
          }
          const rows = [['ATTRIBUTE', 'VALUE'], ['Username', u.name], ['Groups', '[' + u.groups.join(' ') + ']']];
          out(U.table(null, rows) + '\n');
          return 0;
        }
        if (sub === 'reconcile') {
          if (!F.filename) fail('error: must specify one of -f and -k');
          apiCheck();
          const ruleStr = (r) => '{Verbs:[' + (r.verbs || []).join(' ') + '] APIGroups:[' + (r.apiGroups || []).join(' ') + '] Resources:[' + (r.resources || []).join(' ') + '] ResourceNames:[' + (r.resourceNames || []).join(' ') + '] NonResourceURLs:[' + (r.nonResourceURLs || []).join(' ') + ']}';
          const atoms = (rules) => {
            const outA = [];
            for (const r of rules || []) {
              if (r.nonResourceURLs) {
                for (const u of r.nonResourceURLs) for (const v of r.verbs || []) outA.push({ k: 'n|' + u + '|' + v, rule: { verbs: [v], nonResourceURLs: [u] } });
                continue;
              }
              for (const gr of r.apiGroups || ['']) for (const res2 of r.resources || []) for (const v of r.verbs || []) {
                const names = r.resourceNames && r.resourceNames.length ? r.resourceNames : [''];
                for (const n of names) outA.push({ k: gr + '|' + res2 + '|' + v + '|' + n, g: gr, r: res2, v, n, rule: { verbs: [v], apiGroups: [gr], resources: [res2], resourceNames: n ? [n] : undefined } });
              }
            }
            return outA;
          };
          const covers = (have, a) => have.some((h) => h.k === a.k || (h.g !== undefined && (h.g === '*' || h.g === a.g) && (h.r === '*' || h.r === a.r) && (h.v === '*' || h.v === a.v) && (!h.n || h.n === a.n)));
          const subjStr = (s) => '{Kind:' + s.kind + ' APIGroup:' + (s.apiGroup || '') + ' Name:' + s.name + ' Namespace:' + (s.namespace || '') + '}';
          let code = 0;
          for (const f of readFiles()) for (const d0 of docsOf(f)) {
            if (!d0 || !d0.kind) continue;
            const d = d0.kind === 'List' ? null : d0;
            if (!d || !['Role', 'ClusterRole', 'RoleBinding', 'ClusterRoleBinding'].includes(d.kind)) continue;
            const r = K.byKind.get(d.kind);
            const nsx = r.namespaced ? (d.metadata.namespace || ns) : '';
            const live = c.get(d.kind, nsx, d.metadata.name);
            const lines = [];
            try {
              if (d.kind === 'Role' || d.kind === 'ClusterRole') {
                const want = atoms(d.rules);
                if (!live) {
                  if (!dry) c.create(d, { namespace: nsx || undefined });
                  lines.push('\treconciliation required create', '\tmissing rules added:', ...(d.rules || []).map((x) => '\t\t' + ruleStr(x)));
                } else {
                  const have = atoms(live.rules);
                  const missingRules = (d.rules || []).filter((x) => atoms([x]).some((a) => !covers(have, a)));
                  const extra = F['remove-extra-permissions'] ? have.filter((a) => !covers(want, a)) : [];
                  if (missingRules.length || extra.length) {
                    const next = clone(live);
                    next.rules = F['remove-extra-permissions'] ? clone(d.rules || []) : (live.rules || []).concat(clone(missingRules));
                    if (!dry) c.update(next, { namespace: nsx || undefined });
                    lines.push('\treconciliation required update');
                    if (missingRules.length) lines.push('\tmissing rules added:', ...missingRules.map((x) => '\t\t' + ruleStr(x)));
                    if (extra.length) lines.push('\textra rules removed:', ...extra.map((x) => '\t\t' + ruleStr(x.rule)));
                  }
                }
              } else {
                const key = (s) => s.kind + '|' + s.name + '|' + (s.namespace || '');
                if (!live) {
                  if (!dry) c.create(d, { namespace: nsx || undefined });
                  lines.push('\treconciliation required create', '\tmissing subjects added:', ...(d.subjects || []).map((x) => '\t\t' + subjStr(x)));
                } else if (JSON.stringify(live.roleRef) !== JSON.stringify(d.roleRef)) {
                  if (!dry) {
                    c.remove(d.kind, nsx, d.metadata.name, { grace: 0 });
                    c.create(d, { namespace: nsx || undefined });
                  }
                  lines.push('\treconciliation required recreate', '\tmissing subjects added:', ...(d.subjects || []).map((x) => '\t\t' + subjStr(x)));
                } else {
                  const haveS = new Set((live.subjects || []).map(key));
                  const wantS = new Set((d.subjects || []).map(key));
                  const missing = (d.subjects || []).filter((x) => !haveS.has(key(x)));
                  const extra = F['remove-extra-subjects'] ? (live.subjects || []).filter((x) => !wantS.has(key(x))) : [];
                  if (missing.length || extra.length) {
                    const next = clone(live);
                    next.subjects = (live.subjects || []).filter((x) => !extra.includes(x)).concat(clone(missing));
                    if (!dry) c.update(next, { namespace: nsx || undefined });
                    lines.push('\treconciliation required update');
                    if (missing.length) lines.push('\tmissing subjects added:', ...missing.map((x) => '\t\t' + subjStr(x)));
                    if (extra.length) lines.push('\textra subjects removed:', ...extra.map((x) => '\t\t' + subjStr(x)));
                  }
                }
              }
              out(kindName(r) + '/' + d.metadata.name + ' reconciled' + (dry ? ' (' + dry + ' dry run)' : '') + '\n' + lines.map((l) => l + '\n').join(''));
            } catch (e) {
              if (!(e instanceof K.ApiError)) throw e;
              err(errorText(e) + '\n');
              code = 1;
            }
          }
          return code;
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
            rows = data.flatMap(({ p, u }) => u.containers.map((x) => [p.metadata.name, x.name, x.cpu + 'm', Math.round(x.mem / 1048576) + 'Mi', p.metadata.namespace]));
          } else {
            head = ['NAME', 'CPU(cores)', 'MEMORY(bytes)'];
            rows = data.map(({ p, u }) => [p.metadata.name, u.cpu + 'm', Math.round(u.mem / 1048576) + 'Mi']);
          }
          if (allNs) {
            head.unshift('NAMESPACE');
            rows = F.containers ? rows.map((r) => [r[4], ...r.slice(0, 4)]) : rows.map((r, i) => [data[i].p.metadata.namespace, ...r]);
          } else if (F.containers) {
            rows = rows.map((r) => r.slice(0, 4));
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
        const cond = F.for;
        for (const g of groups) objs.push(...(g.names.length ? g.names.map((n) => (cond === 'delete' ? c.get(g.r.kind, g.r.namespaced ? ns : '', n) : getObj(g.r, n, ns))).filter(Boolean) : listObj(g.r, ns, F.selector)));
        if (!objs.length) {
          if (cond === 'delete') return 0;
          fail('error: no matching resources found');
        }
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
        const files = KC.files;
        const merged = KC.merged;
        const first = files[0];
        const where = (list, name) => files.find((f) => f.obj && kcFind(f.obj, list, name));
        const save = (f) => {
          if (!fs) fail('error: kubeconfig is not writable');
          if (!f.obj) f.obj = kcEmpty();
          fs.write(f.path, kcText(f.obj));
          f.text = fs.read(f.path);
          const m = kcMerge(files);
          const cx = kcFind(m, 'contexts', m['current-context']);
          session.ns = (cx && cx.context && cx.context.namespace) || 'default';
        };
        const upsert = (list, name) => {
          const f = where(list, name) || first;
          if (!f.obj) f.obj = kcEmpty();
          if (!f.obj[list]) f.obj[list] = [];
          let it = kcFind(f.obj, list, name);
          const created = !it;
          if (!it) f.obj[list].push((it = { name, [KC_LISTS[list]]: {} }));
          if (!it[KC_LISTS[list]]) it[KC_LISTS[list]] = {};
          return { f, it, v: it[KC_LISTS[list]], created };
        };
        const flagOne = (k) => (Array.isArray(F[k]) ? F[k][F[k].length - 1] : F[k]);
        const pathOf = (f) => f.name;
        const curName = merged['current-context'];
        if (sub === 'current-context') {
          if (!curName) fail('error: current-context is not set');
          out(curName + '\n');
          return 0;
        }
        if (sub === 'get-contexts') {
          let items = (merged.contexts || []).slice().sort((a, b) => (a.name < b.name ? -1 : 1));
          if (A.pos[1]) {
            items = items.filter((x) => A.pos.slice(1).includes(x.name));
            const miss = A.pos.slice(1).filter((n) => !items.some((x) => x.name === n));
            if (miss.length) {
              if (items.length) out(U.table(F['no-headers'] ? null : ['CURRENT', 'NAME', 'CLUSTER', 'AUTHINFO', 'NAMESPACE'], items.map((x) => [x.name === curName ? '*' : '', x.name, (x.context || {}).cluster || '', (x.context || {}).user || '', (x.context || {}).namespace || ''])) + '\n');
              fail('error: context ' + miss[0] + ' not found');
            }
          }
          if (F.output === 'name') {
            out(items.map((x) => x.name + '\n').join(''));
            return 0;
          }
          if (F.output) fail('error: output must be one of \'\' or \'name\': ' + F.output);
          out(U.table(F['no-headers'] ? null : ['CURRENT', 'NAME', 'CLUSTER', 'AUTHINFO', 'NAMESPACE'], items.map((x) => [x.name === curName ? '*' : '', x.name, (x.context || {}).cluster || '', (x.context || {}).user || '', (x.context || {}).namespace || ''])) + '\n');
          return 0;
        }
        if (sub === 'get-clusters' || sub === 'get-users') {
          const list = sub === 'get-clusters' ? 'clusters' : 'users';
          out('NAME\n' + (merged[list] || []).map((x) => x.name).sort().map((n) => n + '\n').join(''));
          return 0;
        }
        if (sub === 'use-context' || sub === 'use') {
          const name = A.pos[1];
          if (!name) fail('error: Unexpected args: []\nSee \'kubectl config use-context -h\' for help and examples');
          if (!kcFind(merged, 'contexts', name)) fail('error: no context exists with the name: "' + name + '"');
          const f = files.find((x) => x.obj && x.obj['current-context']) || first;
          if (!f.obj) f.obj = kcEmpty();
          f.obj['current-context'] = name;
          save(f);
          out('Switched to context "' + name + '".\n');
          return 0;
        }
        if (sub === 'set-context') {
          let name = A.pos[1];
          if (F.current) {
            if (name) fail('error: you cannot specify both a context name and --current');
            if (!curName) fail('error: no current context is set');
            name = curName;
          }
          if (!name) fail('error: you must specify a non-empty context name or --current');
          const x = upsert('contexts', name);
          if (F.cluster !== undefined) x.v.cluster = F.cluster || undefined;
          if (F.user !== undefined) x.v.user = flagOne('user') || undefined;
          if (F.namespace !== undefined) x.v.namespace = F.namespace || undefined;
          save(x.f);
          out('Context "' + name + '" ' + (x.created ? 'created' : 'modified') + '.\n');
          return 0;
        }
        if (sub === 'set-cluster') {
          const name = A.pos[1];
          if (!name) fail('error: you must specify a non-empty cluster name');
          const x = upsert('clusters', name);
          if (F.server !== undefined) x.v.server = F.server;
          if (F['tls-server-name'] !== undefined) x.v['tls-server-name'] = F['tls-server-name'];
          if (F['insecure-skip-tls-verify']) {
            x.v['insecure-skip-tls-verify'] = true;
            delete x.v['certificate-authority'];
            delete x.v['certificate-authority-data'];
          }
          if (F['certificate-authority'] !== undefined) {
            const p = F['certificate-authority'];
            const data = fs ? fs.read(norm(p)) : null;
            if (F['embed-certs']) {
              if (data === null) fail('error: could not read certificate-authority data from ' + p + ': open ' + p + ': no such file or directory');
              x.v['certificate-authority-data'] = U.b64enc(data);
              delete x.v['certificate-authority'];
            } else {
              if (data === null) fail('error: could not stat certificate-authority file ' + p + ': stat ' + p + ': no such file or directory');
              x.v['certificate-authority'] = norm(p);
              delete x.v['certificate-authority-data'];
            }
            delete x.v['insecure-skip-tls-verify'];
          }
          save(x.f);
          out('Cluster "' + name + '" set.\n');
          return 0;
        }
        if (sub === 'set-credentials') {
          const name = A.pos[1];
          if (!name) fail('error: you must specify a non-empty user name');
          const x = upsert('users', name);
          for (const k of ['client-certificate', 'client-key']) {
            if (F[k] === undefined) continue;
            const p = F[k];
            const data = fs ? fs.read(norm(p)) : null;
            if (F['embed-certs']) {
              if (data === null) fail('error: error reading ' + k + ' data from ' + p + ': open ' + p + ': no such file or directory');
              x.v[k + '-data'] = U.b64enc(data);
              delete x.v[k];
            } else {
              if (data === null) fail('error: could not stat ' + k + ' file ' + p + ': stat ' + p + ': no such file or directory');
              x.v[k] = norm(p);
              delete x.v[k + '-data'];
            }
          }
          if (F.token !== undefined) x.v.token = F.token;
          if (F.username !== undefined) x.v.username = F.username;
          if (F.password !== undefined) x.v.password = F.password;
          save(x.f);
          out('User "' + name + '" set.\n');
          return 0;
        }
        if (sub === 'delete-context' || sub === 'delete-cluster' || sub === 'delete-user') {
          const what = sub.slice(7);
          const list = what + (what === 'context' ? 's' : 's');
          const name = A.pos[1];
          if (!name) fail('error: Unexpected args: []\nSee \'kubectl config ' + sub + ' -h\' for help and examples');
          const f = where(list, name);
          if (!f) fail('error: cannot delete ' + what + ' ' + name + ', not in ' + pathOf(first));
          f.obj[list] = f.obj[list].filter((x) => x.name !== name);
          if (what === 'context' && curName === name) err('warning: this removed your active context, use "kubectl config use-context" to select a different one\n');
          save(f);
          out('deleted ' + what + ' ' + name + ' from ' + pathOf(f) + '\n');
          return 0;
        }
        if (sub === 'rename-context') {
          const [, from, to] = A.pos;
          if (!from || !to) fail('error: Unexpected args: ' + JSON.stringify(A.pos.slice(1)).replace(/"/g, '').replace(/,/g, ' ') + '\nSee \'kubectl config rename-context -h\' for help and examples');
          const f = where('contexts', from);
          if (!f) fail('error: cannot rename the context "' + from + '", it\'s not in ' + pathOf(first));
          if (kcFind(merged, 'contexts', to)) fail('error: cannot rename the context "' + from + '", the context "' + to + '" already exists in ' + pathOf(where('contexts', to) || first));
          kcFind(f.obj, 'contexts', from).name = to;
          if (f.obj['current-context'] === from) f.obj['current-context'] = to;
          save(f);
          out('Context "' + from + '" renamed to "' + to + '".\n');
          return 0;
        }
        if (sub === 'set' || sub === 'unset') {
          const prop = A.pos[1];
          const val = A.pos[2];
          if (!prop || (sub === 'set' && val === undefined)) fail('error: Unexpected args: ' + '[' + A.pos.slice(1).join(' ') + ']' + '\nSee \'kubectl config ' + sub + ' -h\' for help and examples');
          const parts = prop.split('.');
          const top = parts[0];
          let f = first;
          if (KC_LISTS[top] && parts[1]) f = where(top, parts[1]) || first;
          if (!f.obj) f.obj = kcEmpty();
          if (top === 'current-context' && parts.length === 1) {
            f.obj['current-context'] = sub === 'set' ? val : '';
          } else if (KC_LISTS[top]) {
            if (parts.length < 2) fail('error: can\'t set a map to a value: ' + val);
            const name = parts[1];
            const key = KC_LISTS[top];
            if (!f.obj[top]) f.obj[top] = [];
            let it = kcFind(f.obj, top, name);
            if (sub === 'unset') {
              if (!it) fail('error: current map key `' + name + '` is invalid');
              if (parts.length === 2) f.obj[top] = f.obj[top].filter((x) => x !== it);
              else {
                const field = parts.slice(3).length ? parts.slice(2).join('.') : parts[2];
                if (!it[key] || it[key][field] === undefined) fail('error: current map key `' + field + '` is invalid');
                delete it[key][field];
              }
            } else {
              if (!it) f.obj[top].push((it = { name, [key]: {} }));
              if (!it[key]) it[key] = {};
              if (parts.length < 3) fail('error: can\'t set a map to a value: ' + val);
              const field = parts.slice(2).join('.');
              const allowed = { clusters: ['server', 'certificate-authority', 'certificate-authority-data', 'insecure-skip-tls-verify', 'tls-server-name', 'proxy-url'], contexts: ['cluster', 'user', 'namespace'], users: ['client-certificate', 'client-certificate-data', 'client-key', 'client-key-data', 'token', 'username', 'password'] }[top];
              if (!allowed.includes(field)) fail('error: unable to locate path ' + field + ' under ' + top + '.' + name);
              it[key][field] = field === 'insecure-skip-tls-verify' ? val === 'true' : /-data$/.test(field) && !F['set-raw-bytes'] ? (U.b64dec(val) === null || !/^[A-Za-z0-9+/]*={0,2}$/.test(val) ? fail('error: illegal base64 data at input byte ' + Math.max(0, val.search(/[^A-Za-z0-9+/=]/))) : val) : val;
            }
          } else fail('error: unable to locate path ' + top);
          save(f);
          out('Property "' + prop + '" ' + (sub === 'set' ? 'set' : 'unset') + '.\n');
          return 0;
        }
        if (sub === 'view') {
          let v = clone(merged);
          if (files.length === 1 && first.obj) {
            v = clone(first.obj);
            for (const k of Object.keys(KC_LISTS)) if (!Array.isArray(v[k])) v[k] = null;
          }
          if (F.minify) {
            const name = F.context || v['current-context'];
            const cx = kcFind(v, 'contexts', name);
            if (!cx) fail(name ? 'error: cannot locate context ' + name : 'error: current-context must exist in order to minify');
            v.contexts = [cx];
            v['current-context'] = name;
            const cl = kcFind(v, 'clusters', (cx.context || {}).cluster);
            const us = kcFind(v, 'users', (cx.context || {}).user);
            v.clusters = cl ? [cl] : null;
            v.users = us ? [us] : null;
          }
          if (F.flatten) {
            const emb = (o, k) => {
              if (o && o[k]) {
                const d = fs ? fs.read(norm(o[k])) : null;
                if (d !== null) {
                  o[k + '-data'] = U.b64enc(d);
                  delete o[k];
                }
              }
            };
            for (const x of v.clusters || []) emb(x.cluster, 'certificate-authority');
            for (const x of v.users || []) {
              emb(x.user, 'client-certificate');
              emb(x.user, 'client-key');
            }
          }
          if (!F.raw && !F.flatten) {
            for (const x of v.clusters || []) if (x.cluster && x.cluster['certificate-authority-data']) x.cluster['certificate-authority-data'] = 'DATA+OMITTED';
            for (const x of v.users || []) {
              for (const k of ['client-certificate-data', 'client-key-data']) if (x.user && x.user[k]) x.user[k] = 'DATA+OMITTED';
              if (x.user && x.user.token) x.user.token = 'REDACTED';
              if (x.user && x.user.password) x.user.password = 'REDACTED';
            }
          }
          for (const k of Object.keys(KC_LISTS)) if (Array.isArray(v[k]) && !v[k].length) v[k] = null;
          if (v.preferences === undefined) delete v.preferences;
          const fmt = F.output || 'yaml';
          if (fmt === 'yaml') out(kcText(v));
          else if (fmt === 'json') out(JSON.stringify(v, null, 4) + '\n');
          else if (/^jsonpath/.test(fmt)) out(P.jsonpath(fmt.replace(/^jsonpath=/, ''), v));
          else fail('error: unable to match a printer suitable for the output format "' + fmt + '", allowed formats are: json,jsonpath,jsonpath-as-json,jsonpath-file,name,template,go-template,go-template-file,templatefile,yaml');
          return 0;
        }
        if (!sub) {
          out('Modify kubeconfig files using subcommands like "kubectl config set current-context my-context".\n\nAvailable Commands:\n  current-context   Display the current-context\n  delete-cluster    Delete the specified cluster from the kubeconfig\n  delete-context    Delete the specified context from the kubeconfig\n  delete-user       Delete the specified user from the kubeconfig\n  get-clusters      Display clusters defined in the kubeconfig\n  get-contexts      Describe one or many contexts\n  get-users         Display users defined in the kubeconfig\n  rename-context    Rename a context from the kubeconfig file\n  set               Set an individual value in a kubeconfig file\n  set-cluster       Set a cluster entry in kubeconfig\n  set-context       Set a context entry in kubeconfig\n  set-credentials   Set a user entry in kubeconfig\n  unset             Unset an individual value in a kubeconfig file\n  use-context       Set the current-context in a kubeconfig file\n  view              Display merged kubeconfig settings or a specified kubeconfig file\n\nUsage:\n  kubectl config SUBCOMMAND [options]\n\nUse "kubectl config <command> --help" for more information about a given command.\nUse "kubectl options" for a list of global command-line options (applies to all commands).\n');
          return 0;
        }
        fail('error: unknown command "' + sub + '" for "kubectl config"');
        return 1;
      },

      /* ------------------------------ справочные ------------------------------ */
      version() {
        if (!F.client) apiCheck();
        if (F.output === 'yaml' || F.output === 'json') {
          const ver = () => ({ major: '1', minor: '37', gitVersion: K.K8S_VERSION, gitTreeState: 'clean', compiler: 'gc', platform: 'linux/amd64' });
          const v = { clientVersion: ver(), kustomizeVersion: 'v5.7.1' };
          if (!F.client) v.serverVersion = ver();
          out(F.output === 'yaml' ? DV.yaml.stringify(v) : JSON.stringify(v, null, 2) + '\n');
          return 0;
        }
        out('Client Version: ' + K.K8S_VERSION + '\nKustomize Version: v5.7.1\n' + (F.client ? '' : 'Server Version: ' + K.K8S_VERSION + '\n'));
        return 0;
      },
      'cluster-info'() {
        if (A.pos[0] === 'dump') {
          apiCheck();
          const dir = F['output-directory'];
          const list = (kind, n) => ({ kind: kind + 'List', apiVersion: kind === 'Node' || kind === 'Pod' || kind === 'Service' || kind === 'Event' || kind === 'ReplicationController' ? 'v1' : 'apps/v1', metadata: { resourceVersion: String(c.rv) }, items: c.list(kind, n).map((o) => K.publicView(o)) });
          const nsList = allNs ? c.list('Namespace').map((x) => x.metadata.name) : F.namespaces ? String(F.namespaces).split(',') : ['kube-system', ns];
          const files = [['nodes.json', list('Node')]];
          for (const n of [...new Set(nsList)]) {
            for (const [f, k] of [['events.json', 'Event'], ['replication-controllers.json', 'ReplicationController'], ['services.json', 'Service'], ['daemonsets.json', 'DaemonSet'], ['deployments.json', 'Deployment'], ['replicasets.json', 'ReplicaSet'], ['pods.json', 'Pod']]) files.push([n + '/' + f, list(k, n)]);
            for (const pod of c.list('Pod', n)) for (const ctr of pod.spec.containers) {
              const sim = c.sim[pod.metadata.uid];
              const cs = sim && sim.cs && sim.cs[ctr.name];
              const text = cs && cs.prog ? c.logsOf(pod, ctr, cs) : '';
              files.push([n + '/' + pod.metadata.name + '/logs.txt', { text: '==== START logs for container ' + ctr.name + ' of pod ' + n + '/' + pod.metadata.name + ' ====\n' + text + '==== END logs for container ' + ctr.name + ' of pod ' + n + '/' + pod.metadata.name + ' ====\n' }]);
            }
          }
          if (!dir || dir === '-') {
            for (const [f, d] of files) out(d.text !== undefined ? d.text : JSON.stringify(d, null, 4) + '\n');
            return 0;
          }
          const base = norm(dir);
          for (const [f, d] of files) {
            const path = base + '/' + f;
            fs.mkdir(path.replace(/\/[^/]+$/, ''));
            fs.write(path, d.text !== undefined ? d.text : JSON.stringify(d, null, 4) + '\n');
          }
          out('Cluster info dumped to ' + dir + '\n');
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
        out(U.table(F['no-headers'] ? null : ['NAME', 'SHORTNAMES', 'APIVERSION', 'NAMESPACED', 'KIND'].concat(wide ? ['VERBS'] : []), list.map((r) => [r.plural, r.short.join(','), K.apiVersionOf(r), r.namespaced ? 'true' : 'false', r.kind].concat(wide ? [verbs(r)] : []))) + '\n');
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
        if (F.output && F.output !== 'wide') {
          if (F.output === 'yaml' || F.output === 'json') {
            const data = { apiVersion: 'v1', items: items.map((o) => K.publicView(o)), kind: 'EventList', metadata: {} };
            out(F.output === 'yaml' ? DV.yaml.stringify(data) : JSON.stringify(U.sortKeys(data), null, 4) + '\n');
          } else printObjs(items, F.output);
          return 0;
        }
        if (!items.length) {
          err(allNs ? 'No events found.\n' : 'No events found in ' + ns + ' namespace.\n');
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
      /* ------------------------------ cp: файлы между узлом и контейнером (через tar в контейнере) ------------------------------ */
      cp() {
        const [src, dst] = A.pos;
        if (!src || !dst || A.pos.length > 2) fail('error: source and destination are required');
        const spec = (s) => {
          const i = s.indexOf(':');
          if (i <= 0 || s.slice(0, i).includes('/') && s.slice(0, i).split('/').length > 2) return { local: s };
          const head = s.slice(0, i);
          const parts = head.split('/');
          return parts.length === 2 ? { ns: parts[0], pod: parts[1], path: s.slice(i + 1) } : { ns, pod: head, path: s.slice(i + 1) };
        };
        const S = spec(src);
        const D = spec(dst);
        if (S.local !== undefined && D.local !== undefined) fail('error: one of src or dest must be a local file specification');
        if (S.local === undefined && D.local === undefined) fail('error: one of src or dest must be a local file specification');
        const R = S.local === undefined ? S : D;
        if (!R.path) fail('error: remote path cannot be empty');
        apiCheck();
        const pod = getObj(K.byKind.get('Pod'), R.pod, R.ns);
        authz('create', K.byKind.get('Pod'), R.ns, pod.metadata.name, 'exec');
        let cname = F.container;
        if (!cname) {
          cname = (pod.metadata.annotations || {})['kubectl.kubernetes.io/default-container'] || pod.spec.containers[0].name;
          if (pod.spec.containers.length > 1) err('Defaulted container "' + cname + '" out of: ' + pod.spec.containers.map((x) => x.name).join(', ') + '\n');
        } else if (!pod.spec.containers.some((x) => x.name === cname)) fail('Error from server (BadRequest): container ' + cname + ' is not valid for pod ' + pod.metadata.name);
        const cs = (pod.status.containerStatuses || []).find((s) => s.name === cname);
        if (!cs || !cs.state || !cs.state.running) fail('error: Internal error occurred: unable to upgrade connection: container not found ("' + cname + '")');
        const ctr = pod.spec.containers.find((x) => x.name === cname);
        const probe = c.execIn(pod, cname, ['tar', '--version'], {});
        if (probe.noExec) fail('error: Internal error occurred: error executing command in container: failed to exec in container: failed to start exec "' + U.hashStr(pod.metadata.uid + c.time).toString(16) + '": ' + probe.err.trim());
        const cfs = c.containerFs(pod, ctr);
        const busy = (K.imageInfo(ctr.image).def || {}).kind === 'busybox';
        const rpath = (p) => K.norm(p, '/');
        if (S.local !== undefined) {
          // узел → контейнер
          const lp = norm(S.local);
          const isDir = fs.isDir(lp);
          if (!isDir && fs.read(lp) === null) fail('error: ' + S.local + ' doesn\'t exist in local filesystem');
          let target = rpath(D.path);
          if (cfs.isDir(target) && !/\/$/.test(D.path)) target = target.replace(/\/$/, '') + '/' + lp.split('/').pop();
          else if (/\/$/.test(D.path)) target = target.replace(/\/$/, '') + '/' + lp.split('/').pop();
          const files = [];
          if (isDir) {
            const walk = (d, rel) => {
              for (const n of fs.list(d)) {
                const full = d + '/' + n;
                if (fs.isDir(full)) walk(full, rel + '/' + n);
                else files.push([full, target + rel + '/' + n]);
              }
            };
            walk(lp, '');
          } else files.push([lp, target]);
          for (const [from, to] of files) {
            const e = cfs.write(to, fs.read(from));
            if (e) {
              err('tar: ' + to.replace(/^\//, '') + ': Cannot open: ' + (/Read-only/.test(e) ? 'Read-only file system' : 'Permission denied') + '\ntar: Exiting with failure status due to previous errors\ncommand terminated with exit code 2\n');
              return 1;
            }
          }
          return 0;
        }
        // контейнер → узел
        const rp = rpath(S.path);
        const isDir = cfs.isDir(rp);
        if (!isDir && cfs.read(rp) === null) {
          err((busy ? "tar: can't open '" + rp + "': No such file or directory\n" : "tar: Removing leading `/' from member names\ntar: " + rp + ': Cannot stat: No such file or directory\ntar: Exiting with failure status due to previous errors\n') + 'command terminated with exit code ' + (busy ? 1 : 2) + '\n');
          return 1;
        }
        if (busy && /^\//.test(S.path)) err('tar: removing leading \'/\' from member names\n');
        let target = norm(D.local);
        if (!isDir) {
          if (fs.isDir(target)) target = target.replace(/\/$/, '') + '/' + rp.split('/').pop();
          fs.write(target, cfs.read(rp));
          return 0;
        }
        fs.mkdir(target);
        const walk = (d, rel) => {
          for (const n of cfs.list(d)) {
            const full = (d === '/' ? '' : d) + '/' + n;
            if (cfs.isDir(full)) {
              fs.mkdir(target + rel + '/' + n);
              walk(full, rel + '/' + n);
            } else {
              const v = cfs.read(full);
              if (v !== null) fs.write(target + rel + '/' + n, v);
            }
          }
        };
        walk(rp, '');
        return 0;
      },
      /* ------------------------------ attach: к главному процессу контейнера ------------------------------ */
      attach() {
        const target = A.pos[0];
        if (!target) fail('error: expected POD, TYPE/NAME, or TYPE NAME, (1) arguments\nSee \'kubectl attach -h\' for help and examples');
        apiCheck();
        let pod;
        if (target.includes('/')) {
          const [t, n] = target.split('/');
          const r = res(t);
          const o = getObj(r, n, ns);
          if (r.kind === 'Pod') pod = o;
          else {
            const pods = c.list('Pod', ns, o.spec.selector && (o.spec.selector.matchLabels ? o.spec.selector : { matchLabels: o.spec.selector })).filter((p) => p.status.phase === 'Running');
            if (!pods.length) fail('error: timed out waiting for the condition');
            pod = pods[0];
          }
        } else pod = getObj(K.byKind.get('Pod'), target, ns);
        authz('create', K.byKind.get('Pod'), ns, pod.metadata.name, 'attach');
        let cname = F.container;
        if (!cname) {
          cname = (pod.metadata.annotations || {})['kubectl.kubernetes.io/default-container'] || pod.spec.containers[0].name;
          if (pod.spec.containers.length > 1) err('Defaulted container "' + cname + '" out of: ' + pod.spec.containers.map((x) => x.name).join(', ') + '\n');
        }
        const ctr = pod.spec.containers.find((x) => x.name === cname);
        if (!ctr) fail('error: container ' + cname + ' not found in pod ' + pod.metadata.name);
        if (pod.status.phase === 'Succeeded' || pod.status.phase === 'Failed') fail('error: cannot attach a container in a completed pod; current phase is ' + pod.status.phase);
        const cs = (pod.status.containerStatuses || []).find((s) => s.name === cname);
        if (!cs || !cs.state || !cs.state.running) fail('error: pod ' + pod.metadata.name + ' does not have a running container ' + cname);
        out('All commands and output from this session will be recorded in container logs, including credentials and sensitive information passed through the command prompt.\nIf you don\'t see a command prompt, try pressing enter.\n');
        const argvC = [].concat(ctr.command || [], ctr.args || []);
        const shell = argvC.length && ['sh', 'bash', 'ash'].includes(String(argvC[0]).split('/').pop()) && argvC.length === 1
          || !argvC.length && ['debian', 'busybox'].includes((K.imageInfo(ctr.image).def || {}).kind) && ['sh', '/bin/sh', 'bash', '/bin/bash'].includes(String((K.imageInfo(ctr.image).def || {}).cmd && K.imageInfo(ctr.image).def.cmd[0]));
        if (F.stdin && F.tty && ctx.interactive) {
          if (!ctr.stdin || !ctr.tty) err('Unable to use a TTY - container ' + cname + ' did not allocate one\n');
          else if (shell) {
            ctx.interactive({ type: 'attach', ns, pod: pod.metadata.name, container: cname, shell: String(argvC[0] || 'sh').split('/').pop() });
            return 0;
          }
        }
        // без терминала: вывод главного процесса, пока ученик смотрит (в эмуляторе — 3 секунды модельного времени)
        const st0 = (c.sim[pod.metadata.uid] || {}).cs || {};
        const before = st0[cname] && st0[cname].prog ? c.logsOf(pod, ctr, st0[cname]) : '';
        c.tick(3);
        const p2 = c.get('Pod', pod.metadata.namespace, pod.metadata.name) || pod;
        const st1 = (c.sim[p2.metadata.uid] || {}).cs || {};
        const after = st1[cname] && st1[cname].prog ? c.logsOf(p2, ctr, st1[cname]) : '';
        out(after.startsWith(before) ? after.slice(before.length) : after.split('\n').slice(-4).join('\n'));
        err(RU('(эмулятор: attach показал вывод за 3 секунды; в настоящем терминале он идёт до Ctrl+C)\n'));
        return 0;
      },
      'port-forward'() {
        const target = A.pos[0];
        const specs = A.pos.slice(1);
        if (!target || !specs.length) fail('error: TYPE/NAME and list of ports are required for port-forward\nSee \'kubectl port-forward -h\' for help and examples');
        apiCheck();
        let pod;
        let svc = null;
        const tn = target.includes('/') ? target.split('/') : ['pod', target];
        const r = res(tn[0]);
        const o = getObj(r, tn[1], ns);
        if (r.kind === 'Pod') pod = o;
        else {
          if (r.kind === 'Service') svc = o;
          const sel = r.kind === 'Service' ? { matchLabels: o.spec.selector || {} } : o.spec.selector;
          const pods = c.list('Pod', ns, sel).filter((p) => !p.metadata.deletionTimestamp).sort((a, b) => (a.status.phase === 'Running' ? 0 : 1) - (b.status.phase === 'Running' ? 0 : 1));
          if (!pods.length) fail('error: no matching pods found');
          pod = pods[0];
        }
        authz('create', K.byKind.get('Pod'), ns, pod.metadata.name, 'portforward');
        if (pod.status.phase !== 'Running') fail('error: unable to forward port because pod is not running. Current status=' + pod.status.phase);
        const addrs = String(F.address || 'localhost').split(',').map((a) => (a === 'localhost' ? '127.0.0.1' : a));
        const pairs = specs.map((sp) => {
          const m = /^(\d*):?(\S+)?$/.exec(sp);
          let local = sp.includes(':') ? m[1] : m[1];
          let remote = sp.includes(':') ? m[2] : m[1];
          if (!remote) fail('error: Error parsing local port \'' + sp + '\'');
          let rport = remote;
          if (svc) {
            const sp2 = (svc.spec.ports || []).find((p) => String(p.port) === String(remote) || p.name === remote);
            if (!sp2) fail('error: Service ' + svc.metadata.name + ' does not have a service port ' + remote);
            rport = sp2.targetPort !== undefined ? sp2.targetPort : sp2.port;
          }
          if (!/^\d+$/.test(String(rport))) {
            const cp = pod.spec.containers.flatMap((x) => x.ports || []).find((p) => p.name === rport);
            if (!cp) fail('error: Pod \'' + pod.metadata.name + '\' does not have a named port \'' + rport + '\'');
            rport = cp.containerPort;
          }
          if (local === '') local = String(30000 + (U.hashStr(pod.metadata.name + c.time + sp) % 30000));
          if (!svc && !sp.includes(':')) local = String(remote);
          return { local: Number(local), remote: Number(rport) };
        });
        const node = ctx.host || 'controlplane';
        const fw = (c.sim.forwards || (c.sim.forwards = [])).filter((x) => x.node === node);
        for (const p of pairs) {
          if (fw.some((x) => x.port === p.local)) {
            err('Unable to listen on port ' + p.local + ': Listeners failed to create with the following errors: [unable to create listener: Error listen tcp4 ' + addrs[0] + ':' + p.local + ': bind: address already in use]\n');
            fail('error: unable to listen on any of the requested ports: [{' + p.local + ' ' + p.remote + '}]');
          }
        }
        for (const p of pairs) for (const a of addrs) out('Forwarding from ' + a + ':' + p.local + ' -> ' + p.remote + '\n');
        if (!ctx.bg) {
          err(RU('(эмулятор: port-forward занимает терминал до Ctrl+C, поэтому здесь он сразу завершается. Запустите его в фоне — добавьте « &» в конце команды — и обращайтесь к localhost:порт из этого терминала; остановить — kill %1)\n'));
          return 0;
        }
        for (const p of pairs) c.sim.forwards.push({ node, port: p.local, kind: 'pf', ns, pod: pod.metadata.name, cport: p.remote, addrs, job: ctx.bg.id });
        return 0;
      },
      proxy() {
        apiCheck();
        const node = ctx.host || 'controlplane';
        const port = F.port !== undefined ? Number(F.port) : 8001;
        const p = port === 0 ? 30000 + (U.hashStr('proxy' + c.time) % 30000) : port;
        const addr = F.address || '127.0.0.1';
        const prefix = ('/' + String(F['api-prefix'] || '/').replace(/^\/+|\/+$/g, '') + '/').replace(/^\/\/$/, '/');
        if ((c.sim.forwards || []).some((x) => x.node === node && x.port === p)) fail('error: listen tcp ' + addr + ':' + p + ': bind: address already in use');
        out('Starting to serve on ' + addr + ':' + p + '\n');
        if (!ctx.bg) {
          err(RU('(эмулятор: kubectl proxy занимает терминал до Ctrl+C, поэтому здесь он сразу завершается. Запустите его в фоне — добавьте « &» в конце команды — и обращайтесь к localhost:порт; остановить — kill %1)\n'));
          return 0;
        }
        (c.sim.forwards || (c.sim.forwards = [])).push({ node, port: p, kind: 'proxy', prefix, user: user ? user.name : null, groups: user ? user.groups : null, job: ctx.bg.id });
        return 0;
      },
      debug() {
        const target = A.pos[0];
        if (!target && !F.filename) fail('error: you must specify at least one pod or node');
        apiCheck();
        const image = F.image;
        const it = !!(F.stdin && F.tty);
        const cmdv = A.dash || [];
        const sfx = () => c.suffix(5);
        const waitRun = (nsx, name) => waitFor(() => {
          const x = c.get('Pod', nsx, name);
          return x && x.status.phase === 'Running' ? x : null;
        }, 60);
        const hdr = 'All commands and output from this session will be recorded in container logs, including credentials and sensitive information passed through the command prompt.\nIf you don\'t see a command prompt, try pressing enter.\n';
        const profile = F.profile || 'legacy';
        if (!['legacy', 'general', 'baseline', 'netadmin', 'restricted', 'sysadmin'].includes(profile)) fail('error: unknown profile: ' + profile);
        // узел: под с корнем узла в /host, сеть и процессы узла
        const nm = /^(node|nodes|no)\/(.+)$/.exec(target || '');
        if (nm) {
          if (!image) fail('error: --image is required for node debugging');
          const node = getObj(K.byKind.get('Node'), nm[2], '');
          const name = 'node-debugger-' + node.metadata.name + '-' + sfx();
          const ctr = { name: 'debugger', image, imagePullPolicy: 'IfNotPresent', terminationMessagePolicy: 'File', volumeMounts: [{ name: 'host-root', mountPath: '/host' }] };
          if (cmdv.length) ctr.command = cmdv;
          if (F.stdin) ctr.stdin = true;
          if (F.tty) ctr.tty = true;
          if (profile === 'sysadmin') ctr.securityContext = { privileged: true };
          if (profile === 'netadmin') ctr.securityContext = { capabilities: { add: ['NET_ADMIN', 'NET_RAW'] } };
          const pod = { apiVersion: 'v1', kind: 'Pod', metadata: { name, namespace: ns, labels: { 'app.kubernetes.io/managed-by': 'kubectl-debug' } }, spec: { nodeName: node.metadata.name, restartPolicy: 'Never', hostNetwork: profile !== 'baseline' && profile !== 'restricted', hostPID: profile !== 'baseline' && profile !== 'restricted', hostIPC: profile !== 'baseline' && profile !== 'restricted', containers: [ctr], volumes: [{ name: 'host-root', hostPath: { path: '/', type: '' } }], tolerations: [{ operator: 'Exists' }] } };
          c.create(pod, { namespace: ns });
          out('Creating debugging pod ' + name + ' with container debugger on node ' + node.metadata.name + '.\n');
          if (it && ctx.interactive) {
            if (!waitRun(ns, name)) fail('error: timed out waiting for the condition');
            out(hdr);
            ctx.interactive({ type: 'attach', ns, pod: name, container: 'debugger', shell: 'sh' });
          }
          return 0;
        }
        const pname = (target || '').replace(/^(pod|pods|po)\//, '');
        const pod = getObj(K.byKind.get('Pod'), pname, ns);
        // копия пода (--copy-to): с другим образом, командой или с отладочным контейнером
        if (F['copy-to']) {
          const copy = { apiVersion: 'v1', kind: 'Pod', metadata: { name: F['copy-to'], namespace: ns, labels: F['same-node'] ? clone(pod.metadata.labels || {}) : undefined }, spec: clone(pod.spec) };
          if (!F['keep-labels']) delete copy.metadata.labels;
          delete copy.spec.nodeName;
          if (F['same-node']) copy.spec.nodeName = pod.spec.nodeName;
          delete copy.spec.ephemeralContainers;
          copy.spec.containers = copy.spec.containers.map((x) => {
            const y = clone(x);
            delete y.livenessProbe;
            delete y.readinessProbe;
            delete y.startupProbe;
            return y;
          });
          if (F['share-processes'] !== false) copy.spec.shareProcessNamespace = true;
          for (const kv of [].concat(F['set-image'] || [])) for (const part of String(kv).split(',')) {
            const [cn, img] = part.split('=');
            for (const x of copy.spec.containers) if (cn === '*' || x.name === cn) x.image = img;
            if (cn !== '*' && !copy.spec.containers.some((x) => x.name === cn)) fail('error: unable to find container named "' + cn + '"');
          }
          let dbg = null;
          const existing = F.container && copy.spec.containers.find((x) => x.name === F.container);
          if (existing && !image) {
            if (cmdv.length) {
              existing.command = cmdv;
              delete existing.args;
            }
            if (F.stdin) existing.stdin = true;
            if (F.tty) existing.tty = true;
            dbg = existing.name;
          } else if (image || cmdv.length) {
            if (!image) fail('error: --image is required when the target container does not exist');
            const name = F.container || 'debugger-' + sfx();
            if (!F.container) out('Defaulting debug container name to ' + name + '.\n');
            const x = { name, image, imagePullPolicy: 'IfNotPresent', terminationMessagePolicy: 'File' };
            if (cmdv.length) x.command = cmdv;
            if (F.stdin) x.stdin = true;
            if (F.tty) x.tty = true;
            copy.spec.containers.push(x);
            dbg = name;
          }
          c.create(copy, { namespace: ns });
          if (it && ctx.interactive && dbg) {
            if (!waitRun(ns, copy.metadata.name)) fail('error: timed out waiting for the condition');
            out(hdr);
            ctx.interactive({ type: 'attach', ns, pod: copy.metadata.name, container: dbg, shell: 'sh' });
          }
          return 0;
        }
        // эфемерный контейнер в работающем поде
        if (!image) fail('error: --image is required for ephemeral containers');
        if (pod.status.phase !== 'Running') fail('error: ephemeral containers are disabled for this cluster or the pod is not running (phase ' + pod.status.phase + ')');
        if (F.target && !pod.spec.containers.some((x) => x.name === F.target)) fail('error: container "' + F.target + '" not found in pod "' + pod.metadata.name + '"');
        const name = F.container || 'debugger-' + sfx();
        if ([...pod.spec.containers, ...(pod.spec.ephemeralContainers || [])].some((x) => x.name === name)) fail('Error from server: Pod "' + pod.metadata.name + '" is invalid: spec.ephemeralContainers[' + (pod.spec.ephemeralContainers || []).length + '].name: Duplicate value: "' + name + '"');
        authz('patch', K.byKind.get('Pod'), ns, pod.metadata.name, 'ephemeralcontainers');
        if (F.target) out('Targeting container "' + F.target + '". If you don\'t see processes from this container it may be because the container runtime doesn\'t support this feature.\n');
        if (!F.container) out('Defaulting debug container name to ' + name + '.\n');
        const ec = { name, image, imagePullPolicy: 'IfNotPresent', terminationMessagePolicy: 'File', resources: {} };
        if (cmdv.length) ec.command = cmdv;
        if (F.stdin) ec.stdin = true;
        if (F.tty) ec.tty = true;
        if (F.target) ec.targetContainerName = F.target;
        const upd = clone(pod);
        upd.spec.ephemeralContainers = (upd.spec.ephemeralContainers || []).concat([ec]);
        upd.status.ephemeralContainerStatuses = (upd.status.ephemeralContainerStatuses || []).concat([{ name, image, imageID: '', containerID: 'containerd://' + U.hashStr(name + c.time).toString(16).padEnd(16, '0'), ready: false, restartCount: 0, state: cmdv.length && !it ? { terminated: { exitCode: 0, reason: 'Completed', startedAt: c.now(), finishedAt: c.now() } } : { running: { startedAt: c.now() } } }]);
        c.put(upd);
        if (cmdv.length && !it) {
          // команда без терминала: вывод — в журнале эфемерного контейнера
          const live = c.get('Pod', ns, pod.metadata.name);
          const r = c.execIn(live, name, cmdv, {});
          const sim = c.sim[live.metadata.uid] || (c.sim[live.metadata.uid] = {});
          (sim.ephLogs || (sim.ephLogs = {}))[name] = (r.out || '') + (r.err || '');
          return 0;
        }
        if (it && ctx.interactive) {
          out(hdr);
          ctx.interactive({ type: 'attach', ns, pod: pod.metadata.name, container: name, shell: 'sh', ephemeral: true });
        }
        return 0;
      },
      completion() {
        const sh = A.pos[0];
        if (!sh) fail('error: Shell not specified.\nSee \'kubectl completion -h\' for help and examples');
        if (A.pos.length > 1) fail('error: Too many arguments. Expected only the shell type.\nSee \'kubectl completion -h\' for help and examples');
        if (!KTEXT[sh] || sh === 'options') fail('error: Unsupported shell type "' + sh + '".\nSee \'kubectl completion -h\' for help and examples');
        out(KTEXT[sh]);
        return 0;
      },
      options() {
        out(KTEXT.options);
        return 0;
      },
      plugin() {
        const sub = A.pos[0];
        if (sub !== 'list') {
          if (!sub) {
            out('Provides utilities for interacting with plugins.\n\n Plugins provide extended functionality that is not part of the major command-line distribution. Please refer to the documentation and examples for more information about how write your own plugins.\n\n The easiest way to discover and install plugins is via the kubernetes sub-project krew: [krew.sigs.k8s.io]. To install krew, visit https://krew.sigs.k8s.io/docs/user-guide/setup/install\n\nAvailable Commands:\n  list          List all visible plugin executables on a user\'s PATH\n\nUsage:\n  kubectl plugin [flags] [options]\n\nUse "kubectl plugin <command> --help" for more information about a given command.\nUse "kubectl options" for a list of global command-line options (applies to all commands).\n');
            return 0;
          }
          fail('error: unknown command "' + sub + '" for "kubectl plugin"');
        }
        const found = pluginsOnPath(c, fs, ctx);
        if (!found.length) fail('error: unable to find any kubectl plugins in your PATH');
        let warns = 0;
        out('The following compatible plugins are available:\n\n');
        for (const p of found) {
          out((F['name-only'] ? p.name : p.path) + '\n');
          const builtin = KNOWN_CMDS.includes(p.name.replace(/^kubectl-/, '').split('-')[0].replace(/_/g, '-')) && !p.name.replace(/^kubectl-/, '').includes('-');
          if (builtin) {
            out('  - warning: ' + p.name + ' overwrites existing command: "kubectl ' + p.name.replace(/^kubectl-/, '') + '"\n');
            warns++;
          }
          if (!p.exec) {
            out('  - warning: ' + p.path + ' identified as a kubectl plugin, but it is not executable\n');
            warns++;
          }
          if (p.shadow) {
            out('  - warning: ' + p.path + ' is overshadowed by a similarly named plugin: ' + p.shadow + '\n');
            warns++;
          }
        }
        if (warns) fail('error: ' + warns + ' plugin warning' + (warns > 1 ? 's were' : ' was') + ' found');
        return 0;
      },
      kuberc() {
        const sub = A.pos[0];
        const path = (ctx.env && ctx.env.KUBERC) || F.kuberc || '/root/.kube/kuberc';
        const p = norm(path);
        const txt = fs ? fs.read(p) : null;
        const load = () => {
          let o = null;
          try {
            o = txt ? DV.yaml.parse(txt) : null;
          } catch (e) {
            fail('error: failed to parse kuberc file ' + path + ': ' + e.message);
          }
          return o || { apiVersion: 'kubectl.config.k8s.io/v1beta1', kind: 'Preference' };
        };
        const save = (o) => {
          const w = clone(o);
          if (w.aliases === undefined) w.aliases = null;
          fs.write(p, DV.yaml.stringify(w));
          out('Updated ' + path + '\n');
        };
        if (sub === 'view') {
          if (txt === null) {
            out('kuberc file not found at ' + path + '\nWould you like to generate a default kuberc file with recommended options? (y/N): ');
            const ans = String(ctx.stdin || '').trim().toLowerCase();
            if (ans === 'y' || ans === 'yes') {
              save({ apiVersion: 'kubectl.config.k8s.io/v1beta1', kind: 'Preference', aliases: null, defaults: [{ command: 'apply', options: [{ name: 'server-side', default: 'true' }] }, { command: 'delete', options: [{ name: 'interactive', default: 'true' }] }] });
              return 0;
            }
            out('\n');
            err(RU('(в kubectl v1.37.4 ответ «n» здесь приводит к panic — ошибка самой версии; файл не создаётся)\n'));
            return 2;
          }
          const o = load();
          const fmt = F.output || 'yaml';
          if (fmt === 'json') out(JSON.stringify(o, null, 4) + '\n');
          else if (fmt === 'yaml') out(DV.yaml.stringify(o));
          else fail('error: unable to match a printer suitable for the output format "' + fmt + '", allowed formats are: json,yaml');
          return 0;
        }
        if (sub === 'set') {
          const section = F.section;
          if (!section) fail('error: --section is required');
          const o = load();
          const opts = [].concat(F.option || []).map((kv) => {
            const i = String(kv).indexOf('=');
            if (i < 0) fail('error: invalid option format "' + kv + '", expected flag=value');
            return { name: kv.slice(0, i), default: kv.slice(i + 1) };
          });
          if (section === 'defaults') {
            if (!F.command) fail('error: --command is required');
            if (!opts.length) fail('error: at least one --option is required for defaults');
            const list = o.defaults || (o.defaults = []);
            const ex = list.find((d) => d.command === F.command);
            if (ex && !F.overwrite) fail('error: defaults for command "' + F.command + '" already exist, use --overwrite to replace');
            if (ex) ex.options = opts;
            else list.push({ command: F.command, options: opts });
          } else if (section === 'aliases') {
            if (!F.name) fail('error: --name is required when --section=aliases');
            if (!F.command) fail('error: --command is required');
            const list = o.aliases || (o.aliases = []);
            const ex = list.find((a) => a.name === F.name);
            if (ex && !F.overwrite) fail('error: alias "' + F.name + '" already exists, use --overwrite to replace');
            const a = { name: F.name, command: F.command };
            if (opts.length) a.options = opts;
            if (F.prependarg) a.prependArgs = [].concat(F.prependarg);
            if (F.appendarg) a.appendArgs = [].concat(F.appendarg);
            if (ex) Object.keys(ex).forEach((k) => delete ex[k]);
            if (ex) Object.assign(ex, a);
            else list.push(a);
          } else if (section === 'credentialplugin') {
            if (F.policy) o.credentialPluginPolicy = F.policy;
            if (F['allowlist-entry']) o.credentialPluginAllowlist = (o.credentialPluginAllowlist || []).concat([].concat(F['allowlist-entry']).map((e) => Object.fromEntries(String(e).split(',').map((kv) => kv.split('=')))));
          } else fail('error: invalid section "' + section + '", must be one of: defaults, aliases, credentialplugin');
          save(o);
          return 0;
        }
        if (!sub) {
          out('Manage user preferences (kuberc) file.\n\n The kuberc file allows you to customize your kubectl experience.\n\nAvailable Commands:\n  set           Set values in the kuberc configuration\n  view          Display the current kuberc configuration\n\nUsage:\n  kubectl kuberc SUBCOMMAND [flags] [options]\n\nUse "kubectl kuberc <command> --help" for more information about a given command.\nUse "kubectl options" for a list of global command-line options (applies to all commands).\n');
          return 0;
        }
        fail('error: unknown command "' + sub + '" for "kubectl kuberc"');
        return 1;
      },

      certificate() {
        const sub = A.pos[0];
        if (sub !== 'approve' && sub !== 'deny') {
          if (!sub) {
            out('Modify certificate resources.\n\nAvailable Commands:\n  approve       Approve a certificate signing request\n  deny          Deny a certificate signing request\n\nUsage:\n  kubectl certificate SUBCOMMAND [options]\n\nUse "kubectl certificate <command> --help" for more information about a given command.\nUse "kubectl options" for a list of global command-line options (applies to all commands).\n');
            return 0;
          }
          fail('error: unknown command "' + sub + '" for "kubectl certificate"');
        }
        apiCheck();
        const r = K.byKind.get('CertificateSigningRequest');
        let names = A.pos.slice(1).map((n) => n.replace(/^(csr|certificatesigningrequests?(\.certificates\.k8s\.io)?)\//, ''));
        if (F.filename) for (const f of readFiles()) for (const d of docsOf(f)) if (d && d.kind === 'CertificateSigningRequest') names.push(d.metadata.name);
        if (!names.length) fail('error: one or more CSRs must be specified as <name> or -f <filename>');
        const want = sub === 'approve' ? 'Approved' : 'Denied';
        let code = 0;
        for (const n of names) {
          try {
            authz('update', r, '', n, 'approval');
            const o = getObj(r, n, '');
            const conds = ((o.status || {}).conditions || []).slice();
            const other = conds.find((x) => (x.type === 'Approved' || x.type === 'Denied') && x.type !== want);
            if (other && !F.force) {
              err('error: certificate signing request "' + n + '" is already ' + other.type + '\n');
              code = 1;
              continue;
            }
            if (!conds.some((x) => x.type === want)) {
              const now = c.now();
              conds.push({ type: want, status: 'True', reason: sub === 'approve' ? 'KubectlApprove' : 'KubectlDeny', message: 'This CSR was ' + (sub === 'approve' ? 'approved' : 'denied') + ' by kubectl certificate ' + sub + '.', lastUpdateTime: now, lastTransitionTime: now });
              const upd = clone(o);
              upd.status = Object.assign({}, upd.status, { conditions: conds });
              c.put(upd);
              c.reconcile();
            }
            out('certificatesigningrequest.certificates.k8s.io/' + n + ' ' + (sub === 'approve' ? 'approved' : 'denied') + '\n');
          } catch (e) {
            if (!(e instanceof K.ApiError)) throw e;
            err(errorText(e) + '\n');
            code = 1;
          }
        }
        return code;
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
            if (!d.metadata || typeof d.metadata !== 'object' || Array.isArray(d.metadata)) d.metadata = {}; // «metadata:» без полей
            const r = c.resolveKind(d);
            const nsx = nsOfDoc(d);
            if (r.namespaced) {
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
      const nodes = name ? A.pos.map((x) => getObj(K.byKind.get('Node'), x, '')) : listObj(K.byKind.get('Node'), '', F.selector);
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
      if (!ctr && (pod.spec.ephemeralContainers || []).some((x) => x.name === cname)) {
        // эфемерный контейнер kubectl debug: журнал команды
        emitLogs(((c.sim[pod.metadata.uid] || {}).ephLogs || {})[cname] || '', prefix ? '[pod/' + pod.metadata.name + '/' + cname + '] ' : '');
        return 0;
      }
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

  /**
   * Журнал вызовов kubectl в кластере (c.sim.kclog): команда, первые позиционные аргументы,
   * имена флагов и код выхода. По нему тренажёры (drills.js) проверяют, что задача решена нужной командой.
   */
  /**
   * Справка команды или подкоманды по снимку настоящего kubectl (engine/kref.js): описание,
   * подкоманды, флаги, синтаксис — в порядке и формате kubectl. Описаний флагов и примеров
   * в снимке нет — об этом говорит последняя строка. null — справки для такой команды нет.
   */
  function cmdHelp(words) {
    const ref = K.kref && K.kref.commands;
    if (!ref) return null;
    let path = null;
    for (let n = Math.min(words.length, 3); n > 0 && !path; n--) {
      const p = words.slice(0, n).join(' ');
      if (ref[p]) path = p;
    }
    if (!path) return null;
    const r = ref[path];
    const lines = [];
    if (r.short) lines.push(r.short, '');
    const subs = Object.keys(ref).filter((k) => k.startsWith(path + ' ') && k.split(' ').length === path.split(' ').length + 1);
    if (subs.length) {
      const w = Math.max(...subs.map((k) => k.split(' ').pop().length));
      lines.push('Available Commands:');
      for (const k of subs) lines.push('  ' + k.split(' ').pop().padEnd(w + 3) + ref[k].short);
      lines.push('');
    }
    const flags = r.flags.filter((f) => f.startsWith('--'));
    if (flags.length) {
      lines.push('Options:');
      for (const f of flags) {
        const short = r.flags.find((x) => /^-[A-Za-z]$/.test(x) && r.flags.indexOf(x) === r.flags.indexOf(f) - 1);
        lines.push('    ' + (short ? short + ', ' : '') + f);
      }
      lines.push('');
    }
    if (r.usage.length) lines.push('Usage:', ...r.usage.map((u) => '  ' + u), '');
    if (subs.length) lines.push('Use "kubectl ' + path + ' <command> --help" for more information about a given command.');
    lines.push('Use "kubectl options" for a list of global command-line options (applies to all commands).', '');
    lines.push(RU('(эмулятор: краткая справка kubectl ') + K.kref.version + RU(' — описания флагов и примеры есть в справочнике «Команды kubectl» на сайте)'), '');
    return lines.join('\n');
  }

  function kubectlLogged(c, argv, ctx) {
    let code = 1;
    try {
      code = kubectl(c, argv, ctx);
      return code;
    } finally {
      if (ctx._log && c.sim) {
        const log = c.sim.kclog || (c.sim.kclog = []);
        log.push(Object.assign({ code, t: c.time }, ctx._log));
        if (log.length > 300) log.splice(0, log.length - 300);
      }
    }
  }
  K.kubectl = kubectlLogged;
  K.kubectlMerge = merge3;
})(typeof window !== 'undefined' ? window : globalThis);
