/* Эмулятор Kubernetes (lab/): движок, kubectl, терминал и каждая задача — сломано до решения, зачтено после. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT, read, exists } = require('../helpers.cjs');

const ENGINE = ['util', 'yaml', 'jq', 'schema', 'sh', 'cluster', 'runtime', 'gateway', 'printers', 'kustomize', 'helm', 'kubectl', 'term', 'tasks'];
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
