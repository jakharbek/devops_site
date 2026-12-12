/* Тренажёры по командам kubectl (lab/engine/drills.js): каждая команда и подкоманда справочника kubectl/
 * имеет задания; каждое задание после подготовки не решено, а после эталонного решения — решено, в том числе
 * проверка «решено нужной командой»; сеансы, ссылки на статьи и журнал вызовов kubectl. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const ENGINE = ['i18n', 'util', 'yaml', 'jq', 'schema', 'sh', 'cluster', 'runtime', 'gateway', 'printers', 'kustomize', 'helm', 'kubectl', 'kref', 'vim', 'busyvi', 'term', 'tasks', 'gen', 'drills'];
for (const f of ENGINE) require(path.join(ROOT, 'lab/engine', f + '.js'));
const K = globalThis.DV.k8s;
const D = K.drills;

test('у каждой команды и подкоманды справочника kubectl есть тренажёр, ссылки ведут на существующие разделы', () => {
  const help = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/kubectl/help.json'), 'utf8'));
  const tops = help.groups.flatMap((g) => g.commands);
  const ids = D.TARGETS.filter((t) => !t.parent).map((t) => t.id);
  const grouped = D.GROUPS.flatMap((g) => g[1]);
  assert.deepEqual([...grouped].sort(), [...ids].sort(), 'каждая команда — в одной группе');
  for (const id of ids) assert.ok(D.TITLES[id], 'название статьи для ' + id);
  assert.ok(tops.length >= 40, 'команд в справке kubectl: ' + tops.length);
  for (const c of tops) assert.ok(D.BY[c], 'нет тренажёра для kubectl ' + c);
  for (const t of D.TARGETS) {
    assert.ok(D.pool(t.id).length >= 1, 'нет заданий для ' + t.id);
    assert.ok((D.TPL[t.id] || []).length >= 1, 'нет собственных заданий у ' + t.id);
    const [file, anchor] = D.article(t.id).split('#');
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
    if (anchor) assert.ok(html.includes('id="' + anchor + '"'), t.id + ': нет раздела #' + anchor + ' в ' + file);
  }
  const subs = D.TARGETS.filter((t) => t.parent).length;
  assert.ok(D.TARGETS.length - subs >= 44 && subs >= 65, 'команд ' + (D.TARGETS.length - subs) + ', подкоманд ' + subs);
});

test('задание: id воспроизводит задачу, критерий «решено командой», подсказка с командой', () => {
  const t = D.task('kd:scale:0:42');
  assert.equal(t, D.task('kd:scale:0:42'), 'кэш');
  assert.equal(t.track, 'drill');
  assert.equal(t.drill, 'scale');
  assert.match(t.checks[t.checks.length - 1].text, /^Решено командой kubectl scale$/);
  assert.match(t.hints[0], /kubectl scale/);
  assert.equal(D.task('kd:scale:999:1'), null);
  assert.equal(D.task('kd:nope:0:1'), null);
  assert.equal(D.task('scale'), null);
});

test('журнал kubectl: засчитывается только успешный вызов нужной команды, алиасы ресурсов — тоже', () => {
  const c = K.Cluster.fresh(3);
  c.tick(20);
  c.sim.kclog = [];
  const term = new K.Term(c);
  term.exec('kubectl create deploy web --image=nginx:1.27');
  assert.ok(D.used(c, 'create deployment'), 'deploy → deployment');
  assert.ok(!D.used(c, 'scale'));
  term.exec('kubectl scale deploy nope --replicas=2');
  assert.ok(!D.used(c, 'scale'), 'ошибка не засчитывается');
  term.exec('kubectl scale deploy web --replicas=2');
  assert.ok(D.used(c, 'scale'));
  term.exec('kubectl auth can-i delete nodes --as=system:serviceaccount:default:default');
  assert.ok(D.used(c, 'auth can-i'), 'can-i с ответом «no» — нормальный ответ');
  term.exec('kubectl config use-context kubernetes-admin@kubernetes');
  assert.ok(D.used(c, 'config use-context'));
  // журнал переживает сохранение кластера (кластер вопроса экзамена хранится в localStorage)
  const back = K.Cluster.fromJSON(JSON.parse(JSON.stringify(c.toJSON())));
  assert.ok(D.used(back, 'scale'));
});

test('сеанс тренажёра: размер, время, проходной балл, задания из подкоманд', () => {
  const s = D.session('rollout', 7);
  assert.equal(s.track, 'drill');
  assert.equal(s.drill, 'rollout');
  assert.equal(s.ids.length, 8);
  assert.equal(s.pass, D.PASS);
  assert.ok(s.minutes >= 5 && s.minutes % 5 === 0);
  assert.ok(new Set(s.ids.map((id) => D.task(id).drill)).size >= 5, 'задания разных подкоманд');
  for (const id of s.ids) assert.ok(D.task(id), id);
  assert.deepEqual(D.session('rollout', 7), s, 'зерно воспроизводит сеанс');
  assert.equal(D.session('scale', 1).ids.length, 5);
  assert.throws(() => D.session('nope', 1));
});

// Каждый шаблон на двух зёрнах: до решения хотя бы один критерий не выполнен, после эталона — все,
// в том числе «решено командой». Так тренажёр не засчитает пустую работу и не провалит верную.
test('каждое задание каждого тренажёра решается своим эталоном', () => {
  const fails = [];
  let n = 0;
  for (const [target, list] of Object.entries(D.TPL)) {
    list.forEach((fn, k) => {
      for (const sd of [k + 3, 101 + target.length]) {
        const id = 'kd:' + target + ':' + k + ':' + sd;
        n++;
        try {
          const t = D.task(id);
          const c = D.prepare(t, 7 + sd);
          if (K.tasks.runChecks(c, t).every((r) => r.ok)) fails.push(id + ': решено до начала');
          D.solve(c, t);
          const bad = K.tasks.runChecks(c, t).filter((r) => !r.ok);
          if (bad.length) fails.push(id + ': ' + bad.map((r) => r.text + ' — ' + r.why).join('; '));
        } catch (e) {
          fails.push(id + ': ' + e.message);
        }
      }
    });
  }
  assert.ok(n >= 400, 'прогонов: ' + n);
  assert.deepEqual(fails, []);
});

test('справочник kubectl/: у каждой статьи и подкоманды — ссылка на её тренажёр', () => {
  const index = fs.readFileSync(path.join(ROOT, 'kubectl/index.html'), 'utf8');
  assert.ok(index.includes('../lab/index.html#drills'), 'оглавление ведёт к списку тренажёров');
  for (const t of D.TARGETS) {
    const file = D.article(t.id).split('#')[0];
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.ok(html.includes('href="../../lab/index.html#drill:' + t.id + '"'), file + ': нет ссылки на тренажёр ' + t.id);
  }
});

/* ------------------------------ задания тренажёра от ИИ ------------------------------ */
require(path.join(ROOT, 'lab/engine/kref.js'));
const GOOD = {
  title: 'Четыре реплики', level: 1, minutes: 3, topic: '--replicas',
  story: 'В namespace `web` есть Deployment `api`. Сделайте **4** реплики.',
  setup: ['kubectl create namespace web', 'kubectl -n web create deployment api --image=nginx:1.27'],
  checks: [{ text: '4 реплики', cmd: "kubectl -n web get deploy api -o jsonpath='{.spec.replicas}'", op: 'equals', value: '4' }],
  hints: ['Флаг `--replicas`.'], solution: ['kubectl -n web scale deployment api --replicas=4'], explain: '`kubectl scale` меняет `spec.replicas`.',
};

test('kref.js: справка kubectl для каждой цели тренажёра', () => {
  assert.ok(/^v1\.\d+\.\d+$/.test(K.kref.version));
  for (const t of D.TARGETS) {
    const r = K.kref.commands[t.path];
    assert.ok(r && Array.isArray(r.usage) && Array.isArray(r.flags), 'нет справки: ' + t.path);
  }
  assert.ok(K.kref.commands['scale'].flags.includes('--replicas'));
  assert.ok(D.refText('create/secret').includes('kubectl create secret generic'), 'у подкоманды — справка её подкоманд');
});

test('ИИ: задание принимается, только если решение выполняет нужную команду', () => {
  assert.deepEqual(D.aiCheck(GOOD, 'scale', 1, 0).errors, []);
  const patch = Object.assign({}, GOOD, { solution: ['kubectl -n web patch deployment api -p \'{"spec":{"replicas":4}}\''] });
  const r = D.aiCheck(patch, 'scale', 1, 0);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /kubectl scale/.test(e) && /kubectl patch/.test(e)), r.errors.join('; '));
  // setup уже даёт результат — поломки нет
  const solved = Object.assign({}, GOOD, { setup: GOOD.setup.concat('kubectl -n web scale deployment api --replicas=4') });
  assert.ok(D.aiCheck(solved, 'scale', 1, 0).errors.some((e) => /уже проходят/.test(e)));
  // команда в setup не засчитывается за ученика: журнал kubectl очищается после подготовки
  const viaSetup = Object.assign({}, GOOD, { setup: GOOD.setup.concat('kubectl -n web scale deployment api --replicas=2'), solution: ['kubectl -n web patch deployment api -p \'{"spec":{"replicas":4}}\''] });
  assert.equal(D.aiCheck(viaSetup, 'scale', 1, 0).ok, false);
  // подкоманда: rollout undo засчитывается в тренажёре rollout, но не в rollout/restart
  const undo = { title: 'Откат', level: 2, minutes: 4, topic: 'undo', story: 'Верните образ `nginx:1.27`.', setup: ['kubectl create namespace web', 'kubectl -n web create deployment api --image=nginx:1.27', 'kubectl -n web set image deploy/api nginx=nginx:1.28'], checks: [{ text: 'образ 1.27', cmd: "kubectl -n web get deploy api -o jsonpath='{.spec.template.spec.containers[0].image}'", op: 'equals', value: 'nginx:1.27' }], hints: [], solution: ['kubectl -n web rollout undo deploy/api'], explain: '' };
  assert.deepEqual(D.aiCheck(undo, 'rollout', 1, 0).errors, []);
  assert.equal(D.aiCheck(undo, 'rollout/restart', 1, 0).ok, false);
});

test('ИИ: задание набора решается и засчитывается как встроенное', () => {
  const spec = D.aiSanitize(GOOD).spec;
  assert.equal(spec.setup[0], 'mkdir -p /opt/answers');
  const t = D.aiCompile(spec, { id: 'kai-x-1', drill: 'scale', set: 'dsx' });
  assert.equal(t.drill, 'scale');
  assert.equal(t.checks[t.checks.length - 1].text, 'Решено командой kubectl scale');
  assert.ok(/kubectl scale/.test(t.hints[0]));
  const c = D.prepare(t, 5);
  assert.ok(K.tasks.runChecks(c, t).every((r) => !r.ok));
  D.solve(c, t);
  assert.ok(K.tasks.runChecks(c, t).every((r) => r.ok));
  const sess = D.aiSession({ id: 'dsx', drill: 'scale', items: [{ id: 'kai-x-1' }], fill: D.aiFill('scale', [1, 2], 3) }, (id) => (id === 'kai-x-1' ? t : D.task(id)));
  assert.equal(sess.ids.length, 3);
  assert.equal(sess.order, 'dsx');
  assert.equal(sess.pass, D.PASS);
  assert.equal(sess.minutes % 5, 0);
});

test('ИИ: сложности, запрос и размер промпта', () => {
  assert.deepEqual(D.aiLevels(3, 0), [1, 2, 3]);
  assert.deepEqual(D.aiLevels(5, 2), [2, 2, 2, 2, 2]);
  assert.equal(D.aiLevels(8, 0).length, 8);
  for (const t of D.TARGETS) {
    const req = D.aiRequest(t.id, { count: 8, level: 0, note: 'x'.repeat(1500) }, new Array(30).fill('Повтор задания'));
    assert.ok(req.includes('kubectl ' + t.path));
    const msgs = D.aiMessages(t.id, req, { levels: [1, 2, 2, 3], k: 1, of: 2 });
    const size = msgs.reduce((s, m) => s + m.content.length, 0);
    // claude-server передаёт запрос командной строкой: весь запрос ≤ 22 000 символов (Windows)
    assert.ok(size < 22000, t.id + ': ' + size);
    assert.ok(msgs[0].content.includes('СПРАВКА kubectl'), t.id);
    const fix = D.aiFixMessages(t.id, req, GOOD, new Array(20).fill('ошибка'.repeat(100)));
    assert.ok(fix.reduce((s, m) => s + m.content.length, 0) < 22000, t.id + ': исправление');
  }
});

test('ИИ: наборы из хранилища проверяются заново', () => {
  const ok = { id: 'dsabc', at: 1, drill: 'scale', level: 0, items: [{ id: 'kai-abc-1', spec: GOOD }], fill: ['kd:scale:0:5', 'kd:nope:0:1'] };
  const out = D.aiClean([ok, null, { id: 'dsx', drill: 'nope', items: [] }, { id: '<b>', drill: 'scale', items: [{ id: 'kai-a-1', spec: GOOD }] }, { id: 'dsy', drill: 'scale', items: [{ id: 'kai-y-1', spec: { title: 1 } }] }, 'x']);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].fill, ['kd:scale:0:5']);
  assert.equal(out[0].items[0].spec.title, GOOD.title);
  assert.deepEqual(D.aiClean({}), []);
});
