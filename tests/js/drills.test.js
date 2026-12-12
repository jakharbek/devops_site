/* Тренажёры по командам kubectl (lab/engine/drills.js): каждая команда и подкоманда справочника kubectl/
 * имеет задания; каждое задание после подготовки не решено, а после эталонного решения — решено, в том числе
 * проверка «решено нужной командой»; сеансы, ссылки на статьи и журнал вызовов kubectl. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const ENGINE = ['i18n', 'util', 'yaml', 'jq', 'schema', 'sh', 'cluster', 'runtime', 'gateway', 'printers', 'kustomize', 'helm', 'kubectl', 'vim', 'busyvi', 'term', 'tasks', 'gen', 'drills'];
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
