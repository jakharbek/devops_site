/* Эмулятор Kubernetes (lab/): движок, kubectl, терминал и каждая задача — сломано до решения, зачтено после. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT, read, exists } = require('../helpers.cjs');

const ENGINE = ['util', 'yaml', 'schema', 'sh', 'cluster', 'runtime', 'printers', 'kubectl', 'term', 'tasks'];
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
