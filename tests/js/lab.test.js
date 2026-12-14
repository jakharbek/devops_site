/* Эмулятор Kubernetes (lab/): движок, kubectl, терминал и каждая задача — сломано до решения, зачтено после. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT, read, exists } = require('../helpers.cjs');

const ENGINE = ['i18n', 'util', 'yaml', 'jq', 'schema', 'sh', 'cluster', 'runtime', 'gateway', 'printers', 'kustomize', 'helm', 'kubectl', 'kref', 'vim', 'busyvi', 'term', 'tasks', 'gen', 'drills', 'vimdrills'];
delete globalThis.DV;
for (const f of ENGINE) require(path.join(ROOT, 'lab/engine', f + '.js'));
const K = globalThis.DV.k8s;

/** Терминал на свежем кластере; run(строка) → вывод (stdout и stderr вместе). */
function shell(c) {
  const t = new K.Term(c || K.Cluster.fresh(1));
  const run = (line) => {
    const r = t.exec(line);
    return r.chunks.map((x) => x.s).join('');
  };
  return { t, c: t.c, run };
}

test('страница эмулятора подключает все модули движка по порядку', () => {
  const html = read('lab/index.html');
  const m = /data-page="app" data-scripts="([^"]+)"/.exec(html);
  assert.ok(m, 'boot.js с data-page="app"');
  const list = m[1].split(',');
  assert.deepEqual(list, ENGINE.map((f) => 'engine/' + f + '.js').concat('lab.js'));
  for (const f of list) assert.ok(exists('lab/' + f), f);
  assert.match(read('assets/js/boot.js'), /page === 'app'/);
});

test('kubectl: узлы, флаги до команды, ошибки как у настоящего', () => {
  const { run } = shell();
  const nodes = run('kubectl get nodes');
  assert.match(nodes, /^NAME\s+STATUS\s+ROLES\s+AGE\s+VERSION\n/);
  assert.match(nodes, /controlplane\s+Ready\s+control-plane/);
  assert.match(nodes, /node02\s+Ready\s+<none>/);
  assert.match(run('k -n kube-system get deploy coredns'), /coredns\s+2\/2\s+2\s+2/);
  assert.match(run('kubectl gett po'), /error: unknown command "gett" for "kubectl"/);
  assert.match(run('kubectl get po nope'), /Error from server \(NotFound\): pods "nope" not found/);
});

test('жизнь пода: образ с опечаткой → ImagePullBackOff, исправление → Running', () => {
  const { c, run } = shell();
  run('k create deploy web --image=ngnix:1.27 --replicas=2');
  c.tick(30);
  assert.match(run('k get po'), /ImagePullBackOff|ErrImagePull/);
  run('k set image deploy/web ngnix=nginx:1.27');
  c.tick(30);
  const out = run('k get po');
  assert.equal((out.match(/1\/1\s+Running/g) || []).length, 2, out);
});

test('init-контейнер, завершившийся с кодом 0, не перезапускается', () => {
  const { c, run } = shell();
  run("cat <<'EOF' > /root/p.yaml\napiVersion: v1\nkind: Pod\nmetadata:\n  name: p\nspec:\n  initContainers:\n  - name: init\n    image: busybox:1.36\n    command: [\"sh\", \"-c\", \"echo ok\"]\n  containers:\n  - name: main\n    image: nginx:1.27\nEOF");
  run('k apply -f /root/p.yaml');
  c.tick(20);
  assert.match(run('k get po p'), /p\s+1\/1\s+Running\s+0/);
});

test('оболочка узла: heredoc, sed с \\n в замене, ssh и systemctl', () => {
  const { run } = shell();
  run("printf 'a: 1\\nb: 2\\n' > /root/x");
  run("sed -i 's/a: 1/a: 1\\nc: 3/' /root/x");
  assert.equal(run('cat /root/x'), 'a: 1\nc: 3\nb: 2\n');
  assert.equal(run('ssh node01 systemctl is-active kubelet'), 'active\n');
  assert.match(run('ssh node01 hostname'), /^node01\n/);
});

test('детерминированность: одинаковое зерно — одинаковые имена подов', () => {
  const a = shell(K.Cluster.fresh(42));
  const b = shell(K.Cluster.fresh(42));
  a.run('k create deploy w --image=nginx:1.27 --replicas=3');
  b.run('k create deploy w --image=nginx:1.27 --replicas=3');
  a.c.tick(10);
  b.c.tick(10);
  assert.equal(a.run('k get po -o name'), b.run('k get po -o name'));
});

test('задачи: уникальные id, поля, главы есть в книгах CKA и CKS', () => {
  const ids = new Set();
  const books = { cka: read('cka/index.html'), cks: read('cks/index.html') };
  for (const t of K.tasks.list) {
    assert.ok(/^[a-z0-9-]+$/.test(t.id) && !ids.has(t.id), t.id);
    ids.add(t.id);
    assert.ok(['cka', 'cks', 'practice'].includes(t.track), t.id);
    assert.ok(t.level >= 1 && t.level <= 3 && t.minutes > 0, t.id);
    assert.ok(t.title && t.story && t.checks.length && t.hints.length && t.solution.length, t.id);
    if (t.track !== 'practice') {
      assert.ok(books[t.track].includes('id="ch-' + t.chapter + '"'), t.id + ': глава ' + t.chapter);
      assert.ok(books[t.track].includes('lab/index.html#' + t.id), t.id + ': нет ссылки в книге (node tools/cert.mjs)');
    }
  }
  assert.ok(K.tasks.list.length >= 40);
});

test('jq и yq: фильтры, интерполяция, ошибки как у jq 1.7', () => {
  const { run } = shell();
  assert.equal(run('echo \'{"a":[1,2,3]}\' | jq -c \'.a | map(. * 2)\''), '[2,4,6]\n');
  assert.equal(run('echo \'{"n":"x"}\' | jq -r \'"name: \\(.n)"\''), 'name: x\n');
  assert.match(run('kubectl get nodes -o json | jq -r \'.items[].metadata.name\''), /^controlplane\nnode01\nnode02\n$/);
  assert.match(run('echo \'{"a":\' | jq .'), /^jq: error/);
  run("printf 'a:\\n  b: 1\\n' > /root/y.yaml");
  assert.equal(run('yq \'.a.b\' /root/y.yaml'), '1\n');
});

test('kubectl diff и kustomize: изменения видны до применения', () => {
  const { run } = shell();
  run('k create deploy web --image=nginx:1.27');
  run('k get deploy web -o yaml > /root/w.yaml');
  run("sed -i 's/nginx:1.27/nginx:1.28/' /root/w.yaml");
  const d = run('k diff -f /root/w.yaml');
  assert.match(d, /^diff -u -N /m);
  assert.match(d, /^-\s+- image: nginx:1\.27$/m);
  assert.match(d, /^\+\s+- image: nginx:1\.28$/m);
  run('mkdir -p /root/k');
  run("printf 'resources:\\n- w.yaml\\nnamePrefix: dev-\\n' > /root/k/kustomization.yaml");
  run('cp /root/w.yaml /root/k/w.yaml');
  assert.match(run('k kustomize /root/k'), /name: dev-web/);
});

test('EndpointSlice повторяет Endpoints сервиса', () => {
  const { c, run } = shell();
  run('k create deploy web --image=nginx:1.27 --replicas=2');
  run('k expose deploy web --port=80');
  c.tick(30);
  const out = run('k get endpointslices -l kubernetes.io/service-name=web');
  assert.match(out, /^NAME\s+ADDRESSTYPE\s+PORTS\s+ENDPOINTS\s+AGE\n/);
  assert.match(out, /web-\w{5}\s+IPv4\s+80\s+[\d.]+,[\d.]+/);
});

test('нативный sidecar: tail -F работает всё время, под 2/2', () => {
  const { c, run } = shell();
  run("cat <<'EOF' | kubectl apply -f -\napiVersion: v1\nkind: Pod\nmetadata:\n  name: s\nspec:\n  initContainers:\n  - name: agent\n    image: busybox:1.36\n    restartPolicy: Always\n    command: [\"sh\", \"-c\", \"tail -F /var/log/app.log\"]\n  containers:\n  - name: main\n    image: nginx:1.27\nEOF");
  c.tick(60);
  assert.match(run('k get po s'), /s\s+2\/2\s+Running\s+0/);
});

test('пробный экзамен: разные главы, хотя бы одна сложная, вес по времени', () => {
  for (const track of ['cka', 'cks']) {
    for (const seed of [1, 2, 3, 99]) {
      const e = K.tasks.exam(track, seed);
      const ts = e.ids.map((id) => K.tasks.list.find((t) => t.id === id));
      assert.equal(ts.length, K.tasks.EXAM[track].size);
      assert.ok(ts.every((t) => t.track === track));
      assert.equal(new Set(e.ids).size, e.ids.length);
      assert.ok(ts.some((t) => t.level === 3), track + ' без сложной задачи');
      assert.equal(e.minutes % 5, 0);
      assert.ok(e.minutes >= ts.reduce((s, t) => s + t.minutes, 0));
    }
    assert.deepEqual(K.tasks.exam(track, 5), K.tasks.exam(track, 5));
  }
  const e = K.tasks.exam('cka', 1);
  const res = {};
  e.ids.forEach((id, i) => (res[id] = i === 0 ? [{ ok: true }, { ok: false }] : [{ ok: true }]));
  const t0 = K.tasks.list.find((t) => t.id === e.ids[0]);
  const total = e.ids.reduce((s, id) => s + K.tasks.list.find((t) => t.id === id).minutes, 0);
  const sc = K.tasks.examScore(e.ids, res);
  assert.equal(sc.per[e.ids[0]], 50);
  assert.equal(sc.score, Math.round(((total - t0.minutes / 2) / total) * 100));
});

for (const task of K.tasks.list) {
  test('задача ' + task.id + ': до решения не зачтена, после решения — зачтена', () => {
    const c = K.tasks.prepare(task, 7);
    const before = K.tasks.runChecks(c, task);
    assert.ok(before.some((r) => !r.ok), 'после поломки все проверки уже проходят');
    const { run } = shell(c);
    const log = [];
    for (const line of task.solution) {
      log.push('$ ' + line + '\n' + run(line));
      c.tick(5);
    }
    c.tick(60);
    const after = K.tasks.runChecks(c, task);
    const bad = after.filter((r) => !r.ok).map((r) => r.text + ' — ' + r.why);
    assert.deepEqual(bad, [], log.join(''));
  });
}

test('заказ у ИИ: пример формата проходит прогон в эмуляторе', () => {
  const G = K.gen;
  const s = G.sanitize(G.EXAMPLE, { level: 1 });
  assert.deepEqual(s.errors, []);
  const v = G.validate(s.spec, 3);
  assert.deepEqual(v.errors, [], v.log.join('\n'));
  assert.ok(v.before.some((r) => !r.ok));
  assert.ok(v.after.every((r) => r.ok));
});

test('заказ у ИИ: неверные задачи отклоняются с понятными причинами', () => {
  const G = K.gen;
  const ex = JSON.parse(JSON.stringify(G.EXAMPLE));
  // решение ничего не чинит
  ex.solution = ['kubectl -n shop get po'];
  const v = G.validate(G.sanitize(ex).spec, 3);
  assert.ok(v.errors.some((e) => /после решения не проходит проверка 1/.test(e)), v.errors.join('\n'));
  // поломки нет
  const ok = JSON.parse(JSON.stringify(G.EXAMPLE));
  ok.setup[2] = ok.setup[2].replace('app: apl', 'app: api');
  assert.ok(G.validate(G.sanitize(ok).spec, 3).errors.some((e) => /поломки нет/.test(e)));
  // форма
  const bad = G.sanitize({ title: '', story: 'x', setup: 'nope', checks: [{ text: 't', cmd: 'a\nb', op: 'magic', value: '' }], hints: [], solution: [] });
  for (const re of [/title пустой/, /setup: нужен массив/, /одной строкой/, /op должен быть/, /solution пустой/]) assert.ok(bad.errors.some((e) => re.test(e)), String(re));
  // редактор в решении
  const ed = JSON.parse(JSON.stringify(G.EXAMPLE));
  ed.solution = ['kubectl -n shop edit svc api'];
  assert.ok(G.validate(G.sanitize(ed).spec, 3).errors.some((e) => /редактор/.test(e)));
});

test('заказ у ИИ: условия проверок и безопасный HTML', () => {
  const G = K.gen;
  const r = (out, rc) => ({ out, rc: rc || 0 });
  assert.equal(G.judge({ op: 'equals', value: '3' }, r('3\n')), true);
  assert.match(G.judge({ op: 'equals', value: '3' }, r('2')), /ожидалось «3»/);
  assert.equal(G.judge({ op: 'contains', value: 'ok' }, r('all ok')), true);
  assert.equal(G.judge({ op: 'not_contains', value: 'err' }, r('fine')), true);
  assert.equal(G.judge({ op: 'regex', value: '^yes$' }, r('no\nyes')), true);
  assert.equal(G.judge({ op: 'exit0' }, r('', 0)), true);
  assert.match(G.judge({ op: 'exit0' }, r('x', 1)), /кодом 1/);
  assert.equal(G.judge({ op: 'exit_nonzero' }, r('', 2)), true);
  assert.equal(G.judge({ op: 'gte', value: '2' }, r('3')), true);
  assert.match(G.judge({ op: 'lte', value: '2' }, r('3')), /нужно ≤ 2/);
  const html = G.richHtml('Почините `a<b>` и **сервис**\n\n- раз\n- два <script>');
  assert.equal(html, '<p>Почините <code>a&lt;b&gt;</code> и <b>сервис</b></p><ul><li>раз</li><li>два &lt;script&gt;</li></ul>');
  // проверка идёт на копии: кластер ученика не меняется
  const c = K.Cluster.fresh(2);
  const before = c.list('Pod', 'default').length;
  const p = G.probe(c, 'kubectl run x --image=nginx:1.27; kubectl get po x -o name');
  assert.match(p.out, /pod\/x/);
  assert.equal(c.list('Pod', 'default').length, before);
});

test('заказ у ИИ: запрос, проверка ИИ, встроенная подборка — в пределах лимита запроса', () => {
  const G = K.gen;
  const order = { track: 'cks', topics: ['hardening', 'micro'], level: 3, count: 4, note: 'как на экзамене' };
  const req = G.requestText(order, ['Старая задача']);
  assert.match(req, /^Составь 4 задачи/);
  assert.match(req, /RBAC/);
  assert.match(req, /Пожелания ученика: как на экзамене/);
  assert.match(req, /«Старая задача»/);
  const msgs = G.messages(req);
  const size = (m) => m.reduce((n, x) => n + x.content.length, 0);
  assert.ok(size(msgs) + JSON.stringify(G.SCHEMA).length < 22000, 'запрос заказа больше 22 000 символов');
  // проверка ИИ для самой длинной встроенной задачи
  const t = K.tasks.list.slice().sort((a, b) => b.story.length + b.solution.join('').length - (a.story.length + a.solution.join('').length))[0];
  const facts = t.checks.map((ch) => ({ text: ch.text, ok: false, why: 'x'.repeat(400) }));
  const hist = Array.from({ length: 200 }, (_, i) => 'kubectl get po -A # ' + 'y'.repeat(80) + i);
  const cm = G.checkMessages(t, facts, hist, 'z'.repeat(10000));
  assert.ok(size(cm) + JSON.stringify(G.CHECK_SCHEMA).length < 22000, 'запрос проверки больше 22 000 символов');
  const parsed = G.parseCheck('{"verdict":"pass","summary":"ok","criteria":[{"text":"a","ok":true,"why":""}],"next":""}', 2);
  assert.equal(parsed.verdict, 'pass');
  assert.deepEqual(parsed.criteria.map((x) => x.ok), [true, false]);
  assert.throws(() => G.parseCheck('{"verdict":"maybe"}', 1));
  const ids = G.bank({ track: 'devops', level: 2, count: 3 }, {});
  assert.equal(ids.length, 3);
  assert.ok(ids.every((id) => K.tasks.list.find((x) => x.id === id).track === 'practice'));
});

test('kubectl: глобальные флаги до команды не попадают в команду контейнера после «--»', () => {
  const { c, run } = shell();
  run('kubectl create ns web');
  run('kubectl -n web run fe --image=busybox:1.36 -- sleep 3600');
  c.tick(20);
  assert.ok(c.get('Pod', 'web', 'fe'), 'под создан не в namespace web');
  assert.deepEqual(c.get('Pod', 'web', 'fe').spec.containers[0].args, ['sleep', '3600']);
  assert.equal(run('kubectl -n web exec fe -- echo hi'), 'hi\n');
  assert.equal(run('kubectl exec -n web fe -- echo hi'), 'hi\n');
});

test('оболочка: одинокий $ в двойных кавычках — буквальный символ', () => {
  const { run } = shell();
  assert.equal(run('echo "a$" "x$"y "$"'), 'a$ x$y $\n');
  run("printf 'debug=false\\n' > /root/c.ini");
  assert.equal(run('grep -c "^debug=false$" /root/c.ini'), '1\n');
});

test('заказ у ИИ: типичные задачи разных видов проходят прогон на двух зёрнах', () => {
  const G = K.gen;
  const specs = [
    { title: 'kubelet на node01', level: 2, minutes: 6, topic: 't', story: 's', setup: ['ssh node01 "systemctl stop kubelet"', 'ssh node01 "systemctl disable kubelet"'],
      checks: [{ text: 'Ready', cmd: "kubectl get node node01 -o jsonpath='{.status.conditions[?(@.type==\"Ready\")].status}'", op: 'equals', value: 'True' }, { text: 'enabled', cmd: 'ssh node01 systemctl is-enabled kubelet', op: 'equals', value: 'enabled' }],
      hints: ['h'], solution: ['ssh node01 "systemctl enable --now kubelet"', 'sleep 40'], explain: '' },
    { title: 'Файл', level: 1, minutes: 4, topic: 't', story: 's', setup: ['mkdir -p /opt/app', 'printf "[app]\\ndebug=true\\nport=8080\\n" > /opt/app/config.ini'],
      checks: [{ text: 'false', cmd: 'grep -c "^debug=false$" /opt/app/config.ini', op: 'equals', value: '1' }, { text: 'port', cmd: 'grep port= /opt/app/config.ini', op: 'equals', value: 'port=8080' }],
      hints: ['h'], solution: ["sed -i 's/^debug=true$/debug=false/' /opt/app/config.ini"], explain: '' },
    { title: 'NetworkPolicy', level: 2, minutes: 8, topic: 't', story: 's', setup: ['kubectl create ns web', 'kubectl -n web run api --image=nginx:1.27 --labels=app=api', 'kubectl -n web expose pod api --port=80', 'kubectl -n web run fe --image=busybox:1.36 --labels=role=fe -- sleep 3600', 'kubectl -n web run other --image=busybox:1.36 --labels=role=x -- sleep 3600'],
      checks: [{ text: 'fe', cmd: 'kubectl -n web exec fe -- wget -qO- -T 2 http://api', op: 'contains', value: 'Welcome to nginx' }, { text: 'other', cmd: 'kubectl -n web exec other -- wget -qO- -T 2 http://api', op: 'exit_nonzero', value: '' }],
      hints: ['h'], solution: ["cat <<'EOF' | kubectl apply -f -\napiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: api-from-fe\n  namespace: web\nspec:\n  podSelector:\n    matchLabels:\n      app: api\n  policyTypes:\n  - Ingress\n  ingress:\n  - from:\n    - podSelector:\n        matchLabels:\n          role: fe\nEOF"], explain: '' },
  ];
  for (const sp of specs) {
    const s = G.sanitize(sp);
    assert.deepEqual(s.errors, [], sp.title);
    for (const seed of [3, 1234]) assert.deepEqual(G.validate(s.spec, seed).errors, [], sp.title + ' / ' + seed);
  }
  // исправление: запрос с огромным прежним ответом всё равно укладывается в лимит
  const fm = G.fixMessages('x'.repeat(9000), { story: 'y'.repeat(50000) }, Array.from({ length: 40 }, () => 'z'.repeat(1000)));
  assert.ok(fm.reduce((n, m) => n + m.content.length, 0) + JSON.stringify(G.SCHEMA).length < 22000);
});

test('экзамен от ИИ: план по весам доменов CNCF, сложность, запрос и счёт задач ИИ', () => {
  const G = K.gen;
  for (const track of ['cka', 'cks']) {
    const w = G.WEIGHTS[track];
    assert.equal(Object.values(w).reduce((a, b) => a + b, 0), 100, track + ': веса дают 100 %');
    assert.deepEqual(Object.keys(w).sort(), G.TRACKS[track].topics.map((t) => t[0]).sort(), track + ': вес у каждого домена');
    for (const size of Object.values(G.EXAM_SIZES[track])) {
      for (const mix of Object.keys(G.EXAM_MIX)) {
        const plan = G.examPlan(track, size, mix, 7);
        assert.equal(plan.length, size);
        assert.deepEqual(plan, G.examPlan(track, size, mix, 7), 'план детерминирован');
        assert.ok(plan.some((p) => p.level === 3), track + ' ' + size + ' ' + mix + ': хотя бы один сложный');
        if (mix === 'hard') assert.ok(!plan.some((p) => p.level === 1), 'сложнее экзамена — без базовых');
        // каждый домен получает не меньше floor(вес × размер) вопросов
        for (const [id, wt] of Object.entries(w)) assert.ok(plan.filter((p) => p.domain === id).length >= Math.floor((wt * size) / 100), id);
        const req = G.examRequestText(track, plan.slice(0, 3), 'n'.repeat(3000), Array.from({ length: 40 }, () => 't'.repeat(120)));
        assert.ok(req.length < 4000, 'запрос части экзамена короче лимита');
        assert.match(req, /Домен: /);
      }
    }
  }
  // счёт экзамена с задачей не из набора
  const ai = G.compile(G.sanitize(G.EXAMPLE, { track: 'cka', level: 2 }).spec, { id: 'ai-x', track: 'cka' });
  const ids = [K.tasks.list[0].id, 'ai-x'];
  const find = (id) => (id === 'ai-x' ? ai : null);
  const sc = K.tasks.examScore(ids, { [ids[0]]: [{ ok: true }], 'ai-x': [{ ok: false }, { ok: true }] }, find);
  assert.equal(sc.per['ai-x'], 50);
  assert.ok(sc.score > 0 && sc.score < 100);
});

test('«Следующий шаг»: разбор ответа ИИ, пробный запуск на копии, размер запроса', () => {
  const G = K.gen;
  const st = G.parseStep(JSON.stringify({ done: false, title: 'Смотрим поды', why: 'w', commands: ['$ kubectl get po -A', '', 7], what: '', expect: '', caution: '', after: '' }));
  assert.deepEqual(st.commands, ['kubectl get po -A'], 'приглашение «$ » снято, пустые и не строки — отброшены');
  assert.throws(() => G.parseStep(JSON.stringify({ done: false, title: 't', commands: [] })), /нет команд/);
  assert.equal(G.parseStep(JSON.stringify({ done: true, title: 't', commands: [] })).done, true, 'решено — можно без команд');
  const c = K.Cluster.fresh(5);
  const term = new K.Term(c);
  const before = JSON.stringify(c.toJSON());
  const ok = G.dryRun(c, term.toJSON(), ['kubectl create ns step-test', 'kubectl get ns step-test -o name']);
  assert.ok(ok.ok, ok.problems.join('; '));
  assert.match(ok.runs[1].out, /namespace\/step-test/, 'команды идут по порядку на одной копии');
  assert.equal(JSON.stringify(c.toJSON()), before, 'кластер ученика не изменился');
  const bad = G.dryRun(c, term.toJSON(), ['vim /root/a.yaml', 'docker ps']);
  assert.equal(bad.problems.length, 2, 'редактор и неизвестная команда — замечания');
  // heredoc одной строкой массива
  const hd = G.dryRun(c, term.toJSON(), ["cat <<'EOF' | kubectl apply -f -\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: cm1\ndata:\n  a: b\nEOF"]);
  assert.ok(hd.ok && /configmap\/cm1 created/.test(hd.runs[0].out), hd.runs[0].out + hd.runs[0].err);
  const m = G.stepMessages({ ctx: 'x'.repeat(30000), solution: Array.from({ length: 40 }, () => 'y'.repeat(200)), exam: true, prev: Array.from({ length: 20 }, () => ({ title: 't'.repeat(300), commands: ['z'.repeat(900)] })), fix: 'f'.repeat(9000) });
  assert.ok(m.reduce((n, x) => n + x.content.length, 0) + JSON.stringify(G.STEP_SCHEMA).length < 22000, 'запрос шага в пределах лимита');
});

test('«Следующий шаг» в vim и vi: клавиши вместо команд, запрос, история', () => {
  const G = K.gen;
  // ответ ИИ: клавиши одной строкой, перевод строки внутри — это <CR>
  const st = G.parseStep(JSON.stringify({ done: false, title: 'Заменить образ', why: 'w', keys: ':%s/1.25/1.27/\n', what: '', expect: '', caution: '', after: '' }), true);
  assert.equal(st.keys, ':%s/1.25/1.27/');
  assert.deepEqual(st.commands, []);
  assert.equal(G.parseStep(JSON.stringify({ done: false, title: 't', keys: 'dd\nx' }), true).keys, 'dd<CR>x');
  assert.throws(() => G.parseStep(JSON.stringify({ done: false, title: 't', keys: '' }), true), /нет клавиш/);
  assert.equal(G.parseStep(JSON.stringify({ done: true, title: 't', keys: '' }), true).done, true);
  // запрос: свой системный промпт для vim и BusyBox vi, нужный вид файла, прежние шаги с клавишами; в пределах лимита
  const vim = G.stepMessages({ ctx: 'ctx', editor: { kind: 'vim' }, target: 'a: 1\n', prev: [{ title: 'Шаг', commands: [], keys: 'gg' }] });
  assert.match(vim[0].content, /Vim 9\.1/);
  assert.match(vim[0].content, /нотации vim/);
  assert.match(vim[1].content, /a: 1/);
  assert.match(vim[1].content, /Шаг: gg/);
  const bb = G.stepMessages({ ctx: 'ctx', editor: { kind: 'busybox', version: '1.36.1' } });
  assert.match(bb[0].content, /BusyBox vi 1\.36\.1/);
  assert.match(bb[0].content, /буквальный текст/);
  const big = G.stepMessages({ ctx: 'x'.repeat(30000), editor: { kind: 'vim' }, target: 'y'.repeat(9000), solution: Array.from({ length: 40 }, () => 'y'.repeat(200)), exam: true, prev: Array.from({ length: 20 }, () => ({ title: 't'.repeat(300), commands: [], keys: 'z'.repeat(900) })), fix: 'f'.repeat(9000) });
  assert.ok(big.reduce((n, x) => n + x.content.length, 0) + JSON.stringify(G.KEYS_SCHEMA).length < 22000, 'запрос шага в редакторе в пределах лимита');
  // задание тренажёра без открытого редактора: шаг — открыть файл в редакторе, а не sed
  const open = G.stepMessages({ ctx: 'ctx', vimTask: true });
  assert.match(open[0].content, /ТРЕНАЖЁРА VIM И VI/);
  const c = K.Cluster.fresh(5);
  const term = new K.Term(c);
  assert.ok(G.dryRun(c, term.toJSON(), ['vim /root/a.yaml'], { allowEditor: true }).ok, 'для задания vim открыть редактор можно');
  assert.ok(!G.dryRun(c, term.toJSON(), ['vim /root/a.yaml']).ok, 'обычный шаг редактор не открывает');
  // история: клавиши хранятся, ищутся, попадают в файл; «нажат в редакторе» — допустимая пометка
  const rec = G.stepRecord(st, { ok: true, problems: [], runs: [{ cmd: st.keys, out: 'Буфер изменился.' }] }, { key: 'vd:x', task: 'vd:x', taskTitle: 'Образ', editor: 'vim' }, { at: 10, rnd: 0.5 });
  rec.used.push('press');
  const back = G.stepClean(JSON.parse(JSON.stringify([rec])));
  assert.equal(back.length, 1);
  assert.equal(back[0].step.keys, ':%s/1.25/1.27/');
  assert.equal(back[0].editor, 'vim');
  assert.deepEqual(back[0].used, ['press']);
  assert.deepEqual(G.stepPrev(back, 'vd:x')[0].keys, ':%s/1.25/1.27/');
  assert.equal(G.stepFind(back, '1.27').length, 1);
  assert.match(G.stepMarkdown(back), /Клавиши в редакторе \(vim\):\*\* `:%s\/1\.25\/1\.27\/`/);
  // задание тренажёра знает свой файл и его нужный вид
  const t = K.vimdrills.task('vd:vim/basics:0:7');
  assert.ok(t.vfile && t.vfile.path && typeof t.vfile.after === 'string');
});

test('История «Следующего шага»: запись, чистка, порядок для ИИ, поиск, файл', () => {
  const G = K.gen;
  const step = { done: false, title: 'Посмотреть узлы', why: 'Сначала — что есть.', commands: ['$ kubectl get nodes'], what: '', expect: 'Три узла', caution: '', after: '' };
  const dry = { ok: true, problems: [], runs: [{ cmd: 'kubectl get nodes', out: 'x'.repeat(5000), err: '' }] };
  const a = G.stepRecord(G.parseStep(JSON.stringify(step)), dry, { key: 't1', task: 't1', taskTitle: 'Задача 1' }, { at: 1000, rnd: 0.1 });
  assert.equal(a.key, 't1');
  assert.deepEqual(a.step.commands, ['kubectl get nodes']);
  assert.ok(a.dry.runs[0].out.length <= G.STEP_HIST.out, 'вывод пробы обрезан');
  assert.deepEqual(a.used, []);
  const b = G.stepRecord(Object.assign({}, step, { title: 'Создать ConfigMap', commands: ['kubectl create configmap app --from-literal=mode=prod'] }), null, { key: 't1', task: 't1', taskTitle: 'Задача 1' }, { at: 2000, rnd: 0.2 });
  const x = G.stepRecord(Object.assign({}, step, { title: 'Экзамен' }), null, { key: 'exam-5-0', task: 't9', taskTitle: 'Вопрос', exam: true, q: 0, of: 8 }, { at: 3000, rnd: 0.3 });
  b.replaced = true;
  const c2 = G.stepRecord(Object.assign({}, step, { title: 'Проверить' }), null, { key: 't1', task: 't1', taskTitle: 'Задача 1' }, { at: 4000, rnd: 0.4 });
  // из localStorage: чужие и битые записи отбрасываются, поля обрезаются, порядок — по времени
  const raw = JSON.parse(JSON.stringify([c2, x, a, b, null, 5, { step: { commands: [] } }, { step: { commands: [7, 'ls'], title: 9 }, used: ['run', 'hack'], at: 500 }]));
  const list = G.stepClean(raw);
  assert.equal(list.length, 5);
  assert.deepEqual(list.map((e) => e.at), [500, 1000, 2000, 3000, 4000]);
  assert.deepEqual(list[0].used, ['run']);
  assert.deepEqual(list[0].step.commands, ['ls']);
  assert.equal(list[0].step.title, '');
  assert.deepEqual(G.stepClean({}), []);
  // ИИ получает прежние шаги своей задачи, без заменённых «Другим вариантом»
  assert.deepEqual(G.stepPrev(list, 't1').map((p) => p.title), ['Посмотреть узлы', 'Проверить']);
  assert.deepEqual(G.stepPrev(list, 'exam-5-0').map((p) => p.title), ['Экзамен']);
  // поиск — по всем словам, без учёта регистра, и по командам
  assert.deepEqual(G.stepFind(list, 'CONFIGMAP prod').map((e) => e.step.title), ['Создать ConfigMap']);
  assert.equal(G.stepFind(list, '').length, 5);
  assert.equal(G.stepFind(list, 'нет-такого').length, 0);
  // ограничение по числу записей
  const many = Array.from({ length: G.STEP_HIST.max + 30 }, (_, i) => Object.assign({}, a, { id: 'i' + i, at: i }));
  const trimmed = G.stepTrim(many);
  assert.equal(trimmed.length, G.STEP_HIST.max);
  assert.equal(trimmed[0].at, 30, 'уходят старые');
  // файл Markdown: группы по задачам, команды блоком bash, пометка заменённого
  const md = G.stepMarkdown(list);
  assert.match(md, /^# История «Следующего шага»/);
  assert.match(md, /## Задача 1/);
  assert.match(md, /## Экзамен, вопрос 1 из 8: Вопрос/);
  assert.match(md, /```bash\nkubectl get nodes\n```/);
  assert.match(md, /Создать ConfigMap — .*\(заменён другим вариантом\)/);
});

test('vim в терминале: настоящий K.Vim пишет на узел, :!команда и :r !команда идут через оболочку', () => {
  const { run, t } = shell();
  const r = t.exec('vim +2 web.yaml');
  const q = r.interactive;
  assert.equal(q.type, 'file');
  assert.equal(q.editor, 'vim');
  assert.equal(q.name, 'web.yaml');
  assert.equal(q.isNew, true);
  assert.equal(q.line, 2);
  const v = new K.Vim({ path: q.name, text: q.text, isNew: q.isNew, io: q.io, rows: 20, cols: 80 });
  v.feed('iapiVersion: v1<CR>kind: Pod<CR>metadata:<CR>name: web<CR><BS>spec:<CR>containers:<CR>- name: web<CR>image: nginx:1.27<Esc>:w<CR>');
  assert.equal(v.msg.text, '"web.yaml" [New] 8L, 107B written');
  v.feed(':!kubectl apply -f %<CR>');
  assert.ok(v.more.lines.some((x) => x.s === 'pod/web created'));
  v.feed('<CR>:r !kubectl get po -o name<CR>');
  assert.equal(v.lines[v.lines.length - 1], 'pod/web');
  v.feed(':q!<CR>');
  assert.deepEqual(v.closed, { code: 0 });
  assert.match(run('cat web.yaml'), /^apiVersion: v1\nkind: Pod\n/);
  assert.doesNotMatch(run('cat web.yaml'), /pod\/web/, ':q! не записал прочитанное');
  // без файла — [No Name]; каталог — честный отказ; -R — только чтение
  const n = t.exec('vi').interactive;
  assert.equal(n.name, '');
  assert.match(run('vim /etc'), /каталоги/);
  assert.equal(t.exec('vim -R web.yaml').interactive.readonly, true);
  assert.equal(t.exec('view web.yaml').interactive.readonly, true);
});

test('BusyBox vi в контейнере: kubectl exec -it … -- sh, затем vi пишет в файловую систему контейнера', () => {
  const { run, t, c } = shell();
  run('kubectl run bb --image=busybox:1.36 -- sleep 3600');
  run('kubectl run al --image=alpine:3.21 -- sleep 3600');
  run('kubectl run ng --image=nginx:1.27');
  c.tick(30);
  const sh = t.exec('kubectl exec -it bb -- sh');
  assert.ok(sh.interactive, 'оболочка контейнера');
  t.enterPod(sh.interactive);
  assert.ok(JSON.stringify(t.complete('')).includes('"vi"'), 'Tab в контейнере busybox предлагает vi');
  const q = t.exec('vi /tmp/a.txt').interactive;
  assert.equal(q.editor, 'busybox');
  assert.equal(q.version, '1.36.1');
  const v = new K.BusyVi({ files: q.files, io: q.io, rows: 10, cols: 50, version: q.version });
  v.feed('ihello from busybox<Esc>:w<CR>');
  assert.match(v.status, /^'\/tmp\/a\.txt' 1L, 19C$/);
  v.feed(':!cat /tmp/a.txt<CR>');
  assert.match(v.text(), /hello from busybox\n\[Hit return to continue\]/, ':! идёт через оболочку контейнера');
  v.feed('<CR>:q<CR>');
  assert.deepEqual(v.closed, { code: 0 });
  assert.equal(run('cat /tmp/a.txt'), 'hello from busybox\n');
  assert.match(run('vi -h'), /^BusyBox v1\.36\.1 .*\n\nUsage: vi \[-c CMD\] \[-R\] \[-H\] \[FILE\]\.\.\./);
  assert.match(run('vi -x'), /^vi: invalid option -- 'x'\n/);
  run('exit');
  assert.equal(run('cat /tmp/a.txt').includes('hello'), false, 'файл остался в контейнере, не на узле');
  // alpine 3.21 — BusyBox 1.37; в nginx vi нет; без -it — нет терминала
  assert.equal(t.exec('kubectl exec -it al -- vi /etc/hosts').interactive.version, '1.37.0');
  assert.match(run('kubectl exec -it ng -- vi /etc/hosts'), /exec: "vi": executable file not found in \$PATH/);
  assert.match(run('kubectl exec bb -- vi /etc/hosts'), /^vi: can't read user input\n[^]*command terminated with exit code 1\n$/);
  // на узле vi — это vim (как vim.basic в Ubuntu)
  assert.equal(t.exec('vi x.txt').interactive.editor, 'vim');
});

test('kubectl edit открывает vim ($KUBE_EDITOR / $EDITOR — nano), временный файл только в памяти', () => {
  const { run, t } = shell();
  run('kubectl create deploy web --image=nginx:1.27');
  const q = t.exec('kubectl edit deploy web').interactive;
  assert.equal(q.type, 'edit');
  assert.equal(q.editor, 'vim');
  q.io.write(q.path, q.text);
  const v = new K.Vim({ path: q.path, text: q.text, io: q.io, rows: 20, cols: 80 });
  v.feed('/replicas<CR>w3<C-a>:wq<CR>');
  assert.deepEqual(v.closed, { code: 0 });
  assert.equal(q.save(q.io.read(q.path)).done, 'deployment.apps/web edited\n');
  assert.match(run('kubectl get deploy web -o jsonpath={.spec.replicas}'), /^4/);
  assert.doesNotMatch(run('ls /tmp'), /kubectl-edit/);
  run('export KUBE_EDITOR=nano');
  assert.equal(t.exec('kubectl edit deploy web').interactive.editor, 'nano');
});

test('kubectl -h / --help / help: справка каждой команды и подкоманды по снимку kubectl', () => {
  const c = K.Cluster.fresh(4);
  const term = new K.Term(c);
  const run = (l) => term.exec(l).chunks.map((x) => x.s).join('');
  for (const [p, r] of Object.entries(K.kref.commands)) {
    for (const form of ['kubectl ' + p + ' -h', 'kubectl ' + p + ' --help']) {
      const out = run(form);
      if (r.short) assert.ok(out.startsWith(r.short), form + ': ' + out.slice(0, 120));
      else assert.ok(out.includes('Options:'), form);
      if (r.usage.length) assert.ok(out.includes('Usage:\n  ' + r.usage[0]), form);
      assert.ok(!/error:/.test(out), form + ': ' + out.slice(0, 120));
    }
  }
  assert.ok(run('kubectl help rollout').includes('Available Commands:\n  status'));
  assert.ok(run('kubectl -n shop create secret generic --help').includes('--from-literal'));
  assert.equal(run('kubectl create clusterrole -h | grep -c -- "^    --verb$"').trim(), '1');
  // после «--» -h принадлежит команде контейнера, а не kubectl
  assert.ok(!run('kubectl exec nope -- ls -h').includes('Usage:'));
  // справка — не вызов команды: тренажёр её не засчитывает
  c.sim.kclog = [];
  run('kubectl scale -h');
  assert.equal(K.drills.used(c, 'scale'), false);
});

test('сторож времени: долгая команда прерывается, страница не зависает', () => {
  const c = K.Cluster.fresh(4);
  const term = new K.Term(c);
  const ms = K.watch.ms;
  try {
    K.watch.ms = 1;
    const t0 = Date.now();
    const r = term.exec('for i in $(seq 1 100000); do kubectl get po -A >/dev/null; done; echo after');
    const out = r.chunks.map((x) => x.s).join('');
    assert.ok(Date.now() - t0 < 2000, 'прервано быстро');
    assert.ok(/прервана, чтобы не зависла страница/.test(out), out.slice(-300));
    assert.ok(!/after/.test(out), 'остаток строки не выполняется');
    assert.equal(K.watch.until, 0);
  } finally {
    K.watch.ms = ms;
  }
  assert.equal(term.exec('echo ok').chunks.map((x) => x.s).join(''), 'ok\n');
});

test('вставка из Windows: \\r\\n, \\r и неразрывный пробел не подвешивают разбор команды', () => {
  const c = K.Cluster.fresh(4);
  const term = new K.Term(c);
  term.exec('kubectl create clusterrole web-deploy-editor --verb=get,update,patch --resource=deployments.apps --resource-name=web');
  const text = (line) => term.exec(line).chunks.map((x) => x.s).join('');
  // раньше: \r на конце строки — вечный цикл в лексере (страница «не отвечает»)
  for (const line of ['kubectl get clusterrole web-deploy-editor -o yaml\r', 'kubectl get clusterrole web-deploy-editor -o yaml\r\n', 'kubectl get clusterrole web-deploy-editor -o yaml', 'kubectl get\u000b clusterrole\f web-deploy-editor  -o yaml　']) {
    const t0 = Date.now();
    const out = text(line);
    assert.ok(Date.now() - t0 < 1000, JSON.stringify(line));
    assert.match(out, /resourceNames:\n {2}- web\n/, JSON.stringify(line) + '\n' + out);
  }
  for (const s of ['echo a\r', 'echo a ', '\r', ' ', 'x=\r']) assert.doesNotThrow(() => K.sh.lex(s), JSON.stringify(s));
  assert.equal(term.needsMore('echo "a\r\n'), true);
  assert.equal(term.needsMore('ls\r\n'), false);
  // here-doc из буфера Windows: «EOF\r» закрывает его
  assert.match(text("cat <<'EOF' > /root/w.txt\r\nhello\r\nEOF\r\n"), /^$/);
  assert.equal(text('cat /root/w.txt'), 'hello\n');
});

test('kubectl get <имя> -o yaml|json: не найдено ни одного — только ошибка, без пустого List (как kubectl)', () => {
  const c = K.Cluster.fresh(4);
  const term = new K.Term(c);
  for (const f of ['yaml', 'json']) {
    const r = term.exec('kubectl get clusterrole nope -o ' + f);
    const out = r.chunks.filter((x) => !x.err).map((x) => x.s).join('');
    assert.equal(out, '', f);
    assert.match(r.chunks.map((x) => x.s).join(''), /Error from server \(NotFound\): clusterroles.rbac.authorization.k8s.io "nope" not found/);
  }
  // без имён пустой список печатается, как у kubectl
  assert.match(term.exec('kubectl get po -n empty-ns -o yaml').chunks.map((x) => x.s).join(''), /items: \[\]\nkind: List/);
  // одно имя найдено из двух — List с ним и ошибка про второе
  assert.match(term.exec('kubectl get clusterrole nope admin -o yaml').chunks.map((x) => x.s).join(''), /kind: List[\s\S]*"nope" not found/);
});
