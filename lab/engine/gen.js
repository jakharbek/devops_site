/* =====================================================================================
 * DV.k8s.gen — задачи, которые заказывают у ИИ-наставника, и проверка решения с помощью ИИ.
 *
 * Модель не пишет код: она присылает задачу декларативно (JSON по схеме SCHEMA) —
 *   setup     — команды терминала controlplane, которые ломают кластер (выполняются скрытно);
 *   checks    — проверки: команда терминала (одна строка) и условие на её вывод или код выхода;
 *   solution  — команды эталонного решения; hints — подсказки; explain — разбор.
 * Всё выполняется только в эмуляторе. Перед тем как показать задачу, validate() прогоняет её
 * в чистом кластере: после поломки хотя бы одна проверка не проходит, после решения проходят все.
 * Неверные задачи один раз уходят модели на исправление (fixMessages), неисправленные отбрасываются.
 *
 * Проверка решения ИИ (checkMessages, CHECK_SCHEMA): модель получает условие, факты эмулятора
 * (результаты проверок с выводом команд), историю команд и хвост терминала и выносит вердикт.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const RU = (s, v) => (K.RU ? K.RU(s, v) : s); // перевод: lab/engine/i18n.js

  const LIMIT = { count: 5, setup: 30, checks: 8, solution: 30, hints: 5, line: 8000, cmd: 600, story: 3000, title: 120, text: 300, value: 300, explain: 2500 };
  const OPS = ['equals', 'contains', 'not_contains', 'regex', 'exit0', 'exit_nonzero', 'gte', 'lte'];
  const LEVEL = ['', RU('базовая'), RU('средняя'), RU('сложная')];

  /** Направления и темы заказа. Темы CKA и CKS — домены программ CNCF. */
  const TRACKS = {
    cka: {
      label: 'CKA', long: RU('CKA · администрирование'),
      topics: [
        ['arch', RU('Архитектура, установка и настройка кластера (kubeadm, etcd, RBAC, Helm, Kustomize, CRD)')],
        ['workloads', RU('Рабочие нагрузки и планирование (Deployment, DaemonSet, Job, taints, affinity, ресурсы)')],
        ['network', RU('Сервисы и сеть (Service, Ingress, Gateway API, NetworkPolicy, DNS)')],
        ['storage', RU('Хранилище (PV, PVC, StorageClass, тома)')],
        ['trouble', RU('Поиск и устранение неисправностей (узлы, kubelet, control plane, приложения)')],
      ],
    },
    cks: {
      label: 'CKS', long: RU('CKS · безопасность'),
      topics: [
        ['setup', RU('Настройка кластера (NetworkPolicy, Ingress с TLS, флаги API-сервера)')],
        ['hardening', RU('Укрепление кластера (RBAC, ServiceAccount, токены, доступ к API)')],
        ['system', RU('Укрепление системы (kubelet, узлы, лишние сервисы и права)')],
        ['micro', RU('Уязвимости микросервисов (securityContext, Pod Security, секреты, RuntimeClass)')],
        ['supply', RU('Цепочка поставок (образы и теги, реестры, проверка манифестов)')],
        ['runtime', RU('Мониторинг, журналы и безопасность во время работы (неизменяемые контейнеры, аудит)')],
      ],
    },
    devops: {
      label: 'DevOps', long: RU('DevOps · эксплуатация'),
      topics: [
        ['linux', RU('Linux: файлы, текст, права, процессы (grep, sed, awk, find)')],
        ['systemd', RU('systemd и журналы (systemctl, journalctl)')],
        ['net', RU('Сети и DNS (curl, nslookup, порты, сервисы)')],
        ['deploy', RU('Развёртывание и откат приложений (rollout, стратегии, образы)')],
        ['config', RU('Конфигурация приложений (ConfigMap, Secret, переменные окружения)')],
        ['pkg', RU('Helm и Kustomize')],
        ['scale', RU('Ресурсы, пробы и автомасштабирование (requests, limits, probes, HPA)')],
        ['debug', RU('Отладка приложения в Kubernetes (логи, события, exec, describe)')],
      ],
    },
  };

  /* --------------------------------- схема ответа --------------------------------- */
  const str = { type: 'string' };
  const arr = (items) => ({ type: 'array', items });
  const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
  const TASK = obj({
    title: str,
    level: { type: 'integer', enum: [1, 2, 3] },
    minutes: { type: 'integer' },
    topic: str,
    story: str,
    setup: arr(str),
    checks: arr(obj({ text: str, cmd: str, op: { type: 'string', enum: OPS }, value: str })),
    hints: arr(str),
    solution: arr(str),
    explain: str,
  });
  const SCHEMA = obj({ tasks: arr(TASK) });
  const CHECK_SCHEMA = obj({
    verdict: { type: 'string', enum: ['pass', 'fail'] },
    summary: str,
    criteria: arr(obj({ text: str, ok: { type: 'boolean' }, why: str })),
    next: str,
  });

  /* --------------------------------- оформление --------------------------------- */
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  /** Безопасный HTML из текста модели: экранирование, `код`, **жирный**, абзацы и списки «- ». */
  function richHtml(text) {
    const inline = (s) => esc(s).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
    const out = [];
    for (const block of String(text || '').trim().split(/\n\s*\n/)) {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) continue;
      if (lines.every((l) => /^[-*•] /.test(l))) out.push('<ul>' + lines.map((l) => '<li>' + inline(l.slice(2)) + '</li>').join('') + '</ul>');
      else out.push('<p>' + lines.map(inline).join('<br>') + '</p>');
    }
    return out.join('');
  }
  const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
  const stripAnsi = (s) => String(s).replace(/\x1b\[[\d;]*m/g, '');

  /* --------------------------------- терминал --------------------------------- */
  /** Выполнить строку в терминале controlplane; {out, err, interactive}. */
  function run(term, line) {
    const r = term.exec(line);
    let out = '';
    let err = '';
    for (const ch of r.chunks) {
      if (ch.err) err += ch.s;
      else out += ch.s;
    }
    return { out: stripAnsi(out), err: stripAnsi(err), interactive: r.interactive };
  }
  /** Команда проверки на копии кластера (проверка ничего не меняет у ученика): {out, rc}. */
  function probe(c, cmd) {
    const copy = c.clone();
    const term = new K.Term(copy);
    const r = run(term, cmd + '; echo "__RC=$?"');
    const all = r.out + r.err;
    const m = /__RC=(\d+)\s*$/.exec(r.out);
    const rc = m ? Number(m[1]) : r.err ? 1 : 0;
    return { out: all.replace(/\n?__RC=\d+\s*$/, '').replace(/__RC=\d+\n?/, ''), rc };
  }
  /** Условие проверки на вывод: true или «почему нет». */
  function judge(ch, res) {
    const out = res.out.replace(/\s+$/, '');
    const v = String(ch.value || '');
    const said = () => (out.trim() ? RU('вывод: «') + clip(out.trim().replace(/\s+/g, ' '), 160) + '»' : RU('вывод пустой')) + (res.rc ? RU(', код выхода ') + res.rc : '');
    switch (ch.op) {
      case 'equals':
        return out.trim() === v.trim() || RU('ожидалось «') + clip(v, 80) + '», ' + said();
      case 'contains':
        return out.includes(v) || RU('нет «') + clip(v, 80) + '»; ' + said();
      case 'not_contains':
        return !out.includes(v) || RU('в выводе всё ещё есть «') + clip(v, 80) + '»';
      case 'regex': {
        let re;
        try {
          re = new RegExp(v, 'm');
        } catch (e) {
          return RU('неверное регулярное выражение в проверке');
        }
        return re.test(out) || RU('не совпадает с /') + clip(v, 80) + '/; ' + said();
      }
      case 'exit0':
        return res.rc === 0 || RU('команда завершилась с кодом ') + res.rc + (out.trim() ? ': ' + clip(out.trim().replace(/\s+/g, ' '), 140) : '');
      case 'exit_nonzero':
        return res.rc !== 0 || RU('команда выполнилась успешно, а должна завершаться ошибкой');
      case 'gte':
      case 'lte': {
        const n = parseFloat(out.trim());
        const want = parseFloat(v);
        if (!isFinite(n)) return RU('в выводе нет числа; ') + said();
        return (ch.op === 'gte' ? n >= want : n <= want) || RU('получилось ') + n + RU(', нужно ') + (ch.op === 'gte' ? '≥ ' : '≤ ') + want;
      }
      default:
        return RU('неизвестное условие ') + ch.op;
    }
  }

  /* --------------------------------- задача из ответа --------------------------------- */
  const isStr = (x) => typeof x === 'string';
  /** Привести ответ модели к задаче; {spec, errors}. Ошибки формы — тоже повод вернуть задачу на исправление. */
  function sanitize(raw, order) {
    const errors = [];
    const r = raw && typeof raw === 'object' ? raw : {};
    const list = (x, n, name, maxLen) => {
      if (!Array.isArray(x)) {
        errors.push(name + RU(': нужен массив строк'));
        return [];
      }
      if (x.length > n) errors.push(name + RU(': не больше ') + n + RU(' элементов'));
      return x.slice(0, n).filter(isStr).map((s) => s.replace(/\r/g, '')).filter((s) => {
        if (s.length > maxLen) errors.push(name + RU(': строка длиннее ') + maxLen + RU(' символов'));
        return s.trim() && s.length <= maxLen;
      });
    };
    const spec = {
      title: clip(isStr(r.title) ? r.title.trim() : '', LIMIT.title),
      level: [1, 2, 3].includes(r.level) ? r.level : (order && order.level) || 2,
      minutes: Math.max(2, Math.min(40, Math.round(Number(r.minutes) || 8))),
      topic: clip(isStr(r.topic) ? r.topic.trim() : '', LIMIT.text),
      story: clip(isStr(r.story) ? r.story.trim() : '', LIMIT.story),
      setup: list(r.setup, LIMIT.setup, 'setup', LIMIT.line),
      checks: [],
      hints: list(r.hints, LIMIT.hints, 'hints', LIMIT.text * 2).map((s) => clip(s, LIMIT.text * 2)),
      solution: list(r.solution, LIMIT.solution, 'solution', LIMIT.line),
      explain: clip(isStr(r.explain) ? r.explain.trim() : '', LIMIT.explain),
    };
    if (!spec.title) errors.push(RU('title пустой'));
    if (!spec.story) errors.push(RU('story пустой'));
    if (!spec.solution.length) errors.push(RU('solution пустой'));
    if (!Array.isArray(r.checks) || !r.checks.length) errors.push(RU('checks: нужна хотя бы одна проверка'));
    else {
      if (r.checks.length > LIMIT.checks) errors.push(RU('checks: не больше ') + LIMIT.checks);
      r.checks.slice(0, LIMIT.checks).forEach((ch, i) => {
        const n = 'checks[' + i + ']';
        if (!ch || typeof ch !== 'object') return errors.push(n + RU(': не объект'));
        const cmd = isStr(ch.cmd) ? ch.cmd.trim() : '';
        if (!cmd) errors.push(n + RU(': пустая cmd'));
        else if (cmd.includes('\n')) errors.push(n + RU(': cmd должна быть одной строкой'));
        else if (cmd.length > LIMIT.cmd) errors.push(n + RU(': cmd длиннее ') + LIMIT.cmd + RU(' символов'));
        if (!OPS.includes(ch.op)) errors.push(n + RU(': op должен быть одним из ') + OPS.join(', '));
        if (ch.op === 'regex') {
          try {
            new RegExp(String(ch.value || ''), 'm');
          } catch (e) {
            errors.push(n + RU(': value не является регулярным выражением JavaScript'));
          }
        }
        if (['gte', 'lte'].includes(ch.op) && !isFinite(parseFloat(ch.value))) errors.push(n + RU(': для ') + ch.op + RU(' value — число'));
        if (['equals', 'contains', 'not_contains', 'regex'].includes(ch.op) && !String(ch.value || '').length) errors.push(n + RU(': пустое value'));
        spec.checks.push({ text: clip(isStr(ch.text) && ch.text.trim() ? ch.text.trim() : cmd, LIMIT.text), cmd: cmd.slice(0, LIMIT.cmd), op: ch.op, value: clip(isStr(ch.value) ? ch.value : '', LIMIT.value) });
      });
    }
    return { spec, errors };
  }

  /** Задача эмулятора из описания (тот же вид, что у встроенных задач в tasks.js). */
  function compile(spec, meta) {
    meta = meta || {};
    return {
      id: meta.id,
      track: meta.track || 'devops',
      chapter: null,
      ai: true,
      topic: spec.topic,
      level: spec.level,
      minutes: spec.minutes,
      title: spec.title,
      story: richHtml(spec.story),
      setup(c) {
        const term = new K.Term(c);
        for (const line of spec.setup) {
          run(term, line);
          c.tick(2);
        }
      },
      // last — вывод команды при последней проверке (его видит ИИ-экзаменатор)
      checks: spec.checks.map((ch) => ({
        text: ch.text,
        cmd: ch.cmd,
        last: null,
        test(c) {
          const res = probe(c, ch.cmd);
          this.last = res;
          return judge(ch, res);
        },
      })),
      hints: spec.hints.map(richHtml),
      solution: spec.solution.slice(),
      explain: spec.explain ? richHtml(spec.explain) : '',
      spec,
    };
  }

  /** Признаки, что команда эмулятору не по силам. */
  // сообщения эмулятора на трёх языках (переводы lab/i18n/*.js держат эти слова)
  const UNSUPPORTED = /command not found|эмулятор:|не поддерживается|not supported in this emulator|unknown command|emulator:|not supported in the emulator|emulyator:|qo‘llab-quvvatlanmaydi/;
  /** Ошибка в выводе команды поломки (systemctl пишет «Removed …» в stderr — это не ошибка). */
  const SETUP_ERR = /error|Error|ERROR|not found|No such file|invalid|Invalid|denied|forbidden|cannot|can't|failed|Failed|refused|syntax/;

  /**
   * Прогнать задачу в чистом кластере: {ok, errors, log}.
   * Ошибки пишутся так, чтобы модель могла по ним исправить задачу.
   */
  function validate(spec, seed, opts) {
    opts = opts || {};
    const errors = [];
    const log = [];
    const task = compile(spec, { id: 'check' });
    const c = K.Cluster.fresh(seed || 7);
    const term = new K.Term(c);
    spec.setup.forEach((line, i) => {
      const r = run(term, line);
      log.push('setup$ ' + clip(line, 300) + '\n' + clip(r.out + r.err, 600));
      if (r.interactive) errors.push('setup[' + i + RU('] открывает интерактивный режим или редактор — нужны неинтерактивные команды'));
      else if (SETUP_ERR.test(r.err) || UNSUPPORTED.test(r.err + r.out)) errors.push('setup[' + i + '] («' + clip(line.split('\n')[0], 80) + RU('») выдал ошибку: ') + clip(r.err.trim(), 300));
      c.tick(2);
    });
    c.tick(20);
    if (opts.afterSetup) opts.afterSetup(c);
    const before = K.tasks.runChecks(c, task);
    if (before.every((r) => r.ok)) errors.push(RU('после setup все проверки уже проходят — поломки нет, задача решена сама; поломайте то, что проверяется'));
    spec.solution.forEach((line, i) => {
      const r = run(term, line);
      log.push('solution$ ' + clip(line, 300) + '\n' + clip(r.out + r.err, 600));
      if (r.interactive) errors.push('solution[' + i + RU('] открывает редактор или интерактивную оболочку — используйте kubectl patch/set/apply, sed -i или heredoc'));
      else if (UNSUPPORTED.test(r.err + r.out)) errors.push('solution[' + i + '] («' + clip(line.split('\n')[0], 80) + '»): ' + clip((r.err || r.out).trim(), 300));
      c.tick(5);
    });
    c.tick(60);
    if (opts.afterSolution) opts.afterSolution(c, errors);
    const after = K.tasks.runChecks(c, task);
    after.forEach((r, i) => {
      if (!r.ok) errors.push(RU('после решения не проходит проверка ') + (i + 1) + ' «' + clip(r.text, 80) + '» (' + spec.checks[i].cmd + ', ' + spec.checks[i].op + (spec.checks[i].value ? ' «' + clip(spec.checks[i].value, 60) + '»' : '') + '): ' + r.why);
    });
    return { ok: !errors.length, errors, log, before, after };
  }

  /* --------------------------------- запрос к модели --------------------------------- */
  const SYSTEM_IMAGES = /registry\.k8s\.io|calico|rancher|nginx-gateway-fabric|ingress-nginx/;
  function imagesText() {
    return Object.keys(K.IMAGES)
      .filter((k) => !SYSTEM_IMAGES.test(k) && k !== 'calico/node')
      .map((k) => k + ':' + K.IMAGES[k].tags.filter((t) => t !== 'latest').slice(0, 4).join('|'))
      .join(', ');
  }

  /** Пример задачи в формате ответа (сверен тестом: валиден в эмуляторе). */
  const EXAMPLE = {
    title: RU('Сервис не видит поды'),
    level: 1,
    minutes: 5,
    topic: RU('Сервисы и сеть'),
    story: RU('В namespace `shop` работает Deployment `api` (2 реплики) и Service `api`, но запросы к сервису не доходят до подов.\n\nНайдите причину и исправьте **Service**, не трогая Deployment, чтобы `http://api.shop` отвечал.'),
    setup: [
      'kubectl create namespace shop',
      'kubectl -n shop create deployment api --image=nginx:1.27 --replicas=2',
      "cat <<'EOF' | kubectl apply -f -\napiVersion: v1\nkind: Service\nmetadata:\n  name: api\n  namespace: shop\nspec:\n  selector:\n    app: apl\n  ports:\n  - port: 80\n    targetPort: 80\nEOF",
    ],
    checks: [
      { text: RU('У Service api есть конечные точки'), cmd: "kubectl -n shop get endpoints api -o jsonpath='{.subsets[0].addresses[*].ip}'", op: 'regex', value: '^\\d+\\.\\d+\\.\\d+\\.\\d+ \\d+\\.\\d+\\.\\d+\\.\\d+$' },
      { text: RU('http://api.shop отвечает страницей nginx'), cmd: 'kubectl run chk --rm -i --restart=Never --image=busybox:1.36 -- wget -qO- -T 2 http://api.shop', op: 'contains', value: 'Welcome to nginx' },
      { text: RU('Deployment api не изменён: 2 реплики'), cmd: "kubectl -n shop get deploy api -o jsonpath='{.spec.replicas}'", op: 'equals', value: '2' },
    ],
    hints: [RU('Сравните `kubectl -n shop get svc api -o wide` (SELECTOR) с метками подов: `kubectl -n shop get po --show-labels`.'), RU('Исправьте селектор: `kubectl -n shop patch svc api -p ...`.')],
    solution: ['kubectl -n shop get endpoints api', 'kubectl -n shop get po --show-labels', 'kubectl -n shop patch svc api -p \'{"spec":{"selector":{"app":"api"}}}\'', 'kubectl -n shop get endpoints api'],
    explain: RU('Service находит поды по `selector`. Опечатка `apl` вместо `api` — и список Endpoints пуст, хотя поды работают. Первое, что смотрят при «сервис не отвечает», — `kubectl get endpoints`.'),
  };

  /** Что умеет эмулятор — общая часть промптов (задачи, следующий шаг). */
  function emulatorText() {
    return [
      RU('ЭМУЛЯТОР. Kubernetes ') + K.K8S_VERSION + RU(', кластер kubeadm: controlplane (172.30.1.2; control plane — статические поды из /etc/kubernetes/manifests, etcd с сертификатами в /etc/kubernetes/pki/etcd), node01, node02. Ubuntu 24.04, containerd, kubelet под systemd (/var/lib/kubelet/config.yaml). Есть CoreDNS, Calico (NetworkPolicy работает), ingress-nginx (IngressClass nginx, NodePort 30080), metrics-server (kubectl top), local-path (StorageClass по умолчанию), Gateway API v1.4 с NGINX Gateway Fabric (GatewayClass nginx). Интернета нет; Helm 4 видит только учебный репозиторий https://charts.lab.local (чарты nginx и redis).'),
      RU('Ресурсы: ') + K.RES.map((r) => r.kind).join(', ') + RU('; свои — через CRD.'),
      RU('Образы (только эти, с тегом, не latest; опечатка в имени или теге даёт ErrImagePull — годится как поломка): ') + imagesText() + '.',
      RU('Команды controlplane: kubectl (get, describe, create, apply, delete, edit, run, expose, scale, set, rollout, logs, exec, label, annotate, taint, cordon, uncordon, drain, auth can-i, top, patch, replace, explain, wait, events, kustomize, diff, config), helm, ssh node01|node02 <команда>, systemctl, journalctl, crictl, etcdctl, kubeadm, ') + RU('cat, ls, mkdir, rm, cp, mv, touch, echo, printf, grep, head, tail, wc, sort, uniq, cut, tr, sed, awk, base64, curl, wget, nslookup, dig, ping, nc, find, diff, chmod, chown, stat, tee, jq, yq, openssl, ps, ss, ip; конвейеры, перенаправления, heredoc, &&, ;. Нет: apt, useradd, docker, cron, установки пакетов.'),
    ];
  }
  function systemPrompt() {
    return [
      RU('Ты составляешь практические задачи «почините / настройте» для эмулятора Kubernetes на сайте «DevOps по косточкам». Задачи решают в терминале, проверяет их программа, поэтому всё должно работать именно в эмуляторе. Пиши по-русски, термины при первом упоминании — с английским оригиналом.'),
      '',
      ...emulatorText(),
      '',
      RU('ФОРМАТ. Ответ — JSON по схеме. Поля задачи:'),
      RU('- title — короткое название; level 1–3; minutes — честная оценка времени; topic — тема из заказа.'),
      RU('- story — условие для ученика, как на экзамене: что сломано или что нужно сделать, точные имена (namespace, ресурсы, файлы), без подсказки, как решать. Абзацы через пустую строку, имена в `обратных кавычках`, **важное** выделяй.'),
      RU('- setup — команды терминала controlplane, которые готовят и ломают кластер (ученик их не видит). Только неинтерактивные команды: kubectl create/apply (YAML — heredoc cat <<\'EOF\' | kubectl apply -f -), kubectl patch/set/scale, ssh node01 "…", sed -i, systemctl. Команды не должны выдавать ошибок.'),
      RU('- checks — 2–6 проверок результата, а не способа. Каждая: text (что проверяется, для ученика), cmd — ОДНА строка терминала, op и value. op: equals (вывод без пробелов по краям равен value), contains, not_contains, regex (регулярное выражение JavaScript, флаг m), exit0, exit_nonzero, gte, lte (вывод — число). Лучше всего: kubectl … -o jsonpath=\'{…}\' с equals; доступ по сети — kubectl run chk --rm -i --restart=Never --image=busybox:1.36 -- wget -qO- -T 2 http://<сервис>.<ns> с contains; права — kubectl auth can-i … --as=… с equals yes/no; файлы узла — ssh node01 cat … или grep -c. Хотя бы одна проверка должна не проходить после setup, все — проходить после solution. Не проверяй то, что ученик может законно сделать иначе (имена подов со случайным суффиксом, точный текст вывода describe).'),
      RU('- hints — 2–4 подсказки по нарастающей; solution — команды эталонного решения по порядку, только неинтерактивные (вместо kubectl edit/vim — patch, set, sed -i, heredoc), включая 1–2 команды диагностики; explain — разбор: в чём была причина и чему учит задача.'),
      RU('Задачи в одном заказе — разные по сути и по namespace (у каждой свой кластер, но не повторяй одну идею). Сложность: 1 — одна причина и прямой путь; 2 — диагностика и 2–3 шага; 3 — несколько связанных поломок или уровень узла/control plane.'),
      '',
      RU('ПРИМЕР задачи (формат, не повторяй её):'),
      JSON.stringify(EXAMPLE),
    ].join('\n');
  }

  /** Текст заказа — его видит и может переписать ученик. order: {track, topics[], level, count, note}. */
  function requestText(order, recent) {
    const tr = TRACKS[order.track] || TRACKS.cka;
    const topics = (order.topics || []).map((id) => (tr.topics.find((t) => t[0] === id) || [])[1]).filter(Boolean);
    const lines = [
      RU('Составь ') + order.count + ' ' + plural(order.count, RU('задачу'), RU('задачи'), RU('задач')) + RU(' для подготовки: ') + tr.long + '.',
      RU('Темы: ') + (topics.length ? topics.join('; ') : RU('любые темы этого направления, по возможности разные')) + '.',
      RU('Сложность: ') + order.level + ' (' + LEVEL[order.level] + ').',
    ];
    if (order.track === 'cka' || order.track === 'cks') lines.push(RU('Формулировки и проверки — как на экзамене ') + tr.label + RU(': чёткие требования, точные имена, частичный зачёт по критериям.'));
    if (recent && recent.length) lines.push(RU('Не повторяй уже заказанные задачи: ') + recent.slice(-15).map((t) => '«' + t + '»').join(', ') + '.');
    if (order.note && order.note.trim()) lines.push('', RU('Пожелания ученика: ') + order.note.trim());
    return lines.join('\n');
  }
  /** Склонение по числу — по правилам языка страницы (K.i18n.plural). */
  function plural(n, one, few, many) {
    return K.i18n.plural(n, one, few, many);
  }
  function messages(request) {
    return [
      { role: 'system', content: systemPrompt() },
      { role: 'user', content: clip(request, 4000) },
    ];
  }
  /** Вернуть одну задачу на исправление: прежний JSON и что не так. */
  function fixMessages(request, raw, errors) {
    return [
      { role: 'system', content: systemPrompt() },
      { role: 'user', content: clip(request, 2500) + RU('\n\nТы прислал задачу, но эмулятор её не принял:\n') + clip(JSON.stringify(raw), 7000) + RU('\n\nЧто не так (результат прогона в эмуляторе):\n- ') + errors.slice(0, 12).map((e) => clip(e, 400)).join('\n- ') + RU('\n\nИсправь задачу (поломку, проверки или решение) и пришли её одну в поле tasks.') },
    ];
  }
  /** Разобрать ответ модели: массив сырых задач. */
  function parse(text) {
    const s = String(text || '').trim().replace(/^```(?:json)?\s*/, '').replace(/```\s*$/, '');
    const j = JSON.parse(s);
    const list = Array.isArray(j) ? j : j && Array.isArray(j.tasks) ? j.tasks : null;
    if (!list) throw new SyntaxError(RU('нет поля tasks'));
    return list;
  }

  /* --------------------------------- проверка решения ИИ --------------------------------- */
  /**
   * Сообщения для проверки решения: task — задача (встроенная или заказанная), facts — результаты
   * проверок эмулятора [{text, ok, why, cmd?, out?}], hist — команды ученика, screen — хвост терминала.
   */
  function checkMessages(task, facts, hist, screen, plain) {
    const text = plain || ((h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    const sys = [
      RU('Ты — экзаменатор эмулятора Kubernetes на сайте «DevOps по косточкам». Ученик решил (или пытался решить) практическую задачу в терминале. Оцени результат по критериям задачи, как на экзамене CNCF: засчитывается результат в кластере, а не способ.'),
      RU('Тебе даны факты эмулятора — результаты автоматических проверок с выводом команд, снятые прямо сейчас. Это истинное состояние кластера: не противоречь им. Критерий засчитывай, только если факты его подтверждают. Если проверка эмулятора не прошла, но по истории команд видно, что ученик сделал верно другим законным способом, а проверка слишком узкая, — можешь засчитать и объясни почему.'),
      RU('verdict = pass, только если выполнены все критерии. criteria — по одному на каждый критерий задачи, в том же порядке, why — коротко и по делу (что видно в фактах). summary — 1–3 предложения: что получилось, что нет. next — что сделать дальше (если всё решено — что стоит запомнить или попробовать), не выдавай готовое решение целиком. Пиши по-русски, команды — в `обратных кавычках`.'),
    ].join('\n');
    const lines = [RU('Задача ученика: «') + task.title + RU('» (сложность: ') + LEVEL[task.level] + ').', RU('Условие задачи: ') + clip(text(task.story), 2500), '', RU('Критерии и факты эмулятора:')];
    facts.forEach((f, i) => {
      lines.push((i + 1) + '. ' + f.text + ' — ' + (f.ok ? RU('проверка эмулятора ПРОШЛА') : RU('проверка эмулятора НЕ ПРОШЛА: ') + clip(f.why || '', 300)));
      if (f.cmd) lines.push(RU('   команда проверки: ') + clip(f.cmd, 300) + (f.out !== undefined ? RU('\n   вывод: ') + clip(String(f.out).trim() || RU('(пусто)'), 500) : ''));
    });
    lines.push('', RU('Эталонное решение (для тебя, ученику целиком не выдавай): ') + clip(task.solution.join(' ; '), 2500));
    const h = (hist || []).slice(-80).join('\n');
    lines.push('', RU('Команды ученика (последние):'), '```', clip(h, 4000) || RU('(нет)'), '```');
    if (screen && screen.trim()) lines.push(RU('Хвост терминала:'), '```', screen.length > 3000 ? '…' + screen.slice(-3000) : screen, '```');
    return [
      { role: 'system', content: sys },
      { role: 'user', content: clip(lines.join('\n'), 15000) },
    ];
  }
  function parseCheck(text, n) {
    const s = String(text || '').trim().replace(/^```(?:json)?\s*/, '').replace(/```\s*$/, '');
    const j = JSON.parse(s);
    if (!j || !['pass', 'fail'].includes(j.verdict)) throw new SyntaxError(RU('нет вердикта'));
    const crit = Array.isArray(j.criteria) ? j.criteria : [];
    return {
      verdict: j.verdict,
      summary: clip(isStr(j.summary) ? j.summary : '', 1500),
      next: clip(isStr(j.next) ? j.next : '', 1500),
      criteria: Array.from({ length: n }, (_, i) => {
        const x = crit[i] || {};
        return { ok: x.ok === true, why: clip(isStr(x.why) ? x.why : '', 500) };
      }),
    };
  }

  /* --------------------------------- без ИИ: встроенный набор --------------------------------- */
  /** Подобрать встроенные задачи под заказ: сначала нерешённые нужной сложности, затем соседней. */
  function bank(order, done) {
    const track = order.track === 'devops' ? 'practice' : order.track;
    const pool = K.tasks.list.filter((t) => t.track === track);
    const score = (t) => (done && done[t.id] ? 10 : 0) + Math.abs(t.level - order.level) * 3;
    return pool.slice().sort((a, b) => score(a) - score(b) || K.tasks.list.indexOf(a) - K.tasks.list.indexOf(b)).slice(0, order.count).map((t) => t.id);
  }

  /* ------------------------------ пробный экзамен от ИИ ------------------------------ */
  /** Веса доменов в программах CNCF (как в tools/cert/*.mjs; сумма — 100). */
  const WEIGHTS = {
    cka: { arch: 25, workloads: 15, network: 20, storage: 10, trouble: 30 },
    cks: { setup: 15, hardening: 15, system: 10, micro: 20, supply: 20, runtime: 20 },
  };
  /** Размеры экзамена: полный — как у встроенного (CKA 8, CKS 6), короткий — 4 вопроса. */
  const EXAM_SIZES = { cka: { full: 8, short: 4 }, cks: { full: 6, short: 4 } };
  const EXAM_MIX = { exam: RU('Как на экзамене'), hard: RU('Сложнее экзамена') };
  /**
   * План экзамена: [{domain, level}] — домены по весам CNCF (метод наибольших остатков),
   * сложность по смеси: exam — ~¼ базовых, ~¼ сложных (хотя бы одна), остальные средние;
   * hard — половина сложных, без базовых. Порядок — как у доменов в программе.
   */
  function examPlan(track, size, mix, seed) {
    const w = WEIGHTS[track];
    if (!w) throw new Error(RU('нет экзамена ') + track);
    const ids = TRACKS[track].topics.map((t) => t[0]);
    const exact = ids.map((id) => (w[id] * size) / 100);
    const cnt = exact.map(Math.floor);
    let left = size - cnt.reduce((a, b) => a + b, 0);
    const order = ids.map((_, i) => i).sort((a, b) => exact[b] - cnt[b] - (exact[a] - cnt[a]) || w[ids[b]] - w[ids[a]]);
    for (const i of order) if (left > 0) { cnt[i]++; left--; }
    const slots = [];
    ids.forEach((id, i) => { for (let k = 0; k < cnt[i]; k++) slots.push({ domain: id, level: 2 }); });
    const n3 = mix === 'hard' ? Math.max(1, Math.round(size / 2)) : Math.max(1, Math.round(size / 4));
    const n1 = mix === 'hard' ? 0 : Math.round(size / 4);
    // сложные — сначала в самых весомых доменах, базовые — в самых лёгких; при равенстве решает seed
    const rnd = K.util && K.util.rng ? K.util.rng((seed >>> 0) || 1) : Math.random;
    const key = slots.map((s, i) => ({ i, w: w[s.domain] + rnd() }));
    const byW = key.slice().sort((a, b) => b.w - a.w);
    byW.slice(0, n3).forEach((x) => (slots[x.i].level = 3));
    if (n1) byW.slice(-n1).forEach((x) => { if (slots[x.i].level === 2) slots[x.i].level = 1; });
    return slots;
  }
  /** Запрос на часть экзамена: задачи по слотам плана, в этом порядке. */
  function examRequestText(track, slots, note, recent) {
    const tr = TRACKS[track] || TRACKS.cka;
    const name = (id) => (tr.topics.find((t) => t[0] === id) || [])[1] || id;
    const lines = [
      RU('Составь ') + slots.length + ' ' + plural(slots.length, RU('задачу'), RU('задачи'), RU('задач')) + RU(' для пробного экзамена ') + tr.label + ' (' + tr.long + ').',
      RU('Каждая задача — отдельный вопрос экзамена со своим кластером. Пришли их в поле tasks строго в этом порядке:'),
    ];
    slots.forEach((s, i) => lines.push((i + 1) + RU('. Домен: ') + name(s.domain) + RU('. Сложность: ') + s.level + ' (' + LEVEL[s.level] + ').'));
    lines.push(
      RU('Формулировки — как на экзамене ') + tr.label + RU(': чёткие требования, точные имена объектов и namespace, без подсказок в условии; частичный зачёт по критериям (каждый критерий — отдельная проверка).'),
      RU('Задачи не должны повторять друг друга по сюжету и объектам.'));
    if (recent && recent.length) lines.push(RU('Не повторяй уже заказанные задачи: ') + recent.slice(-15).map((t) => '«' + clip(t, 70) + '»').join(', ') + '.');
    if (note && note.trim()) lines.push('', RU('Пожелания ученика: ') + clip(note.trim(), 1500));
    return lines.join('\n');
  }

  /* ------------------------------ «Следующий шаг» ------------------------------ */
  /** Один следующий шаг к решению: объяснение и команды (выполняет ученик, кнопкой или сам). */
  const STEP_SCHEMA = obj({
    done: { type: 'boolean' },
    title: str,
    why: str,
    commands: arr(str),
    what: str,
    expect: str,
    caution: str,
    after: str,
  });
  /** Шаг в открытом редакторе vim или BusyBox vi: вместо команд — клавиши в нотации vim (<Esc>, <CR>, <C-v>). */
  const KEYS_SCHEMA = obj({
    done: { type: 'boolean' },
    title: str,
    why: str,
    keys: str,
    what: str,
    expect: str,
    caution: str,
    after: str,
  });
  const STEP_LIMIT = { commands: 4, cmd: 3000, text: 2500, title: 120, keys: 600 };
  /**
   * Запрос шага: ctx — контекст эмулятора (DV.app.context().text: задача, команды, вывод, кластер, редактор),
   * solution — эталон, если есть (на экзамене тоже: ученик сам попросил помощь), prev — шаги, уже предложенные в этой задаче.
   */
  function stepMessages(o) {
    if (o.editor) return keysMessages(o);
    const sys = [
      RU('Ты — наставник эмулятора Kubernetes на сайте «DevOps по косточкам». Ученик нажал «Следующий шаг»: определи ОДИН следующий шаг к решению текущей задачи, исходя из того, что уже сделано, — по командам ученика, выводу терминала и состоянию кластера. Шаг — одно логическое действие (диагностика или исправление), 1–4 команды. Не повторяй уже сделанное; если прошлая команда дала ошибку — объясни её и исправь.'),
      '',
      ...emulatorText(),
      '',
      RU('ПРАВИЛА КОМАНД. Команды выполняются в терминале ученика как есть, поэтому только неинтерактивные: никаких vim, nano, kubectl edit, less, top без -b, интерактивного exec. Вместо редактора — kubectl patch/set/scale/label, sed -i, heredoc (cat <<\'EOF\' | kubectl apply -f - … EOF) или kubectl create … --dry-run=client -o yaml > файл. Многострочный heredoc — одна строка массива commands. Имена — точно из условия и вывода. Учитывай, где сейчас терминал (controlplane или узел после ssh) и namespace.'),
      o.vimTask
        ? RU('ЭТО ЗАДАНИЕ ТРЕНАЖЁРА VIM И VI: файл нужно исправить именно в редакторе — правка через sed, echo, tee, heredoc или nano не засчитывается (эмулятор ведёт журнал записей из vim и vi). Поэтому шаг — команда, которая открывает нужный файл в редакторе: vim файл на узле или kubectl exec -it под -n namespace -- vi файл для контейнера, как сказано в условии. Это единственное исключение из правила про интерактивные команды. В why и what объясни, что делать в редакторе дальше, а after — «нажмите «Следующий шаг» в окне редактора, чтобы получить клавиши».')
        : RU('Если в контексте открыт редактор — шаг касается его содержимого: дай команду, которая делает то же без редактора (sed -i, heredoc), и скажи, что редактор можно закрыть.'),
      RU('Если задача уже решена — done = true, commands — 1–2 команды проверки, after — «нажмите «Проверить»».'),
      '',
      RU('ФОРМАТ (JSON по схеме): title — суть шага в 3–8 словах; why — почему именно этот шаг сейчас: что мы уже знаем, что ищем или исправляем (2–5 предложений, учи, а не только командуй); commands — команды; what — что делает каждая команда и её важные флаги (список «- »); expect — что увидит ученик при успехе и как понять, что что-то не так; caution — риск или ловушка, если есть, иначе пустая строка; after — что будет следующим шагом в общих чертах. Пиши по-русски, команды и имена в тексте — в `обратных кавычках`, **важное** выделяй.'),
    ].join('\n');
    const lines = [clip(o.ctx || '', 9000)];
    if (o.solution && o.solution.length) lines.push('', RU('Эталонное решение задачи (ориентир; ученик может идти своим путём — подстраивайся под фактическое состояние): ') + clip(o.solution.join(' ; '), 2500));
    if (o.exam) lines.push('', RU('Идёт пробный экзамен: ученик сам попросил помощь, шаг будет отмечен в итоге. Давай шаг полностью.'));
    if (o.prev && o.prev.length) lines.push('', RU('Шаги, которые ты уже предлагал в этой задаче (по порядку; выполнил ли их ученик — смотри по командам):'), o.prev.slice(-6).map((p, i) => (i + 1) + '. ' + clip(p.title, 120) + ': ' + clip(p.commands.join(' ; '), 400)).join('\n'));
    if (o.fix) lines.push('', RU('Твой прошлый ответ на этот запрос не подошёл. Пробный запуск на копии кластера:'), clip(o.fix, 2500), RU('Дай исправленный шаг.'));
    return [
      { role: 'system', content: sys },
      { role: 'user', content: clip(lines.join('\n'), 15000) },
    ];
  }
  /**
   * Запрос шага, когда открыт vim или BusyBox vi: ОДНО действие клавишами в редакторе.
   * o.editor = {kind: 'vim' | 'busybox', version, mode}; o.target — каким файл должен стать (тренажёр vim и vi), если известно.
   */
  function keysMessages(o) {
    const busy = o.editor.kind === 'busybox';
    const sys = [
      RU('Ты — наставник эмулятора Kubernetes на сайте «DevOps по косточкам». Ученик сейчас в редакторе ') + (busy ? 'BusyBox vi ' + (o.editor.version || '') : 'Vim 9.1') + RU(' и нажал «Следующий шаг»: предложи ОДНО следующее действие в редакторе — короткую последовательность клавиш (одно движение, одна правка или одна команда Ex), исходя из буфера, позиции курсора и режима. Не повторяй уже сделанное; если прошлое действие ошиблось — объясни и исправь.'),
      '',
      RU('КЛАВИШИ — в нотации vim: обычные символы как есть, специальные — <Esc>, <CR>, <Tab>, <BS>, <C-v>, <C-r>, <C-a>, <lt> для символа <. Клавиши нажимаются в редактор ученика как есть, начиная с текущего режима (он указан в контексте): если ученик не в обычном режиме, начни с <Esc>. Команда Ex заканчивается <CR>. Пиши минимальную, но понятную последовательность, как опытный пользователь на экзамене CKA.'),
      busy
        ? RU('Это BusyBox vi 1.36/1.37, а не vim: нет визуального режима, текстовых объектов (ciw, ci"), Ctrl+V, :g, :norm, :sort, :retab, :set list и регулярных выражений — поиск / и :s ищут буквальный текст, разделитель :s — любой символ после s. Есть: движения, d c y p, x r R J ~ . u, счётчики, f t, %, метки, регистры "a, :s, :w :q :x :wq, :set ai ic ts sw, :r файл, :!команда.')
        : RU('Это Vim 9.1 с defaults.vim: есть всё — текстовые объекты, визуальные режимы и блоки, макросы, :s с регулярными выражениями vim, :g, :norm, :sort, :retab, :set. В YAML включены et sw=2 sts=2.'),
      RU('Если файл уже в нужном виде — шаг сохраняет его (:w или :wq) или done = true, если уже сохранено; after — «нажмите «Проверить»». Не выходи без сохранения (:q!), если это не нужно для задания.'),
      '',
      RU('ФОРМАТ (JSON по схеме): title — суть действия в 3–8 словах; why — почему именно это действие сейчас (2–4 предложения, учи, а не только командуй); keys — клавиши; what — что делает каждая часть последовательности (список «- »: клавиша — смысл); expect — что изменится в буфере и где окажется курсор; caution — ловушка, если есть, иначе пустая строка; after — что будет дальше в общих чертах. Пиши по-русски, клавиши и имена в тексте — в `обратных кавычках`, **важное** выделяй.'),
    ].join('\n');
    const lines = [clip(o.ctx || '', 9000)];
    if (o.target != null) lines.push('', RU('Каким файл должен стать по заданию (полностью):'), '```', clip(o.target, 3000), '```');
    if (o.solution && o.solution.length) lines.push('', RU('Эталонное решение (ориентир; ученик может идти своим путём — подстраивайся под буфер): ') + clip(o.solution.join(' ; '), 2500));
    if (o.exam) lines.push('', RU('Идёт пробный экзамен: ученик сам попросил помощь, шаг будет отмечен в итоге. Давай шаг полностью.'));
    if (o.prev && o.prev.length) lines.push('', RU('Шаги, которые ты уже предлагал в этой задаче (по порядку):'), o.prev.slice(-6).map((p, i) => (i + 1) + '. ' + clip(p.title, 120) + ': ' + clip(p.keys || p.commands.join(' ; '), 400)).join('\n'));
    if (o.fix) lines.push('', RU('Твой прошлый ответ на этот запрос не подошёл. Эмулятор нажал клавиши на копии редактора:'), clip(o.fix, 2500), RU('Дай исправленный шаг.'));
    return [
      { role: 'system', content: sys },
      { role: 'user', content: clip(lines.join('\n'), 15000) },
    ];
  }
  function parseStep(text, keysMode) {
    const s = String(text || '').trim().replace(/^```(?:json)?\s*/, '').replace(/```\s*$/, '');
    const j = JSON.parse(s);
    if (!j || typeof j !== 'object') throw new SyntaxError(RU('ответ не объект'));
    const t = (v, n) => clip(isStr(v) ? v.trim() : '', n);
    const commands = (Array.isArray(j.commands) ? j.commands : [])
      .filter(isStr)
      .map((c) => c.replace(/^\s*\$\s+/, '').replace(/\s+$/, ''))
      .filter(Boolean)
      .slice(0, STEP_LIMIT.commands)
      .map((c) => clip(c, STEP_LIMIT.cmd));
    const step = { done: j.done === true, title: t(j.title, STEP_LIMIT.title) || RU('Следующий шаг'), why: t(j.why, STEP_LIMIT.text), commands: keysMode ? [] : commands, what: t(j.what, STEP_LIMIT.text), expect: t(j.expect, STEP_LIMIT.text), caution: t(j.caution, 800), after: t(j.after, 800) };
    if (keysMode) {
      // клавиши — одной строкой; перевод строки в ответе модели — это <CR>, а не ввод текста
      step.keys = clip(isStr(j.keys) ? j.keys.replace(/\r?\n$/, '').replace(/\r?\n/g, '<CR>') : '', STEP_LIMIT.keys);
      if (!step.keys && !step.done) throw new SyntaxError(RU('нет клавиш шага'));
      return step;
    }
    if (!step.commands.length && !step.done) throw new SyntaxError(RU('нет команд шага'));
    return step;
  }
  /**
   * Пробный запуск шага на копии кластера и оболочки ученика: ничего не меняет у ученика.
   * {ok, runs: [{cmd, out, err, interactive}], problems: [текст]} — ok = false, если команда открывает
   * редактор или эмулятор её не знает (такой шаг один раз уходит модели на исправление).
   */
  function dryRun(c, termState, commands, opts) {
    const allowEditor = !!(opts && opts.allowEditor);
    const copy = c.clone();
    const term = new K.Term(copy, termState ? JSON.parse(JSON.stringify(termState)) : undefined);
    const runs = [];
    const problems = [];
    commands.forEach((cmd, i) => {
      const r = run(term, cmd);
      runs.push({ cmd, out: clip(r.out, 1500), err: clip(r.err, 800), interactive: !!r.interactive });
      if (r.interactive && !allowEditor) problems.push(RU('команда ') + (i + 1) + ' («' + clip(cmd.split('\n')[0], 80) + RU('») открывает редактор или интерактивный режим'));
      else if (UNSUPPORTED.test(r.err + r.out)) problems.push(RU('команда ') + (i + 1) + ' («' + clip(cmd.split('\n')[0], 80) + '»): ' + clip((r.err || r.out).trim(), 300));
      copy.tick(3);
    });
    return { ok: !problems.length, runs, problems };
  }

  /* ---------------------------------------------------------------------------------
   * История «Следующего шага»: каждый ответ ИИ сохраняется (dv:lab:steps) — с задачей,
   * временем, итогом пробного запуска и тем, что ученик сделал с шагом. Записи компактные:
   * вывод пробы обрезан, всего не больше STEP_HIST.max записей и ~STEP_HIST.bytes символов.
   * --------------------------------------------------------------------------------- */
  const STEP_HIST = { max: 200, bytes: 900000, out: 600 };
  const USED = ['run', 'paste', 'copy', 'press'];
  /** Запись истории из шага и пробы. where: {key, task, taskTitle, exam, q, of}. */
  function stepRecord(step, dry, where, extra) {
    const w = where || {};
    const x = extra || {};
    return {
      id: 's' + (x.at || Date.now()).toString(36) + Math.floor((x.rnd != null ? x.rnd : Math.random()) * 1e6).toString(36),
      at: x.at || Date.now(),
      key: String(w.key || 'free'),
      task: w.task || null,
      taskTitle: clip(String(w.taskTitle || (w.task ? w.task : RU('Свободный режим'))), 160),
      exam: !!w.exam,
      q: w.exam ? w.q || 0 : null,
      of: w.exam ? w.of || 0 : null,
      step: {
        done: !!step.done,
        title: clip(String(step.title || ''), STEP_LIMIT.title),
        why: clip(String(step.why || ''), STEP_LIMIT.text),
        commands: (step.commands || []).map((c) => clip(String(c), STEP_LIMIT.cmd)),
        keys: step.keys ? clip(String(step.keys), STEP_LIMIT.keys) : '',
        what: clip(String(step.what || ''), STEP_LIMIT.text),
        expect: clip(String(step.expect || ''), STEP_LIMIT.text),
        caution: clip(String(step.caution || ''), STEP_LIMIT.text),
        after: clip(String(step.after || ''), STEP_LIMIT.text),
      },
      dry: dry ? { ok: !!dry.ok, problems: (dry.problems || []).slice(0, 6), runs: (dry.runs || []).map((r) => ({ cmd: clip(r.cmd, 400), out: clip(((r.out || '') + (r.err || '')).trim(), STEP_HIST.out) })) } : null,
      editor: w.editor ? clip(String(w.editor), 40) : '',
      fixed: !!x.fixed,
      used: [],
      replaced: false,
    };
  }
  /** Проверить и почистить историю из localStorage (недоверенные данные). */
  function stepClean(raw) {
    if (!Array.isArray(raw)) return [];
    const str = (v, n) => (typeof v === 'string' ? clip(v, n) : '');
    const out = [];
    for (const e of raw) {
      if (!e || typeof e !== 'object' || !e.step || typeof e.step !== 'object') continue;
      const s = e.step;
      const commands = Array.isArray(s.commands) ? s.commands.filter((c) => typeof c === 'string').slice(0, STEP_LIMIT.commands).map((c) => clip(c, STEP_LIMIT.cmd)) : [];
      const keys = typeof s.keys === 'string' ? clip(s.keys, STEP_LIMIT.keys) : '';
      if (!commands.length && !keys && !s.done) continue;
      out.push({
        id: str(e.id, 40) || 's' + out.length,
        at: Number.isFinite(e.at) ? e.at : 0,
        key: str(e.key, 120) || 'free',
        task: typeof e.task === 'string' ? clip(e.task, 120) : null,
        taskTitle: str(e.taskTitle, 160) || RU('Свободный режим'),
        exam: !!e.exam,
        q: e.exam && Number.isInteger(e.q) ? e.q : null,
        of: e.exam && Number.isInteger(e.of) ? e.of : null,
        step: { done: !!s.done, title: str(s.title, STEP_LIMIT.title), why: str(s.why, STEP_LIMIT.text), commands, keys, what: str(s.what, STEP_LIMIT.text), expect: str(s.expect, STEP_LIMIT.text), caution: str(s.caution, STEP_LIMIT.text), after: str(s.after, STEP_LIMIT.text) },
        dry: e.dry && typeof e.dry === 'object' ? { ok: !!e.dry.ok, problems: Array.isArray(e.dry.problems) ? e.dry.problems.filter((p) => typeof p === 'string').slice(0, 6).map((p) => clip(p, 400)) : [], runs: Array.isArray(e.dry.runs) ? e.dry.runs.filter((r) => r && typeof r.cmd === 'string').slice(0, STEP_LIMIT.commands).map((r) => ({ cmd: clip(r.cmd, 400), out: str(r.out, STEP_HIST.out) })) : [] } : null,
        editor: str(e.editor, 40),
        fixed: !!e.fixed,
        used: Array.isArray(e.used) ? USED.filter((u) => e.used.includes(u)) : [],
        replaced: !!e.replaced,
      });
    }
    return out.sort((a, b) => a.at - b.at);
  }
  /** Ограничить историю: по числу записей и по размеру (старые уходят первыми). */
  function stepTrim(list) {
    let l = list.slice(-STEP_HIST.max);
    while (l.length > 1 && JSON.stringify(l).length > STEP_HIST.bytes) l = l.slice(Math.ceil(l.length / 10));
    return l;
  }
  /** Прежние шаги этой задачи для запроса к ИИ: без заменённых «Другим вариантом». */
  function stepPrev(list, key, n) {
    return list.filter((e) => e.key === key && !e.replaced).slice(-(n || 6)).map((e) => ({ title: e.step.title, commands: e.step.commands, keys: e.step.keys || '' }));
  }
  /** Поиск по истории: все слова запроса должны встретиться (без учёта регистра). */
  function stepFind(list, query) {
    const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return list.slice();
    return list.filter((e) => {
      const s = e.step;
      const hay = [e.taskTitle, s.title, s.why, s.what, s.expect, s.caution, s.after, s.keys || ''].concat(s.commands).join('\n').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }
  function stamp(at) {
    const d = new Date(at);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }
  /** История в Markdown — для файла «Скачать»: по задачам, шаги по порядку. */
  function stepMarkdown(list) {
    const out = [RU('# История «Следующего шага»'), '', RU('Эмулятор Kubernetes — devops.javharbek.uz. Шагов: ') + list.length + '.', ''];
    const groups = new Map();
    for (const e of list) {
      if (!groups.has(e.key)) groups.set(e.key, []);
      groups.get(e.key).push(e);
    }
    for (const [, items] of groups) {
      const f = items[0];
      out.push('## ' + (f.exam ? RU('Экзамен, вопрос ') + (f.q + 1) + (f.of ? RU(' из ') + f.of : '') + ': ' : '') + f.taskTitle, '');
      items.forEach((e, i) => {
        const s = e.step;
        out.push('### ' + (i + 1) + '. ' + (s.title || RU('Шаг')) + ' — ' + stamp(e.at) + (e.replaced ? RU(' (заменён другим вариантом)') : ''), '');
        if (s.done) out.push(RU('_Задача уже решена — шаг только проверяет это._'), '');
        if (s.why) out.push(RU('**Зачем:** ') + s.why, '');
        if (s.commands.length) out.push('```bash', s.commands.join('\n'), '```', '');
        if (s.keys) out.push(RU('**Клавиши в редакторе') + (e.editor ? ' (' + e.editor + ')' : '') + ':** `' + s.keys.replace(/`/g, '\\`') + '`', '');
        if (s.what) out.push(RU('**Что делает:** ') + s.what, '');
        if (s.expect) out.push(RU('**Что вы увидите:** ') + s.expect, '');
        if (s.caution) out.push(RU('**Осторожно:** ') + s.caution, '');
        if (s.after) out.push(RU('**Дальше:** ') + s.after, '');
      });
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  K.gen = { emulatorText, STEP_SCHEMA, KEYS_SCHEMA, STEP_HIST, stepMessages, parseStep, dryRun, stepRecord, stepClean, stepTrim, stepPrev, stepFind, stepMarkdown, TRACKS, WEIGHTS, EXAM_SIZES, EXAM_MIX, examPlan, examRequestText, OPS, LIMIT, SCHEMA, CHECK_SCHEMA, EXAMPLE, richHtml, sanitize, compile, validate, probe, judge, systemPrompt, requestText, messages, fixMessages, parse, checkMessages, parseCheck, bank, plural };
})(typeof window !== 'undefined' ? window : globalThis);
