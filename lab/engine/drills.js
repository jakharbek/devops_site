/* =====================================================================================
 * DV.k8s.drills — тренажёры по отдельным командам kubectl (раздел «Команды kubectl»).
 *
 * Для каждой команды и подкоманды из справочника kubectl/ — набор шаблонов заданий. Шаблон
 * получает генератор параметров (зерно → имена, namespace, образы, числа) и возвращает задачу
 * в формате задач эмулятора (tasks.js): story, setup(c), checks, hints, solution.
 * К проверкам добавляется «Решено командой kubectl …»: эмулятор ведёт журнал вызовов kubectl
 * (c.sim.kclog, его пишет kubectl.js), и задача засчитывается только если нужная команда
 * действительно выполнена успешно.
 *
 * Идентификатор задачи — kd:<цель>:<номер шаблона>:<зерно> (цель — id статьи или
 * «статья/подкоманда», как якорь #sub-… в справочнике). По нему задача строится заново
 * в любой момент (история, ссылки, пробный экзамен). Тренажёр — вариант пробного экзамена
 * (lab.js): несколько вопросов, у каждого свой кластер, секундомер без ограничения времени, итог в процентах.
 *
 * Строки — только по-русски, как справочник kubectl/ (тренажёры на en/uz не показываются).
 * Тест tests/js/drills.test.js решает каждый шаблон на нескольких зёрнах.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const U = K.util;
  const H = () => K.tasks.helpers;

  /* ------------------------------ цели: команды и подкоманды ------------------------------ */
  // [id, путь команды, подкоманды]; подкоманда — [якорь, путь]
  const TREE = [
    ['create', 'create', [['deployment', 'create deployment'], ['job', 'create job'], ['cronjob', 'create cronjob'], ['configmap', 'create configmap'], ['secret', 'create secret'], ['secret-generic', 'create secret generic'], ['secret-tls', 'create secret tls'], ['secret-docker-registry', 'create secret docker-registry'], ['service', 'create service'], ['service-clusterip', 'create service clusterip'], ['service-nodeport', 'create service nodeport'], ['service-loadbalancer', 'create service loadbalancer'], ['service-externalname', 'create service externalname'], ['ingress', 'create ingress'], ['namespace', 'create namespace'], ['serviceaccount', 'create serviceaccount'], ['token', 'create token'], ['role', 'create role'], ['clusterrole', 'create clusterrole'], ['rolebinding', 'create rolebinding'], ['clusterrolebinding', 'create clusterrolebinding'], ['quota', 'create quota'], ['poddisruptionbudget', 'create poddisruptionbudget'], ['priorityclass', 'create priorityclass']]],
    ['expose', 'expose'],
    ['run', 'run'],
    ['set', 'set', [['image', 'set image'], ['env', 'set env'], ['resources', 'set resources'], ['serviceaccount', 'set serviceaccount'], ['selector', 'set selector'], ['subject', 'set subject']]],
    ['explain', 'explain'],
    ['get', 'get'],
    ['edit', 'edit'],
    ['delete', 'delete'],
    ['rollout', 'rollout', [['status', 'rollout status'], ['history', 'rollout history'], ['undo', 'rollout undo'], ['restart', 'rollout restart'], ['pause', 'rollout pause'], ['resume', 'rollout resume']]],
    ['scale', 'scale'],
    ['autoscale', 'autoscale'],
    ['certificate', 'certificate', [['approve', 'certificate approve'], ['deny', 'certificate deny']]],
    ['cluster-info', 'cluster-info', [['dump', 'cluster-info dump']]],
    ['top', 'top', [['node', 'top node'], ['pod', 'top pod']]],
    ['cordon', 'cordon'],
    ['uncordon', 'uncordon'],
    ['drain', 'drain'],
    ['taint', 'taint'],
    ['describe', 'describe'],
    ['logs', 'logs'],
    ['attach', 'attach'],
    ['exec', 'exec'],
    ['port-forward', 'port-forward'],
    ['proxy', 'proxy'],
    ['cp', 'cp'],
    ['auth', 'auth', [['can-i', 'auth can-i'], ['reconcile', 'auth reconcile'], ['whoami', 'auth whoami']]],
    ['debug', 'debug'],
    ['events', 'events'],
    ['diff', 'diff'],
    ['apply', 'apply', [['view-last-applied', 'apply view-last-applied'], ['set-last-applied', 'apply set-last-applied'], ['edit-last-applied', 'apply edit-last-applied']]],
    ['patch', 'patch'],
    ['replace', 'replace'],
    ['wait', 'wait'],
    ['kustomize', 'kustomize'],
    ['label', 'label'],
    ['annotate', 'annotate'],
    ['completion', 'completion'],
    ['api-resources', 'api-resources'],
    ['api-versions', 'api-versions'],
    ['config', 'config', [['current-context', 'config current-context'], ['use-context', 'config use-context'], ['get-contexts', 'config get-contexts'], ['get-clusters', 'config get-clusters'], ['get-users', 'config get-users'], ['set-context', 'config set-context'], ['set-cluster', 'config set-cluster'], ['set-credentials', 'config set-credentials'], ['rename-context', 'config rename-context'], ['delete-context', 'config delete-context'], ['delete-cluster', 'config delete-cluster'], ['delete-user', 'config delete-user'], ['set', 'config set'], ['unset', 'config unset'], ['view', 'config view']]],
    ['kuberc', 'kuberc', [['set', 'kuberc set'], ['view', 'kuberc view']]],
    ['plugin', 'plugin', [['list', 'plugin list']]],
    ['version', 'version'],
    ['options', 'options'],
  ];
  const TARGETS = [];
  const BY = {};
  for (const [id, path, subs] of TREE) {
    const t = { id, path, parent: null, subs: [] };
    TARGETS.push(t);
    BY[id] = t;
    for (const [a, p] of subs || []) {
      const s = { id: id + '/' + a, path: p, parent: id, subs: [] };
      t.subs.push(s.id);
      TARGETS.push(s);
      BY[s.id] = s;
    }
  }
  // подкоманды с собственными подкомандами: create secret → generic/tls/docker-registry, create service → …
  for (const t of TARGETS) {
    if (t.id === 'create/secret' || t.id === 'create/service') {
      const pre = t.id + '-';
      t.subs = TARGETS.filter((x) => x.id.startsWith(pre)).map((x) => x.id);
    }
  }

  // группы — как в kubectl --help и в справочнике kubectl/; названия статей — tools/kubectl/inventory.mjs
  const GROUPS = [["Основные: создание объектов", ["create", "expose", "run", "set"]], ["Основные: чтение и правка", ["explain", "get", "edit", "delete"]], ["Развёртывание", ["rollout", "scale", "autoscale"]], ["Управление кластером", ["certificate", "cluster-info", "top", "cordon", "uncordon", "drain", "taint"]], ["Диагностика и отладка", ["describe", "logs", "attach", "exec", "port-forward", "proxy", "cp", "auth", "debug", "events"]], ["Декларативная работа", ["diff", "apply", "patch", "replace", "wait", "kustomize"]], ["Метки, аннотации, оболочка", ["label", "annotate", "completion"]], ["Прочие: API, конфигурация, плагины", ["api-resources", "api-versions", "config", "kuberc", "plugin", "version"]], ["Глобальные флаги", ["options"]]];
  const TITLES = {"create": "Создать объект из файла или одной командой", "expose": "Опубликовать под или Deployment как Service", "run": "Запустить под с образом", "set": "Изменить отдельные поля объекта", "explain": "Описание полей ресурса", "get": "Показать объекты", "edit": "Править объект в редакторе", "delete": "Удалить объекты", "rollout": "Управлять выкладкой", "scale": "Изменить число реплик", "autoscale": "Создать HorizontalPodAutoscaler", "certificate": "Одобрить или отклонить CSR", "cluster-info": "Адреса кластера и дамп состояния", "top": "Потребление CPU и памяти", "cordon": "Запретить размещение на узле", "uncordon": "Разрешить размещение на узле", "drain": "Освободить узел перед обслуживанием", "taint": "Taints узлов", "describe": "Подробно об объекте и его событиях", "logs": "Логи контейнера", "attach": "Подключиться к работающему контейнеру", "exec": "Выполнить команду в контейнере", "port-forward": "Пробросить порт к поду", "proxy": "Прокси к API-серверу", "cp": "Копировать файлы в контейнер и из него", "auth": "Проверить права", "debug": "Отладочные контейнеры и копии подов", "events": "События кластера", "diff": "Сравнить манифест с кластером", "apply": "Декларативно применить манифесты", "patch": "Точечно изменить поля", "replace": "Заменить объект целиком", "wait": "Дождаться состояния", "kustomize": "Собрать Kustomize", "label": "Метки объектов", "annotate": "Аннотации объектов", "completion": "Автодополнение в оболочке", "api-resources": "Типы ресурсов API", "api-versions": "Версии групп API", "config": "Kubeconfig: кластеры, пользователи, контексты", "kuberc": "Личные настройки kubectl (kuberc)", "plugin": "Плагины kubectl", "version": "Версии клиента и сервера", "options": "Глобальные флаги"};

  /* ------------------------------ журнал kubectl: «решено нужной командой» ------------------------------ */
  const ALIAS = { deploy: 'deployment', cj: 'cronjob', cm: 'configmap', ns: 'namespace', ing: 'ingress', resourcequota: 'quota', pc: 'priorityclass', pdb: 'poddisruptionbudget', sa: 'serviceaccount', svc: 'service', use: 'use-context', nodes: 'node', no: 'node', pods: 'pod', po: 'pod' };
  // команды, у которых ненулевой код — нормальный ответ (diff: есть отличия; can-i: «no»)
  const OKCODE = { diff: [0, 1], 'auth can-i': [0, 1] };
  function used(c, path) {
    const want = path.split(' ');
    return ((c.sim && c.sim.kclog) || []).some((e) => e.cmd === want[0] && (OKCODE[[e.cmd].concat(e.pos.slice(0, 1)).join(' ')] || OKCODE[e.cmd] || [0]).includes(e.code) && want.slice(1).every((w, i) => {
      const got = e.pos[i];
      return got === w || ALIAS[got] === w;
    }));
  }

  /* ------------------------------ генератор параметров ------------------------------ */
  function picker(seed) {
    const rnd = U.rng(seed >>> 0 || 1);
    const p = {
      rnd,
      int: (a, b) => a + Math.floor(rnd() * (b - a + 1)),
      pick: (arr) => arr[Math.floor(rnd() * arr.length)],
      shuffle: (arr) => {
        const a = arr.slice();
        for (let i = a.length - 1; i > 0; i--) {
          const j = Math.floor(rnd() * (i + 1));
          [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
      },
      take: (arr, n) => p.shuffle(arr).slice(0, n),
      ns: () => p.pick(['shop', 'web', 'team-a', 'billing', 'dev', 'qa', 'ops', 'media']),
      app: () => p.pick(['web', 'api', 'cart', 'auth', 'pay', 'search', 'front', 'catalog', 'orders', 'report']),
      user: () => p.pick(['jane', 'alex', 'maria', 'timur', 'olga', 'dmitry']),
      sa: () => p.pick(['deployer', 'reader', 'ci-bot', 'backup', 'monitor', 'builder']),
      nginx: () => 'nginx:' + p.pick(['1.27', '1.28', '1.29']),
      node: () => p.pick(['node01', 'node02']),
    };
    return p;
  }

  /* ------------------------------ помощники для setup ------------------------------ */
  const ANS = '/opt/answers/';
  function kube(c, text, ns) {
    for (const d of DV.yaml.parseAll(text)) {
      c.create(d, { namespace: ns || (d.metadata && d.metadata.namespace) || 'default', noReconcile: true });
      if (d.kind === 'Namespace') c.reconcile();
    }
    c.reconcile();
  }
  const nsY = (n) => (n === 'default' ? '' : 'apiVersion: v1\nkind: Namespace\nmetadata: {name: ' + n + '}\n---\n');
  function ns(c, n) {
    if (n !== 'default' && !c.get('Namespace', '', n)) kube(c, nsY(n).replace(/---\n$/, ''));
  }
  const labelsY = (l) => '{' + Object.entries(l).map(([k, v]) => k + ': ' + JSON.stringify(String(v))).join(', ') + '}';
  function deploy(c, n, name, img, replicas, extra) {
    ns(c, n);
    const e = extra || {};
    const labels = Object.assign({ app: name }, e.labels || {});
    kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ' + name + '\n  namespace: ' + n + '\n  labels: {app: ' + name + '}\n' + (e.ann ? '  annotations: ' + labelsY(e.ann) + '\n' : '') + 'spec:\n  replicas: ' + replicas + '\n  selector:\n    matchLabels: {app: ' + name + '}\n  template:\n    metadata:\n      labels: ' + labelsY(labels) + '\n    spec:\n' + (e.sa ? '      serviceAccountName: ' + e.sa + '\n' : '') + '      containers:\n      - name: ' + (e.cname || name) + '\n        image: ' + img + '\n' + (e.port ? '        ports:\n        - containerPort: ' + e.port + '\n' + (e.portName ? '          name: ' + e.portName + '\n' : '') : '') + (e.cmd ? '        command: ' + JSON.stringify(e.cmd) + '\n' : ''));
  }
  function pod(c, n, name, img, extra) {
    ns(c, n);
    const e = extra || {};
    const labels = e.labels || { app: name };
    const ctr = (cn, im, cmd) => '  - name: ' + cn + '\n    image: ' + im + '\n' + (cmd ? '    command: ' + JSON.stringify(cmd) + '\n' : '') + (e.port && cn === (e.cname || name) ? '    ports:\n    - containerPort: ' + e.port + '\n' + (e.portName ? '      name: ' + e.portName + '\n' : '') : '') + (e.stdin && cn === (e.cname || name) ? '    stdin: true\n    tty: true\n' : '');
    kube(c, 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: ' + name + '\n  namespace: ' + n + '\n  labels: ' + labelsY(labels) + '\n' + (e.ann ? '  annotations: ' + labelsY(e.ann) + '\n' : '') + 'spec:\n' + (e.node ? '  nodeName: ' + e.node + '\n' : '') + (e.restart ? '  restartPolicy: ' + e.restart + '\n' : '') + '  terminationGracePeriodSeconds: 0\n  containers:\n' + ctr(e.cname || name, img, e.cmd) + (e.side ? ctr(e.side.name, e.side.image, e.side.cmd) : '') + (e.res ? '' : ''));
  }
  function svc(c, n, name, sel, port, target, type) {
    ns(c, n);
    kube(c, 'apiVersion: v1\nkind: Service\nmetadata: {name: ' + name + ', namespace: ' + n + '}\nspec:\n' + (type ? '  type: ' + type + '\n' : '') + '  selector: ' + labelsY(sel) + '\n  ports:\n  - port: ' + port + '\n    targetPort: ' + (target || port) + '\n');
  }
  /** Скрытая команда терминала (подготовка: kubeconfig, файлы, openssl). Журнал kubectl потом очищается. */
  function sh(c, line) {
    const t = new K.Term(c);
    const r = t.exec(line);
    return r.chunks.map((x) => x.s).join('');
  }
  const fsOf = (c) => c.hostFs('controlplane');
  const write = (c, path, text) => {
    const fs = fsOf(c);
    fs.mkdir(path.replace(/\/[^/]+$/, '') || '/');
    fs.write(path, text);
  };
  const read = (c, path) => fsOf(c).read(path);

  /* ------------------------------ помощники для проверок ------------------------------ */
  const get = (c, kind, n, name) => c.get(kind, n, name);
  const yes = (cond, why) => (cond ? true : why);
  const strip = (s) => String(s || '').replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '').split('\n').map((l) => l.replace(/\s+$/, '')).join('\n').trim();
  /** Ответ в файле: точное совпадение (без пробелов по краям и цветов ANSI); set — строки в любом порядке. */
  function answer(file, expect, opts) {
    const o = opts || {};
    return (c) => {
      const got = read(c, file);
      if (got === null) return 'файла ' + file + ' нет';
      const want = typeof expect === 'function' ? expect(c) : expect;
      if (want === null || want === undefined) return 'ответ не удаётся сверить';
      let a = strip(got);
      let b = strip(want);
      if (o.set) {
        a = a.split('\n').map((x) => x.trim()).filter(Boolean).sort().join('\n');
        b = b.split('\n').map((x) => x.trim()).filter(Boolean).sort().join('\n');
      }
      if (o.lower) {
        a = a.toLowerCase();
        b = b.toLowerCase();
      }
      if (a === b) return true;
      if (o.near && a && b) {
        // метрики «дышат» со временем: число с той же единицей, отличие не больше доли near
        const ma = /^(\d+(?:\.\d+)?)([A-Za-z%]*)$/.exec(a);
        const mb = /^(\d+(?:\.\d+)?)([A-Za-z%]*)$/.exec(b);
        if (ma && mb && ma[2] === mb[2] && Math.abs(ma[1] - mb[1]) <= Math.max(2, o.near * mb[1])) return true;
      }
      if (!a) return 'файл ' + file + ' пуст';
      return 'в ' + file + ': «' + (a.length > 80 ? a.slice(0, 80) + '…' : a).replace(/\n/g, ' ⏎ ') + '» — не то, что ожидалось';
    };
  }
  /** Ожидаемый ответ — вывод эталонной команды на копии кластера (как её увидел бы ученик сейчас). */
  function ref(line) {
    return (c) => sh(c.clone(), line);
  }
  /** Ожидаемое содержимое файла: содержит подстроку / регулярное выражение. */
  function fileHas(file, re, what) {
    return (c) => {
      const t = read(c, file);
      if (t === null) return 'файла ' + file + ' нет';
      return yes(re.test(t), 'в ' + file + ' нет ' + what);
    };
  }
  const kcPath = '/root/.kube/config';
  function kc(c, path) {
    try {
      return DV.yaml.parse(read(c, path || kcPath) || '') || {};
    } catch (e) {
      return {};
    }
  }
  const kcItem = (o, list, name) => ((o[list] || []).find((x) => x.name === name) || null);
  const deployImage = (c, n, name, cname) => {
    const d = c.get('Deployment', n, name);
    if (!d) return null;
    const ctr = cname ? d.spec.template.spec.containers.find((x) => x.name === cname) : d.spec.template.spec.containers[0];
    return ctr ? ctr.image : null;
  };
  const ready = (c, n, name, r) => H().deployReady(c, n, name, r);
  const running = (c, n, name) => H().podRunning(c, n, name);
  const lbl = (o, k) => ((o && o.metadata.labels) || {})[k];
  const ann = (o, k) => ((o && o.metadata.annotations) || {})[k];
  const can = (c, user, verb, res, n, group) => H().can(c, user, verb, res, n, group);
  const shown = (o, k, n) => (o ? true : k + ' ' + n + ' не найден');

  /* ------------------------------ шаблоны ------------------------------ */
  const TPL = {};
  /**
   * Шаблон: fn(p) → {title, story, setup(c), checks: [[текст, fn(c)]], sol: [строки], hint?, lvl?, use?}.
   * sol — решение для терминала; строка «# vim: …» — клавиши для открытого редактора (kubectl edit).
   */
  function T(target, fn) {
    (TPL[target] || (TPL[target] = [])).push(fn);
  }

  /* ============================ create ============================ */
  T('create', (p) => {
    const n = p.ns();
    return {
      title: 'Ресурс из манифеста',
      story: `<p>В файле <code>/root/quota.yaml</code> лежит манифест ResourceQuota для namespace <code>${n}</code>. Создайте объект из этого файла командой <code>kubectl create</code> (не <code>apply</code>).</p>`,
      setup(c) {
        ns(c, n);
        write(c, '/root/quota.yaml', `apiVersion: v1\nkind: ResourceQuota\nmetadata:\n  name: team-quota\n  namespace: ${n}\nspec:\n  hard:\n    pods: "10"\n    requests.cpu: "2"\n`);
      },
      checks: [['ResourceQuota team-quota создан', (c) => shown(get(c, 'ResourceQuota', n, 'team-quota'), 'ResourceQuota', 'team-quota')]],
      sol: ['kubectl create -f /root/quota.yaml'],
    };
  });
  T('create', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Заготовка манифеста без создания',
      lvl: 2,
      story: `<p>Подготовьте манифест Deployment <code>${a}</code> (образ <code>nginx:1.28</code>, 2 реплики, namespace <code>${n}</code>) в файле <code>/root/${a}.yaml</code>, не создавая объект в кластере, — с помощью <code>kubectl create … --dry-run=client -o yaml</code>. Затем создайте Deployment из этого файла.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [
        ['Файл /root/' + a + '.yaml — манифест Deployment', (c) => {
          const t = read(c, '/root/' + a + '.yaml');
          if (t === null) return 'файла нет';
          try {
            const d = DV.yaml.parse(t);
            return yes(d.kind === 'Deployment' && d.metadata.name === a, 'в файле не Deployment ' + a);
          } catch (e) {
            return 'файл не читается как YAML';
          }
        }],
        ['Deployment ' + n + '/' + a + ': 2 из 2 готовы', (c) => ready(c, n, a, 2)],
      ],
      sol: [`kubectl create deployment ${a} --image=nginx:1.28 --replicas=2 -n ${n} --dry-run=client -o yaml > /root/${a}.yaml`, `kubectl create -f /root/${a}.yaml`],
    };
  });
  T('create/deployment', (p) => {
    const n = p.ns();
    const a = p.app();
    const img = p.nginx();
    const r = p.int(2, 4);
    return {
      title: 'Deployment одной командой',
      story: `<p>В namespace <code>${n}</code> создайте Deployment <code>${a}</code> с образом <code>${img}</code> и ${r} репликами.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [
        [`Deployment ${n}/${a}: ${r} из ${r} готовы`, (c) => ready(c, n, a, r)],
        ['Образ ' + img, (c) => yes(deployImage(c, n, a) === img, 'образ ' + deployImage(c, n, a))],
      ],
      sol: [`kubectl create deployment ${a} --image=${img} --replicas=${r} -n ${n}`],
    };
  });
  T('create/deployment', (p) => {
    const n = p.ns();
    const a = p.app();
    const port = p.pick([80, 8080]);
    return {
      title: 'Deployment с портом',
      story: `<p>Создайте в namespace <code>${n}</code> Deployment <code>${a}</code>: образ <code>httpd:2.4</code>, одна реплика, контейнер объявляет порт <code>${port}</code> (<code>containerPort</code>).</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [
        [`Deployment ${n}/${a} готов`, (c) => ready(c, n, a, 1)],
        ['containerPort ' + port, (c) => {
          const d = get(c, 'Deployment', n, a);
          const ps = d ? d.spec.template.spec.containers[0].ports || [] : [];
          return yes(ps.some((x) => x.containerPort === port), 'порт не объявлен');
        }],
      ],
      sol: [`kubectl create deployment ${a} --image=httpd:2.4 --port=${port} -n ${n}`],
    };
  });
  T('create/job', (p) => {
    const n = p.ns();
    const j = p.pick(['backup', 'migrate', 'report', 'cleanup']);
    return {
      title: 'Разовая задача (Job)',
      story: `<p>В namespace <code>${n}</code> создайте Job <code>${j}</code> с образом <code>busybox:1.36</code>, который выполняет <code>echo done</code>. Дождитесь завершения.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Job ' + j + ' завершён успешно', (c) => {
        const o = get(c, 'Job', n, j);
        if (!o) return 'Job не найден';
        return yes((o.status.succeeded || 0) >= 1, 'Job ещё не завершён');
      }], ['Команда — echo done', (c) => {
        const o = get(c, 'Job', n, j);
        const ct = o && o.spec.template.spec.containers[0];
        return yes(ct && (ct.command || []).concat(ct.args || []).join(' ').includes('echo done'), 'другая команда');
      }]],
      sol: [`kubectl create job ${j} --image=busybox:1.36 -n ${n} -- echo done`, 'sleep 15'],
    };
  });
  T('create/job', (p) => {
    const n = p.ns();
    const cj = p.pick(['nightly', 'hourly-sync', 'rotate']);
    return {
      title: 'Job из CronJob вручную',
      lvl: 2,
      story: `<p>В namespace <code>${n}</code> есть CronJob <code>${cj}</code>. Не дожидаясь расписания, запустите его сейчас: создайте Job <code>${cj}-manual</code> из этого CronJob.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: batch/v1\nkind: CronJob\nmetadata: {name: ${cj}, namespace: ${n}}\nspec:\n  schedule: "0 3 * * *"\n  jobTemplate:\n    spec:\n      template:\n        spec:\n          restartPolicy: OnFailure\n          containers:\n          - name: task\n            image: busybox:1.36\n            command: ["sh", "-c", "echo sync"]\n`);
      },
      checks: [['Job ' + cj + '-manual создан из CronJob', (c) => {
        const o = get(c, 'Job', n, cj + '-manual');
        if (!o) return 'Job не найден';
        const owner = (o.metadata.ownerReferences || []).find((x) => x.kind === 'CronJob');
        const fromAnn = ann(o, 'cronjob.kubernetes.io/instantiate') === 'manual';
        return yes((owner && owner.name === cj) || fromAnn, 'Job создан не из CronJob');
      }]],
      sol: [`kubectl create job ${cj}-manual --from=cronjob/${cj} -n ${n}`],
    };
  });
  T('create/cronjob', (p) => {
    const n = p.ns();
    const name = p.pick(['cleanup', 'report', 'ping']);
    const sched = p.pick(['*/5 * * * *', '0 2 * * *', '30 * * * *']);
    return {
      title: 'Задача по расписанию',
      story: `<p>В namespace <code>${n}</code> создайте CronJob <code>${name}</code>: образ <code>busybox:1.36</code>, расписание <code>${sched}</code>, команда <code>date</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [
        ['CronJob ' + name + ' создан', (c) => shown(get(c, 'CronJob', n, name), 'CronJob', name)],
        ['Расписание ' + sched, (c) => {
          const o = get(c, 'CronJob', n, name);
          return yes(o && o.spec.schedule === sched, 'расписание ' + (o && o.spec.schedule));
        }],
      ],
      sol: [`kubectl create cronjob ${name} --image=busybox:1.36 --schedule="${sched}" -n ${n} -- date`],
    };
  });
  T('create/cronjob', (p) => {
    const n = p.ns();
    return {
      title: 'CronJob с перезапуском при ошибке',
      lvl: 2,
      story: `<p>Создайте в namespace <code>${n}</code> CronJob <code>health</code>, который каждые 10 минут запускает <code>wget -qO- http://web</code> в образе <code>busybox:1.36</code>; при ошибке под должен перезапускаться (<code>restartPolicy: OnFailure</code>).</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['CronJob health: */10 * * * *, OnFailure', (c) => {
        const o = get(c, 'CronJob', n, 'health');
        if (!o) return 'CronJob не найден';
        if (o.spec.schedule !== '*/10 * * * *') return 'расписание ' + o.spec.schedule;
        return yes(o.spec.jobTemplate.spec.template.spec.restartPolicy === 'OnFailure', 'restartPolicy ' + o.spec.jobTemplate.spec.template.spec.restartPolicy);
      }]],
      sol: [`kubectl create cronjob health --image=busybox:1.36 --schedule="*/10 * * * *" --restart=OnFailure -n ${n} -- wget -qO- http://web`],
    };
  });
  T('create/configmap', (p) => {
    const n = p.ns();
    const lvl = p.pick(['debug', 'info', 'warn']);
    return {
      title: 'ConfigMap из литералов',
      story: `<p>В namespace <code>${n}</code> создайте ConfigMap <code>app-config</code> с ключами <code>LOG_LEVEL=${lvl}</code> и <code>MODE=production</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['ConfigMap app-config с двумя ключами', (c) => {
        const o = get(c, 'ConfigMap', n, 'app-config');
        if (!o) return 'ConfigMap не найден';
        const d = o.data || {};
        return yes(d.LOG_LEVEL === lvl && d.MODE === 'production', 'данные: ' + JSON.stringify(d));
      }]],
      sol: [`kubectl create configmap app-config --from-literal=LOG_LEVEL=${lvl} --from-literal=MODE=production -n ${n}`],
    };
  });
  T('create/configmap', (p) => {
    const n = p.ns();
    const port = p.pick([8080, 9090, 3000]);
    return {
      title: 'ConfigMap из файла',
      story: `<p>Создайте в namespace <code>${n}</code> ConfigMap <code>nginx-conf</code> из файла <code>/root/default.conf</code> так, чтобы ключ назывался <code>default.conf</code>.</p>`,
      setup(c) {
        ns(c, n);
        write(c, '/root/default.conf', `server {\n    listen ${port};\n    location / { return 200 "ok"; }\n}\n`);
      },
      checks: [['ConfigMap nginx-conf: ключ default.conf с содержимым файла', (c) => {
        const o = get(c, 'ConfigMap', n, 'nginx-conf');
        if (!o) return 'ConfigMap не найден';
        return yes((o.data || {})['default.conf'] === read(c, '/root/default.conf'), 'ключа default.conf нет или содержимое другое');
      }]],
      sol: [`kubectl create configmap nginx-conf --from-file=/root/default.conf -n ${n}`],
    };
  });
  const secretGeneric = (p) => {
    const n = p.ns();
    const pw = p.pick(['s3cr3t', 'Pa55w0rd', 'hunter2', 'qwerty-42']);
    return {
      title: 'Secret с паролем',
      story: `<p>В namespace <code>${n}</code> создайте Secret типа Opaque <code>db-cred</code> с ключами <code>username=app</code> и <code>password=${pw}</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Secret db-cred с двумя ключами', (c) => {
        const o = get(c, 'Secret', n, 'db-cred');
        if (!o) return 'Secret не найден';
        const d = o.data || {};
        return yes(o.type === 'Opaque' && U.b64dec(d.username || '') === 'app' && U.b64dec(d.password || '') === pw, 'данные не те');
      }]],
      sol: [`kubectl create secret generic db-cred --from-literal=username=app --from-literal=password=${pw} -n ${n}`],
    };
  };
  T('create/secret', secretGeneric);
  T('create/secret-generic', secretGeneric);
  T('create/secret-generic', (p) => {
    const n = p.ns();
    return {
      title: 'Secret из файла env',
      lvl: 2,
      story: `<p>В файле <code>/root/app.env</code> лежат переменные в формате <code>KEY=VALUE</code>. Создайте в namespace <code>${n}</code> Secret <code>app-env</code>, в котором каждая строка файла станет отдельным ключом.</p>`,
      setup(c) {
        ns(c, n);
        write(c, '/root/app.env', 'API_KEY=k-' + p.int(1000, 9999) + '\nAPI_URL=https://api.lab.local\n');
      },
      checks: [['Secret app-env: ключи API_KEY и API_URL', (c) => {
        const o = get(c, 'Secret', n, 'app-env');
        if (!o) return 'Secret не найден';
        const d = o.data || {};
        const want = {};
        for (const l of (read(c, '/root/app.env') || '').split('\n').filter(Boolean)) want[l.split('=')[0]] = l.slice(l.indexOf('=') + 1);
        return yes(Object.keys(want).every((k) => U.b64dec(d[k] || '') === want[k]) && Object.keys(d).length === 2, 'ключи: ' + Object.keys(d).join(', '));
      }]],
      sol: [`kubectl create secret generic app-env --from-env-file=/root/app.env -n ${n}`],
    };
  });
  const tlsSetup = (c, cn) => {
    sh(c, 'openssl genrsa -out /root/tls.key 2048');
    sh(c, `openssl req -new -key /root/tls.key -subj "/CN=${cn}" -out /root/tls.csr`);
    sh(c, 'openssl x509 -req -in /root/tls.csr -CA /etc/kubernetes/pki/ca.crt -CAkey /etc/kubernetes/pki/ca.key -out /root/tls.crt -days 365');
  };
  const secretTls = (p) => {
    const n = p.ns();
    const host = p.pick(['shop', 'api', 'portal']) + '.lab.local';
    return {
      title: 'Secret для TLS',
      story: `<p>Сертификат и ключ для <code>${host}</code> лежат в <code>/root/tls.crt</code> и <code>/root/tls.key</code>. Создайте в namespace <code>${n}</code> Secret типа <code>kubernetes.io/tls</code> с именем <code>${host.split('.')[0]}-tls</code>.</p>`,
      setup(c) {
        ns(c, n);
        tlsSetup(c, host);
      },
      checks: [['Secret ' + host.split('.')[0] + '-tls: tls.crt и tls.key из файлов', (c) => {
        const o = get(c, 'Secret', n, host.split('.')[0] + '-tls');
        if (!o) return 'Secret не найден';
        if (o.type !== 'kubernetes.io/tls') return 'тип ' + o.type;
        const d = o.data || {};
        return yes(U.b64dec(d['tls.crt'] || '') === read(c, '/root/tls.crt') && U.b64dec(d['tls.key'] || '') === read(c, '/root/tls.key'), 'содержимое не совпадает с файлами');
      }]],
      sol: [`kubectl create secret tls ${host.split('.')[0]}-tls --cert=/root/tls.crt --key=/root/tls.key -n ${n}`],
    };
  };
  T('create/secret', secretTls);
  T('create/secret-tls', secretTls);
  T('create/secret-tls', (p) => {
    const n = p.ns();
    return {
      title: 'TLS для Ingress',
      lvl: 2,
      story: `<p>В namespace <code>${n}</code> есть Ingress <code>site</code>, который ссылается на Secret <code>site-tls</code>, но такого Secret нет. Сертификат и ключ — <code>/root/tls.crt</code>, <code>/root/tls.key</code>. Создайте недостающий Secret.</p>`,
      setup(c) {
        ns(c, n);
        tlsSetup(c, 'site.lab.local');
        kube(c, `apiVersion: networking.k8s.io/v1\nkind: Ingress\nmetadata: {name: site, namespace: ${n}}\nspec:\n  ingressClassName: nginx\n  tls:\n  - hosts: [site.lab.local]\n    secretName: site-tls\n  rules:\n  - host: site.lab.local\n    http:\n      paths:\n      - path: /\n        pathType: Prefix\n        backend:\n          service: {name: site, port: {number: 80}}\n`);
      },
      checks: [['Secret site-tls типа kubernetes.io/tls', (c) => {
        const o = get(c, 'Secret', n, 'site-tls');
        return yes(o && o.type === 'kubernetes.io/tls', o ? 'тип ' + o.type : 'Secret не найден');
      }]],
      sol: [`kubectl create secret tls site-tls --cert=/root/tls.crt --key=/root/tls.key -n ${n}`],
    };
  });
  const secretReg = (p) => {
    const n = p.ns();
    const u = p.pick(['ci', 'robot', 'deploy']);
    return {
      title: 'Доступ к закрытому реестру',
      story: `<p>В namespace <code>${n}</code> создайте Secret <code>regcred</code> для реестра <code>registry.lab.local</code>: пользователь <code>${u}</code>, пароль <code>Reg-2026</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Secret regcred типа kubernetes.io/dockerconfigjson для registry.lab.local', (c) => {
        const o = get(c, 'Secret', n, 'regcred');
        if (!o) return 'Secret не найден';
        if (o.type !== 'kubernetes.io/dockerconfigjson') return 'тип ' + o.type;
        try {
          const j = JSON.parse(U.b64dec(o.data['.dockerconfigjson']));
          const a = j.auths['registry.lab.local'];
          return yes(a && a.username === u && a.password === 'Reg-2026', 'учётные данные не те');
        } catch (e) {
          return '.dockerconfigjson не читается';
        }
      }]],
      sol: [`kubectl create secret docker-registry regcred --docker-server=registry.lab.local --docker-username=${u} --docker-password=Reg-2026 -n ${n}`],
    };
  };
  T('create/secret', secretReg);
  T('create/secret-docker-registry', secretReg);
  T('create/secret-docker-registry', (p) => {
    const n = p.ns();
    return {
      title: 'Образ из закрытого реестра',
      lvl: 2,
      story: `<p>В namespace <code>${n}</code> под <code>api</code> не может скачать образ <code>registry.lab.local/shop/api:1.1</code>: реестр требует вход. Создайте Secret <code>regcred</code> (сервер <code>registry.lab.local</code>, пользователь <code>shop</code>, пароль <code>shop-pass</code>) и пересоздайте под <code>api</code> с <code>imagePullSecrets: [regcred]</code>. Манифест пода — <code>/root/api.yaml</code>.</p>`,
      setup(c) {
        ns(c, n);
        write(c, '/root/api.yaml', `apiVersion: v1\nkind: Pod\nmetadata:\n  name: api\n  namespace: ${n}\nspec:\n  containers:\n  - name: api\n    image: registry.lab.local/shop/api:1.1\n`);
      },
      checks: [
        ['Secret regcred типа kubernetes.io/dockerconfigjson', (c) => {
          const o = get(c, 'Secret', n, 'regcred');
          return yes(o && o.type === 'kubernetes.io/dockerconfigjson', 'Secret не найден или другого типа');
        }],
        ['Под api использует regcred', (c) => {
          const o = get(c, 'Pod', n, 'api');
          return yes(o && (o.spec.imagePullSecrets || []).some((x) => x.name === 'regcred'), 'нет imagePullSecrets');
        }],
      ],
      sol: [`kubectl create secret docker-registry regcred --docker-server=registry.lab.local --docker-username=shop --docker-password=shop-pass -n ${n}`, `sed -i 's/^  containers:/  imagePullSecrets:\\n  - name: regcred\\n  containers:/' /root/api.yaml`, 'kubectl apply -f /root/api.yaml'],
    };
  });
  const svcClusterIp = (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Сервис ClusterIP',
      story: `<p>В namespace <code>${n}</code> работает Deployment <code>${a}</code> (поды с меткой <code>app=${a}</code>, nginx на порту 80). Создайте командой <code>kubectl create service</code> сервис <code>${a}</code> типа ClusterIP: порт 80 → 80. Проверьте, что сервис отвечает.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2);
      },
      checks: [
        ['Сервис ' + a + ' типа ClusterIP', (c) => {
          const s = get(c, 'Service', n, a);
          return yes(s && s.spec.type === 'ClusterIP', s ? 'тип ' + s.spec.type : 'сервис не найден');
        }],
        ['http://' + a + ' отвечает', (c) => {
          const r = H().http(c, n, 'http://' + a);
          return yes(r.body && /nginx/i.test(r.body), r.err || 'ответ не от nginx');
        }],
      ],
      sol: [`kubectl create service clusterip ${a} --tcp=80:80 -n ${n}`],
    };
  };
  T('create/service', svcClusterIp);
  T('create/service-clusterip', svcClusterIp);
  T('create/service-clusterip', (p) => {
    const n = p.ns();
    const a = p.pick(['db', 'cache', 'queue']);
    return {
      title: 'Headless-сервис',
      lvl: 2,
      story: `<p>Для StatefulSet нужен headless-сервис. Создайте в namespace <code>${n}</code> сервис <code>${a}</code> без кластерного IP (<code>clusterIP: None</code>), порт 5432 → 5432.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Сервис ' + a + ': clusterIP None, порт 5432', (c) => {
        const s = get(c, 'Service', n, a);
        if (!s) return 'сервис не найден';
        return yes(s.spec.clusterIP === 'None' && s.spec.ports[0].port === 5432, 'clusterIP ' + s.spec.clusterIP);
      }]],
      sol: [`kubectl create service clusterip ${a} --clusterip=None --tcp=5432:5432 -n ${n}`],
    };
  });
  const svcNodePort = (p) => {
    const n = p.ns();
    const a = p.app();
    const np = p.pick([30100, 30555, 31000, 32080]);
    return {
      title: 'Сервис NodePort',
      story: `<p>В namespace <code>${n}</code> работает Deployment <code>${a}</code> (nginx, порт 80, метка <code>app=${a}</code>). Откройте его снаружи: сервис <code>${a}</code> типа NodePort, порт 80 → 80, nodePort <code>${np}</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
      },
      checks: [['Сервис ' + a + ': NodePort ' + np, (c) => {
        const s = get(c, 'Service', n, a);
        if (!s) return 'сервис не найден';
        return yes(s.spec.type === 'NodePort' && s.spec.ports[0].nodePort === np, 'тип ' + s.spec.type + ', nodePort ' + s.spec.ports[0].nodePort);
      }], ['Эндпоинты есть', (c) => {
        const e = get(c, 'Endpoints', n, a);
        return yes(e && (e.subsets || []).some((x) => (x.addresses || []).length), 'у сервиса нет эндпоинтов');
      }]],
      sol: [`kubectl create service nodeport ${a} --tcp=80:80 --node-port=${np} -n ${n}`],
    };
  };
  T('create/service', svcNodePort);
  T('create/service-nodeport', svcNodePort);
  T('create/service-nodeport', (p) => {
    const n = p.ns();
    return {
      title: 'NodePort с другим целевым портом',
      lvl: 2,
      story: `<p>В namespace <code>${n}</code> поды с меткой <code>app=admin</code> слушают порт 8080. Создайте сервис <code>admin</code> типа NodePort: порт сервиса 80, целевой порт 8080, nodePort выберет Kubernetes.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Сервис admin: NodePort, 80 → 8080', (c) => {
        const s = get(c, 'Service', n, 'admin');
        if (!s) return 'сервис не найден';
        const pt = s.spec.ports[0];
        return yes(s.spec.type === 'NodePort' && pt.port === 80 && String(pt.targetPort) === '8080' && pt.nodePort >= 30000, 'порты: ' + pt.port + ' → ' + pt.targetPort);
      }]],
      sol: [`kubectl create service nodeport admin --tcp=80:8080 -n ${n}`],
    };
  });
  const svcLb = (p) => {
    const n = p.ns();
    return {
      title: 'Сервис LoadBalancer',
      story: `<p>Создайте в namespace <code>${n}</code> сервис <code>public</code> типа LoadBalancer: порт 443 → 8443.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Сервис public: LoadBalancer, 443 → 8443', (c) => {
        const s = get(c, 'Service', n, 'public');
        if (!s) return 'сервис не найден';
        const pt = s.spec.ports[0];
        return yes(s.spec.type === 'LoadBalancer' && pt.port === 443 && String(pt.targetPort) === '8443', 'тип ' + s.spec.type);
      }]],
      sol: [`kubectl create service loadbalancer public --tcp=443:8443 -n ${n}`],
    };
  };
  T('create/service', svcLb);
  T('create/service-loadbalancer', svcLb);
  T('create/service-loadbalancer', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'LoadBalancer для приложения',
      story: `<p>В namespace <code>${n}</code> работает Deployment <code>${a}</code> (метка <code>app=${a}</code>, порт 80). Создайте сервис <code>${a}</code> типа LoadBalancer с портом 80 → 80, чтобы у него появились эндпоинты.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.27', 2);
      },
      checks: [['Сервис ' + a + ' типа LoadBalancer с эндпоинтами', (c) => {
        const s = get(c, 'Service', n, a);
        if (!s) return 'сервис не найден';
        const e = get(c, 'Endpoints', n, a);
        return yes(s.spec.type === 'LoadBalancer' && e && (e.subsets || []).some((x) => (x.addresses || []).length), 'тип ' + s.spec.type + ' или нет эндпоинтов');
      }]],
      sol: [`kubectl create service loadbalancer ${a} --tcp=80:80 -n ${n}`],
    };
  });
  const svcExt = (p) => {
    const n = p.ns();
    const host = p.pick(['db.example.com', 'api.partner.net', 'mail.corp.local']);
    return {
      title: 'Внешнее имя (ExternalName)',
      story: `<p>Приложения в namespace <code>${n}</code> должны обращаться к внешнему сервису <code>${host}</code> по короткому имени <code>external</code>. Создайте сервис <code>external</code> типа ExternalName.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Сервис external → ' + host, (c) => {
        const s = get(c, 'Service', n, 'external');
        if (!s) return 'сервис не найден';
        return yes(s.spec.type === 'ExternalName' && s.spec.externalName === host, 'тип ' + s.spec.type + ', externalName ' + s.spec.externalName);
      }]],
      sol: [`kubectl create service externalname external --external-name=${host} -n ${n}`],
    };
  };
  T('create/service', svcExt);
  T('create/service-externalname', svcExt);
  T('create/service-externalname', (p) => {
    const n = p.ns();
    return {
      title: 'Ссылка на сервис другого namespace',
      lvl: 2,
      story: `<p>Сервис <code>billing</code> живёт в namespace <code>finance</code>. Сделайте так, чтобы в namespace <code>${n}</code> его можно было найти по имени <code>billing</code>: сервис ExternalName на полное DNS-имя <code>billing.finance.svc.cluster.local</code>.</p>`,
      setup(c) {
        ns(c, n);
        ns(c, 'finance');
      },
      checks: [['Сервис billing → billing.finance.svc.cluster.local', (c) => {
        const s = get(c, 'Service', n, 'billing');
        return yes(s && s.spec.type === 'ExternalName' && s.spec.externalName === 'billing.finance.svc.cluster.local', s ? 'externalName ' + s.spec.externalName : 'сервис не найден');
      }]],
      sol: [`kubectl create service externalname billing --external-name=billing.finance.svc.cluster.local -n ${n}`],
    };
  });
  T('create/ingress', (p) => {
    const n = p.ns();
    const a = p.app();
    const host = a + '.lab.local';
    return {
      title: 'Ingress на сервис',
      story: `<p>В namespace <code>${n}</code> есть сервис <code>${a}</code> (порт 80). Создайте Ingress <code>${a}</code> класса <code>nginx</code>: запросы к <code>${host}</code> по пути <code>/</code> (Prefix) идут на этот сервис.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
        svc(c, n, a, { app: a }, 80);
      },
      checks: [['Ingress ' + a + ': ' + host + '/ → ' + a + ':80', (c) => {
        const o = get(c, 'Ingress', n, a);
        if (!o) return 'Ingress не найден';
        const r = (o.spec.rules || [])[0];
        const pth = r && r.http && r.http.paths[0];
        return yes(o.spec.ingressClassName === 'nginx' && r.host === host && pth && pth.path === '/' && pth.pathType === 'Prefix' && pth.backend.service.name === a && pth.backend.service.port.number === 80, 'правило не то');
      }]],
      sol: [`kubectl create ingress ${a} --class=nginx --rule="${host}/*=${a}:80" -n ${n}`],
    };
  });
  T('create/ingress', (p) => {
    const n = p.ns();
    return {
      title: 'Ingress на два пути',
      lvl: 2,
      story: `<p>В namespace <code>${n}</code> есть сервисы <code>web</code> и <code>api</code> (оба на порту 80). Создайте Ingress <code>shop</code> класса <code>nginx</code> для хоста <code>shop.lab.local</code>: путь <code>/api</code> (Prefix) → <code>api:80</code>, путь <code>/</code> (Prefix) → <code>web:80</code>.</p>`,
      setup(c) {
        ns(c, n);
        svc(c, n, 'web', { app: 'web' }, 80);
        svc(c, n, 'api', { app: 'api' }, 80);
      },
      checks: [['Ingress shop: /api → api, / → web', (c) => {
        const o = get(c, 'Ingress', n, 'shop');
        if (!o) return 'Ingress не найден';
        const paths = (o.spec.rules || []).filter((r) => r.host === 'shop.lab.local').flatMap((r) => r.http.paths);
        const find = (pp) => paths.find((x) => x.path === pp && x.pathType === 'Prefix');
        const a = find('/api');
        const w = find('/');
        return yes(a && w && a.backend.service.name === 'api' && w.backend.service.name === 'web', 'пути: ' + paths.map((x) => x.path + '→' + x.backend.service.name).join(', '));
      }]],
      sol: [`kubectl create ingress shop --class=nginx --rule="shop.lab.local/api*=api:80" --rule="shop.lab.local/*=web:80" -n ${n}`],
    };
  });
  T('create/namespace', (p) => {
    const n = p.pick(['staging', 'sandbox', 'perf', 'canary']);
    return {
      title: 'Новый namespace',
      story: `<p>Создайте namespace <code>${n}</code>.</p>`,
      setup() {},
      checks: [['namespace ' + n + ' есть', (c) => shown(get(c, 'Namespace', '', n), 'namespace', n)]],
      sol: [`kubectl create namespace ${n}`],
    };
  });
  T('create/namespace', (p) => {
    const t = p.pick(['alpha', 'beta', 'gamma']);
    return {
      title: 'Два namespace для команды',
      story: `<p>Команде <code>${t}</code> нужны два namespace: <code>${t}-dev</code> и <code>${t}-prod</code>. Создайте оба.</p>`,
      setup() {},
      checks: [['namespace ' + t + '-dev и ' + t + '-prod есть', (c) => yes(get(c, 'Namespace', '', t + '-dev') && get(c, 'Namespace', '', t + '-prod'), 'не хватает namespace')]],
      sol: [`kubectl create namespace ${t}-dev`, `kubectl create ns ${t}-prod`],
    };
  });
  T('create/serviceaccount', (p) => {
    const n = p.ns();
    const s = p.sa();
    return {
      title: 'Учётная запись для приложения',
      story: `<p>В namespace <code>${n}</code> создайте ServiceAccount <code>${s}</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['ServiceAccount ' + s + ' есть', (c) => shown(get(c, 'ServiceAccount', n, s), 'ServiceAccount', s)]],
      sol: [`kubectl create serviceaccount ${s} -n ${n}`],
    };
  });
  T('create/serviceaccount', (p) => {
    const n = p.ns();
    const s = p.sa();
    const a = p.app();
    return {
      title: 'ServiceAccount и Deployment',
      lvl: 2,
      story: `<p>Deployment <code>${a}</code> в namespace <code>${n}</code> не запускается: он ссылается на ServiceAccount <code>${s}</code>, которого нет. Создайте его и убедитесь, что поды поднялись.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2, { sa: s });
      },
      checks: [['ServiceAccount ' + s + ' есть', (c) => shown(get(c, 'ServiceAccount', n, s), 'ServiceAccount', s)], ['Deployment ' + a + ': 2 из 2 готовы', (c) => ready(c, n, a, 2)]],
      sol: [`kubectl create sa ${s} -n ${n}`, 'sleep 30'],
    };
  });
  const jwt = (t) => {
    try {
      return JSON.parse(U.b64dec(String(t).trim().split('.')[1] || ''));
    } catch (e) {
      return null;
    }
  };
  T('create/token', (p) => {
    const n = p.ns();
    const s = p.sa();
    return {
      title: 'Токен ServiceAccount',
      story: `<p>Выпустите токен для ServiceAccount <code>${s}</code> из namespace <code>${n}</code> и запишите его в файл <code>${ANS}token</code>.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: v1\nkind: ServiceAccount\nmetadata: {name: ${s}, namespace: ${n}}\n`);
      },
      checks: [['В файле — токен ' + s, (c) => {
        const t = read(c, ANS + 'token');
        if (t === null) return 'файла нет';
        const j = jwt(t);
        return yes(j && j.sub === 'system:serviceaccount:' + n + ':' + s, 'это не токен ' + s);
      }]],
      sol: [`kubectl create token ${s} -n ${n} > ${ANS}token`],
    };
  });
  T('create/token', (p) => {
    const n = p.ns();
    const s = p.sa();
    const h = p.pick([2, 4, 8]);
    return {
      title: 'Токен на ограниченное время',
      lvl: 2,
      story: `<p>Выпустите для ServiceAccount <code>${s}</code> (namespace <code>${n}</code>) токен, действующий ровно ${h} ч, и запишите его в <code>${ANS}token</code>.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: v1\nkind: ServiceAccount\nmetadata: {name: ${s}, namespace: ${n}}\n`);
      },
      checks: [['Токен ' + s + ' на ' + h + ' ч', (c) => {
        const t = read(c, ANS + 'token');
        if (t === null) return 'файла нет';
        const j = jwt(t);
        if (!j || j.sub !== 'system:serviceaccount:' + n + ':' + s) return 'это не токен ' + s;
        return yes(j.exp - j.iat === h * 3600, 'срок действия ' + Math.round((j.exp - j.iat) / 60) + ' мин');
      }]],
      sol: [`kubectl create token ${s} -n ${n} --duration=${h}h > ${ANS}token`],
    };
  });
  T('create/role', (p) => {
    const n = p.ns();
    return {
      title: 'Роль на чтение подов',
      story: `<p>В namespace <code>${n}</code> создайте Role <code>pod-reader</code>, разрешающую <code>get</code>, <code>list</code> и <code>watch</code> для подов.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Role pod-reader: get, list, watch на pods', (c) => {
        const o = get(c, 'Role', n, 'pod-reader');
        if (!o) return 'Role не найдена';
        const r = (o.rules || []).find((x) => (x.resources || []).includes('pods'));
        return yes(r && ['get', 'list', 'watch'].every((v) => r.verbs.includes(v)) && r.verbs.length === 3, 'правила не те');
      }]],
      sol: [`kubectl create role pod-reader --verb=get,list,watch --resource=pods -n ${n}`],
    };
  });
  T('create/role', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Роль на один ресурс по имени',
      lvl: 2,
      story: `<p>В namespace <code>${n}</code> создайте Role <code>${a}-config</code>, которая разрешает <code>get</code> и <code>update</code> только для ConfigMap с именем <code>${a}-settings</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Role ' + a + '-config ограничена ConfigMap ' + a + '-settings', (c) => {
        const o = get(c, 'Role', n, a + '-config');
        if (!o) return 'Role не найдена';
        const r = (o.rules || []).find((x) => (x.resources || []).includes('configmaps'));
        return yes(r && (r.resourceNames || []).includes(a + '-settings') && r.verbs.includes('get') && r.verbs.includes('update'), 'правило не то');
      }]],
      sol: [`kubectl create role ${a}-config --verb=get,update --resource=configmaps --resource-name=${a}-settings -n ${n}`],
    };
  });
  T('create/clusterrole', (p) => {
    const name = p.pick(['node-reader', 'nodes-view', 'node-watcher']);
    return {
      title: 'Кластерная роль на узлы',
      story: `<p>Создайте ClusterRole <code>${name}</code>, разрешающую <code>get</code> и <code>list</code> для узлов (nodes).</p>`,
      setup() {},
      checks: [['ClusterRole ' + name + ': get, list на nodes', (c) => {
        const o = get(c, 'ClusterRole', '', name);
        if (!o) return 'ClusterRole не найдена';
        const r = (o.rules || []).find((x) => (x.resources || []).includes('nodes'));
        return yes(r && r.verbs.includes('get') && r.verbs.includes('list'), 'правила не те');
      }]],
      sol: [`kubectl create clusterrole ${name} --verb=get,list --resource=nodes`],
    };
  });
  T('create/clusterrole', () => ({
    title: 'Роль на Deployment во всём кластере',
    lvl: 2,
    story: '<p>Создайте ClusterRole <code>deploy-manager</code>: <code>create</code>, <code>delete</code>, <code>update</code> для Deployment и StatefulSet (группа <code>apps</code>).</p>',
    setup() {},
    checks: [['ClusterRole deploy-manager', (c) => {
      const o = get(c, 'ClusterRole', '', 'deploy-manager');
      if (!o) return 'ClusterRole не найдена';
      const rs = (o.rules || []).filter((x) => (x.apiGroups || []).includes('apps'));
      const res = rs.flatMap((x) => x.resources);
      const verbs = new Set(rs.flatMap((x) => x.verbs));
      return yes(res.includes('deployments') && res.includes('statefulsets') && ['create', 'delete', 'update'].every((v) => verbs.has(v)), 'правила не те');
    }]],
    sol: ['kubectl create clusterrole deploy-manager --verb=create,delete,update --resource=deployments.apps,statefulsets.apps'],
  }));
  T('create/rolebinding', (p) => {
    const n = p.ns();
    const u = p.user();
    return {
      title: 'Права пользователю в namespace',
      story: `<p>В namespace <code>${n}</code> есть Role <code>pod-reader</code>. Свяжите её с пользователем <code>${u}</code> (RoleBinding <code>${u}-pods</code>).</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: rbac.authorization.k8s.io/v1\nkind: Role\nmetadata: {name: pod-reader, namespace: ${n}}\nrules:\n- apiGroups: [""]\n  resources: [pods]\n  verbs: [get, list, watch]\n`);
      },
      checks: [[u + ' может list pods в ' + n, (c) => yes(can(c, u, 'list', 'pods', n), 'не может')], ['RoleBinding ' + u + '-pods есть', (c) => shown(get(c, 'RoleBinding', n, u + '-pods'), 'RoleBinding', u + '-pods')]],
      sol: [`kubectl create rolebinding ${u}-pods --role=pod-reader --user=${u} -n ${n}`],
    };
  });
  T('create/rolebinding', (p) => {
    const n = p.ns();
    const s = p.sa();
    return {
      title: 'Встроенная роль для ServiceAccount',
      lvl: 2,
      story: `<p>ServiceAccount <code>${s}</code> в namespace <code>${n}</code> должен управлять объектами только этого namespace. Выдайте ему встроенную ClusterRole <code>edit</code> через RoleBinding <code>${s}-edit</code> (не ClusterRoleBinding!).</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: v1\nkind: ServiceAccount\nmetadata: {name: ${s}, namespace: ${n}}\n`);
      },
      checks: [
        [s + ' может create deployments в ' + n, (c) => yes(can(c, 'system:serviceaccount:' + n + ':' + s, 'create', 'deployments', n), 'не может')],
        [s + ' не может create deployments в default', (c) => yes(!can(c, 'system:serviceaccount:' + n + ':' + s, 'create', 'deployments', 'default'), 'права выданы на весь кластер')],
      ],
      sol: [`kubectl create rolebinding ${s}-edit --clusterrole=edit --serviceaccount=${n}:${s} -n ${n}`],
    };
  });
  T('create/clusterrolebinding', (p) => {
    const u = p.user();
    return {
      title: 'Чтение во всём кластере',
      story: `<p>Пользователь <code>${u}</code> должен видеть объекты во всех namespace. Свяжите его со встроенной ClusterRole <code>view</code> через ClusterRoleBinding <code>${u}-view</code>.</p>`,
      setup() {},
      checks: [[u + ' может list pods в kube-system', (c) => yes(can(c, u, 'list', 'pods', 'kube-system'), 'не может')]],
      sol: [`kubectl create clusterrolebinding ${u}-view --clusterrole=view --user=${u}`],
    };
  });
  T('create/clusterrolebinding', () => ({
    title: 'Права группе',
    lvl: 2,
    story: '<p>Все пользователи группы <code>ops</code> должны читать узлы. ClusterRole <code>node-reader</code> уже есть. Создайте ClusterRoleBinding <code>ops-nodes</code> для группы <code>ops</code>.</p>',
    setup(c) {
      kube(c, 'apiVersion: rbac.authorization.k8s.io/v1\nkind: ClusterRole\nmetadata: {name: node-reader}\nrules:\n- apiGroups: [""]\n  resources: [nodes]\n  verbs: [get, list]\n');
    },
    checks: [['Группа ops может list nodes', (c) => {
      const u = K.Cluster.user('somebody', ['ops']);
      return yes(c.can(u, { verb: 'list', resource: 'nodes', group: '', ns: '' }).allowed, 'не может');
    }]],
    sol: ['kubectl create clusterrolebinding ops-nodes --clusterrole=node-reader --group=ops'],
  }));
  T('create/quota', (p) => {
    const n = p.ns();
    const pods = p.pick([5, 10, 20]);
    return {
      title: 'Квота на поды',
      story: `<p>Ограничьте namespace <code>${n}</code>: не больше ${pods} подов и не больше 4 ядер в requests. ResourceQuota — <code>limits</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['ResourceQuota limits: pods=' + pods + ', requests.cpu=4', (c) => {
        const o = get(c, 'ResourceQuota', n, 'limits');
        if (!o) return 'ResourceQuota не найдена';
        const h = o.spec.hard || {};
        return yes(String(h.pods) === String(pods) && String(h['requests.cpu']) === '4', 'hard: ' + JSON.stringify(h));
      }]],
      sol: [`kubectl create quota limits --hard=pods=${pods},requests.cpu=4 -n ${n}`],
    };
  });
  T('create/quota', (p) => {
    const n = p.ns();
    return {
      title: 'Квота на объекты',
      story: `<p>В namespace <code>${n}</code> разрешите не больше 2 сервисов и 5 ConfigMap: ResourceQuota <code>objects</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['ResourceQuota objects: services=2, configmaps=5', (c) => {
        const o = get(c, 'ResourceQuota', n, 'objects');
        if (!o) return 'ResourceQuota не найдена';
        const h = o.spec.hard || {};
        return yes(String(h.services) === '2' && String(h.configmaps) === '5', 'hard: ' + JSON.stringify(h));
      }]],
      sol: [`kubectl create quota objects --hard=services=2,configmaps=5 -n ${n}`],
    };
  });
  T('create/poddisruptionbudget', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Защита от массового выселения',
      story: `<p>В namespace <code>${n}</code> работает Deployment <code>${a}</code> (3 реплики, метка <code>app=${a}</code>). Создайте PodDisruptionBudget <code>${a}-pdb</code>, чтобы при обслуживании узлов оставалось не меньше 2 подов.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 3);
      },
      checks: [['PDB ' + a + '-pdb: minAvailable 2, селектор app=' + a, (c) => {
        const o = get(c, 'PodDisruptionBudget', n, a + '-pdb');
        if (!o) return 'PDB не найден';
        return yes(String(o.spec.minAvailable) === '2' && ((o.spec.selector || {}).matchLabels || {}).app === a, 'spec: ' + JSON.stringify(o.spec));
      }]],
      sol: [`kubectl create pdb ${a}-pdb --selector=app=${a} --min-available=2 -n ${n}`],
    };
  });
  T('create/poddisruptionbudget', (p) => {
    const n = p.ns();
    return {
      title: 'PDB с maxUnavailable',
      story: `<p>В namespace <code>${n}</code> для подов с меткой <code>tier=db</code> создайте PodDisruptionBudget <code>db</code>: одновременно недоступен максимум один под.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['PDB db: maxUnavailable 1', (c) => {
        const o = get(c, 'PodDisruptionBudget', n, 'db');
        if (!o) return 'PDB не найден';
        return yes(String(o.spec.maxUnavailable) === '1' && ((o.spec.selector || {}).matchLabels || {}).tier === 'db', 'spec: ' + JSON.stringify(o.spec));
      }]],
      sol: [`kubectl create poddisruptionbudget db --selector=tier=db --max-unavailable=1 -n ${n}`],
    };
  });
  T('create/priorityclass', (p) => {
    const v = p.pick([1000, 10000, 100000]);
    return {
      title: 'Класс приоритета',
      story: `<p>Создайте PriorityClass <code>high-priority</code> со значением ${v} и описанием «critical apps».</p>`,
      setup() {},
      checks: [['PriorityClass high-priority = ' + v, (c) => {
        const o = get(c, 'PriorityClass', '', 'high-priority');
        return yes(o && o.value === v && o.description === 'critical apps', o ? 'value ' + o.value + ', description ' + o.description : 'не найден');
      }]],
      sol: [`kubectl create priorityclass high-priority --value=${v} --description="critical apps"`],
    };
  });
  T('create/priorityclass', () => ({
    title: 'Приоритет по умолчанию без вытеснения',
    lvl: 2,
    story: '<p>Создайте PriorityClass <code>batch-low</code>: значение 100, класс по умолчанию для новых подов (<code>globalDefault</code>), без вытеснения других подов (<code>preemptionPolicy: Never</code>).</p>',
    setup() {},
    checks: [['PriorityClass batch-low: 100, globalDefault, Never', (c) => {
      const o = get(c, 'PriorityClass', '', 'batch-low');
      if (!o) return 'не найден';
      return yes(o.value === 100 && o.globalDefault === true && o.preemptionPolicy === 'Never', JSON.stringify({ value: o.value, globalDefault: o.globalDefault, preemptionPolicy: o.preemptionPolicy }));
    }]],
    sol: ['kubectl create priorityclass batch-low --value=100 --global-default --preemption-policy=Never'],
  }));

  /* ============================ expose ============================ */
  T('expose', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Сервис для Deployment',
      story: `<p>В namespace <code>${n}</code> работает Deployment <code>${a}</code> (nginx, порт 80). Откройте его внутри кластера сервисом <code>${a}</code> на порту 8080 (целевой порт — 80).</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2, { port: 80 });
      },
      checks: [['http://' + a + ':8080 отвечает', (c) => {
        const r = H().http(c, n, 'http://' + a + ':8080');
        return yes(r.body && /nginx/i.test(r.body), r.err || 'ответ не от nginx');
      }]],
      sol: [`kubectl expose deployment ${a} --port=8080 --target-port=80 -n ${n}`],
    };
  });
  T('expose', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'NodePort для пода',
      story: `<p>В namespace <code>${n}</code> работает под <code>${a}</code> (nginx, порт 80). Создайте для него сервис <code>${a}-np</code> типа NodePort на порту 80.</p>`,
      setup(c) {
        pod(c, n, a, 'nginx:1.28', { port: 80 });
      },
      checks: [['Сервис ' + a + '-np: NodePort с эндпоинтом', (c) => {
        const s = get(c, 'Service', n, a + '-np');
        if (!s) return 'сервис не найден';
        const e = get(c, 'Endpoints', n, a + '-np');
        return yes(s.spec.type === 'NodePort' && e && (e.subsets || []).some((x) => (x.addresses || []).length), 'тип ' + s.spec.type + ' или нет эндпоинтов');
      }]],
      sol: [`kubectl expose pod ${a} --name=${a}-np --type=NodePort --port=80 -n ${n}`],
    };
  });
  T('expose', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Сервис на именованный порт',
      lvl: 2,
      story: `<p>Deployment <code>${a}</code> в namespace <code>${n}</code> объявляет порт с именем <code>http</code> (80). Создайте сервис <code>${a}</code> на порту 80, у которого целевой порт задан именем <code>http</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1, { port: 80, portName: 'http' });
      },
      checks: [['targetPort: http', (c) => {
        const s = get(c, 'Service', n, a);
        return yes(s && String(s.spec.ports[0].targetPort) === 'http', s ? 'targetPort ' + s.spec.ports[0].targetPort : 'сервис не найден');
      }], ['Сервис отвечает', (c) => {
        const r = H().http(c, n, 'http://' + a);
        return yes(r.body && /nginx/i.test(r.body), r.err || 'не отвечает');
      }]],
      sol: [`kubectl expose deploy ${a} --port=80 --target-port=http -n ${n}`],
    };
  });

  /* ============================ run ============================ */
  T('run', (p) => {
    const n = p.ns();
    const a = p.app();
    const img = p.nginx();
    return {
      title: 'Под одной командой',
      story: `<p>В namespace <code>${n}</code> запустите под <code>${a}</code> с образом <code>${img}</code> и метками <code>app=${a}</code>, <code>tier=frontend</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Под ' + a + ' работает', (c) => running(c, n, a)], ['Метки app=' + a + ', tier=frontend', (c) => {
        const o = get(c, 'Pod', n, a);
        return yes(o && lbl(o, 'app') === a && lbl(o, 'tier') === 'frontend', 'метки: ' + JSON.stringify(o && o.metadata.labels));
      }], ['Образ ' + img, (c) => {
        const o = get(c, 'Pod', n, a);
        return yes(o && o.spec.containers[0].image === img, 'образ ' + (o && o.spec.containers[0].image));
      }]],
      sol: [`kubectl run ${a} --image=${img} --labels=app=${a},tier=frontend -n ${n}`],
    };
  });
  T('run', (p) => {
    const n = p.ns();
    const v = p.pick(['blue', 'green', 'red']);
    return {
      title: 'Под с командой и переменной',
      story: `<p>Запустите в namespace <code>${n}</code> под <code>sleeper</code> на <code>busybox:1.36</code>, который выполняет <code>sleep 3600</code>, с переменной окружения <code>COLOR=${v}</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['Под sleeper работает', (c) => running(c, n, 'sleeper')], ['COLOR=' + v + ', команда sleep 3600', (c) => {
        const o = get(c, 'Pod', n, 'sleeper');
        const ct = o && o.spec.containers[0];
        if (!ct) return 'под не найден';
        const env = (ct.env || []).find((x) => x.name === 'COLOR');
        const cmd = (ct.command || []).concat(ct.args || []).join(' ');
        return yes(env && env.value === v && /sleep 3600/.test(cmd), 'env или команда не те');
      }]],
      sol: [`kubectl run sleeper --image=busybox:1.36 --env=COLOR=${v} -n ${n} -- sleep 3600`],
    };
  });
  T('run', (p) => {
    const a = p.app();
    return {
      title: 'Манифест пода без создания',
      lvl: 2,
      story: `<p>Не создавая объект, получите манифест пода <code>${a}</code> (образ <code>httpd:2.4</code>, порт 80) и сохраните его в <code>/root/${a}-pod.yaml</code>. Потом добавьте в файле метку <code>env: prod</code> к существующим и создайте под из файла.</p>`,
      setup() {},
      checks: [['Под ' + a + ' работает', (c) => running(c, 'default', a)], ['Метки run=' + a + ' и env=prod', (c) => {
        const o = get(c, 'Pod', 'default', a);
        return yes(o && lbl(o, 'run') === a && lbl(o, 'env') === 'prod', 'метки: ' + JSON.stringify(o && o.metadata.labels));
      }]],
      sol: [`kubectl run ${a} --image=httpd:2.4 --port=80 --dry-run=client -o yaml > /root/${a}-pod.yaml`, `sed -i 's/^    run: ${a}/    run: ${a}\\n    env: prod/' /root/${a}-pod.yaml`, `kubectl apply -f /root/${a}-pod.yaml`],
    };
  });

  /* ============================ set ============================ */
  const setImage = (p) => {
    const n = p.ns();
    const a = p.app();
    const to = p.pick(['nginx:1.28', 'nginx:1.29']);
    return {
      title: 'Обновить образ',
      story: `<p>Обновите Deployment <code>${a}</code> в namespace <code>${n}</code>: контейнер <code>${a}</code> — на образ <code>${to}</code>. Дождитесь, пока все поды обновятся.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.27', 3);
      },
      checks: [['Образ ' + to, (c) => yes(deployImage(c, n, a) === to, 'образ ' + deployImage(c, n, a))], ['3 из 3 готовы', (c) => ready(c, n, a, 3)]],
      sol: [`kubectl set image deployment/${a} ${a}=${to} -n ${n}`, `kubectl rollout status deployment/${a} -n ${n}`],
    };
  };
  T('set', setImage);
  T('set/image', setImage);
  T('set/image', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Исправить опечатку в образе',
      lvl: 2,
      story: `<p>Поды Deployment <code>${a}</code> в namespace <code>${n}</code> не запускаются: в образе опечатка (<code>ngnix:1.28</code>). Исправьте образ контейнера на <code>nginx:1.28</code>, не пересоздавая Deployment.</p>`,
      setup(c) {
        deploy(c, n, a, 'ngnix:1.28', 2, { cname: 'web' });
      },
      checks: [['Deployment ' + a + ': 2 из 2 готовы', (c) => ready(c, n, a, 2)]],
      sol: [`kubectl set image deploy/${a} web=nginx:1.28 -n ${n}`, 'sleep 30'],
    };
  });
  const setEnv = (p) => {
    const n = p.ns();
    const a = p.app();
    const lv = p.pick(['debug', 'warn']);
    return {
      title: 'Переменная окружения',
      story: `<p>Добавьте в Deployment <code>${a}</code> (namespace <code>${n}</code>) переменную <code>LOG_LEVEL=${lv}</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
      },
      checks: [['LOG_LEVEL=' + lv + ' в шаблоне пода', (c) => {
        const d = get(c, 'Deployment', n, a);
        const e = d && (d.spec.template.spec.containers[0].env || []).find((x) => x.name === 'LOG_LEVEL');
        return yes(e && e.value === lv, 'переменной нет');
      }]],
      sol: [`kubectl set env deployment/${a} LOG_LEVEL=${lv} -n ${n}`],
    };
  };
  T('set', setEnv);
  T('set/env', setEnv);
  T('set/env', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Переменные из ConfigMap',
      lvl: 2,
      story: `<p>В namespace <code>${n}</code> есть ConfigMap <code>${a}-config</code> с ключами <code>DB_HOST</code> и <code>DB_PORT</code>. Передайте все его ключи в Deployment <code>${a}</code> как переменные окружения.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
        kube(c, `apiVersion: v1\nkind: ConfigMap\nmetadata: {name: ${a}-config, namespace: ${n}}\ndata:\n  DB_HOST: db.${n}.svc\n  DB_PORT: "5432"\n`);
      },
      checks: [['DB_HOST и DB_PORT берутся из ConfigMap', (c) => {
        const d = get(c, 'Deployment', n, a);
        const ct = d && d.spec.template.spec.containers[0];
        if (!ct) return 'Deployment не найден';
        const fromEnv = (ct.env || []).filter((x) => x.valueFrom && x.valueFrom.configMapKeyRef && x.valueFrom.configMapKeyRef.name === a + '-config').map((x) => x.name);
        const fromAll = (ct.envFrom || []).some((x) => x.configMapRef && x.configMapRef.name === a + '-config');
        return yes(fromAll || (fromEnv.includes('DB_HOST') && fromEnv.includes('DB_PORT')), 'переменных из ConfigMap нет');
      }]],
      sol: [`kubectl set env deployment/${a} --from=configmap/${a}-config -n ${n}`],
    };
  });
  const setRes = (p) => {
    const n = p.ns();
    const a = p.app();
    const cpu = p.pick(['100m', '200m', '250m']);
    const mem = p.pick(['128Mi', '256Mi']);
    return {
      title: 'Запросы и лимиты',
      story: `<p>Задайте контейнеру Deployment <code>${a}</code> (namespace <code>${n}</code>) requests <code>cpu=${cpu},memory=${mem}</code> и limits <code>cpu=500m,memory=512Mi</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
      },
      checks: [['requests и limits заданы', (c) => {
        const d = get(c, 'Deployment', n, a);
        const r = d && d.spec.template.spec.containers[0].resources;
        if (!r) return 'ресурсов нет';
        const rq = r.requests || {};
        const lm = r.limits || {};
        return yes(rq.cpu === cpu && rq.memory === mem && lm.cpu === '500m' && lm.memory === '512Mi', JSON.stringify(r));
      }]],
      sol: [`kubectl set resources deployment/${a} --requests=cpu=${cpu},memory=${mem} --limits=cpu=500m,memory=512Mi -n ${n}`],
    };
  };
  T('set', setRes);
  T('set/resources', setRes);
  T('set/resources', (p) => {
    const n = p.ns();
    return {
      title: 'Лимит одному контейнеру',
      lvl: 2,
      story: `<p>В Deployment <code>shop</code> (namespace <code>${n}</code>) два контейнера: <code>app</code> и <code>log-agent</code>. Ограничьте только <code>log-agent</code>: limits <code>memory=64Mi</code>.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: shop, namespace: ${n}}\nspec:\n  replicas: 1\n  selector: {matchLabels: {app: shop}}\n  template:\n    metadata: {labels: {app: shop}}\n    spec:\n      containers:\n      - name: app\n        image: nginx:1.28\n      - name: log-agent\n        image: busybox:1.36\n        command: ["sleep", "86400"]\n`);
      },
      checks: [['log-agent: limits.memory 64Mi; у app лимита нет', (c) => {
        const d = get(c, 'Deployment', n, 'shop');
        const cs = d ? d.spec.template.spec.containers : [];
        const la = cs.find((x) => x.name === 'log-agent');
        const app = cs.find((x) => x.name === 'app');
        return yes(la && ((la.resources || {}).limits || {}).memory === '64Mi' && !((app.resources || {}).limits || {}).memory, 'лимиты не те');
      }]],
      sol: [`kubectl set resources deployment/shop -c log-agent --limits=memory=64Mi -n ${n}`],
    };
  });
  const setSa = (p) => {
    const n = p.ns();
    const a = p.app();
    const s = p.sa();
    return {
      title: 'Сменить ServiceAccount',
      story: `<p>Поды Deployment <code>${a}</code> (namespace <code>${n}</code>) должны работать от ServiceAccount <code>${s}</code> (он уже создан).</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
        kube(c, `apiVersion: v1\nkind: ServiceAccount\nmetadata: {name: ${s}, namespace: ${n}}\n`);
      },
      checks: [['serviceAccountName: ' + s, (c) => {
        const d = get(c, 'Deployment', n, a);
        return yes(d && d.spec.template.spec.serviceAccountName === s, 'serviceAccountName ' + (d && d.spec.template.spec.serviceAccountName));
      }], ['Поды обновились', (c) => ready(c, n, a, 1)]],
      sol: [`kubectl set serviceaccount deployment ${a} ${s} -n ${n}`, 'sleep 20'],
    };
  };
  T('set', setSa);
  T('set/serviceaccount', setSa);
  T('set/serviceaccount', (p) => {
    const n = p.ns();
    return {
      title: 'ServiceAccount для StatefulSet',
      story: `<p>StatefulSet <code>db</code> в namespace <code>${n}</code> должен использовать ServiceAccount <code>db-sa</code>. Создайте ServiceAccount и назначьте его StatefulSet.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: apps/v1\nkind: StatefulSet\nmetadata: {name: db, namespace: ${n}}\nspec:\n  serviceName: db\n  replicas: 1\n  selector: {matchLabels: {app: db}}\n  template:\n    metadata: {labels: {app: db}}\n    spec:\n      containers:\n      - name: db\n        image: redis:7.4\n`);
      },
      checks: [['StatefulSet db: serviceAccountName db-sa', (c) => {
        const d = get(c, 'StatefulSet', n, 'db');
        return yes(d && d.spec.template.spec.serviceAccountName === 'db-sa', 'не назначен');
      }]],
      sol: [`kubectl create sa db-sa -n ${n}`, `kubectl set sa sts db db-sa -n ${n}`],
    };
  });
  const setSel = (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Сервис без эндпоинтов',
      lvl: 2,
      story: `<p>У сервиса <code>${a}</code> в namespace <code>${n}</code> нет эндпоинтов: в селекторе ошибка (<code>app=${a}-v2</code>, а поды помечены <code>app=${a}</code>). Исправьте селектор сервиса.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2);
        svc(c, n, a, { app: a + '-v2' }, 80);
      },
      checks: [['http://' + a + ' отвечает', (c) => {
        const r = H().http(c, n, 'http://' + a);
        return yes(r.body && /nginx/i.test(r.body), r.err || 'не отвечает');
      }]],
      sol: [`kubectl set selector service ${a} app=${a} -n ${n}`],
    };
  };
  T('set', setSel);
  T('set/selector', setSel);
  T('set/selector', (p) => {
    const n = p.ns();
    return {
      title: 'Переключить трафик на новую версию',
      lvl: 2,
      story: `<p>В namespace <code>${n}</code> работают Deployment <code>shop-blue</code> (метки <code>app=shop,ver=blue</code>) и <code>shop-green</code> (<code>app=shop,ver=green</code>). Сервис <code>shop</code> сейчас ведёт на blue. Переключите его на green, изменив селектор сервиса на <code>app=shop,ver=green</code>.</p>`,
      setup(c) {
        ns(c, n);
        for (const [v, img] of [['blue', 'nginx:1.27'], ['green', 'httpd:2.4']]) {
          kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: shop-' + v + '\n  namespace: ' + n + '\n  labels: {app: shop, ver: ' + v + '}\nspec:\n  replicas: 1\n  selector:\n    matchLabels: {app: shop, ver: ' + v + '}\n  template:\n    metadata:\n      labels: {app: shop, ver: ' + v + '}\n    spec:\n      containers:\n      - name: web\n        image: ' + img + '\n        ports:\n        - containerPort: 80\n');
        }
        svc(c, n, 'shop', { app: 'shop', ver: 'blue' }, 80);
      },
      checks: [['Сервис shop ведёт на green (httpd)', (c) => {
        const r = H().http(c, n, 'http://shop');
        return yes(r.body && /It works/i.test(r.body), r.err || 'отвечает не green');
      }]],
      sol: [`kubectl set selector svc shop app=shop,ver=green -n ${n}`],
    };
  });
  const setSubj = (p) => {
    const n = p.ns();
    const u = p.user();
    return {
      title: 'Добавить пользователя в привязку',
      story: `<p>В namespace <code>${n}</code> есть RoleBinding <code>devs</code> (роль <code>edit</code>). Добавьте в неё пользователя <code>${u}</code>, не удаляя существующих.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: rbac.authorization.k8s.io/v1\nkind: RoleBinding\nmetadata: {name: devs, namespace: ${n}}\nroleRef: {apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: edit}\nsubjects:\n- {apiGroup: rbac.authorization.k8s.io, kind: User, name: lead}\n`);
      },
      checks: [[u + ' может create deployments в ' + n, (c) => yes(can(c, u, 'create', 'deployments', n), 'не может')], ['lead остался в привязке', (c) => yes(can(c, 'lead', 'create', 'deployments', n), 'lead потерял права')]],
      sol: [`kubectl set subject rolebinding devs --user=${u} -n ${n}`],
    };
  };
  T('set', setSubj);
  T('set/subject', setSubj);
  T('set/subject', (p) => {
    const n = p.ns();
    const s = p.sa();
    return {
      title: 'ServiceAccount в ClusterRoleBinding',
      lvl: 2,
      story: `<p>ClusterRoleBinding <code>monitoring-view</code> даёт роль <code>view</code>. Добавьте в неё ServiceAccount <code>${s}</code> из namespace <code>${n}</code>.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: v1\nkind: ServiceAccount\nmetadata: {name: ${s}, namespace: ${n}}\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: ClusterRoleBinding\nmetadata: {name: monitoring-view}\nroleRef: {apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: view}\nsubjects:\n- {apiGroup: rbac.authorization.k8s.io, kind: Group, name: monitoring}\n`);
      },
      checks: [[s + ' может list pods в kube-system', (c) => yes(can(c, 'system:serviceaccount:' + n + ':' + s, 'list', 'pods', 'kube-system'), 'не может')]],
      sol: [`kubectl set subject clusterrolebinding monitoring-view --serviceaccount=${n}:${s}`],
    };
  });

  /* ============================ explain ============================ */
  T('explain', (p) => {
    const q = p.pick([['deployment.spec.replicas', 'replicas'], ['pod.spec.restartPolicy', 'restartPolicy'], ['service.spec.type', 'type'], ['pod.spec.containers.imagePullPolicy', 'imagePullPolicy'], ['job.spec.backoffLimit', 'backoffLimit']]);
    return {
      title: 'Тип поля',
      story: `<p>Узнайте с помощью <code>kubectl explain</code>, какого типа поле <code>${q[0]}</code> (например, <code>string</code>, <code>integer</code>, <code>boolean</code>), и запишите тип (одно слово) в <code>${ANS}type</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
      },
      checks: [['Тип поля в ' + ANS + 'type', answer(ANS + 'type', ref(`kubectl explain ${q[0]} | grep '^FIELD:' | awk '{print $3}' | tr -d '<>'`))]],
      sol: [`kubectl explain ${q[0]} | grep FIELD`, `kubectl explain ${q[0]} | grep '^FIELD:' | awk '{print $3}' | tr -d '<>' > ${ANS}type`],
    };
  });
  T('explain', (p) => {
    const q = p.pick([['hpa', 'HorizontalPodAutoscaler'], ['cronjob', 'CronJob'], ['ingress', 'Ingress'], ['networkpolicy', 'NetworkPolicy'], ['pdb', 'PodDisruptionBudget']]);
    return {
      title: 'Группа и версия API',
      story: `<p>Узнайте с помощью <code>kubectl explain</code>, в какой группе API и какой версии описан ресурс ${q[1]}. Запишите в <code>${ANS}apiversion</code> строку вида <code>группа/версия</code> (например, <code>apps/v1</code>).</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
      },
      checks: [['apiVersion ' + q[1], answer(ANS + 'apiversion', ref(`kubectl explain ${q[0]} | awk '/^GROUP:/{g=$2} /^VERSION:/{v=$2} END{print (g == "" ? v : g "/" v)}'`))]],
      sol: [`kubectl explain ${q[0]} | head -3`, `kubectl explain ${q[0]} | awk '/^GROUP:/{g=$2} /^VERSION:/{v=$2} END{print (g == "" ? v : g "/" v)}' > ${ANS}apiversion`],
    };
  });
  T('explain', (p) => {
    const q = p.pick(['pod.spec.securityContext', 'deployment.spec.strategy', 'pod.spec.containers.livenessProbe']);
    return {
      title: 'Поля вложенного объекта',
      lvl: 2,
      story: `<p>Сохраните в <code>${ANS}fields.txt</code> описание всех вложенных полей <code>${q}</code> рекурсивно (дерево полей — ключ <code>--recursive</code>).</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
      },
      checks: [['В файле — дерево полей ' + q, answer(ANS + 'fields.txt', ref(`kubectl explain ${q} --recursive`))]],
      sol: [`kubectl explain ${q} --recursive > ${ANS}fields.txt`],
    };
  });

  /* ============================ get ============================ */
  T('get', (p) => {
    const n = p.ns();
    const a = p.app();
    const img = p.nginx();
    return {
      title: 'Образ через jsonpath',
      story: `<p>Запишите в <code>${ANS}image</code> образ контейнера пода с меткой <code>app=${a}</code> в namespace <code>${n}</code> (только строку образа).</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, a + '-0', img, { labels: { app: a } });
        pod(c, n, 'other', 'httpd:2.4');
      },
      checks: [['Образ в ' + ANS + 'image', answer(ANS + 'image', img)]],
      sol: [`kubectl get po -n ${n} -l app=${a} -o jsonpath='{.items[0].spec.containers[0].image}' > ${ANS}image`],
    };
  });
  T('get', (p) => {
    const n = p.ns();
    const names = p.take(['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'], 4);
    const hot = names.slice(0, 2);
    return {
      title: 'Имена по метке',
      story: `<p>В namespace <code>${n}</code> несколько подов. Запишите в <code>${ANS}pods</code> имена подов с меткой <code>tier=cache</code> — по одному в строке, без префикса <code>pod/</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        for (const nm of names) pod(c, n, nm, 'redis:7.4', { labels: { app: nm, tier: hot.includes(nm) ? 'cache' : 'db' } });
      },
      checks: [['Имена подов tier=cache', answer(ANS + 'pods', hot.join('\n'), { set: true })]],
      sol: [`kubectl get po -n ${n} -l tier=cache -o custom-columns=NAME:.metadata.name --no-headers > ${ANS}pods`],
    };
  });
  T('get', () => ({
    title: 'Внутренние адреса узлов',
    lvl: 2,
    story: `<p>Запишите в <code>${ANS}ips</code> внутренние IP-адреса (InternalIP) всех узлов кластера — по одному в строке.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['InternalIP узлов', answer(ANS + 'ips', (c) => c.list('Node').map((x) => (x.status.addresses || []).find((a) => a.type === 'InternalIP').address).join('\n'), { set: true })]],
    sol: [`kubectl get nodes -o jsonpath='{range .items[*]}{.status.addresses[?(@.type=="InternalIP")].address}{"\\n"}{end}' > ${ANS}ips`],
  }));
  T('get', (p) => {
    const n = p.ns();
    return {
      title: 'Сортировка по времени создания',
      lvl: 2,
      story: `<p>В namespace <code>${n}</code> несколько подов. Запишите в <code>${ANS}oldest</code> имя самого старого пода (используйте <code>--sort-by</code>).</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        const names = p.shuffle(['one', 'two', 'three']);
        for (const nm of names) {
          pod(c, n, nm, 'nginx:1.28');
          c.tick(30);
        }
      },
      checks: [['Самый старый под', answer(ANS + 'oldest', (c) => c.list('Pod', n).slice().sort((a, b) => Date.parse(a.metadata.creationTimestamp) - Date.parse(b.metadata.creationTimestamp))[0].metadata.name)]],
      sol: [`kubectl get po -n ${n} --sort-by=.metadata.creationTimestamp -o name | head -1 | cut -d/ -f2 > ${ANS}oldest`],
    };
  });
  T('get', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Манифест работающего объекта',
      story: `<p>Сохраните текущий манифест Deployment <code>${a}</code> из namespace <code>${n}</code> в YAML в файл <code>/root/${a}-backup.yaml</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2);
      },
      checks: [['В файле — Deployment ' + a, (c) => {
        const t = read(c, '/root/' + a + '-backup.yaml');
        if (t === null) return 'файла нет';
        try {
          const d = DV.yaml.parse(t);
          return yes(d.kind === 'Deployment' && d.metadata.name === a && d.metadata.namespace === n, 'в файле другой объект');
        } catch (e) {
          return 'файл — не YAML';
        }
      }]],
      sol: [`kubectl get deploy ${a} -n ${n} -o yaml > /root/${a}-backup.yaml`],
    };
  });

  /* ============================ edit ============================ */
  T('edit', (p) => {
    const n = p.ns();
    const a = p.app();
    const r = p.int(3, 5);
    return {
      title: 'Правка в редакторе: реплики',
      story: `<p>С помощью <code>kubectl edit</code> (откроется vim) увеличьте число реплик Deployment <code>${a}</code> в namespace <code>${n}</code> с 2 до ${r}.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2);
      },
      checks: [[`${r} из ${r} готовы`, (c) => ready(c, n, a, r)]],
      sol: [`kubectl edit deployment ${a} -n ${n}`, `# vim: /^  replicas:<CR>:s/2/${r}/<CR>:wq<CR>`, 'sleep 15'],
      hint: 'В vim: найдите <code>/replicas</code>, исправьте число, затем <code>:wq</code>.',
    };
  });
  T('edit', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Правка в редакторе: образ',
      story: `<p>С помощью <code>kubectl edit</code> замените образ Deployment <code>${a}</code> (namespace <code>${n}</code>) с <code>nginx:1.27</code> на <code>nginx:1.29</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.27', 1);
      },
      checks: [['Образ nginx:1.29, поды обновились', (c) => (deployImage(c, n, a) === 'nginx:1.29' ? ready(c, n, a, 1) : 'образ ' + deployImage(c, n, a))]],
      sol: [`kubectl edit deploy/${a} -n ${n}`, '# vim: :%s/nginx:1.27/nginx:1.29/<CR>:wq<CR>', 'sleep 15'],
    };
  });
  T('edit', (p) => {
    const n = p.ns();
    return {
      title: 'Правка ConfigMap',
      story: `<p>В ConfigMap <code>settings</code> (namespace <code>${n}</code>) ключ <code>MODE</code> равен <code>test</code>. Через <code>kubectl edit</code> поменяйте его на <code>production</code>.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: v1\nkind: ConfigMap\nmetadata: {name: settings, namespace: ${n}}\ndata:\n  MODE: test\n  TIMEOUT: "30"\n`);
      },
      checks: [['MODE=production', (c) => {
        const o = get(c, 'ConfigMap', n, 'settings');
        return yes(o && o.data.MODE === 'production' && o.data.TIMEOUT === '30', 'data: ' + JSON.stringify(o && o.data));
      }]],
      sol: [`kubectl edit cm settings -n ${n}`, '# vim: :%s/MODE: test/MODE: production/<CR>:wq<CR>'],
    };
  });

  /* ============================ delete ============================ */
  T('delete', (p) => {
    const n = p.ns();
    return {
      title: 'Удалить по метке',
      story: `<p>В namespace <code>${n}</code> удалите все поды с меткой <code>env=temp</code>; под <code>keep</code> (метка <code>env=prod</code>) должен остаться.</p>`,
      setup(c) {
        pod(c, n, 'tmp-a', 'nginx:1.28', { labels: { env: 'temp' } });
        pod(c, n, 'tmp-b', 'nginx:1.28', { labels: { env: 'temp' } });
        pod(c, n, 'keep', 'nginx:1.28', { labels: { env: 'prod' } });
      },
      checks: [['Подов env=temp нет', (c) => yes(!c.list('Pod', n).some((x) => lbl(x, 'env') === 'temp'), 'остались')], ['Под keep на месте', (c) => running(c, n, 'keep')]],
      sol: [`kubectl delete pod -l env=temp -n ${n}`],
    };
  });
  T('delete', (p) => {
    const n = p.pick(['sandbox', 'tmp', 'old-team']);
    return {
      title: 'Удалить namespace целиком',
      story: `<p>Namespace <code>${n}</code> больше не нужен. Удалите его вместе со всем содержимым.</p>`,
      setup(c) {
        deploy(c, n, 'leftover', 'nginx:1.28', 1);
      },
      checks: [['namespace ' + n + ' удалён', (c) => yes(!get(c, 'Namespace', '', n), 'ещё есть')]],
      sol: [`kubectl delete namespace ${n}`],
    };
  });
  T('delete', (p) => {
    const n = p.ns();
    return {
      title: 'Немедленное удаление',
      lvl: 2,
      story: `<p>Под <code>stuck</code> в namespace <code>${n}</code> завершается очень долго (большой <code>terminationGracePeriodSeconds</code>). Удалите его немедленно, без ожидания.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: v1\nkind: Pod\nmetadata: {name: stuck, namespace: ${n}}\nspec:\n  terminationGracePeriodSeconds: 3600\n  containers:\n  - name: c\n    image: nginx:1.28\n`);
      },
      checks: [['Пода stuck нет', (c) => yes(!get(c, 'Pod', n, 'stuck'), 'под ещё есть')]],
      sol: [`kubectl delete pod stuck -n ${n} --grace-period=0 --force`],
    };
  });

  /* ============================ rollout ============================ */
  const rolloutStatus = (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Дождаться выката',
      story: `<p>Deployment <code>${a}</code> в namespace <code>${n}</code> обновляется. Дождитесь окончания выката командой <code>kubectl rollout status</code> и сохраните её вывод в <code>${ANS}rollout</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        deploy(c, n, a, 'nginx:1.27', 3);
        c.tick(30);
        const d = get(c, 'Deployment', n, a);
        d.spec.template.spec.containers[0].image = 'nginx:1.28';
        c.update(d, { namespace: n });
      },
      checks: [['В файле — сообщение об успешном выкате', fileHas(ANS + 'rollout', /successfully rolled out/, '«successfully rolled out»')]],
      sol: [`kubectl rollout status deployment/${a} -n ${n} > ${ANS}rollout`],
    };
  };
  T('rollout', rolloutStatus);
  T('rollout/status', rolloutStatus);
  T('rollout/status', (p) => {
    const n = p.ns();
    return {
      title: 'Выкат DaemonSet',
      story: `<p>DaemonSet <code>agent</code> в namespace <code>${n}</code> обновляет образ. Дождитесь окончания (<code>rollout status</code>) и запишите вывод в <code>${ANS}ds</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        ns(c, n);
        kube(c, `apiVersion: apps/v1\nkind: DaemonSet\nmetadata: {name: agent, namespace: ${n}}\nspec:\n  selector: {matchLabels: {app: agent}}\n  template:\n    metadata: {labels: {app: agent}}\n    spec:\n      containers:\n      - name: agent\n        image: busybox:1.36\n        command: ["sleep", "86400"]\n`);
        c.tick(30);
        const d = get(c, 'DaemonSet', n, 'agent');
        d.spec.template.spec.containers[0].image = 'busybox:1.37';
        c.update(d, { namespace: n });
      },
      checks: [['В файле — «successfully rolled out»', fileHas(ANS + 'ds', /successfully rolled out/, '«successfully rolled out»')]],
      sol: [`kubectl rollout status ds/agent -n ${n} > ${ANS}ds`],
    };
  });
  const histSetup = (c, n, a) => {
    deploy(c, n, a, 'nginx:1.26', 2);
    c.tick(20);
    for (const [img, cause] of [['nginx:1.27', 'upgrade to 1.27'], ['nginx:1.28', 'upgrade to 1.28'], ['nginx:1.29', 'upgrade to 1.29']]) {
      const d = get(c, 'Deployment', n, a);
      d.spec.template.spec.containers[0].image = img;
      d.metadata.annotations = Object.assign({}, d.metadata.annotations, { 'kubernetes.io/change-cause': cause });
      c.update(d, { namespace: n });
      c.tick(40);
    }
  };
  const rolloutHist = (p) => {
    const n = p.ns();
    const a = p.app();
    const want = p.pick(['1.27', '1.28']);
    return {
      title: 'Найти ревизию',
      story: `<p>У Deployment <code>${a}</code> (namespace <code>${n}</code>) несколько ревизий. Найдите в истории выкатов номер ревизии с причиной «upgrade to ${want}» и запишите его в <code>${ANS}revision</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        histSetup(c, n, a);
      },
      checks: [['Номер ревизии', answer(ANS + 'revision', ref(`kubectl rollout history deploy/${a} -n ${n} | awk '/upgrade to ${want}/{print $1}'`))]],
      sol: [`kubectl rollout history deploy/${a} -n ${n}`, `kubectl rollout history deploy/${a} -n ${n} | awk '/upgrade to ${want}/{print $1}' > ${ANS}revision`],
    };
  };
  T('rollout', rolloutHist);
  T('rollout/history', rolloutHist);
  T('rollout/history', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Образ конкретной ревизии',
      lvl: 2,
      story: `<p>Узнайте, какой образ был у Deployment <code>${a}</code> (namespace <code>${n}</code>) в ревизии 2, и запишите его в <code>${ANS}image</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        histSetup(c, n, a);
      },
      checks: [['Образ ревизии 2', answer(ANS + 'image', 'nginx:1.27')]],
      sol: [`kubectl rollout history deploy/${a} -n ${n} --revision=2`, `kubectl rollout history deploy/${a} -n ${n} --revision=2 | awk '/Image:/{print $2}' > ${ANS}image`],
    };
  });
  const rolloutUndo = (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Откат неудачного обновления',
      story: `<p>После обновления Deployment <code>${a}</code> (namespace <code>${n}</code>) поды не запускаются: образ <code>nginx:1.99</code> не существует. Откатите Deployment на предыдущую ревизию.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2);
        c.tick(30);
        const d = get(c, 'Deployment', n, a);
        d.spec.template.spec.containers[0].image = 'nginx:1.99';
        c.update(d, { namespace: n });
      },
      checks: [['Образ nginx:1.28, 2 из 2 готовы', (c) => (deployImage(c, n, a) === 'nginx:1.28' ? ready(c, n, a, 2) : 'образ ' + deployImage(c, n, a))]],
      sol: [`kubectl rollout undo deployment/${a} -n ${n}`, `kubectl rollout status deployment/${a} -n ${n}`],
    };
  };
  T('rollout', rolloutUndo);
  T('rollout/undo', rolloutUndo);
  T('rollout/undo', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Откат на заданную ревизию',
      lvl: 2,
      story: `<p>Верните Deployment <code>${a}</code> (namespace <code>${n}</code>) к ревизии 1 (образ <code>nginx:1.26</code>).</p>`,
      setup(c) {
        histSetup(c, n, a);
      },
      checks: [['Образ nginx:1.26', (c) => (deployImage(c, n, a) === 'nginx:1.26' ? ready(c, n, a, 2) : 'образ ' + deployImage(c, n, a))]],
      sol: [`kubectl rollout undo deploy/${a} --to-revision=1 -n ${n}`, `kubectl rollout status deploy/${a} -n ${n}`],
    };
  });
  const restartedAt = (o) => ann(o && o.spec.template, 'kubectl.kubernetes.io/restartedAt');
  const rolloutRestart = (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Перезапустить поды',
      story: `<p>ConfigMap приложения <code>${a}</code> (namespace <code>${n}</code>) обновили, и поды нужно перезапустить без изменения манифеста. Перезапустите Deployment <code>${a}</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2);
      },
      checks: [['Шаблон пода помечен restartedAt, поды готовы', (c) => {
        const d = get(c, 'Deployment', n, a);
        return restartedAt(d) ? ready(c, n, a, 2) : 'перезапуска не было';
      }]],
      sol: [`kubectl rollout restart deployment/${a} -n ${n}`, `kubectl rollout status deployment/${a} -n ${n}`],
    };
  };
  T('rollout', rolloutRestart);
  T('rollout/restart', rolloutRestart);
  T('rollout/restart', (p) => {
    const n = p.ns();
    return {
      title: 'Перезапуск всех Deployment namespace',
      lvl: 2,
      story: `<p>Перезапустите все Deployment в namespace <code>${n}</code> одной командой.</p>`,
      setup(c) {
        deploy(c, n, 'web', 'nginx:1.28', 1);
        deploy(c, n, 'api', 'httpd:2.4', 1);
      },
      checks: [['web и api перезапущены', (c) => yes(['web', 'api'].every((x) => restartedAt(get(c, 'Deployment', n, x))), 'не все перезапущены')]],
      sol: [`kubectl rollout restart deployment -n ${n}`],
    };
  });
  const rolloutPause = (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Пауза перед серией изменений',
      story: `<p>Нужно поменять у Deployment <code>${a}</code> (namespace <code>${n}</code>) и образ, и ресурсы так, чтобы получился один выкат. Поставьте выкат на паузу.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2);
      },
      checks: [['Deployment на паузе', (c) => {
        const d = get(c, 'Deployment', n, a);
        return yes(d && d.spec.paused === true, 'не на паузе');
      }]],
      sol: [`kubectl rollout pause deployment/${a} -n ${n}`],
    };
  };
  T('rollout', rolloutPause);
  T('rollout/pause', rolloutPause);
  T('rollout/pause', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Пауза и правки без выката',
      lvl: 2,
      story: `<p>Поставьте Deployment <code>${a}</code> (namespace <code>${n}</code>) на паузу и, не снимая паузы, смените образ на <code>nginx:1.29</code>. Поды при этом не должны пересоздаваться.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2);
      },
      checks: [['На паузе, в шаблоне nginx:1.29', (c) => {
        const d = get(c, 'Deployment', n, a);
        return yes(d && d.spec.paused === true && deployImage(c, n, a) === 'nginx:1.29', 'не на паузе или образ другой');
      }], ['Поды работают на nginx:1.28', (c) => yes(c.list('Pod', n).filter((x) => lbl(x, 'app') === a && !x.metadata.deletionTimestamp).every((x) => x.spec.containers[0].image === 'nginx:1.28'), 'поды уже обновились')]],
      sol: [`kubectl rollout pause deploy/${a} -n ${n}`, `kubectl set image deploy/${a} ${a}=nginx:1.29 -n ${n}`],
    };
  });
  const rolloutResume = (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Продолжить выкат',
      story: `<p>Deployment <code>${a}</code> (namespace <code>${n}</code>) стоит на паузе, в шаблоне уже новый образ <code>nginx:1.29</code>. Снимите паузу и дождитесь обновления подов.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2);
        c.tick(30);
        const d = get(c, 'Deployment', n, a);
        d.spec.paused = true;
        d.spec.template.spec.containers[0].image = 'nginx:1.29';
        c.update(d, { namespace: n });
      },
      checks: [['Пауза снята', (c) => yes(!get(c, 'Deployment', n, a).spec.paused, 'на паузе')], ['Все поды на nginx:1.29', (c) => {
        const pods = c.list('Pod', n).filter((x) => lbl(x, 'app') === a && !x.metadata.deletionTimestamp);
        return yes(pods.length === 2 && pods.every((x) => x.spec.containers[0].image === 'nginx:1.29' && c.podIsReady(x)), 'поды ещё старые');
      }]],
      sol: [`kubectl rollout resume deploy/${a} -n ${n}`, `kubectl rollout status deploy/${a} -n ${n}`],
    };
  };
  T('rollout', rolloutResume);
  T('rollout/resume', rolloutResume);
  T('rollout/resume', (p) => {
    const n = p.ns();
    return {
      title: 'Снять паузу со всех',
      story: `<p>В namespace <code>${n}</code> Deployment <code>web</code> и <code>api</code> остались на паузе после обслуживания. Снимите паузу с обоих.</p>`,
      setup(c) {
        for (const x of ['web', 'api']) {
          deploy(c, n, x, 'nginx:1.28', 1);
          const d = get(c, 'Deployment', n, x);
          d.spec.paused = true;
          c.update(d, { namespace: n });
        }
      },
      checks: [['web и api не на паузе', (c) => yes(['web', 'api'].every((x) => !get(c, 'Deployment', n, x).spec.paused), 'кто-то на паузе')]],
      sol: [`kubectl rollout resume deploy/web deploy/api -n ${n}`],
    };
  });

  /* ============================ scale ============================ */
  T('scale', (p) => {
    const n = p.ns();
    const a = p.app();
    const r = p.int(3, 6);
    return {
      title: 'Масштабировать Deployment',
      story: `<p>Увеличьте Deployment <code>${a}</code> в namespace <code>${n}</code> до ${r} реплик.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
      },
      checks: [[`${r} из ${r} готовы`, (c) => ready(c, n, a, r)]],
      sol: [`kubectl scale deployment ${a} --replicas=${r} -n ${n}`, 'sleep 20'],
    };
  });
  T('scale', (p) => {
    const n = p.ns();
    return {
      title: 'Масштабировать StatefulSet',
      story: `<p>Уменьшите StatefulSet <code>cache</code> в namespace <code>${n}</code> с 3 до 1 реплики.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: apps/v1\nkind: StatefulSet\nmetadata: {name: cache, namespace: ${n}}\nspec:\n  serviceName: cache\n  replicas: 3\n  selector: {matchLabels: {app: cache}}\n  template:\n    metadata: {labels: {app: cache}}\n    spec:\n      containers:\n      - name: redis\n        image: redis:7.4\n`);
      },
      checks: [['replicas: 1, подов cache — один', (c) => {
        const s = get(c, 'StatefulSet', n, 'cache');
        const pods = c.list('Pod', n).filter((x) => lbl(x, 'app') === 'cache' && !x.metadata.deletionTimestamp);
        return yes(s && s.spec.replicas === 1 && pods.length === 1, 'replicas ' + (s && s.spec.replicas) + ', подов ' + pods.length);
      }]],
      sol: [`kubectl scale statefulset cache --replicas=1 -n ${n}`, 'sleep 30'],
    };
  });
  T('scale', (p) => {
    const n = p.ns();
    return {
      title: 'Масштабировать по условию',
      lvl: 2,
      story: `<p>В namespace <code>${n}</code> масштабируйте до 0 все Deployment с меткой <code>tier=batch</code> (их несколько); остальные не трогайте.</p>`,
      setup(c) {
        deploy(c, n, 'import', 'busybox:1.36', 1, { cmd: ['sleep', '86400'] });
        deploy(c, n, 'export', 'busybox:1.36', 1, { cmd: ['sleep', '86400'] });
        deploy(c, n, 'web', 'nginx:1.28', 1);
        for (const x of ['import', 'export']) {
          const d = get(c, 'Deployment', n, x);
          d.metadata.labels.tier = 'batch';
          c.update(d, { namespace: n });
        }
      },
      checks: [['import и export: 0 реплик', (c) => yes(['import', 'export'].every((x) => get(c, 'Deployment', n, x).spec.replicas === 0), 'не все остановлены')], ['web работает', (c) => ready(c, n, 'web', 1)]],
      sol: [`kubectl scale deploy -l tier=batch --replicas=0 -n ${n}`],
    };
  });

  /* ============================ autoscale ============================ */
  T('autoscale', (p) => {
    const n = p.ns();
    const a = p.app();
    const max = p.int(4, 8);
    const cpu = p.pick([50, 60, 70, 80]);
    return {
      title: 'Автомасштабирование по CPU',
      story: `<p>Создайте для Deployment <code>${a}</code> (namespace <code>${n}</code>) HorizontalPodAutoscaler: от 2 до ${max} реплик, целевая загрузка CPU ${cpu} %.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
      },
      checks: [['HPA ' + a + ': 2–' + max + ', CPU ' + cpu + ' %', (c) => {
        const h = get(c, 'HorizontalPodAutoscaler', n, a);
        if (!h) return 'HPA не найден';
        const m = (h.spec.metrics || []).find((x) => x.resource && x.resource.name === 'cpu');
        return yes(h.spec.minReplicas === 2 && h.spec.maxReplicas === max && m && m.resource.target.averageUtilization === cpu, 'spec не тот');
      }]],
      sol: [`kubectl autoscale deployment ${a} --min=2 --max=${max} --cpu=${cpu}% -n ${n}`],
    };
  });
  T('autoscale', (p) => {
    const n = p.ns();
    return {
      title: 'HPA со своим именем',
      story: `<p>Создайте HPA <code>web-hpa</code> для Deployment <code>web</code> в namespace <code>${n}</code>: максимум 5 реплик, CPU 75 % (минимум — по умолчанию).</p>`,
      setup(c) {
        deploy(c, n, 'web', 'nginx:1.28', 1);
      },
      checks: [['HPA web-hpa → deployment/web, max 5', (c) => {
        const h = get(c, 'HorizontalPodAutoscaler', n, 'web-hpa');
        return yes(h && h.spec.scaleTargetRef.name === 'web' && h.spec.maxReplicas === 5, 'HPA не найден или не тот');
      }]],
      sol: [`kubectl autoscale deploy web --name=web-hpa --max=5 --cpu=75% -n ${n}`],
    };
  });

  /* ============================ certificate ============================ */
  const csrSetup = (c, names) => {
    for (const u of names) {
      sh(c, `openssl genrsa -out /root/${u}.key 2048`);
      sh(c, `openssl req -new -key /root/${u}.key -subj "/CN=${u}/O=devs" -out /root/${u}.csr`);
      kube(c, `apiVersion: certificates.k8s.io/v1\nkind: CertificateSigningRequest\nmetadata: {name: ${u}}\nspec:\n  request: ${U.b64enc(read(c, '/root/' + u + '.csr'))}\n  signerName: kubernetes.io/kube-apiserver-client\n  expirationSeconds: 86400\n  usages: [client auth]\n`);
    }
  };
  const csrCond = (c, name, type) => {
    const o = get(c, 'CertificateSigningRequest', '', name);
    if (!o) return 'CSR ' + name + ' не найден';
    return yes(((o.status || {}).conditions || []).some((x) => x.type === type), 'состояние: ' + (((o.status || {}).conditions || []).map((x) => x.type).join(',') || 'Pending'));
  };
  const certApprove = (p) => {
    const u = p.user();
    return {
      title: 'Одобрить запрос на сертификат',
      story: `<p>Пользователь <code>${u}</code> отправил CertificateSigningRequest <code>${u}</code>. Одобрите его.</p>`,
      setup(c) {
        csrSetup(c, [u]);
      },
      checks: [['CSR ' + u + ' одобрен', (c) => csrCond(c, u, 'Approved')]],
      sol: [`kubectl certificate approve ${u}`],
    };
  };
  T('certificate', certApprove);
  T('certificate/approve', certApprove);
  T('certificate/approve', (p) => {
    const us = p.take(['jane', 'alex', 'maria', 'timur'], 3);
    return {
      title: 'Одобрить и выдать сертификат',
      lvl: 2,
      story: `<p>Есть три CSR: <code>${us.join('</code>, <code>')}</code>. Одобрите только <code>${us[0]}</code> и сохраните выданный сертификат (расшифрованный из base64) в <code>/root/${us[0]}.crt</code>.</p>`,
      setup(c) {
        csrSetup(c, us);
      },
      checks: [['CSR ' + us[0] + ' одобрен', (c) => csrCond(c, us[0], 'Approved')], ['Остальные не одобрены', (c) => yes(us.slice(1).every((x) => csrCond(c, x, 'Approved') !== true), 'одобрен лишний CSR')], ['/root/' + us[0] + '.crt — сертификат', fileHas('/root/' + us[0] + '.crt', /BEGIN CERTIFICATE/, 'сертификата')]],
      sol: [`kubectl certificate approve ${us[0]}`, `kubectl get csr ${us[0]} -o jsonpath='{.status.certificate}' | base64 -d > /root/${us[0]}.crt`],
    };
  });
  const certDeny = (p) => {
    return {
      title: 'Отклонить подозрительный запрос',
      story: '<p>Пришёл CSR <code>intruder</code> с группой <code>system:masters</code>. Отклоните его.</p>',
      setup(c) {
        sh(c, 'openssl genrsa -out /root/intruder.key 2048');
        sh(c, 'openssl req -new -key /root/intruder.key -subj "/CN=intruder/O=system:masters" -out /root/intruder.csr');
        kube(c, `apiVersion: certificates.k8s.io/v1\nkind: CertificateSigningRequest\nmetadata: {name: intruder}\nspec:\n  request: ${U.b64enc(read(c, '/root/intruder.csr'))}\n  signerName: kubernetes.io/kube-apiserver-client\n  usages: [client auth]\n`);
      },
      checks: [['CSR intruder отклонён', (c) => csrCond(c, 'intruder', 'Denied')]],
      sol: ['kubectl certificate deny intruder'],
    };
  };
  T('certificate', certDeny);
  T('certificate/deny', certDeny);
  T('certificate/deny', (p) => {
    const us = p.take(['jane', 'alex', 'maria', 'timur'], 2);
    return {
      title: 'Отклонить несколько запросов',
      story: `<p>CSR <code>${us[0]}</code> и <code>${us[1]}</code> отправлены по ошибке. Отклоните оба одной командой.</p>`,
      setup(c) {
        csrSetup(c, us);
      },
      checks: [['Оба CSR отклонены', (c) => (csrCond(c, us[0], 'Denied') === true ? csrCond(c, us[1], 'Denied') : csrCond(c, us[0], 'Denied'))]],
      sol: [`kubectl certificate deny ${us[0]} ${us[1]}`],
    };
  });

  /* ============================ cluster-info ============================ */
  T('cluster-info', () => ({
    title: 'Адрес API-сервера',
    story: `<p>Узнайте адрес control plane (API-сервера) с помощью <code>kubectl cluster-info</code> и запишите его (вида <code>https://…:6443</code>) в <code>${ANS}api</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Адрес control plane', answer(ANS + 'api', 'https://172.30.1.2:6443')]],
    sol: ['kubectl cluster-info', `kubectl cluster-info | grep 'control plane' | awk '{print $NF}' > ${ANS}api`],
  }));
  T('cluster-info', () => ({
    title: 'Адрес CoreDNS',
    story: `<p>С помощью <code>kubectl cluster-info</code> найдите, по какому адресу через API-сервер доступен CoreDNS, и запишите этот URL в <code>${ANS}dns</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['URL CoreDNS', answer(ANS + 'dns', 'https://172.30.1.2:6443/api/v1/namespaces/kube-system/services/kube-dns:dns/proxy')]],
    sol: [`kubectl cluster-info | grep CoreDNS | awk '{print $NF}' > ${ANS}dns`],
  }));
  const ciDump = (p) => {
    const n = p.ns();
    return {
      title: 'Снимок состояния для разбора',
      story: `<p>Для разбора инцидента соберите снимок кластера по namespace <code>${n}</code> в каталог <code>/opt/dump</code> (<code>cluster-info dump</code>).</p>`,
      setup(c) {
        deploy(c, n, 'app', 'nginx:1.28', 1);
      },
      checks: [['/opt/dump/' + n + '/pods.json есть', (c) => yes(read(c, '/opt/dump/' + n + '/pods.json') !== null, 'файла нет')], ['/opt/dump/nodes.json есть', (c) => yes(read(c, '/opt/dump/nodes.json') !== null, 'файла нет')]],
      sol: [`kubectl cluster-info dump --namespaces=${n} --output-directory=/opt/dump`],
    };
  };
  T('cluster-info', ciDump);
  T('cluster-info/dump', ciDump);
  T('cluster-info/dump', (p) => {
    const n = p.ns();
    return {
      title: 'Журналы всех подов из снимка',
      lvl: 2,
      story: `<p>Под <code>worker</code> в namespace <code>${n}</code> пишет в журнал код ошибки. Сделайте снимок namespace в <code>/opt/dump</code>, найдите журнал пода в снимке и запишите код (строка <code>error code=…</code>, только число) в <code>${ANS}code</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'worker', 'busybox:1.36', { cmd: ['sh', '-c', 'echo starting; echo error code=' + p.int(100, 999) + '; sleep 86400'] });
      },
      checks: [['Снимок есть', (c) => yes(read(c, '/opt/dump/' + n + '/worker/logs.txt') !== null, 'журнала пода в снимке нет')], ['Код ошибки', answer(ANS + 'code', (c) => {
        const o = get(c, 'Pod', n, 'worker');
        const m = /code=(\d+)/.exec(o.spec.containers[0].command.join(' '));
        return m && m[1];
      })]],
      sol: [`kubectl cluster-info dump --namespaces=${n} --output-directory=/opt/dump`, `grep -o 'code=[0-9]*' /opt/dump/${n}/worker/logs.txt | cut -d= -f2 > ${ANS}code`],
    };
  });

  /* ============================ top ============================ */
  const topNode = (p) => {
    const by = p.pick([['cpu', 'по CPU'], ['memory', 'по памяти']]);
    return {
      title: 'Самый загруженный узел',
      story: `<p>Найдите узел с наибольшим потреблением ${by[0] === 'cpu' ? 'CPU' : 'памяти'} (<code>kubectl top</code>) и запишите его имя в <code>${ANS}node</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
      },
      checks: [['Имя узла', answer(ANS + 'node', ref(`kubectl top node --sort-by=${by[0]} --no-headers | head -1 | awk '{print $1}'`))]],
      sol: [`kubectl top node --sort-by=${by[0]}`, `kubectl top node --sort-by=${by[0]} --no-headers | head -1 | awk '{print $1}' > ${ANS}node`],
    };
  };
  T('top', topNode);
  T('top/node', topNode);
  T('top/node', () => ({
    title: 'Потребление узла',
    story: `<p>Запишите в <code>${ANS}cp-mem</code> потребление памяти узла <code>controlplane</code> так, как его показывает <code>kubectl top node</code> (например, <code>1234Mi</code>).</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Память controlplane', answer(ANS + 'cp-mem', ref("kubectl top node controlplane --no-headers | awk '{print $4}'"), { near: 0.5 })]],
    sol: [`kubectl top node controlplane --no-headers | awk '{print $4}' > ${ANS}cp-mem`],
  }));
  const topPod = (p) => {
    const n = p.ns();
    return {
      title: 'Самый прожорливый под',
      story: `<p>В namespace <code>${n}</code> найдите под с наибольшим потреблением CPU и запишите его имя в <code>${ANS}pod</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'idle', 'nginx:1.28');
        pod(c, n, 'burner', 'polinux/stress:1.0.4', { cmd: ['stress', '--cpu', '1'] });
        pod(c, n, 'cache', 'redis:7.4');
      },
      checks: [['Имя пода', answer(ANS + 'pod', ref(`kubectl top pod -n ${n} --sort-by=cpu --no-headers | head -1 | awk '{print $1}'`))]],
      sol: [`kubectl top pod -n ${n} --sort-by=cpu`, `kubectl top pod -n ${n} --sort-by=cpu --no-headers | head -1 | awk '{print $1}' > ${ANS}pod`],
    };
  };
  T('top', topPod);
  T('top/pod', topPod);
  T('top/pod', () => ({
    title: 'Контейнеры системных подов',
    lvl: 2,
    story: `<p>Запишите в <code>${ANS}mem</code> потребление памяти контейнера <code>kube-apiserver</code> в поде <code>kube-apiserver-controlplane</code> (namespace <code>kube-system</code>) — значение из <code>kubectl top pod --containers</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Память kube-apiserver', answer(ANS + 'mem', ref("kubectl top pod kube-apiserver-controlplane -n kube-system --containers --no-headers | awk '{print $4}'"), { near: 0.5 })]],
    sol: [`kubectl top pod kube-apiserver-controlplane -n kube-system --containers`, `kubectl top pod kube-apiserver-controlplane -n kube-system --containers --no-headers | awk '{print $4}' > ${ANS}mem`],
  }));

  /* ============================ cordon / uncordon / drain / taint ============================ */
  const unsched = (c, nd) => {
    const o = get(c, 'Node', '', nd);
    return !!(o && o.spec.unschedulable);
  };
  T('cordon', (p) => {
    const nd = p.node();
    return {
      title: 'Закрыть узел для новых подов',
      story: `<p>Узел <code>${nd}</code> скоро уйдёт на обслуживание. Запретите размещать на нём новые поды, не трогая работающие.</p>`,
      setup() {},
      checks: [[nd + ': SchedulingDisabled', (c) => yes(unsched(c, nd), 'узел открыт')]],
      sol: [`kubectl cordon ${nd}`],
    };
  });
  T('cordon', (p) => {
    const n = p.ns();
    return {
      title: 'Закрыть узел, где работает под',
      lvl: 2,
      story: `<p>Под <code>noisy</code> в namespace <code>${n}</code> мешает соседям. Закройте для новых подов тот узел, на котором он сейчас работает.</p>`,
      setup(c) {
        pod(c, n, 'noisy', 'nginx:1.28', { node: p.node() });
      },
      checks: [['Узел пода noisy закрыт, другой — открыт', (c) => {
        const nd = get(c, 'Pod', n, 'noisy').spec.nodeName;
        const other = nd === 'node01' ? 'node02' : 'node01';
        return yes(unsched(c, nd) && !unsched(c, other), 'закрыт не тот узел');
      }]],
      sol: [`kubectl cordon $(kubectl get po noisy -n ${n} -o jsonpath='{.spec.nodeName}')`],
    };
  });
  T('uncordon', (p) => {
    const nd = p.node();
    return {
      title: 'Вернуть узел в работу',
      story: `<p>Обслуживание узла <code>${nd}</code> закончено. Разрешите снова размещать на нём поды.</p>`,
      setup(c) {
        const o = get(c, 'Node', '', nd);
        o.spec.unschedulable = true;
        c.update(o);
      },
      checks: [[nd + ' открыт', (c) => yes(!unsched(c, nd), 'узел закрыт')]],
      sol: [`kubectl uncordon ${nd}`],
    };
  });
  T('uncordon', () => ({
    title: 'Открыть все закрытые узлы',
    story: '<p>После учений оба рабочих узла остались закрытыми для подов. Откройте их.</p>',
    setup(c) {
      for (const nd of ['node01', 'node02']) {
        const o = get(c, 'Node', '', nd);
        o.spec.unschedulable = true;
        c.update(o);
      }
    },
    checks: [['node01 и node02 открыты', (c) => yes(!unsched(c, 'node01') && !unsched(c, 'node02'), 'узел закрыт')]],
    sol: ['kubectl uncordon node01 node02'],
  }));
  const onNode = (c, nd) => c.list('Pod').filter((x) => x.spec.nodeName === nd && !x.metadata.deletionTimestamp && !(x.metadata.ownerReferences || []).some((o) => o.kind === 'DaemonSet') && !(ann(x, 'kubernetes.io/config.mirror')));
  T('drain', (p) => {
    const nd = p.node();
    const n = p.ns();
    return {
      title: 'Освободить узел',
      story: `<p>Подготовьте узел <code>${nd}</code> к обслуживанию: закройте его и выселите все поды (поды DaemonSet пропустите).</p>`,
      setup(c) {
        deploy(c, n, 'web', 'nginx:1.28', 4);
      },
      checks: [[nd + ' закрыт', (c) => yes(unsched(c, nd), 'узел открыт')], ['На ' + nd + ' нет подов, кроме DaemonSet', (c) => {
        const left = onNode(c, nd);
        return yes(!left.length, 'остались: ' + left.map((x) => x.metadata.name).join(', '));
      }]],
      sol: [`kubectl drain ${nd} --ignore-daemonsets`],
    };
  });
  T('drain', (p) => {
    const nd = p.node();
    const n = p.ns();
    return {
      title: 'Drain с emptyDir и одиночным подом',
      lvl: 2,
      story: `<p>Освободите узел <code>${nd}</code>. На нём есть под с томом <code>emptyDir</code> и под без контроллера (<code>scratch</code>) — их данные не нужны.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: v1\nkind: Pod\nmetadata: {name: cache, namespace: ${n}}\nspec:\n  nodeName: ${nd}\n  terminationGracePeriodSeconds: 0\n  containers:\n  - name: c\n    image: redis:7.4\n    volumeMounts: [{name: tmp, mountPath: /data}]\n  volumes:\n  - name: tmp\n    emptyDir: {}\n`);
        pod(c, n, 'scratch', 'busybox:1.36', { node: nd, cmd: ['sleep', '86400'] });
      },
      checks: [[nd + ' закрыт и пуст', (c) => {
        if (!unsched(c, nd)) return 'узел открыт';
        const left = onNode(c, nd);
        return yes(!left.length, 'остались: ' + left.map((x) => x.metadata.name).join(', '));
      }]],
      sol: [`kubectl drain ${nd} --ignore-daemonsets --delete-emptydir-data --force`],
    };
  });
  const taintOf = (c, nd) => (get(c, 'Node', '', nd).spec.taints || []);
  T('taint', (p) => {
    const nd = p.node();
    const v = p.pick(['gpu', 'db', 'batch']);
    return {
      title: 'Пометить узел запретом',
      story: `<p>Узел <code>${nd}</code> выделен под задачи «${v}». Поставьте на него taint <code>dedicated=${v}:NoSchedule</code>.</p>`,
      setup() {},
      checks: [['Taint dedicated=' + v + ':NoSchedule', (c) => yes(taintOf(c, nd).some((t) => t.key === 'dedicated' && t.value === v && t.effect === 'NoSchedule'), 'taint нет')]],
      sol: [`kubectl taint nodes ${nd} dedicated=${v}:NoSchedule`],
    };
  });
  T('taint', (p) => {
    const nd = p.node();
    return {
      title: 'Снять taint',
      story: `<p>С узла <code>${nd}</code> забыли снять taint <code>maintenance=true:NoExecute</code>, и на нём нет подов. Снимите его.</p>`,
      setup(c) {
        const o = get(c, 'Node', '', nd);
        o.spec.taints = (o.spec.taints || []).concat([{ key: 'maintenance', value: 'true', effect: 'NoExecute' }]);
        c.update(o);
      },
      checks: [['Taint maintenance снят', (c) => yes(!taintOf(c, nd).some((t) => t.key === 'maintenance'), 'taint на месте')]],
      sol: [`kubectl taint nodes ${nd} maintenance=true:NoExecute-`],
    };
  });
  T('taint', (p) => {
    const nd = p.node();
    return {
      title: 'Заменить значение taint',
      lvl: 2,
      story: `<p>На узле <code>${nd}</code> стоит taint <code>team=red:NoSchedule</code>. Замените значение на <code>blue</code> (эффект тот же).</p>`,
      setup(c) {
        const o = get(c, 'Node', '', nd);
        o.spec.taints = (o.spec.taints || []).concat([{ key: 'team', value: 'red', effect: 'NoSchedule' }]);
        c.update(o);
      },
      checks: [['team=blue:NoSchedule, red нет', (c) => {
        const ts = taintOf(c, nd).filter((t) => t.key === 'team');
        return yes(ts.length === 1 && ts[0].value === 'blue', 'taint: ' + JSON.stringify(ts));
      }]],
      sol: [`kubectl taint nodes ${nd} team=blue:NoSchedule --overwrite`],
    };
  });

  /* ============================ describe ============================ */
  T('describe', (p) => {
    const n = p.ns();
    return {
      title: 'Класс QoS пода',
      story: `<p>В namespace <code>${n}</code> работает под <code>db</code>. Узнайте из <code>kubectl describe</code> его класс QoS и запишите в <code>${ANS}qos</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        ns(c, n);
        const kind = p.pick(['g', 'b', 'be']);
        const res = kind === 'g' ? '    resources: {requests: {cpu: 100m, memory: 64Mi}, limits: {cpu: 100m, memory: 64Mi}}\n' : kind === 'b' ? '    resources: {requests: {cpu: 100m}}\n' : '';
        kube(c, `apiVersion: v1\nkind: Pod\nmetadata: {name: db, namespace: ${n}}\nspec:\n  containers:\n  - name: db\n    image: redis:7.4\n${res}`);
      },
      checks: [['Класс QoS', answer(ANS + 'qos', ref(`kubectl describe pod db -n ${n} | grep 'QoS Class' | awk '{print $NF}'`))]],
      sol: [`kubectl describe pod db -n ${n} | grep QoS`, `kubectl describe pod db -n ${n} | grep 'QoS Class' | awk '{print $NF}' > ${ANS}qos`],
    };
  });
  T('describe', (p) => {
    const nd = p.node();
    const v = p.pick(['gpu', 'ssd', 'edge']);
    return {
      title: 'Taint узла',
      story: `<p>На узле <code>${nd}</code> стоит taint. Узнайте его из <code>kubectl describe node</code> и запишите (как в выводе, вида <code>key=value:Effect</code>) в <code>${ANS}taint</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        const o = get(c, 'Node', '', nd);
        o.spec.taints = [{ key: 'hw', value: v, effect: 'NoSchedule' }];
        c.update(o);
      },
      checks: [['Taint узла', answer(ANS + 'taint', 'hw=' + v + ':NoSchedule')]],
      sol: [`kubectl describe node ${nd} | grep Taints`, `kubectl describe node ${nd} | grep Taints | awk '{print $2}' > ${ANS}taint`],
    };
  });
  T('describe', (p) => {
    const n = p.ns();
    return {
      title: 'Почему под не запускается',
      lvl: 2,
      story: `<p>Под <code>app</code> в namespace <code>${n}</code> не запускается. По событиям в <code>kubectl describe</code> найдите, какой образ не удаётся скачать, и запишите его (как в манифесте) в <code>${ANS}image</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'app', p.pick(['nginx:1.99', 'ngnix:1.28', 'redis:9.9']));
      },
      checks: [['Образ в ' + ANS + 'image', answer(ANS + 'image', (c) => get(c, 'Pod', n, 'app').spec.containers[0].image)]],
      sol: [`kubectl describe pod app -n ${n} | grep -m1 'Failed to pull image'`, `kubectl describe pod app -n ${n} | grep -m1 'Image:' | awk '{print $2}' > ${ANS}image`],
    };
  });

  /* ============================ logs ============================ */
  T('logs', (p) => {
    const n = p.ns();
    const code = p.int(1000, 9999);
    return {
      title: 'Найти ошибку в журнале',
      story: `<p>Под <code>worker</code> в namespace <code>${n}</code> пишет в журнал строку с ошибкой вида <code>ERROR job=NNNN failed</code>. Запишите номер задания (только число) в <code>${ANS}job</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'worker', 'busybox:1.36', { cmd: ['sh', '-c', `echo INFO started; echo INFO job=${code - 7} ok; echo ERROR job=${code} failed; echo INFO idle; sleep 86400`] });
      },
      checks: [['Номер задания', answer(ANS + 'job', String(code))]],
      sol: [`kubectl logs worker -n ${n} | grep ERROR`, `kubectl logs worker -n ${n} | grep ERROR | sed 's/.*job=\\([0-9]*\\).*/\\1/' > ${ANS}job`],
    };
  });
  T('logs', (p) => {
    const n = p.ns();
    const v = p.pick(['disk full', 'out of tokens', 'bad config']);
    return {
      title: 'Журнал упавшего контейнера',
      lvl: 2,
      story: `<p>Под <code>crashy</code> в namespace <code>${n}</code> перезапускается. Узнайте из журнала предыдущего (упавшего) запуска причину — строку после <code>fatal: </code> — и запишите её в <code>${ANS}reason</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'crashy', 'busybox:1.36', { cmd: ['sh', '-c', `echo booting; echo "fatal: ${v}"; exit 1`] });
        c.tick(40);
      },
      checks: [['Причина падения', answer(ANS + 'reason', v)]],
      sol: [`kubectl logs crashy -n ${n} --previous`, `kubectl logs crashy -n ${n} -p | grep fatal | sed 's/^fatal: //' > ${ANS}reason`],
    };
  });
  T('logs', (p) => {
    const n = p.ns();
    const t = 'tok-' + p.int(10000, 99999);
    return {
      title: 'Журнал второго контейнера',
      story: `<p>В поде <code>shop</code> (namespace <code>${n}</code>) два контейнера: <code>app</code> и <code>sidecar</code>. Контейнер <code>sidecar</code> при старте печатает токен <code>token=…</code>. Запишите значение токена в <code>${ANS}token</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'shop', 'nginx:1.28', { cname: 'app', side: { name: 'sidecar', image: 'busybox:1.36', cmd: ['sh', '-c', `echo token=${t}; sleep 86400`] } });
      },
      checks: [['Токен', answer(ANS + 'token', t)]],
      sol: [`kubectl logs shop -c sidecar -n ${n}`, `kubectl logs shop -c sidecar -n ${n} | grep token= | cut -d= -f2 > ${ANS}token`],
    };
  });

  /* ============================ attach ============================ */
  T('attach', (p) => {
    const n = p.ns();
    const w = p.pick(['falcon', 'orchid', 'quartz', 'meteor']);
    return {
      title: 'Подключиться к выводу пода',
      story: `<p>Под <code>beacon</code> в namespace <code>${n}</code> каждую секунду печатает кодовое слово. Подключитесь к его выводу командой <code>kubectl attach</code> и запишите слово в <code>${ANS}word</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'beacon', 'busybox:1.36', { cmd: ['sh', '-c', `while true; do echo word=${w}; sleep 1; done`] });
      },
      checks: [['Кодовое слово', answer(ANS + 'word', w)]],
      sol: [`kubectl attach beacon -n ${n} | grep -m1 word= | cut -d= -f2 > ${ANS}word`],
    };
  });
  T('attach', (p) => {
    const n = p.ns();
    const w = 'id-' + p.int(100, 999);
    return {
      title: 'attach к нужному контейнеру',
      lvl: 2,
      story: `<p>В поде <code>duo</code> (namespace <code>${n}</code>) два контейнера, и только <code>ticker</code> печатает строки <code>id=…</code>. Подключитесь именно к нему (<code>kubectl attach -c</code>) и запишите значение в <code>${ANS}id</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'duo', 'nginx:1.28', { cname: 'web', side: { name: 'ticker', image: 'busybox:1.36', cmd: ['sh', '-c', `while true; do echo id=${w}; sleep 1; done`] } });
      },
      checks: [['Значение id', answer(ANS + 'id', w)]],
      sol: [`kubectl attach duo -c ticker -n ${n} | grep -m1 id= | cut -d= -f2 > ${ANS}id`],
    };
  });

  /* ============================ exec ============================ */
  T('exec', (p) => {
    const n = p.ns();
    const s = 'k-' + p.int(10000, 99999);
    return {
      title: 'Прочитать файл в контейнере',
      story: `<p>Приложение в поде <code>vault</code> (namespace <code>${n}</code>) при старте пишет ключ в файл <code>/tmp/key</code> внутри контейнера. Прочитайте его через <code>kubectl exec</code> и сохраните в <code>${ANS}key</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'vault', 'busybox:1.36', { cmd: ['sh', '-c', `echo ${s} > /tmp/key; sleep 86400`] });
      },
      checks: [['Ключ', answer(ANS + 'key', s)]],
      sol: [`kubectl exec vault -n ${n} -- cat /tmp/key > ${ANS}key`],
    };
  });
  T('exec', (p) => {
    const n = p.ns();
    return {
      title: 'Создать файл внутри контейнера',
      story: `<p>Приложение в поде <code>app</code> (namespace <code>${n}</code>) ждёт файла <code>/tmp/ready</code>. Создайте его внутри контейнера.</p>`,
      setup(c) {
        pod(c, n, 'app', 'busybox:1.36', { cmd: ['sleep', '86400'] });
      },
      checks: [['/tmp/ready есть в контейнере', (c) => {
        const o = get(c, 'Pod', n, 'app');
        const r = c.execIn(o, 'app', ['cat', '/tmp/ready'], { probe: true });
        return yes(r.code === 0, 'файла нет');
      }]],
      sol: [`kubectl exec app -n ${n} -- touch /tmp/ready`],
    };
  });
  T('exec', (p) => {
    const n = p.ns();
    return {
      title: 'Команда во втором контейнере',
      lvl: 2,
      story: `<p>В поде <code>web</code> (namespace <code>${n}</code>) контейнеры <code>nginx</code> и <code>tools</code>. Выполните в контейнере <code>tools</code> команду <code>hostname</code> и сохраните вывод в <code>${ANS}host</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'web', 'nginx:1.28', { cname: 'nginx', side: { name: 'tools', image: 'busybox:1.36', cmd: ['sleep', '86400'] } });
      },
      checks: [['Вывод hostname', answer(ANS + 'host', 'web')]],
      sol: [`kubectl exec web -c tools -n ${n} -- hostname > ${ANS}host`],
    };
  });

  /* ============================ port-forward / proxy ============================ */
  T('port-forward', (p) => {
    const n = p.ns();
    const a = p.app();
    const port = p.pick([8080, 8888, 9000]);
    return {
      title: 'Проброс порта сервиса',
      story: `<p>Сервис <code>${a}</code> (namespace <code>${n}</code>, порт 80) не открыт наружу. Пробросьте его на локальный порт ${port} в фоне (<code>kubectl port-forward … &amp;</code>) и сохраните страницу <code>http://localhost:${port}/</code> в <code>${ANS}page.html</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        deploy(c, n, a, 'nginx:1.28', 1);
        svc(c, n, a, { app: a }, 80);
      },
      checks: [['Страница сохранена', fileHas(ANS + 'page.html', /Welcome to nginx/, 'страницы nginx')]],
      sol: [`kubectl port-forward svc/${a} ${port}:80 -n ${n} &`, `curl -s http://localhost:${port}/ > ${ANS}page.html`],
    };
  });
  T('port-forward', (p) => {
    const n = p.ns();
    return {
      title: 'Проброс к поду',
      story: `<p>Под <code>httpd</code> (namespace <code>${n}</code>) слушает порт 80. Пробросьте его на локальный порт 9090 в фоне и сохраните ответ <code>http://localhost:9090/</code> в <code>${ANS}it-works.html</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'httpd', 'httpd:2.4', { port: 80 });
      },
      checks: [['Ответ httpd сохранён', fileHas(ANS + 'it-works.html', /It works/, 'ответа httpd')]],
      sol: [`kubectl port-forward pod/httpd 9090:80 -n ${n} &`, `curl -s localhost:9090 > ${ANS}it-works.html`],
    };
  });
  T('proxy', () => ({
    title: 'API через kubectl proxy',
    story: `<p>Запустите <code>kubectl proxy</code> в фоне на порту 8001 и сохраните ответ <code>http://localhost:8001/version</code> в <code>${ANS}version.json</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Версия API-сервера сохранена', fileHas(ANS + 'version.json', /"gitVersion": "v1\.37/, 'gitVersion')]],
    sol: ['kubectl proxy --port=8001 &', `curl -s localhost:8001/version > ${ANS}version.json`],
  }));
  T('proxy', (p) => {
    const n = p.ns();
    return {
      title: 'Список подов через REST',
      lvl: 2,
      story: `<p>Через <code>kubectl proxy</code> (фон, порт 8002) получите REST-запросом список подов namespace <code>${n}</code> и запишите их имена (по одному в строке) в <code>${ANS}pods</code>. Подсказка: путь <code>/api/v1/namespaces/${n}/pods</code>, имена — <code>jq -r '.items[].metadata.name'</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        pod(c, n, 'alpha', 'nginx:1.28');
        pod(c, n, 'beta', 'nginx:1.28');
      },
      checks: [['Имена подов', answer(ANS + 'pods', 'alpha\nbeta', { set: true })]],
      sol: ['kubectl proxy --port=8002 &', `curl -s localhost:8002/api/v1/namespaces/${n}/pods | jq -r '.items[].metadata.name' > ${ANS}pods`],
    };
  });

  /* ============================ cp ============================ */
  T('cp', (p) => {
    const n = p.ns();
    const s = 'report-' + p.int(100, 999);
    return {
      title: 'Скопировать файл из пода',
      story: `<p>Под <code>reporter</code> (namespace <code>${n}</code>) создал отчёт <code>/tmp/report.txt</code>. Скопируйте его на узел в <code>/root/report.txt</code>.</p>`,
      setup(c) {
        pod(c, n, 'reporter', 'busybox:1.36', { cmd: ['sh', '-c', `echo ${s} > /tmp/report.txt; sleep 86400`] });
      },
      checks: [['/root/report.txt — копия отчёта', answer('/root/report.txt', s)]],
      sol: [`kubectl cp ${n}/reporter:/tmp/report.txt /root/report.txt`],
    };
  });
  T('cp', (p) => {
    const n = p.ns();
    const w = 'hello-' + p.int(100, 999);
    return {
      title: 'Положить страницу в nginx',
      story: `<p>Скопируйте файл <code>/root/index.html</code> в под <code>site</code> (namespace <code>${n}</code>) по пути <code>/usr/share/nginx/html/index.html</code>, чтобы nginx отдавал эту страницу.</p>`,
      setup(c) {
        pod(c, n, 'site', 'nginx:1.28');
        write(c, '/root/index.html', `<h1>${w}</h1>\n`);
      },
      checks: [['В контейнере новая страница', (c) => {
        const o = get(c, 'Pod', n, 'site');
        const r = c.execIn(o, 'site', ['cat', '/usr/share/nginx/html/index.html'], { probe: true });
        return yes(r.code === 0 && r.out.includes(w), 'страница прежняя');
      }]],
      sol: [`kubectl cp /root/index.html ${n}/site:/usr/share/nginx/html/index.html`],
    };
  });

  /* ============================ auth ============================ */
  const canI = (p) => {
    const n = p.ns();
    const s = p.sa();
    const q = p.pick([['list', 'secrets'], ['create', 'deployments'], ['delete', 'pods'], ['get', 'configmaps']]);
    return {
      title: 'Есть ли право у ServiceAccount',
      story: `<p>Проверьте, может ли ServiceAccount <code>${s}</code> из namespace <code>${n}</code> выполнять <code>${q[0]}</code> для <code>${q[1]}</code> в своём namespace. Запишите ответ <code>yes</code> или <code>no</code> в <code>${ANS}can</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        ns(c, n);
        const verbs = p.pick([['get', 'list'], ['create', 'delete', 'get'], ['list']]);
        kube(c, `apiVersion: v1\nkind: ServiceAccount\nmetadata: {name: ${s}, namespace: ${n}}\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: Role\nmetadata: {name: ${s}, namespace: ${n}}\nrules:\n- apiGroups: ["", "apps"]\n  resources: [${q[1]}, pods]\n  verbs: [${verbs.join(', ')}]\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: RoleBinding\nmetadata: {name: ${s}, namespace: ${n}}\nroleRef: {apiGroup: rbac.authorization.k8s.io, kind: Role, name: ${s}}\nsubjects:\n- {kind: ServiceAccount, name: ${s}, namespace: ${n}}\n`);
      },
      checks: [['Ответ yes/no', answer(ANS + 'can', ref(`kubectl auth can-i ${q[0]} ${q[1]} -n ${n} --as=system:serviceaccount:${n}:${s}`))]],
      sol: [`kubectl auth can-i ${q[0]} ${q[1]} -n ${n} --as=system:serviceaccount:${n}:${s} > ${ANS}can`],
    };
  };
  T('auth', canI);
  T('auth/can-i', canI);
  T('auth/can-i', (p) => {
    const u = p.user();
    const n = p.ns();
    return {
      title: 'Все права пользователя',
      lvl: 2,
      story: `<p>Сохраните в <code>${ANS}rights</code> полный список того, что пользователю <code>${u}</code> разрешено в namespace <code>${n}</code> (<code>kubectl auth can-i --list</code>).</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        ns(c, n);
        kube(c, `apiVersion: rbac.authorization.k8s.io/v1\nkind: RoleBinding\nmetadata: {name: ${u}-view, namespace: ${n}}\nroleRef: {apiGroup: rbac.authorization.k8s.io, kind: ClusterRole, name: view}\nsubjects:\n- {apiGroup: rbac.authorization.k8s.io, kind: User, name: ${u}}\n`);
      },
      checks: [['Список прав', answer(ANS + 'rights', ref(`kubectl auth can-i --list -n ${n} --as=${u}`))]],
      sol: [`kubectl auth can-i --list -n ${n} --as=${u} > ${ANS}rights`],
    };
  });
  const reconcile = (p) => {
    const n = p.ns();
    const u = p.user();
    return {
      title: 'Применить RBAC без конфликтов',
      story: `<p>В файле <code>/root/rbac.yaml</code> — Role и RoleBinding для пользователя <code>${u}</code> в namespace <code>${n}</code>. Примените их командой <code>kubectl auth reconcile</code>.</p>`,
      setup(c) {
        ns(c, n);
        write(c, '/root/rbac.yaml', `apiVersion: rbac.authorization.k8s.io/v1\nkind: Role\nmetadata:\n  name: deployer\n  namespace: ${n}\nrules:\n- apiGroups: ["apps"]\n  resources: ["deployments"]\n  verbs: ["get", "list", "create", "update"]\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: RoleBinding\nmetadata:\n  name: deployer\n  namespace: ${n}\nroleRef:\n  apiGroup: rbac.authorization.k8s.io\n  kind: Role\n  name: deployer\nsubjects:\n- apiGroup: rbac.authorization.k8s.io\n  kind: User\n  name: ${u}\n`);
      },
      checks: [[u + ' может create deployments в ' + n, (c) => yes(can(c, u, 'create', 'deployments', n), 'не может')]],
      sol: ['kubectl auth reconcile -f /root/rbac.yaml'],
    };
  };
  T('auth', reconcile);
  T('auth/reconcile', reconcile);
  T('auth/reconcile', (p) => {
    const n = p.ns();
    const u = p.user();
    return {
      title: 'Убрать лишние права',
      lvl: 2,
      story: `<p>Role <code>reader</code> в namespace <code>${n}</code> со временем «обросла» правом <code>delete</code> на поды. Файл <code>/root/reader.yaml</code> — эталон роли. Приведите роль в точное соответствие с файлом через <code>kubectl auth reconcile</code>, удалив лишнее.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: rbac.authorization.k8s.io/v1\nkind: Role\nmetadata: {name: reader, namespace: ${n}}\nrules:\n- apiGroups: [""]\n  resources: [pods]\n  verbs: [get, list, delete]\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: RoleBinding\nmetadata: {name: reader, namespace: ${n}}\nroleRef: {apiGroup: rbac.authorization.k8s.io, kind: Role, name: reader}\nsubjects:\n- {apiGroup: rbac.authorization.k8s.io, kind: User, name: ${u}}\n`);
        write(c, '/root/reader.yaml', `apiVersion: rbac.authorization.k8s.io/v1\nkind: Role\nmetadata:\n  name: reader\n  namespace: ${n}\nrules:\n- apiGroups: [""]\n  resources: ["pods"]\n  verbs: ["get", "list"]\n`);
      },
      checks: [[u + ' не может delete pods', (c) => yes(!can(c, u, 'delete', 'pods', n), 'может')], [u + ' может list pods', (c) => yes(can(c, u, 'list', 'pods', n), 'не может')]],
      sol: ['kubectl auth reconcile -f /root/reader.yaml --remove-extra-permissions'],
    };
  });
  const whoami = () => ({
    title: 'Кто я для API-сервера',
    story: `<p>Узнайте с помощью <code>kubectl auth whoami</code>, под каким именем пользователя вы работаете, и запишите имя в <code>${ANS}user</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Имя пользователя', answer(ANS + 'user', 'kubernetes-admin')]],
    sol: [`kubectl auth whoami -o jsonpath='{.status.userInfo.username}' > ${ANS}user`],
  });
  T('auth', whoami);
  T('auth/whoami', whoami);
  T('auth/whoami', (p) => {
    const n = p.ns();
    const s = p.sa();
    return {
      title: 'Группы ServiceAccount',
      lvl: 2,
      story: `<p>Выпустите токен ServiceAccount <code>${s}</code> (namespace <code>${n}</code>) и, передав его в <code>kubectl auth whoami --token=…</code>, узнайте, в каких группах состоит этот ServiceAccount. Запишите группы по одной в строке в <code>${ANS}groups</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        ns(c, n);
        kube(c, `apiVersion: v1\nkind: ServiceAccount\nmetadata: {name: ${s}, namespace: ${n}}\n`);
      },
      checks: [['Группы', answer(ANS + 'groups', `system:serviceaccounts\nsystem:serviceaccounts:${n}\nsystem:authenticated`, { set: true })]],
      sol: [`kubectl auth whoami --token=$(kubectl create token ${s} -n ${n}) -o json | jq -r '.status.userInfo.groups[]' > ${ANS}groups`],
    };
  });

  /* ============================ debug ============================ */
  T('debug', (p) => {
    const n = p.ns();
    return {
      title: 'Отладочный контейнер в поде',
      story: `<p>В поде <code>app</code> (namespace <code>${n}</code>) нет оболочки. Добавьте в него временный (ephemeral) контейнер на образе <code>busybox:1.36</code>, нацеленный на контейнер <code>app</code>, и выполните в нём <code>ps</code>.</p>`,
      setup(c) {
        pod(c, n, 'app', 'registry.k8s.io/pause:3.10');
      },
      checks: [['В поде есть ephemeral-контейнер busybox:1.36', (c) => {
        const o = get(c, 'Pod', n, 'app');
        return yes(o && (o.spec.ephemeralContainers || []).some((x) => x.image === 'busybox:1.36' && x.targetContainerName === 'app'), 'отладочного контейнера нет');
      }]],
      sol: [`kubectl debug app -n ${n} --image=busybox:1.36 --target=app -- ps`],
    };
  });
  T('debug', (p) => {
    const n = p.ns();
    return {
      title: 'Копия пода с другим образом',
      lvl: 2,
      story: `<p>Под <code>broken</code> (namespace <code>${n}</code>) падает сразу после старта. Не трогая его, создайте копию <code>broken-debug</code>, в которой образ контейнера <code>broken</code> заменён на <code>busybox:1.36</code> и запущена команда <code>sleep 3600</code>.</p>`,
      setup(c) {
        pod(c, n, 'broken', 'busybox:1.36', { cmd: ['sh', '-c', 'exit 3'] });
      },
      checks: [['Под broken-debug работает на busybox:1.36', (c) => {
        const o = get(c, 'Pod', n, 'broken-debug');
        if (!o) return 'пода нет';
        return o.spec.containers.some((x) => x.image === 'busybox:1.36') ? running(c, n, 'broken-debug') : 'образ другой';
      }], ['Исходный под на месте', (c) => yes(get(c, 'Pod', n, 'broken'), 'исходный под удалён')]],
      sol: [`kubectl debug broken -n ${n} --copy-to=broken-debug --set-image=broken=busybox:1.36 -c broken -- sleep 3600`, 'sleep 10'],
    };
  });
  T('debug', (p) => {
    const nd = p.node();
    return {
      title: 'Отладка узла',
      lvl: 2,
      story: `<p>Запустите отладочный под на узле <code>${nd}</code> (<code>kubectl debug node/…</code>, образ <code>busybox:1.36</code>), который выполнит <code>sleep 3600</code>. Корень узла будет смонтирован в <code>/host</code>.</p>`,
      setup() {},
      checks: [['Под node-debugger на ' + nd, (c) => {
        const o = c.list('Pod', 'default').find((x) => x.metadata.name.startsWith('node-debugger-' + nd + '-'));
        return yes(o && o.spec.nodeName === nd && o.spec.containers[0].image === 'busybox:1.36', 'отладочного пода нет');
      }]],
      sol: [`kubectl debug node/${nd} --image=busybox:1.36 -- sleep 3600`],
    };
  });

  /* ============================ events ============================ */
  T('events', (p) => {
    const n = p.ns();
    const bad = p.pick(['cart', 'auth', 'search']);
    return {
      title: 'Кто сыпет предупреждениями',
      story: `<p>В namespace <code>${n}</code> несколько подов, у одного из них проблемы. Посмотрите только предупреждения (<code>kubectl events --types=Warning</code>) и запишите имя проблемного пода в <code>${ANS}pod</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        for (const x of ['cart', 'auth', 'search']) pod(c, n, x, x === bad ? 'nginx:1.99' : 'nginx:1.28');
      },
      checks: [['Имя пода', answer(ANS + 'pod', bad)]],
      sol: [`kubectl events -n ${n} --types=Warning`, `kubectl events -n ${n} --types=Warning -o jsonpath='{.items[0].involvedObject.name}' > ${ANS}pod`],
    };
  });
  T('events', (p) => {
    const n = p.ns();
    const a = p.app();
    const r = p.int(3, 5);
    return {
      title: 'События одного объекта',
      lvl: 2,
      story: `<p>Deployment <code>${a}</code> в namespace <code>${n}</code> масштабировали. Посмотрите события только этого Deployment (<code>--for</code>) и запишите, до скольких реплик его масштабировали в последний раз (число), в <code>${ANS}replicas</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        deploy(c, n, a, 'nginx:1.28', 1);
        c.tick(20);
        const d = get(c, 'Deployment', n, a);
        d.spec.replicas = r;
        c.update(d, { namespace: n });
      },
      checks: [['Число реплик', answer(ANS + 'replicas', String(r))]],
      sol: [`kubectl events -n ${n} --for deployment/${a}`, `kubectl events -n ${n} --for deployment/${a} | tail -1 | awk '{print $NF}' > ${ANS}replicas`],
    };
  });

  /* ============================ diff ============================ */
  T('diff', (p) => {
    const n = p.ns();
    const a = p.app();
    const r = p.int(3, 5);
    return {
      title: 'Что изменится при apply',
      story: `<p>Файл <code>/root/${a}.yaml</code> отличается от того, что работает в кластере. Сохраните разницу (<code>kubectl diff</code>) в <code>${ANS}diff.txt</code>, ничего не применяя.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        deploy(c, n, a, 'nginx:1.28', 2);
        write(c, `/root/${a}.yaml`, `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ${a}\n  namespace: ${n}\n  labels:\n    app: ${a}\nspec:\n  replicas: ${r}\n  selector:\n    matchLabels:\n      app: ${a}\n  template:\n    metadata:\n      labels:\n        app: ${a}\n    spec:\n      containers:\n      - name: ${a}\n        image: nginx:1.28\n`);
      },
      checks: [['В файле — изменение replicas', fileHas(ANS + 'diff.txt', new RegExp('\\+\\s+replicas: ' + r), '«+ replicas: ' + r + '»')], ['В кластере ничего не изменилось', (c) => yes(get(c, 'Deployment', n, a).spec.replicas === 2, 'изменения уже применены')]],
      sol: [`kubectl diff -f /root/${a}.yaml > ${ANS}diff.txt`],
    };
  });
  T('diff', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Применить только при отличиях',
      lvl: 2,
      story: `<p>Сначала проверьте <code>kubectl diff</code>, отличается ли <code>/root/${a}.yaml</code> от кластера; если отличается (код выхода 1) — примените файл. Сделайте это одной строкой: <code>kubectl diff … || kubectl apply …</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.27', 1);
        write(c, `/root/${a}.yaml`, `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ${a}\n  namespace: ${n}\nspec:\n  replicas: 1\n  selector:\n    matchLabels:\n      app: ${a}\n  template:\n    metadata:\n      labels:\n        app: ${a}\n    spec:\n      containers:\n      - name: ${a}\n        image: nginx:1.29\n`);
      },
      checks: [['Образ nginx:1.29 в кластере', (c) => yes(deployImage(c, n, a) === 'nginx:1.29', 'образ ' + deployImage(c, n, a))]],
      sol: [`kubectl diff -f /root/${a}.yaml > /dev/null || kubectl apply -f /root/${a}.yaml`],
    };
  });

  /* ============================ apply ============================ */
  T('apply', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Декларативное создание',
      story: `<p>Примените манифест <code>/root/${a}.yaml</code> (Deployment и Service).</p>`,
      setup(c) {
        ns(c, n);
        write(c, `/root/${a}.yaml`, `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ${a}\n  namespace: ${n}\nspec:\n  replicas: 2\n  selector:\n    matchLabels:\n      app: ${a}\n  template:\n    metadata:\n      labels:\n        app: ${a}\n    spec:\n      containers:\n      - name: ${a}\n        image: nginx:1.28\n---\napiVersion: v1\nkind: Service\nmetadata:\n  name: ${a}\n  namespace: ${n}\nspec:\n  selector:\n    app: ${a}\n  ports:\n  - port: 80\n`);
      },
      checks: [['Deployment готов', (c) => ready(c, n, a, 2)], ['Сервис отвечает', (c) => {
        const r = H().http(c, n, 'http://' + a);
        return yes(r.body && /nginx/i.test(r.body), r.err || 'не отвечает');
      }]],
      sol: [`kubectl apply -f /root/${a}.yaml`],
    };
  });
  T('apply', (p) => {
    const n = p.ns();
    const a = p.app();
    const r = p.int(3, 5);
    return {
      title: 'Изменить и применить снова',
      story: `<p>Deployment <code>${a}</code> (namespace <code>${n}</code>) создан из <code>/root/${a}.yaml</code> командой apply. Поменяйте в файле число реплик на ${r} и примените файл снова.</p>`,
      setup(c) {
        ns(c, n);
        write(c, `/root/${a}.yaml`, `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ${a}\n  namespace: ${n}\nspec:\n  replicas: 1\n  selector:\n    matchLabels:\n      app: ${a}\n  template:\n    metadata:\n      labels:\n        app: ${a}\n    spec:\n      containers:\n      - name: ${a}\n        image: nginx:1.28\n`);
        sh(c, `kubectl apply -f /root/${a}.yaml`);
      },
      checks: [[`${r} из ${r} готовы`, (c) => ready(c, n, a, r)], ['В файле replicas: ' + r, fileHas(`/root/${a}.yaml`, new RegExp('replicas: ' + r), 'replicas: ' + r)]],
      sol: [`sed -i 's/replicas: 1/replicas: ${r}/' /root/${a}.yaml`, `kubectl apply -f /root/${a}.yaml`, 'sleep 20'],
    };
  });
  T('apply', (p) => {
    const n = p.ns();
    return {
      title: 'Применить каталог',
      lvl: 2,
      story: `<p>В каталоге <code>/root/manifests/</code> несколько манифестов для namespace <code>${n}</code> (включая сам namespace). Примените их все одной командой.</p>`,
      setup(c) {
        write(c, '/root/manifests/00-ns.yaml', `apiVersion: v1\nkind: Namespace\nmetadata:\n  name: ${n}\n`);
        write(c, '/root/manifests/10-cm.yaml', `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: app-config\n  namespace: ${n}\ndata:\n  MODE: prod\n`);
        write(c, '/root/manifests/20-deploy.yaml', `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: app\n  namespace: ${n}\nspec:\n  replicas: 1\n  selector:\n    matchLabels:\n      app: app\n  template:\n    metadata:\n      labels:\n        app: app\n    spec:\n      containers:\n      - name: app\n        image: nginx:1.28\n`);
      },
      checks: [['ConfigMap app-config и Deployment app есть', (c) => (get(c, 'ConfigMap', n, 'app-config') ? ready(c, n, 'app', 1) : 'ConfigMap нет')]],
      sol: ['kubectl apply -f /root/manifests/'],
    };
  });
  const lastApplied = (o) => {
    try {
      return JSON.parse(ann(o, 'kubectl.kubernetes.io/last-applied-configuration'));
    } catch (e) {
      return null;
    }
  };
  T('apply/view-last-applied', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Что применяли последним',
      story: `<p>Deployment <code>${a}</code> (namespace <code>${n}</code>) создан через apply, а потом кто-то сменил образ вручную. Узнайте, какой образ был в последней применённой конфигурации (<code>apply view-last-applied</code>), и запишите его в <code>${ANS}image</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        ns(c, n);
        write(c, '/tmp/x.yaml', `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ${a}\n  namespace: ${n}\nspec:\n  replicas: 1\n  selector:\n    matchLabels:\n      app: ${a}\n  template:\n    metadata:\n      labels:\n        app: ${a}\n    spec:\n      containers:\n      - name: ${a}\n        image: nginx:1.27\n`);
        sh(c, 'kubectl apply -f /tmp/x.yaml');
        fsOf(c).rm('/tmp/x.yaml');
        sh(c, `kubectl set image deploy/${a} ${a}=nginx:1.29 -n ${n}`);
      },
      checks: [['Образ из last-applied', answer(ANS + 'image', 'nginx:1.27')]],
      sol: [`kubectl apply view-last-applied deploy/${a} -n ${n}`, `kubectl apply view-last-applied deploy/${a} -n ${n} -o json | jq -r '.spec.template.spec.containers[0].image' > ${ANS}image`],
    };
  });
  T('apply/view-last-applied', (p) => {
    const n = p.ns();
    return {
      title: 'Сохранить last-applied в файл',
      story: `<p>Сохраните последнюю применённую конфигурацию ConfigMap <code>settings</code> (namespace <code>${n}</code>) в YAML в <code>/root/settings-applied.yaml</code>.</p>`,
      setup(c) {
        ns(c, n);
        write(c, '/tmp/s.yaml', `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: settings\n  namespace: ${n}\ndata:\n  MODE: prod\n`);
        sh(c, 'kubectl apply -f /tmp/s.yaml');
        fsOf(c).rm('/tmp/s.yaml');
      },
      checks: [['Файл совпадает с last-applied', answer('/root/settings-applied.yaml', ref(`kubectl apply view-last-applied cm settings -n ${n}`))]],
      sol: [`kubectl apply view-last-applied configmap settings -n ${n} > /root/settings-applied.yaml`],
    };
  });
  T('apply/set-last-applied', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Перевести объект под apply',
      lvl: 2,
      story: `<p>Deployment <code>${a}</code> (namespace <code>${n}</code>) создан через <code>kubectl create</code>, аннотации last-applied у него нет. Файл <code>/root/${a}.yaml</code> описывает его текущее состояние. Запишите содержимое файла в аннотацию last-applied (<code>apply set-last-applied --create-annotation</code>), не меняя сам объект.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 2);
        write(c, `/root/${a}.yaml`, `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ${a}\n  namespace: ${n}\nspec:\n  replicas: 2\n  selector:\n    matchLabels:\n      app: ${a}\n  template:\n    metadata:\n      labels:\n        app: ${a}\n    spec:\n      containers:\n      - name: ${a}\n        image: nginx:1.28\n`);
      },
      checks: [['Аннотация last-applied совпадает с файлом', (c) => {
        const la = lastApplied(get(c, 'Deployment', n, a));
        return yes(la && la.spec && la.spec.replicas === 2 && la.metadata.name === a, 'аннотации нет или она другая');
      }]],
      sol: [`kubectl apply set-last-applied -f /root/${a}.yaml --create-annotation`],
    };
  });
  T('apply/set-last-applied', (p) => {
    const n = p.ns();
    return {
      title: 'Обновить last-applied',
      story: `<p>У ConfigMap <code>flags</code> (namespace <code>${n}</code>) аннотация last-applied устарела. Запишите в неё содержимое <code>/root/flags.yaml</code> (аннотация уже есть, создавать её не нужно).</p>`,
      setup(c) {
        ns(c, n);
        write(c, '/tmp/f.yaml', `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: flags\n  namespace: ${n}\ndata:\n  beta: "false"\n`);
        sh(c, 'kubectl apply -f /tmp/f.yaml');
        fsOf(c).rm('/tmp/f.yaml');
        write(c, '/root/flags.yaml', `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: flags\n  namespace: ${n}\ndata:\n  beta: "true"\n`);
      },
      checks: [['В last-applied beta: "true"', (c) => {
        const la = lastApplied(get(c, 'ConfigMap', n, 'flags'));
        return yes(la && la.data && la.data.beta === 'true', 'в аннотации beta=' + (la && la.data && la.data.beta));
      }]],
      sol: ['kubectl apply set-last-applied -f /root/flags.yaml'],
    };
  });
  T('apply/edit-last-applied', (p) => {
    const n = p.ns();
    const a = p.app();
    const r = p.int(3, 5);
    return {
      title: 'Правка last-applied в редакторе',
      lvl: 2,
      story: `<p>У Deployment <code>${a}</code> (namespace <code>${n}</code>) в аннотации last-applied указано 2 реплики. Через <code>kubectl apply edit-last-applied</code> поменяйте там число реплик на ${r}.</p>`,
      setup(c) {
        ns(c, n);
        write(c, '/tmp/x.yaml', `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ${a}\n  namespace: ${n}\nspec:\n  replicas: 2\n  selector:\n    matchLabels:\n      app: ${a}\n  template:\n    metadata:\n      labels:\n        app: ${a}\n    spec:\n      containers:\n      - name: ${a}\n        image: nginx:1.28\n`);
        sh(c, 'kubectl apply -f /tmp/x.yaml');
        fsOf(c).rm('/tmp/x.yaml');
      },
      checks: [['В last-applied replicas: ' + r, (c) => {
        const la = lastApplied(get(c, 'Deployment', n, a));
        return yes(la && la.spec.replicas === r, 'replicas ' + (la && la.spec.replicas));
      }]],
      sol: [`kubectl apply edit-last-applied deploy/${a} -n ${n}`, `# vim: :%s/replicas: 2/replicas: ${r}/<CR>:wq<CR>`],
    };
  });
  T('apply/edit-last-applied', (p) => {
    const n = p.ns();
    return {
      title: 'Добавить ключ в last-applied',
      lvl: 2,
      story: `<p>Через <code>kubectl apply edit-last-applied</code> добавьте в последнюю применённую конфигурацию ConfigMap <code>opts</code> (namespace <code>${n}</code>) ключ <code>debug: "on"</code> в раздел <code>data</code>.</p>`,
      setup(c) {
        ns(c, n);
        write(c, '/tmp/o.yaml', `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: opts\n  namespace: ${n}\ndata:\n  level: "1"\n`);
        sh(c, 'kubectl apply -f /tmp/o.yaml');
        fsOf(c).rm('/tmp/o.yaml');
      },
      checks: [['В last-applied debug: "on"', (c) => {
        const la = lastApplied(get(c, 'ConfigMap', n, 'opts'));
        return yes(la && la.data && la.data.debug === 'on' && la.data.level === '1', 'data: ' + JSON.stringify(la && la.data));
      }]],
      sol: [`kubectl apply edit-last-applied cm/opts -n ${n}`, '# vim: /level<CR>yyp:s/level: "1"/debug: "on"/<CR>:wq<CR>'],
    };
  });

  /* ============================ patch ============================ */
  T('patch', (p) => {
    const n = p.ns();
    const a = p.app();
    const r = p.int(3, 5);
    return {
      title: 'Патч числа реплик',
      story: `<p>Не открывая редактор, поменяйте число реплик Deployment <code>${a}</code> (namespace <code>${n}</code>) на ${r} командой <code>kubectl patch</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
      },
      checks: [[`${r} из ${r} готовы`, (c) => ready(c, n, a, r)]],
      sol: [`kubectl patch deployment ${a} -n ${n} -p '{"spec":{"replicas":${r}}}'`, 'sleep 20'],
    };
  });
  T('patch', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Сменить тип сервиса',
      story: `<p>Сервис <code>${a}</code> (namespace <code>${n}</code>) нужно открыть снаружи: поменяйте его тип на NodePort через <code>kubectl patch</code>.</p>`,
      setup(c) {
        ns(c, n);
        svc(c, n, a, { app: a }, 80);
      },
      checks: [['Тип NodePort', (c) => yes(get(c, 'Service', n, a).spec.type === 'NodePort', 'тип ' + get(c, 'Service', n, a).spec.type)]],
      sol: [`kubectl patch svc ${a} -n ${n} -p '{"spec":{"type":"NodePort"}}'`],
    };
  });
  T('patch', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'JSON Patch: добавить контейнерный порт',
      lvl: 2,
      story: `<p>С помощью JSON Patch (<code>--type=json</code>) добавьте первому контейнеру Deployment <code>${a}</code> (namespace <code>${n}</code>) список портов с одним портом <code>containerPort: 80</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
      },
      checks: [['containerPort 80 объявлен', (c) => {
        const d = get(c, 'Deployment', n, a);
        return yes((d.spec.template.spec.containers[0].ports || []).some((x) => x.containerPort === 80), 'порта нет');
      }]],
      sol: [`kubectl patch deploy ${a} -n ${n} --type=json -p '[{"op":"add","path":"/spec/template/spec/containers/0/ports","value":[{"containerPort":80}]}]'`],
    };
  });

  /* ============================ replace ============================ */
  T('replace', (p) => {
    const n = p.ns();
    return {
      title: 'Заменить объект из файла',
      story: `<p>Файл <code>/root/settings.yaml</code> — новая версия ConfigMap <code>settings</code> (namespace <code>${n}</code>). Замените объект в кластере содержимым файла командой <code>kubectl replace</code>.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: v1\nkind: ConfigMap\nmetadata: {name: settings, namespace: ${n}}\ndata:\n  MODE: test\n  OLD: "1"\n`);
        write(c, '/root/settings.yaml', `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: settings\n  namespace: ${n}\ndata:\n  MODE: production\n`);
      },
      checks: [['data = {MODE: production}', (c) => {
        const o = get(c, 'ConfigMap', n, 'settings');
        return yes(o && JSON.stringify(o.data) === '{"MODE":"production"}', 'data: ' + JSON.stringify(o && o.data));
      }]],
      sol: ['kubectl replace -f /root/settings.yaml'],
    };
  });
  T('replace', (p) => {
    const n = p.ns();
    return {
      title: 'Пересоздать под с новыми параметрами',
      lvl: 2,
      story: `<p>Поду <code>job-runner</code> (namespace <code>${n}</code>) нужно поменять команду, а это поле пода менять нельзя. Новый манифест — <code>/root/runner.yaml</code>. Пересоздайте под из файла одной командой <code>kubectl replace --force</code>.</p>`,
      setup(c) {
        pod(c, n, 'job-runner', 'busybox:1.36', { cmd: ['sleep', '100'] });
        write(c, '/root/runner.yaml', `apiVersion: v1\nkind: Pod\nmetadata:\n  name: job-runner\n  namespace: ${n}\nspec:\n  terminationGracePeriodSeconds: 0\n  containers:\n  - name: job-runner\n    image: busybox:1.36\n    command: ["sleep", "86400"]\n`);
      },
      checks: [['Под работает с командой sleep 86400', (c) => {
        const o = get(c, 'Pod', n, 'job-runner');
        if (!o) return 'пода нет';
        return o.spec.containers[0].command.join(' ') === 'sleep 86400' ? running(c, n, 'job-runner') : 'команда прежняя';
      }]],
      sol: ['kubectl replace --force -f /root/runner.yaml', 'sleep 10'],
    };
  });

  /* ============================ wait ============================ */
  T('wait', (p) => {
    const n = p.ns();
    return {
      title: 'Дождаться завершения Job',
      story: `<p>Job <code>migrate</code> в namespace <code>${n}</code> выполняется. Дождитесь его завершения (<code>kubectl wait --for=condition=complete</code>) и сохраните журнал Job в <code>${ANS}migrate.log</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        ns(c, n);
        kube(c, `apiVersion: batch/v1\nkind: Job\nmetadata: {name: migrate, namespace: ${n}}\nspec:\n  template:\n    spec:\n      restartPolicy: Never\n      containers:\n      - name: m\n        image: busybox:1.36\n        command: ["sh", "-c", "echo migrating; sleep 40; echo done"]\n`);
      },
      checks: [['Журнал с «done»', fileHas(ANS + 'migrate.log', /done/, '«done»')]],
      sol: [`kubectl wait --for=condition=complete job/migrate -n ${n} --timeout=120s`, `kubectl logs job/migrate -n ${n} > ${ANS}migrate.log`],
    };
  });
  T('wait', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Дождаться готовности',
      story: `<p>Создайте Deployment <code>${a}</code> (<code>nginx:1.28</code>, 3 реплики) в namespace <code>${n}</code> и дождитесь условия <code>Available</code> командой <code>kubectl wait</code>.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['3 из 3 готовы', (c) => ready(c, n, a, 3)]],
      sol: [`kubectl create deploy ${a} --image=nginx:1.28 --replicas=3 -n ${n}`, `kubectl wait --for=condition=Available deploy/${a} -n ${n} --timeout=90s`],
    };
  });
  T('wait', (p) => {
    const n = p.ns();
    return {
      title: 'Дождаться удаления',
      lvl: 2,
      story: `<p>Удалите под <code>old</code> (namespace <code>${n}</code>) без ожидания (<code>--wait=false</code>), а потом дождитесь его исчезновения командой <code>kubectl wait --for=delete</code>.</p>`,
      setup(c) {
        ns(c, n);
        kube(c, `apiVersion: v1\nkind: Pod\nmetadata: {name: old, namespace: ${n}}\nspec:\n  terminationGracePeriodSeconds: 20\n  containers:\n  - name: c\n    image: nginx:1.28\n`);
      },
      checks: [['Пода old нет', (c) => yes(!get(c, 'Pod', n, 'old'), 'под есть')]],
      sol: [`kubectl delete pod old -n ${n} --wait=false`, `kubectl wait --for=delete pod/old -n ${n} --timeout=60s`],
    };
  });

  /* ============================ kustomize ============================ */
  const kustSetup = (c, n) => {
    write(c, '/root/app/base/deploy.yaml', 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\nspec:\n  replicas: 1\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: web\n    spec:\n      containers:\n      - name: web\n        image: nginx:1.27\n');
    write(c, '/root/app/base/kustomization.yaml', 'resources:\n- deploy.yaml\n');
    write(c, '/root/app/prod/kustomization.yaml', `resources:\n- ../base\nnamespace: ${n}\nnamePrefix: prod-\nimages:\n- name: nginx\n  newTag: "1.29"\n`);
  };
  T('kustomize', (p) => {
    const n = p.ns();
    return {
      title: 'Собрать оверлей',
      story: `<p>В <code>/root/app/</code> — база и оверлей <code>prod</code> (Kustomize). Соберите оверлей командой <code>kubectl kustomize</code> и сохраните результат в <code>/root/prod.yaml</code>, ничего не применяя.</p>`,
      setup(c) {
        kustSetup(c, n);
      },
      checks: [['/root/prod.yaml — собранный оверлей', answer('/root/prod.yaml', ref('kubectl kustomize /root/app/prod'))], ['В кластере ничего не создано', (c) => yes(!get(c, 'Deployment', n, 'prod-web'), 'Deployment уже создан')]],
      sol: ['kubectl kustomize /root/app/prod > /root/prod.yaml'],
    };
  });
  T('kustomize', (p) => {
    const n = p.ns();
    return {
      title: 'Имя и образ после сборки',
      lvl: 2,
      story: `<p>Соберите оверлей <code>/root/app/prod</code> (<code>kubectl kustomize</code>) и запишите в <code>${ANS}image</code> образ, который получит Deployment после сборки.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        kustSetup(c, n);
      },
      checks: [['Образ после сборки', answer(ANS + 'image', 'nginx:1.29')]],
      sol: [`kubectl kustomize /root/app/prod | grep 'image:' | awk '{print $NF}' > ${ANS}image`],
    };
  });

  /* ============================ label / annotate ============================ */
  T('label', (p) => {
    const nd = p.node();
    const v = p.pick(['ssd', 'nvme', 'hdd']);
    return {
      title: 'Метка узла',
      story: `<p>Поставьте узлу <code>${nd}</code> метку <code>disk=${v}</code>.</p>`,
      setup() {},
      checks: [['disk=' + v + ' на ' + nd, (c) => yes(lbl(get(c, 'Node', '', nd), 'disk') === v, 'метки нет')]],
      sol: [`kubectl label node ${nd} disk=${v}`],
    };
  });
  T('label', (p) => {
    const n = p.ns();
    return {
      title: 'Сменить значение метки',
      story: `<p>У всех подов с меткой <code>env=stage</code> в namespace <code>${n}</code> поменяйте значение на <code>env=prod</code>.</p>`,
      setup(c) {
        pod(c, n, 'a1', 'nginx:1.28', { labels: { env: 'stage', app: 'a' } });
        pod(c, n, 'a2', 'nginx:1.28', { labels: { env: 'stage', app: 'a' } });
        pod(c, n, 'b1', 'nginx:1.28', { labels: { env: 'dev', app: 'b' } });
      },
      checks: [['a1, a2: env=prod; b1: env=dev', (c) => yes(lbl(get(c, 'Pod', n, 'a1'), 'env') === 'prod' && lbl(get(c, 'Pod', n, 'a2'), 'env') === 'prod' && lbl(get(c, 'Pod', n, 'b1'), 'env') === 'dev', 'метки не те')]],
      sol: [`kubectl label pods -l env=stage env=prod --overwrite -n ${n}`],
    };
  });
  T('label', (p) => {
    const n = p.ns();
    return {
      title: 'Убрать метку',
      story: `<p>Уберите метку <code>debug</code> у пода <code>api</code> в namespace <code>${n}</code>.</p>`,
      setup(c) {
        pod(c, n, 'api', 'nginx:1.28', { labels: { app: 'api', debug: 'true' } });
      },
      checks: [['Метки debug нет, app осталась', (c) => {
        const o = get(c, 'Pod', n, 'api');
        return yes(lbl(o, 'debug') === undefined && lbl(o, 'app') === 'api', 'метки: ' + JSON.stringify(o.metadata.labels));
      }]],
      sol: [`kubectl label pod api debug- -n ${n}`],
    };
  });
  T('annotate', (p) => {
    const n = p.ns();
    const a = p.app();
    const t = p.pick(['team-red', 'team-blue', 'platform']);
    return {
      title: 'Аннотация владельца',
      story: `<p>Добавьте Deployment <code>${a}</code> (namespace <code>${n}</code>) аннотацию <code>owner=${t}</code>.</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1);
      },
      checks: [['owner=' + t, (c) => yes(ann(get(c, 'Deployment', n, a), 'owner') === t, 'аннотации нет')]],
      sol: [`kubectl annotate deployment ${a} owner=${t} -n ${n}`],
    };
  });
  T('annotate', (p) => {
    const n = p.ns();
    const a = p.app();
    return {
      title: 'Причина изменения',
      lvl: 2,
      story: `<p>У Deployment <code>${a}</code> (namespace <code>${n}</code>) аннотация <code>kubernetes.io/change-cause</code> равна «initial». Замените её на «hotfix 42».</p>`,
      setup(c) {
        deploy(c, n, a, 'nginx:1.28', 1, { ann: { 'kubernetes.io/change-cause': 'initial' } });
      },
      checks: [['change-cause = hotfix 42', (c) => yes(ann(get(c, 'Deployment', n, a), 'kubernetes.io/change-cause') === 'hotfix 42', 'значение ' + ann(get(c, 'Deployment', n, a), 'kubernetes.io/change-cause'))]],
      sol: [`kubectl annotate deploy ${a} kubernetes.io/change-cause="hotfix 42" --overwrite -n ${n}`],
    };
  });
  T('annotate', (p) => {
    const n = p.ns();
    return {
      title: 'Снять аннотацию',
      story: `<p>Снимите аннотацию <code>legacy</code> со всех подов namespace <code>${n}</code> одной командой.</p>`,
      setup(c) {
        pod(c, n, 'p1', 'nginx:1.28', { ann: { legacy: 'yes' } });
        pod(c, n, 'p2', 'nginx:1.28', { ann: { legacy: 'yes' } });
      },
      checks: [['Аннотации legacy нет', (c) => yes(c.list('Pod', n).every((x) => ann(x, 'legacy') === undefined), 'аннотация осталась')]],
      sol: [`kubectl annotate pods --all legacy- -n ${n}`],
    };
  });

  /* ============================ completion ============================ */
  T('completion', () => ({
    title: 'Дополнение для bash',
    story: '<p>Сохраните сценарий дополнения kubectl для bash в <code>/etc/bash_completion.d/kubectl</code>.</p>',
    setup() {},
    checks: [['Сценарий bash сохранён', fileHas('/etc/bash_completion.d/kubectl', /__start_kubectl/, 'функции __start_kubectl')]],
    sol: ['kubectl completion bash > /etc/bash_completion.d/kubectl'],
  }));
  T('completion', () => ({
    title: 'Дополнение для zsh',
    story: '<p>Сохраните сценарий дополнения kubectl для zsh в <code>/root/.zsh/_kubectl</code>.</p>',
    setup() {},
    checks: [['Сценарий zsh сохранён', fileHas('/root/.zsh/_kubectl', /#compdef kubectl/, '«#compdef kubectl»')]],
    sol: ['mkdir -p /root/.zsh', 'kubectl completion zsh > /root/.zsh/_kubectl'],
  }));
  T('completion', () => ({
    title: 'Дополнение для алиаса k',
    lvl: 2,
    story: '<p>Сделайте дополнение постоянным: добавьте в <code>~/.bashrc</code> загрузку дополнения kubectl для bash (<code>source &lt;(kubectl completion bash)</code>) и строку <code>complete -o default -F __start_kubectl k</code> для алиаса <code>k</code>. Выполните <code>kubectl completion bash</code> хотя бы раз, чтобы убедиться, что сценарий выводится.</p>',
    setup() {},
    checks: [['~/.bashrc загружает дополнение', fileHas('/root/.bashrc', /source <\(kubectl completion bash\)/, 'source <(kubectl completion bash)')], ['~/.bashrc: дополнение для k', fileHas('/root/.bashrc', /complete -o default -F __start_kubectl k/, 'complete … k')]],
    sol: ['kubectl completion bash | head -3', "echo 'source <(kubectl completion bash)' >> ~/.bashrc", "echo 'complete -o default -F __start_kubectl k' >> ~/.bashrc"],
  }));

  /* ============================ api-resources / api-versions ============================ */
  T('api-resources', (p) => {
    const k = p.pick(['PriorityClass', 'NetworkPolicy', 'PodDisruptionBudget', 'HorizontalPodAutoscaler', 'CronJob', 'StorageClass']);
    return {
      title: 'Короткое имя ресурса',
      story: `<p>Узнайте короткое имя (SHORTNAMES) ресурса ${k} и запишите его в <code>${ANS}short</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
      },
      checks: [['Короткое имя', answer(ANS + 'short', ref(`kubectl api-resources --no-headers | awk '$NF=="${k}"{print $2}'`))]],
      sol: [`kubectl api-resources | grep -w ${k}`, `kubectl api-resources --no-headers | awk '$NF=="${k}"{print $2}' > ${ANS}short`],
    };
  });
  T('api-resources', () => ({
    title: 'Ресурсы вне namespace',
    story: `<p>Запишите в <code>${ANS}cluster-scoped</code> список ресурсов, которые не принадлежат namespace (<code>--namespaced=false</code>), в формате <code>-o name</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Список ресурсов', answer(ANS + 'cluster-scoped', ref('kubectl api-resources --namespaced=false -o name'), { set: true })]],
    sol: [`kubectl api-resources --namespaced=false -o name > ${ANS}cluster-scoped`],
  }));
  T('api-resources', () => ({
    title: 'Ресурсы группы API',
    lvl: 2,
    story: `<p>Запишите в <code>${ANS}rbac</code> имена (колонка NAME) всех ресурсов группы <code>rbac.authorization.k8s.io</code> — по одному в строке.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Ресурсы RBAC', answer(ANS + 'rbac', 'clusterrolebindings\nclusterroles\nrolebindings\nroles', { set: true })]],
    sol: [`kubectl api-resources --api-group=rbac.authorization.k8s.io --no-headers | awk '{print $1}' > ${ANS}rbac`],
  }));
  T('api-versions', (p) => {
    const g = p.pick(['autoscaling', 'batch', 'networking.k8s.io', 'policy']);
    return {
      title: 'Версии группы API',
      story: `<p>Запишите в <code>${ANS}versions</code> все версии группы <code>${g}</code>, которые обслуживает API-сервер (строки вида <code>${g}/v1</code>).</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
      },
      checks: [['Версии ' + g, answer(ANS + 'versions', ref(`kubectl api-versions | grep '^${g}/'`), { set: true })]],
      sol: [`kubectl api-versions | grep '^${g}/' > ${ANS}versions`],
    };
  });
  T('api-versions', () => ({
    title: 'Установлен ли Gateway API',
    story: `<p>Проверьте через <code>kubectl api-versions</code>, есть ли в кластере группа <code>gateway.networking.k8s.io</code>, и запишите её версии в <code>${ANS}gateway</code> (если группы нет — пустой файл).</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Версии Gateway API', (c) => {
      const want = strip(sh(c.clone(), "kubectl api-versions | grep '^gateway.networking.k8s.io/'"));
      const got = read(c, ANS + 'gateway');
      if (got === null) return 'файла нет';
      return yes(strip(got).split('\n').sort().join('\n') === want.split('\n').sort().join('\n'), 'список не тот');
    }]],
    sol: [`kubectl api-versions | grep '^gateway.networking.k8s.io/' > ${ANS}gateway`],
  }));

  /* ============================ config ============================ */
  const kcSetup = (c) => {
    sh(c, 'kubectl config set-context dev --cluster=kubernetes --user=kubernetes-admin --namespace=dev');
    sh(c, 'kubectl config set-context staging --cluster=kubernetes --user=kubernetes-admin --namespace=staging');
    sh(c, 'kubectl config set-cluster backup --server=https://10.20.0.5:6443');
    sh(c, 'kubectl config set-credentials ci --token=ci-token-123');
  };
  const curCtx = (p) => {
    const want = p.pick(['dev', 'staging', 'kubernetes-admin@kubernetes']);
    return {
      title: 'Текущий контекст',
      story: `<p>В kubeconfig несколько контекстов. Запишите имя текущего контекста в <code>${ANS}context</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        kcSetup(c);
        sh(c, 'kubectl config use-context ' + want);
      },
      checks: [['Имя текущего контекста', answer(ANS + 'context', want)]],
      sol: [`kubectl config current-context > ${ANS}context`],
    };
  };
  T('config', curCtx);
  T('config/current-context', curCtx);
  T('config/current-context', () => ({
    title: 'Контекст другого kubeconfig',
    lvl: 2,
    story: `<p>Файл <code>/root/team.kubeconfig</code> — kubeconfig другой команды. Узнайте его текущий контекст (<code>--kubeconfig</code>) и запишите в <code>${ANS}team-context</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
      write(c, '/root/team.kubeconfig', 'apiVersion: v1\nkind: Config\nclusters:\n- cluster:\n    server: https://172.30.1.2:6443\n  name: lab\ncontexts:\n- context:\n    cluster: lab\n    user: team\n  name: team@lab\n- context:\n    cluster: lab\n    user: team\n    namespace: ops\n  name: ops@lab\ncurrent-context: ops@lab\nusers:\n- name: team\n  user:\n    token: abc\n');
    },
    checks: [['Контекст', answer(ANS + 'team-context', 'ops@lab')]],
    sol: [`kubectl config current-context --kubeconfig=/root/team.kubeconfig > ${ANS}team-context`],
  }));
  const useCtx = (p) => {
    const to = p.pick(['dev', 'staging']);
    return {
      title: 'Переключить контекст',
      story: `<p>Сделайте текущим контекст <code>${to}</code>.</p>`,
      setup(c) {
        kcSetup(c);
      },
      checks: [['current-context: ' + to, (c) => yes(kc(c)['current-context'] === to, 'текущий ' + kc(c)['current-context'])]],
      sol: [`kubectl config use-context ${to}`],
    };
  };
  T('config', useCtx);
  T('config/use-context', useCtx);
  T('config/use-context', () => ({
    title: 'Переключить контекст в другом файле',
    lvl: 2,
    story: '<p>В kubeconfig <code>/root/team.kubeconfig</code> сделайте текущим контекст <code>team@lab</code>. Основной kubeconfig не меняйте.</p>',
    setup(c) {
      write(c, '/root/team.kubeconfig', 'apiVersion: v1\nkind: Config\nclusters:\n- cluster:\n    server: https://172.30.1.2:6443\n  name: lab\ncontexts:\n- context:\n    cluster: lab\n    user: team\n  name: team@lab\n- context:\n    cluster: lab\n    user: team\n    namespace: ops\n  name: ops@lab\ncurrent-context: ops@lab\nusers:\n- name: team\n  user:\n    token: abc\n');
    },
    checks: [['В team.kubeconfig текущий team@lab', (c) => yes(kc(c, '/root/team.kubeconfig')['current-context'] === 'team@lab', 'текущий ' + kc(c, '/root/team.kubeconfig')['current-context'])], ['Основной kubeconfig не изменён', (c) => yes(kc(c)['current-context'] === 'kubernetes-admin@kubernetes', 'основной kubeconfig изменён')]],
    sol: ['kubectl config use-context team@lab --kubeconfig=/root/team.kubeconfig'],
  }));
  T('config/get-contexts', () => ({
    title: 'Все контексты',
    story: `<p>Запишите в <code>${ANS}contexts</code> имена всех контекстов kubeconfig — по одному в строке.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
      kcSetup(c);
    },
    checks: [['Имена контекстов', answer(ANS + 'contexts', 'dev\nkubernetes-admin@kubernetes\nstaging', { set: true })]],
    sol: [`kubectl config get-contexts -o name > ${ANS}contexts`],
  }));
  T('config/get-contexts', (p) => {
    const which = p.pick(['dev', 'staging']);
    return {
      title: 'Namespace контекста',
      story: `<p>Узнайте из <code>kubectl config get-contexts</code>, какой namespace задан в контексте <code>${which}</code>, и запишите его в <code>${ANS}ns</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        kcSetup(c);
      },
      checks: [['Namespace контекста', answer(ANS + 'ns', which)]],
      sol: [`kubectl config get-contexts ${which}`, `kubectl config get-contexts ${which} --no-headers | awk '{print $NF}' > ${ANS}ns`],
    };
  });
  T('config/get-clusters', () => ({
    title: 'Все кластеры',
    story: `<p>Запишите в <code>${ANS}clusters</code> имена всех кластеров из kubeconfig (без строки заголовка).</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
      kcSetup(c);
    },
    checks: [['Имена кластеров', answer(ANS + 'clusters', 'backup\nkubernetes', { set: true })]],
    sol: [`kubectl config get-clusters | tail -n +2 > ${ANS}clusters`],
  }));
  T('config/get-clusters', () => ({
    title: 'Кластеры другого kubeconfig',
    lvl: 2,
    story: `<p>Сколько кластеров описано в <code>/root/multi.kubeconfig</code>? Запишите число в <code>${ANS}count</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
      write(c, '/root/multi.kubeconfig', 'apiVersion: v1\nkind: Config\nclusters:\n- cluster: {server: "https://10.0.0.1:6443"}\n  name: east\n- cluster: {server: "https://10.0.0.2:6443"}\n  name: west\n- cluster: {server: "https://10.0.0.3:6443"}\n  name: north\ncontexts: []\nusers: []\ncurrent-context: ""\n');
    },
    checks: [['Число кластеров', answer(ANS + 'count', '3')]],
    sol: [`kubectl config get-clusters --kubeconfig=/root/multi.kubeconfig | tail -n +2 | wc -l > ${ANS}count`],
  }));
  T('config/get-users', () => ({
    title: 'Все пользователи',
    story: `<p>Запишите в <code>${ANS}users</code> имена всех пользователей из kubeconfig (без заголовка).</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
      kcSetup(c);
    },
    checks: [['Имена пользователей', answer(ANS + 'users', 'ci\nkubernetes-admin', { set: true })]],
    sol: [`kubectl config get-users | tail -n +2 > ${ANS}users`],
  }));
  T('config/get-users', (p) => {
    const extra = p.take(['jane', 'alex', 'maria', 'timur'], 2);
    return {
      title: 'Сколько пользователей',
      story: `<p>Сколько пользователей описано в kubeconfig? Запишите число в <code>${ANS}count</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        for (const u of extra) sh(c, `kubectl config set-credentials ${u} --token=t-${u}`);
      },
      checks: [['Число пользователей', answer(ANS + 'count', '3')]],
      sol: [`kubectl config get-users | tail -n +2 | wc -l > ${ANS}count`],
    };
  });
  const setCtx = (p) => {
    const n = p.ns();
    return {
      title: 'Namespace по умолчанию',
      story: `<p>Чтобы не писать <code>-n ${n}</code> в каждой команде, сделайте <code>${n}</code> namespace по умолчанию для текущего контекста.</p>`,
      setup(c) {
        ns(c, n);
      },
      checks: [['В текущем контексте namespace ' + n, (c) => {
        const o = kc(c);
        const cx = kcItem(o, 'contexts', o['current-context']);
        return yes(cx && cx.context.namespace === n, 'namespace ' + (cx && cx.context.namespace));
      }]],
      sol: [`kubectl config set-context --current --namespace=${n}`],
    };
  };
  T('config', setCtx);
  T('config/set-context', setCtx);
  T('config/set-context', (p) => {
    const n = p.ns();
    return {
      title: 'Новый контекст',
      lvl: 2,
      story: `<p>Создайте контекст <code>ops</code>: кластер <code>kubernetes</code>, пользователь <code>kubernetes-admin</code>, namespace <code>${n}</code>. Текущий контекст не меняйте.</p>`,
      setup() {},
      checks: [['Контекст ops', (c) => {
        const cx = kcItem(kc(c), 'contexts', 'ops');
        return yes(cx && cx.context.cluster === 'kubernetes' && cx.context.user === 'kubernetes-admin' && cx.context.namespace === n, cx ? JSON.stringify(cx.context) : 'контекста нет');
      }], ['Текущий — прежний', (c) => yes(kc(c)['current-context'] === 'kubernetes-admin@kubernetes', 'текущий изменён')]],
      sol: [`kubectl config set-context ops --cluster=kubernetes --user=kubernetes-admin --namespace=${n}`],
    };
  });
  const setCluster = (p) => {
    const ip = '10.' + p.int(1, 99) + '.0.' + p.int(2, 9);
    return {
      title: 'Добавить кластер',
      story: `<p>Добавьте в kubeconfig кластер <code>dr</code> с адресом <code>https://${ip}:6443</code> и CA из <code>/etc/kubernetes/pki/ca.crt</code>, встроив его в файл (<code>--embed-certs</code>).</p>`,
      setup() {},
      checks: [['Кластер dr', (c) => {
        const cl = kcItem(kc(c), 'clusters', 'dr');
        return yes(cl && cl.cluster.server === 'https://' + ip + ':6443' && cl.cluster['certificate-authority-data'], cl ? JSON.stringify(Object.keys(cl.cluster)) : 'кластера нет');
      }]],
      sol: [`kubectl config set-cluster dr --server=https://${ip}:6443 --certificate-authority=/etc/kubernetes/pki/ca.crt --embed-certs`],
    };
  };
  T('config', setCluster);
  T('config/set-cluster', setCluster);
  T('config/set-cluster', () => ({
    title: 'Сменить адрес кластера',
    lvl: 2,
    story: '<p>Кластер <code>backup</code> переехал на <code>https://10.20.0.9:6443</code>. Обновите адрес в kubeconfig.</p>',
    setup(c) {
      kcSetup(c);
    },
    checks: [['backup → https://10.20.0.9:6443', (c) => {
      const cl = kcItem(kc(c), 'clusters', 'backup');
      return yes(cl && cl.cluster.server === 'https://10.20.0.9:6443', 'адрес ' + (cl && cl.cluster.server));
    }]],
    sol: ['kubectl config set-cluster backup --server=https://10.20.0.9:6443'],
  }));
  const setCred = (p) => {
    const u = p.pick(['deployer', 'robot', 'gitlab']);
    return {
      title: 'Пользователь с токеном',
      story: `<p>Добавьте в kubeconfig пользователя <code>${u}</code> с токеном <code>tok-${u}-2026</code>.</p>`,
      setup() {},
      checks: [['Пользователь ' + u, (c) => {
        const us = kcItem(kc(c), 'users', u);
        return yes(us && us.user.token === 'tok-' + u + '-2026', 'пользователя нет или токен другой');
      }]],
      sol: [`kubectl config set-credentials ${u} --token=tok-${u}-2026`],
    };
  };
  T('config', setCred);
  T('config/set-credentials', setCred);
  T('config/set-credentials', (p) => {
    const u = p.user();
    return {
      title: 'Пользователь с сертификатом',
      lvl: 3,
      story: `<p>Для пользователя <code>${u}</code> уже выпущены <code>/root/${u}.crt</code> и <code>/root/${u}.key</code> (подписаны CA кластера). Добавьте его в kubeconfig со встроенными сертификатами, создайте контекст <code>${u}</code> (кластер <code>kubernetes</code>) и проверьте <code>kubectl --context=${u} auth whoami</code>.</p>`,
      setup(c) {
        sh(c, `openssl genrsa -out /root/${u}.key 2048`);
        sh(c, `openssl req -new -key /root/${u}.key -subj "/CN=${u}/O=devs" -out /root/${u}.csr`);
        sh(c, `openssl x509 -req -in /root/${u}.csr -CA /etc/kubernetes/pki/ca.crt -CAkey /etc/kubernetes/pki/ca.key -out /root/${u}.crt -days 30`);
      },
      checks: [['Пользователь со встроенным сертификатом', (c) => {
        const us = kcItem(kc(c), 'users', u);
        return yes(us && us.user['client-certificate-data'] && us.user['client-key-data'], 'сертификаты не встроены');
      }], ['Контекст ' + u, (c) => {
        const cx = kcItem(kc(c), 'contexts', u);
        return yes(cx && cx.context.user === u && cx.context.cluster === 'kubernetes', 'контекста нет');
      }]],
      sol: [`kubectl config set-credentials ${u} --client-certificate=/root/${u}.crt --client-key=/root/${u}.key --embed-certs`, `kubectl config set-context ${u} --cluster=kubernetes --user=${u}`, `kubectl --context=${u} auth whoami`],
      use: 'config set-credentials',
    };
  });
  const renCtx = (p) => {
    const to = p.pick(['development', 'dev-cluster', 'lab-dev']);
    return {
      title: 'Переименовать контекст',
      story: `<p>Переименуйте контекст <code>dev</code> в <code>${to}</code>.</p>`,
      setup(c) {
        kcSetup(c);
      },
      checks: [['Контекст ' + to + ' есть, dev — нет', (c) => {
        const o = kc(c);
        return yes(kcItem(o, 'contexts', to) && !kcItem(o, 'contexts', 'dev'), 'не переименован');
      }]],
      sol: [`kubectl config rename-context dev ${to}`],
    };
  };
  T('config', renCtx);
  T('config/rename-context', renCtx);
  T('config/rename-context', () => ({
    title: 'Короткое имя текущего контекста',
    story: '<p>Имя текущего контекста <code>kubernetes-admin@kubernetes</code> длинное. Переименуйте его в <code>admin</code>; он должен остаться текущим.</p>',
    setup() {},
    checks: [['Текущий контекст — admin', (c) => yes(kc(c)['current-context'] === 'admin' && kcItem(kc(c), 'contexts', 'admin'), 'текущий ' + kc(c)['current-context'])]],
    sol: ['kubectl config rename-context kubernetes-admin@kubernetes admin'],
  }));
  const delCtx = (p) => {
    const d = p.pick(['dev', 'staging']);
    return {
      title: 'Удалить контекст',
      story: `<p>Контекст <code>${d}</code> больше не нужен. Удалите его из kubeconfig.</p>`,
      setup(c) {
        kcSetup(c);
      },
      checks: [['Контекста ' + d + ' нет', (c) => yes(!kcItem(kc(c), 'contexts', d), 'контекст есть')], ['Остальные на месте', (c) => yes(kcItem(kc(c), 'contexts', 'kubernetes-admin@kubernetes'), 'удалён лишний контекст')]],
      sol: [`kubectl config delete-context ${d}`],
    };
  };
  T('config', delCtx);
  T('config/delete-context', delCtx);
  T('config/delete-context', () => ({
    title: 'Удалить два контекста',
    story: '<p>Удалите контексты <code>dev</code> и <code>staging</code>.</p>',
    setup(c) {
      kcSetup(c);
    },
    checks: [['dev и staging удалены', (c) => yes(!kcItem(kc(c), 'contexts', 'dev') && !kcItem(kc(c), 'contexts', 'staging'), 'контексты остались')]],
    sol: ['kubectl config delete-context dev', 'kubectl config delete-context staging'],
  }));
  const delCl = () => ({
    title: 'Удалить кластер',
    story: '<p>Кластер <code>backup</code> выведен из эксплуатации. Удалите его из kubeconfig.</p>',
    setup(c) {
      kcSetup(c);
    },
    checks: [['Кластера backup нет', (c) => yes(!kcItem(kc(c), 'clusters', 'backup'), 'кластер есть')], ['kubernetes на месте', (c) => yes(kcItem(kc(c), 'clusters', 'kubernetes'), 'удалён не тот кластер')]],
    sol: ['kubectl config delete-cluster backup'],
  });
  T('config', delCl);
  T('config/delete-cluster', delCl);
  T('config/delete-cluster', () => ({
    title: 'Убрать кластер из другого файла',
    lvl: 2,
    story: '<p>Удалите кластер <code>west</code> из kubeconfig <code>/root/multi.kubeconfig</code>.</p>',
    setup(c) {
      write(c, '/root/multi.kubeconfig', 'apiVersion: v1\nkind: Config\nclusters:\n- cluster: {server: "https://10.0.0.1:6443"}\n  name: east\n- cluster: {server: "https://10.0.0.2:6443"}\n  name: west\ncontexts: []\nusers: []\ncurrent-context: ""\n');
    },
    checks: [['west удалён, east остался', (c) => {
      const o = kc(c, '/root/multi.kubeconfig');
      return yes(!kcItem(o, 'clusters', 'west') && kcItem(o, 'clusters', 'east'), 'кластеры: ' + (o.clusters || []).map((x) => x.name).join(', '));
    }]],
    sol: ['kubectl config delete-cluster west --kubeconfig=/root/multi.kubeconfig'],
  }));
  const delUser = () => ({
    title: 'Удалить пользователя',
    story: '<p>Токен пользователя <code>ci</code> отозван. Удалите пользователя из kubeconfig.</p>',
    setup(c) {
      kcSetup(c);
    },
    checks: [['Пользователя ci нет', (c) => yes(!kcItem(kc(c), 'users', 'ci'), 'пользователь есть')]],
    sol: ['kubectl config delete-user ci'],
  });
  T('config', delUser);
  T('config/delete-user', delUser);
  T('config/delete-user', (p) => {
    const us = p.take(['jane', 'alex', 'maria', 'timur'], 2);
    return {
      title: 'Удалить уволившихся',
      story: `<p>Удалите из kubeconfig пользователей <code>${us[0]}</code> и <code>${us[1]}</code>; администратора не трогайте.</p>`,
      setup(c) {
        for (const u of us) sh(c, `kubectl config set-credentials ${u} --token=t-${u}`);
      },
      checks: [['Пользователей нет', (c) => yes(us.every((u) => !kcItem(kc(c), 'users', u)), 'остались')], ['kubernetes-admin на месте', (c) => yes(kcItem(kc(c), 'users', 'kubernetes-admin'), 'удалён администратор')]],
      sol: [`kubectl config delete-user ${us[0]}`, `kubectl config delete-user ${us[1]}`],
    };
  });
  const cfgSet = (p) => {
    const n = p.ns();
    return {
      title: 'Поле kubeconfig по пути',
      story: `<p>Командой <code>kubectl config set</code> (путь к полю) задайте namespace <code>${n}</code> в контексте <code>dev</code>.</p>`,
      setup(c) {
        kcSetup(c);
      },
      checks: [['contexts.dev.namespace = ' + n, (c) => {
        const cx = kcItem(kc(c), 'contexts', 'dev');
        return yes(cx && cx.context.namespace === n, 'namespace ' + (cx && cx.context.namespace));
      }]],
      sol: [`kubectl config set contexts.dev.namespace ${n}`],
    };
  };
  T('config', cfgSet);
  T('config/set', cfgSet);
  T('config/set', () => ({
    title: 'Адрес кластера через set',
    story: '<p>Через <code>kubectl config set</code> поменяйте адрес кластера <code>backup</code> на <code>https://10.20.0.7:6443</code>.</p>',
    setup(c) {
      kcSetup(c);
    },
    checks: [['clusters.backup.server', (c) => {
      const cl = kcItem(kc(c), 'clusters', 'backup');
      return yes(cl && cl.cluster.server === 'https://10.20.0.7:6443', 'адрес ' + (cl && cl.cluster.server));
    }]],
    sol: ['kubectl config set clusters.backup.server https://10.20.0.7:6443'],
  }));
  const cfgUnset = () => ({
    title: 'Убрать поле',
    story: '<p>Уберите namespace из контекста <code>staging</code> (<code>kubectl config unset</code>).</p>',
    setup(c) {
      kcSetup(c);
    },
    checks: [['У staging нет namespace', (c) => {
      const cx = kcItem(kc(c), 'contexts', 'staging');
      return yes(cx && !cx.context.namespace, cx ? 'namespace ' + cx.context.namespace : 'контекст удалён целиком');
    }]],
    sol: ['kubectl config unset contexts.staging.namespace'],
  });
  T('config', cfgUnset);
  T('config/unset', cfgUnset);
  T('config/unset', () => ({
    title: 'Сбросить текущий контекст',
    lvl: 2,
    story: '<p>Сбросьте текущий контекст в kubeconfig <code>/root/team.kubeconfig</code> (поле <code>current-context</code>), чтобы никто случайно не работал в нём.</p>',
    setup(c) {
      write(c, '/root/team.kubeconfig', 'apiVersion: v1\nkind: Config\nclusters:\n- cluster:\n    server: https://172.30.1.2:6443\n  name: lab\ncontexts:\n- context:\n    cluster: lab\n    user: team\n  name: team@lab\ncurrent-context: team@lab\nusers:\n- name: team\n  user:\n    token: abc\n');
    },
    checks: [['current-context пуст', (c) => yes(!kc(c, '/root/team.kubeconfig')['current-context'], 'текущий ' + kc(c, '/root/team.kubeconfig')['current-context'])]],
    sol: ['kubectl config unset current-context --kubeconfig=/root/team.kubeconfig'],
  }));
  const cfgView = () => ({
    title: 'Переносимый kubeconfig',
    lvl: 2,
    story: '<p>Сохраните в <code>/root/admin.kubeconfig</code> kubeconfig только для текущего контекста (<code>--minify</code>) с настоящими (не скрытыми) сертификатами (<code>--flatten</code>).</p>',
    setup(c) {
      kcSetup(c);
    },
    checks: [['Один контекст, сертификаты не скрыты', (c) => {
      const o = kc(c, '/root/admin.kubeconfig');
      if (!o.contexts) return 'файла нет или он не kubeconfig';
      const us = (o.users || [])[0];
      return yes(o.contexts.length === 1 && us && /^LS0t/.test(us.user['client-certificate-data'] || ''), 'контекстов ' + o.contexts.length + ' или сертификаты скрыты');
    }]],
    sol: ['kubectl config view --minify --flatten > /root/admin.kubeconfig'],
  });
  T('config', cfgView);
  T('config/view', cfgView);
  T('config/view', () => ({
    title: 'Адрес кластера через jsonpath',
    story: `<p>Запишите в <code>${ANS}server</code> адрес сервера кластера <code>backup</code> из kubeconfig (через <code>kubectl config view -o jsonpath</code>).</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
      kcSetup(c);
    },
    checks: [['Адрес backup', answer(ANS + 'server', 'https://10.20.0.5:6443')]],
    sol: [`kubectl config view -o jsonpath='{.clusters[?(@.name=="backup")].cluster.server}' > ${ANS}server`],
  }));

  /* ============================ kuberc ============================ */
  const kurc = (c) => {
    try {
      return DV.yaml.parse(read(c, '/root/.kube/kuberc') || '') || {};
    } catch (e) {
      return {};
    }
  };
  const kurcSet = () => ({
    title: 'Вывод по умолчанию',
    story: '<p>Сделайте так, чтобы <code>kubectl get</code> по умолчанию выводил таблицу <code>wide</code>: задайте это через <code>kubectl kuberc set</code>.</p>',
    setup() {},
    checks: [['defaults: get → output=wide', (c) => {
      const d = (kurc(c).defaults || []).find((x) => x.command === 'get');
      return yes(d && (d.options || []).some((o) => o.name === 'output' && o.default === 'wide'), 'настройки нет');
    }]],
    sol: ['kubectl kuberc set --section defaults --command get --option output=wide'],
  });
  T('kuberc', kurcSet);
  T('kuberc/set', kurcSet);
  T('kuberc/set', () => ({
    title: 'Свой алиас',
    lvl: 2,
    story: '<p>Создайте в kuberc алиас <code>getn</code> для команды <code>get</code> с опцией <code>output=name</code> (<code>--section aliases --name getn --command get</code>).</p>',
    setup() {},
    checks: [['Алиас getn', (c) => {
      const a = (kurc(c).aliases || []).find((x) => x.name === 'getn');
      return yes(a && a.command === 'get' && (a.options || []).some((o) => o.name === 'output' && o.default === 'name'), 'алиаса нет');
    }]],
    sol: ['kubectl kuberc set --section aliases --name getn --command get --option output=name'],
  }));
  T('kuberc/view', () => ({
    title: 'Сохранить настройки kuberc',
    story: '<p>Выведите текущие настройки kuberc командой <code>kubectl kuberc view</code> и сохраните их в <code>/root/kuberc-backup.yaml</code>.</p>',
    setup(c) {
      write(c, '/root/.kube/kuberc', 'apiVersion: kubectl.config.k8s.io/v1beta1\nkind: Preference\ndefaults:\n- command: delete\n  options:\n  - name: interactive\n    default: "true"\n');
    },
    checks: [['Копия настроек', answer('/root/kuberc-backup.yaml', ref('kubectl kuberc view'))]],
    sol: ['kubectl kuberc view > /root/kuberc-backup.yaml'],
  }));
  T('kuberc/view', () => ({
    title: 'Создать kuberc по умолчанию',
    lvl: 2,
    story: '<p>Файла <code>~/.kube/kuberc</code> ещё нет. Запустите <code>kubectl kuberc view</code> и согласитесь создать файл с рекомендуемыми настройками (ответ <code>y</code> можно передать через <code>echo y |</code>).</p>',
    setup() {},
    checks: [['kuberc создан', (c) => yes(read(c, '/root/.kube/kuberc') !== null && /Preference/.test(read(c, '/root/.kube/kuberc')), 'файла нет')]],
    sol: ['echo y | kubectl kuberc view'],
  }));

  /* ============================ plugin ============================ */
  const plugList = () => ({
    title: 'Починить плагины',
    story: `<p>В <code>/usr/local/bin</code> лежат плагины <code>kubectl-whoami</code> и <code>kubectl-ns</code>, но <code>kubectl plugin list</code> ругается, что они не исполняемые. Сделайте их исполняемыми и сохраните вывод <code>kubectl plugin list</code> в <code>${ANS}plugins</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
      write(c, '/usr/local/bin/kubectl-whoami', '#!/bin/bash\nkubectl auth whoami\n');
      write(c, '/usr/local/bin/kubectl-ns', '#!/bin/bash\nkubectl config view --minify -o jsonpath=\'{..namespace}\'\n');
    },
    checks: [['Список без предупреждений', answer(ANS + 'plugins', 'The following compatible plugins are available:\n\n/usr/local/bin/kubectl-ns\n/usr/local/bin/kubectl-whoami')]],
    sol: ['chmod +x /usr/local/bin/kubectl-whoami /usr/local/bin/kubectl-ns', `kubectl plugin list > ${ANS}plugins`],
  });
  T('plugin', plugList);
  T('plugin/list', plugList);
  T('plugin/list', () => ({
    title: 'Свой плагин',
    lvl: 2,
    story: '<p>Напишите плагин <code>kubectl hello</code>: исполняемый файл <code>/usr/local/bin/kubectl-hello</code>, который печатает <code>hello from plugin</code>. Убедитесь, что он виден в <code>kubectl plugin list</code>.</p>',
    setup() {},
    checks: [['kubectl hello печатает hello from plugin', (c) => yes(/hello from plugin/.test(sh(c.clone(), 'kubectl hello')), 'плагин не работает')]],
    sol: ["printf '#!/bin/bash\\necho hello from plugin\\n' > /usr/local/bin/kubectl-hello", 'chmod +x /usr/local/bin/kubectl-hello', 'kubectl plugin list'],
  }));

  /* ============================ version / options ============================ */
  T('version', () => ({
    title: 'Версия сервера',
    story: `<p>Запишите в <code>${ANS}server</code> версию API-сервера (gitVersion, вида <code>v1.xx.y</code>).</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Версия сервера', answer(ANS + 'server', ref("kubectl version -o json | jq -r '.serverVersion.gitVersion'"))]],
    sol: [`kubectl version -o json | jq -r '.serverVersion.gitVersion' > ${ANS}server`],
  }));
  T('version', () => ({
    title: 'Версия клиента',
    story: `<p>Запишите в <code>${ANS}client</code> строку <code>Client Version: …</code> из вывода <code>kubectl version --client</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Строка Client Version', answer(ANS + 'client', ref("kubectl version --client | grep 'Client Version'"))]],
    sol: [`kubectl version --client | grep 'Client Version' > ${ANS}client`],
  }));
  T('version', () => ({
    title: 'Версия в YAML',
    lvl: 2,
    story: `<p>Сохраните полную информацию о версиях клиента и сервера в формате YAML в <code>${ANS}version.yaml</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['YAML с serverVersion', fileHas(ANS + 'version.yaml', /serverVersion:/, 'serverVersion')]],
    sol: [`kubectl version -o yaml > ${ANS}version.yaml`],
  }));
  T('options', () => ({
    title: 'Глобальные флаги',
    story: `<p>Сохраните список глобальных флагов kubectl (<code>kubectl options</code>) в <code>${ANS}options.txt</code>.</p>`,
    setup(c) {
      fsOf(c).mkdir('/opt/answers');
    },
    checks: [['Список флагов', fileHas(ANS + 'options.txt', /--kubeconfig=''/, '--kubeconfig')]],
    sol: [`kubectl options > ${ANS}options.txt`],
  }));
  T('options', (p) => {
    const f = p.pick(['request-timeout', 'v', 'log-flush-frequency']);
    return {
      title: 'Значение флага по умолчанию',
      story: `<p>Узнайте из <code>kubectl options</code> значение по умолчанию флага <code>--${f}</code> и запишите его (без кавычек) в <code>${ANS}default</code>.</p>`,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
      },
      checks: [['Значение по умолчанию', answer(ANS + 'default', ref(`kubectl options | grep -- "--${f}=" | cut -d"'" -f2`))]],
      sol: [`kubectl options | grep -- "--${f}="`, `kubectl options | grep -- "--${f}=" | cut -d"'" -f2 > ${ANS}default`],
    };
  });

  /* =================================================================================
   * Сборка задачи по id, сеанс тренажёра, решение (для тестов)
   * ================================================================================= */
  const MIN = [0, 3, 5, 8];
  const CACHE = new Map();
  /** Все шаблоны цели: свои, а у команды с подкомандами — ещё и шаблоны подкоманд. */
  function pool(id) {
    const t = BY[id];
    if (!t) return [];
    // сама цель, её подкоманды и их подкоманды (create → secret → secret-tls), каждая один раз
    const ids = [id];
    for (const s of t.subs) for (const x of [s, ...BY[s].subs]) if (!ids.includes(x)) ids.push(x);
    return ids.flatMap((x) => (TPL[x] || []).map((fn, k) => ({ target: x, k })));
  }
  function task(id) {
    if (CACHE.has(id)) return CACHE.get(id);
    const m = /^kd:([a-z0-9/-]+):(\d+):(\d+)$/.exec(String(id || ''));
    if (!m || !TPL[m[1]] || !TPL[m[1]][+m[2]]) return null;
    const target = BY[m[1]];
    const spec = TPL[m[1]][+m[2]](picker(+m[3] * 7919 + +m[2] * 104729 + m[1].length));
    const path = spec.use || target.path;
    const lvl = spec.lvl || 1;
    const t = {
      id,
      track: 'drill',
      drill: m[1],
      path,
      chapter: null,
      level: lvl,
      minutes: spec.min || MIN[lvl],
      title: spec.title,
      story: spec.story,
      setup(c) {
        fsOf(c).mkdir('/opt/answers');
        spec.setup(c);
        if (c.sim) c.sim.kclog = [];
      },
      checks: spec.checks.map(([text, test]) => ({ text, src: text, test })).concat([{ text: 'Решено командой kubectl ' + path, src: 'Решено командой kubectl ' + path, test: (c) => yes(used(c, path), 'команда kubectl ' + path + ' не выполнялась (или завершилась ошибкой)') }]),
      hints: ['Нужная команда — <code>kubectl ' + path + '</code>. Справка: <code>kubectl ' + path + ' --help</code>.'].concat(spec.hint ? [spec.hint] : []),
      solution: spec.sol.slice(),
    };
    t._src = { title: t.title, story: t.story, hints: t.hints.slice() };
    CACHE.set(id, t);
    if (CACHE.size > 400) CACHE.delete(CACHE.keys().next().value);
    return t;
  }
  /**
   * Сеанс тренажёра по цели: n вопросов из разных шаблонов (по кругу между подкомандами),
   * время — сумма оценок × 1,25, кратно 5 мин; проходной — 80 %.
   */
  const PASS = 80;
  function session(id, seed, n) {
    const all = pool(id);
    if (!all.length) throw new Error('нет заданий для ' + id);
    const p = picker(seed >>> 0 || 1);
    const size = n || (BY[id].subs.length ? 8 : 5);
    // по кругу: сначала по одному шаблону каждой цели, потом остальные
    const groups = new Map();
    for (const x of p.shuffle(all)) (groups.get(x.target) || groups.set(x.target, []).get(x.target)).push(x);
    const order = [];
    const lists = p.shuffle([...groups.values()]);
    while (order.length < all.length) for (const g of lists) if (g.length) order.push(g.shift());
    const pick = [];
    for (let i = 0; pick.length < size; i++) {
      const x = order[i % order.length];
      pick.push('kd:' + x.target + ':' + x.k + ':' + p.int(1, 99999));
    }
    const minutes = Math.max(5, Math.ceil((pick.reduce((s, x) => s + task(x).minutes, 0) * 1.25) / 5) * 5);
    return { track: 'drill', drill: id, ids: pick, minutes, pass: PASS };
  }
  /** Подготовить кластер к заданию: как K.tasks.prepare, журнал kubectl пуст. */
  function prepare(t, seed) {
    const c = K.tasks.prepare(t, seed);
    if (c.sim) c.sim.kclog = [];
    return c;
  }
  /**
   * Выполнить решение в терминале (для тестов и «Показать, как решать»): строки — команды,
   * «# vim: клавиши» — ввод в открытый редактор (kubectl edit, apply edit-last-applied).
   */
  function solve(c, t) {
    const term = new K.Term(c);
    const log = [];
    let ed = null;
    for (const line of t.solution) {
      const m = /^# vim: (.*)$/.exec(line);
      if (m) {
        if (!ed) {
          log.push('! vim без редактора');
          continue;
        }
        const v = new K.Vim({ path: ed.path, text: ed.text, io: ed.io, rows: 30, cols: 100 });
        v.feed(m[1]);
        const r = ed.save(ed.io.read(ed.path));
        log.push('$ [vim] ' + m[1] + '\n' + (r.done || r.reopen || ''));
        ed = null;
        continue;
      }
      const r = term.exec(line);
      log.push('$ ' + line + '\n' + r.chunks.map((x) => x.s).join(''));
      const q = r.interactive;
      if (q && q.type === 'edit') {
        q.io.write(q.path, q.text);
        ed = q;
      } else if (q && (q.type === 'exec' || q.type === 'attach')) term.enterPod(q);
      c.tick(3);
    }
    c.tick(30);
    return log;
  }

  /* =================================================================================
   * Задания тренажёра от ИИ: ученик заказывает новые задания по выбранной команде.
   * ИИ присылает задачу декларативным JSON (как в «Заказать задачи у ИИ», gen.js): скрытые
   * команды setup, проверки «команда + условие», подсказки и эталонное решение. Перед показом
   * эмулятор прогоняет задание на двух зёрнах: после setup хотя бы одна проверка не проходит,
   * после решения проходят все И в журнале kubectl есть успешный вызов нужной команды.
   * ================================================================================= */
  const AI_SIZES = [3, 5, 8];
  const AI_LEVELS = [[0, 'Смешанная'], [1, '★ базовая'], [2, '★★ средняя'], [3, '★★★ сложная']];
  const AI_MAX_SETS = 40; // наборов в истории (dv:lab:drillai)
  const AI_PART = 4; // заданий в одном запросе к ИИ
  const plain = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const isReadOnly = (path) => /^(get|describe|logs|top|explain|events|api-resources|api-versions|version|options|cluster-info|auth can-i|auth whoami|config view|config get-|config current-context|kuberc view|plugin list|apply view-last-applied|completion|diff|kustomize|proxy|port-forward|wait|rollout status|rollout history)/.test(path);

  /** Сложности заданий набора: 0 — смешанная (≈40 % базовых, 40 % средних, 20 % сложных). */
  function aiLevels(count, level) {
    if (level) return new Array(count).fill(level);
    const hard = Math.max(1, Math.round(count * 0.2));
    const base = Math.max(1, Math.round(count * 0.4));
    return new Array(count).fill(2).map((x, i) => (i < base ? 1 : i >= count - hard ? 3 : 2));
  }

  /** Справка настоящего kubectl по цели (lab/engine/kref.js, подгружается по требованию). */
  function refText(id) {
    const t = BY[id];
    const ref = K.kref && K.kref.commands;
    if (!ref || !ref[t.path]) return '';
    const lines = ['СПРАВКА kubectl ' + K.kref.version + ' (настоящая, флаги — только отсюда):'];
    const one = (p) => {
      const r = ref[p];
      if (!r) return;
      lines.push('kubectl ' + p + (r.short ? ' — ' + r.short : ''));
      for (const u of r.usage.slice(0, 3)) lines.push('  ' + u);
      if (r.flags.length) lines.push('  флаги: ' + r.flags.join(' '));
    };
    one(t.path);
    for (const s of t.subs) one(BY[s].path);
    return lines.join('\n').slice(0, 6000);
  }
  /** Встроенные задания цели как образец формы и уровня (их не повторять). */
  function examplesText(id) {
    const seen = new Set();
    const out = [];
    for (const x of pool(id)) {
      if (out.length >= 3 || seen.has(x.target)) continue;
      seen.add(x.target);
      const t = task('kd:' + x.target + ':' + x.k + ':1');
      out.push('- «' + t.title + '» (сложность ' + t.level + '): ' + plain(t.story).slice(0, 400) + ' Решение: ' + t.solution.join(' ; ').slice(0, 300));
    }
    return out.join('\n');
  }

  function aiSystem(id) {
    const t = BY[id];
    const ro = isReadOnly(t.path);
    return [
      'Ты составляешь задания для тренажёра по одной команде kubectl на сайте «DevOps по косточкам». Тренажёр — как пробный экзамен CKA/CKS: каждое задание решается в терминале эмулятора Kubernetes, проверяет его программа. Цель — отработать команду `kubectl ' + t.path + '`: её флаги, формы записи и типичные сценарии. Пиши по-русски, термины при первом упоминании — с английским оригиналом.',
      '',
      ...K.gen.emulatorText(),
      '',
      refText(id),
      '',
      'ГЛАВНОЕ ПРАВИЛО. Каждое задание решается командой `kubectl ' + t.path + '`' + (t.subs.length ? ' (или её подкомандой)' : '') + ': эмулятор ведёт журнал вызовов kubectl и засчитывает задание, только если эта команда выполнена успешно (код выхода 0' + (/^(diff|auth can-i)/.test(t.path) ? '; для этой команды код 1 — тоже нормальный ответ' : '') + '). В solution обязательно есть строка с `kubectl ' + t.path + ' …`. Не делай задания, которые естественнее решить другой командой (например, kubectl apply или edit вместо нужной). Используй разные флаги из справки — каждое задание отрабатывает свою грань команды; флаги, которых нет в справке, не используй.',
      ro
        ? 'Команда в основном читает. Тогда задание — «узнайте и запишите»: ученик сохраняет ответ в файл каталога /opt/answers/ (он уже создан), например `kubectl ' + t.path + ' … > /opt/answers/<файл>` или значение через -o jsonpath. Проверка — `cat /opt/answers/<файл>` с equals (или contains/regex), ожидаемое значение должно однозначно следовать из setup: не зависеть от случайных суффиксов имён подов, времени, IP-адресов и порядка строк, если порядок не задан флагом.'
        : 'Команда меняет кластер (или kubeconfig). Проверяй результат: поле объекта через kubectl get … -o jsonpath=\'{…}\' с equals, наличие объекта, доступ, файл. Если нужно, подготовь в setup то, что команда меняет.',
      '',
      'В эмуляторе работают `kubectl <команда> -h` и `--help` (справка как выше) — подсказкой можно отправить ученика к ним.',
      '',
      'ФОРМАТ. Ответ — JSON по схеме, поле tasks — массив заданий. Поля задания:',
      '- title — короткое название (не «Задание 1»); level 1–3; minutes — честная оценка (обычно 2–8); topic — какой флаг или сценарий отрабатывается, например «--dry-run=client -o yaml».',
      '- story — условие, как на экзамене: точные имена (namespace, объекты, файлы), что должно получиться. Не пиши готовую команду целиком, но можно назвать команду `kubectl ' + t.path + '`. Абзацы через пустую строку, имена в `обратных кавычках`, **важное** выделяй.',
      '- setup — скрытые команды controlplane, готовящие кластер (namespace, объекты, файлы). Только неинтерактивные (YAML — heredoc cat <<\'EOF\' | kubectl apply -f -), без ошибок. Может быть пустым массивом, если чистого кластера достаточно.',
      '- checks — 1–4 проверки результата, а не способа: text (что проверяется), cmd — ОДНА строка терминала, op (equals, contains, not_contains, regex, exit0, exit_nonzero, gte, lte) и value. Хотя бы одна проверка не проходит после setup; все проходят после solution. Проверку «решено командой kubectl ' + t.path + '» эмулятор добавит сам — не пиши её.',
      '- hints — 1–3 подсказки по нарастающей (последняя может назвать нужный флаг); solution — команды эталонного решения по порядку, только неинтерактивные (без vim, nano, kubectl edit, kubectl exec -it); explain — разбор: что делает команда и флаги, чем полезно на экзамене, типичная ошибка.',
      'Сложность: 1 — одна команда с одним-двумя флагами; 2 — нужный флаг надо найти в справке или скомбинировать 2–3 флага, есть диагностика; 3 — нестандартный случай, несколько объектов или ловушка (namespace, селектор, формат вывода).',
      '',
      'ВСТРОЕННЫЕ ЗАДАНИЯ ЭТОЙ КОМАНДЫ (образец уровня; не повторяй их):',
      examplesText(id),
      '',
      'ПРИМЕР ФОРМАТА (задача из другого раздела, только форма JSON):',
      JSON.stringify(K.gen.EXAMPLE),
    ].join('\n');
  }

  /** Текст заказа — его видит и может переписать ученик. order: {count, level, note}. */
  function aiRequest(id, order, recent) {
    const t = BY[id];
    const lv = aiLevels(order.count, order.level);
    const word = K.gen.plural(order.count, 'задание', 'задания', 'заданий');
    const lines = [
      'Составь ' + order.count + ' ' + word + ' для тренажёра по команде kubectl ' + t.path + (TITLES[id] ? ' («' + TITLES[id] + '»)' : '') + '.',
      'Сложность: ' + (order.level ? order.level + ' (' + AI_LEVELS[order.level][1].replace(/^★+ /, '') + ')' : 'смешанная — по порядку ' + lv.join(', ')) + '.',
      'Каждое задание — своя грань команды: разные флаги, формы записи и сценарии' + (t.subs.length ? '; охвати разные подкоманды (' + t.subs.map((s) => BY[s].path.split(' ').pop()).join(', ') + ')' : '') + '.',
    ];
    if (recent && recent.length) lines.push('Не повторяй уже заказанные задания: ' + recent.slice(-20).map((x) => '«' + x + '»').join(', ') + '.');
    if (order.note && order.note.trim()) lines.push('', 'Пожелания ученика: ' + order.note.trim());
    return lines.join('\n');
  }
  /**
   * Сообщения для одной части заказа. part — {levels, k, of}: большой заказ делится на части
   * по AI_PART заданий, они идут параллельно, поэтому каждой части — своя доля сценариев.
   */
  function aiMessages(id, request, part) {
    let user = String(request || '').slice(0, 4000);
    if (part && part.of > 1) {
      user += '\n\nЗаказ большой и делится на части. Сейчас пришли только часть ' + (part.k + 1) + ' из ' + part.of + ': ' + part.levels.length + ' ' + K.gen.plural(part.levels.length, 'задание', 'задания', 'заданий') + ', сложность по порядку ' + part.levels.join(', ') + '. ' +
        (part.k === 0 ? 'В этой части — основные сценарии и самые употребительные флаги.' : 'В этой части — более редкие флаги, другие формы записи и ловушки; не повторяй основные сценарии.');
    } else if (part) user += '\n\nСложность заданий по порядку: ' + part.levels.join(', ') + '.';
    return [{ role: 'system', content: aiSystem(id) }, { role: 'user', content: user }];
  }
  function aiFixMessages(id, request, raw, errors) {
    return [
      { role: 'system', content: aiSystem(id) },
      { role: 'user', content: String(request || '').slice(0, 2500) + '\n\nТы прислал задание, но эмулятор его не принял:\n' + JSON.stringify(raw).slice(0, 7000) + '\n\nЧто не так (результат прогона в эмуляторе):\n- ' + errors.slice(0, 12).map((e) => String(e).slice(0, 400)).join('\n- ') + '\n\nИсправь задание (setup, проверки или решение) и пришли его одно в поле tasks.' },
    ];
  }

  /** Привести ответ модели к заданию: {spec, errors}. Каталог ответов создаётся всегда. */
  function aiSanitize(raw, level) {
    const s = K.gen.sanitize(raw, { level: level || 2 });
    if (!s.spec.setup.some((l) => /^mkdir -p \/opt\/answers$/.test(l))) s.spec.setup.unshift('mkdir -p /opt/answers');
    if (s.spec.checks.length > 4) s.spec.checks.length = 4;
    return s;
  }
  /** Прогнать задание в чистом кластере: {ok, errors}. Нужна успешная команда kubectl <path> в решении. */
  function aiValidate(spec, id, seed) {
    const path = BY[id].path;
    return K.gen.validate(spec, seed, {
      afterSetup(c) {
        if (c.sim) c.sim.kclog = [];
      },
      afterSolution(c, errors) {
        if (!used(c, path)) {
          const calls = ((c.sim && c.sim.kclog) || []).map((e) => 'kubectl ' + [e.cmd].concat(e.pos.slice(0, 2)).join(' ') + ' (код ' + e.code + ')');
          errors.push('решение не выполняет успешно команду kubectl ' + path + ' — задание тренажёра должно решаться именно ей' + (calls.length ? '; в журнале kubectl: ' + [...new Set(calls)].slice(0, 8).join(', ') : '; kubectl в решении не вызывался'));
        }
      },
    });
  }
  /** Одна задача из ответа: форма + два прогона на разных зёрнах. {ok, spec, errors, raw}. */
  function aiCheck(raw, id, level, i) {
    const s = aiSanitize(raw, level);
    if (s.errors.length) return { ok: false, spec: s.spec, errors: s.errors, raw };
    let v = aiValidate(s.spec, id, 7 + (i || 0));
    if (v.ok) v = aiValidate(s.spec, id, 1009 + (i || 0) * 31);
    return { ok: v.ok, spec: s.spec, errors: v.errors, raw };
  }
  /** Задание тренажёра из описания ИИ: задача эмулятора + проверка «решено командой». */
  function aiCompile(spec, meta) {
    const t = K.gen.compile(spec, { id: meta.id, track: 'drill' });
    const path = BY[meta.drill].path;
    t.drill = meta.drill;
    t.path = path;
    t.set = meta.set || null;
    t.checks = t.checks.concat([{ text: 'Решено командой kubectl ' + path, src: 'Решено командой kubectl ' + path, test: (c) => yes(used(c, path), 'команда kubectl ' + path + ' не выполнялась (или завершилась ошибкой)') }]);
    t.hints = ['Нужная команда — <code>kubectl ' + path + '</code>. Справка: <code>kubectl ' + path + ' --help</code>.'].concat(t.hints);
    return t;
  }
  /** Встроенные задания на замену не прошедшим проверку: близкая сложность, разные шаблоны. */
  function aiFill(id, levels, seed, not) {
    const p = picker(seed >>> 0 || 1);
    const all = p.shuffle(pool(id));
    const taken = new Set(not || []);
    const lvl = new Map(all.map((x) => [x, task('kd:' + x.target + ':' + x.k + ':1').level]));
    return levels.map((lv) => {
      const best = all.filter((x) => !taken.has(x.target + ':' + x.k)).sort((a, b) => Math.abs(lvl.get(a) - lv) - Math.abs(lvl.get(b) - lv))[0] || all[0];
      taken.add(best.target + ':' + best.k);
      return 'kd:' + best.target + ':' + best.k + ':' + p.int(1, 99999);
    });
  }
  /** Сеанс тренажёра из набора ИИ: задания набора и замены; время — сумма × 1,25. */
  function aiSession(set, byId) {
    const ids = set.items.map((x) => x.id).concat(set.fill || []);
    const minutes = Math.max(5, Math.ceil((ids.reduce((s, x) => s + ((byId(x) || {}).minutes || 4), 0) * 1.25) / 5) * 5);
    return { track: 'drill', drill: set.drill, ids, minutes, pass: PASS, order: set.id };
  }
  /** Наборы из хранилища — недоверенные данные: форма каждого поля проверяется заново. */
  function aiClean(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const s of raw) {
      if (!s || typeof s !== 'object' || !BY[s.drill] || typeof s.id !== 'string' || !/^ds[a-z0-9]+$/.test(s.id) || !Array.isArray(s.items)) continue;
      const items = [];
      for (const it of s.items) {
        if (!it || typeof it.id !== 'string' || !/^kai-[a-z0-9]+-\d+$/.test(it.id) || !it.spec) continue;
        const z = K.gen.sanitize(it.spec, { level: 2 });
        if (z.errors.length) continue;
        items.push({ id: it.id, spec: z.spec, fixed: !!it.fixed });
      }
      const fill = Array.isArray(s.fill) ? s.fill.filter((x) => typeof x === 'string' && task(x)) : [];
      if (!items.length) continue;
      out.push({ id: s.id, at: Number(s.at) || 0, drill: s.drill, level: [0, 1, 2, 3].includes(s.level) ? s.level : 0, count: Number(s.count) || items.length, note: typeof s.note === 'string' ? s.note.slice(0, 1500) : '', items, fill, dropped: Number(s.dropped) || 0 });
    }
    return out.slice(-AI_MAX_SETS);
  }


  /** Адрес в справочнике kubectl/ (от корня сайта): статья команды, для подкоманды — её раздел #sub-…. */
  const article = (id) => {
    const t = BY[id];
    if (!t) return null;
    const top = t.parent ? (BY[t.parent].parent || t.parent) : id;
    return 'kubectl/' + top + '/index.html' + (t.parent ? '#sub-' + id.slice(top.length + 1) : '');
  };
  /** Подписи целей для интерфейса: «kubectl create deployment». */
  const label = (id) => (BY[id] ? 'kubectl ' + BY[id].path : id);

  K.drills = { TARGETS, BY, TPL, GROUPS, TITLES, pool, task, session, prepare, solve, used, label, article, PASS,
    AI_SIZES, AI_LEVELS, AI_MAX_SETS, AI_PART, aiLevels, refText, aiSystem, aiRequest, aiMessages, aiFixMessages, aiSanitize, aiValidate, aiCheck, aiCompile, aiFill, aiSession, aiClean, isReadOnly };
})(typeof window !== 'undefined' ? window : globalThis);
