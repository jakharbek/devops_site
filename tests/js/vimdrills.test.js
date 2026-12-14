/* Тренажёр vim и vi (lab/engine/vimdrills.js): каждое задание после подготовки не решено, а после эталонных
 * нажатий в настоящем редакторе эмулятора (K.Vim, K.BusyVi) — решено, на трёх языках; правка засчитывается,
 * только если файл записан из vim/vi (журнал c.sim.vimlog); формат DOS; задания от ИИ проверяются прогоном. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const ENGINE = ['i18n', 'util', 'yaml', 'jq', 'schema', 'sh', 'cluster', 'runtime', 'gateway', 'printers', 'kustomize', 'helm', 'kubectl', 'kref', 'vim', 'busyvi', 'term', 'tasks', 'gen', 'drills', 'vimdrills'];
delete globalThis.DV;
require(path.join(ROOT, 'lab/engine/i18n.js'));
require(path.join(ROOT, 'lab/i18n/en.js'));
require(path.join(ROOT, 'lab/i18n/uz.js'));
for (const f of ENGINE.slice(1)) require(path.join(ROOT, 'lab/engine', f + '.js'));
const K = globalThis.DV.k8s;
const V = K.vimdrills;
const CYR = /[Ѐ-ӿ]/;

/** Все задания: цель × шаблон. */
const ALL = V.TARGETS.flatMap((t) => (V.TPL[t.id] || []).map((fn, k) => [t.id, k]));

function solveAndCheck(id, seed) {
  const t = V.task(id);
  assert.ok(t, 'нет задания ' + id);
  const c = V.prepare(t, seed);
  const before = K.tasks.runChecks(c, t);
  assert.ok(before.some((x) => !x.ok), id + ': после подготовки уже решено');
  const log = V.solve(c, t);
  const after = K.tasks.runChecks(c, t);
  const bad = after.filter((x) => !x.ok);
  assert.deepEqual(bad.map((x) => x.text + ': ' + x.why), [], id + ' (' + t.title + ') не решено эталоном:\n' + log.join('\n').slice(-1500));
  return t;
}

test('темы: у каждой цели есть задания, группы покрывают все цели, шпаргалка и названия на трёх языках', () => {
  const vim = V.TARGETS.filter((t) => t.id.startsWith('vim/'));
  const vi = V.TARGETS.filter((t) => t.id.startsWith('vi/'));
  assert.ok(vim.length >= 13 && vi.length >= 2, 'тем vim ' + vim.length + ', vi ' + vi.length);
  assert.ok(ALL.length >= 50, 'заданий ' + ALL.length);
  for (const lang of ['ru', 'en', 'uz']) {
    K.i18n.setLang(lang);
    const grouped = V.groups().flatMap((g) => g[1]);
    for (const t of V.TARGETS) {
      assert.ok(grouped.includes(t.parent || t.id), t.id + ' нет в группах');
      assert.ok(V.pool(t.id).length >= 1, 'нет заданий у ' + t.id);
      if (t.parent) assert.ok((V.TPL[t.id] || []).length >= 2, 'у ' + t.id + ' меньше двух шаблонов');
      assert.ok(V.title(t.id), 'название ' + t.id);
      assert.ok(V.cheat(t.id).length >= 2, 'шпаргалка ' + t.id);
      if (lang !== 'ru') {
        assert.ok(!CYR.test(V.title(t.id) + V.label(t.id)), lang + ': кириллица в названии ' + t.id);
        for (const [k, d] of V.cheat(t.id)) assert.ok(!CYR.test(k + d), lang + ': кириллица в шпаргалке ' + t.id + ': ' + d);
      }
    }
  }
  K.i18n.setLang('ru');
});

test('id задания: формат, кэш, отказ на чужие id', () => {
  const t = V.task('vd:vim/edit:0:5');
  assert.equal(t, V.task('vd:vim/edit:0:5'));
  assert.equal(t.track, 'vim');
  assert.equal(t.drill, 'vim/edit');
  assert.equal(t.vim, 'vim');
  assert.ok(t.golf > 0, 'эталон в нажатиях');
  assert.equal(V.task('vd:vim/edit:999:1'), null);
  assert.equal(V.task('vd:vim/nope:0:1'), null);
  assert.equal(V.task('kd:scale:0:1'), null);
  assert.equal(V.task('vim'), null);
  assert.equal(V.task('vd:vi/busybox:0:3').vim, 'vi');
});

for (const [lang, seeds] of [['ru', [1, 7]], ['en', [3]], ['uz', [5]]]) {
  test('каждое задание (' + lang + '): до решения не решено, после эталонных нажатий — решено', () => {
    K.i18n.setLang(lang);
    try {
      for (const [target, k] of ALL) {
        for (const seed of seeds) {
          const t = solveAndCheck('vd:' + target + ':' + k + ':' + seed, seed);
          assert.ok(t.golf > 0, t.id + ': эталон без нажатий');
          assert.ok(t.solution.some((l) => l.startsWith('# vim: ')), t.id + ': решение без клавиш');
          assert.ok(t.hints.length >= 2 && t.explain, t.id + ': подсказки и разбор');
          if (lang !== 'ru') {
            const text = [t.title, t.story, t.explain, ...t.hints, ...t.checks.map((x) => x.text)].join('\n');
            assert.ok(!CYR.test(text), lang + ' ' + t.id + ': кириллица — ' + (text.match(/.{0,40}[Ѐ-ӿ].{0,40}/) || [''])[0]);
          }
        }
      }
    } finally {
      K.i18n.setLang('ru');
    }
  });
}

test('засчитывается только правка из vim/vi: echo и sed -i не считаются', () => {
  const t = V.task('vd:vim/edit:0:4');
  const c = V.prepare(t, 4);
  const term = new K.Term(c);
  const file = /vim (\S+)/.exec(t.solution[0])[1];
  // запишем ровно ожидаемый файл без редактора: проверка содержимого пройдёт, «сохранено в vim» — нет
  const ok = V.prepare(t, 4);
  V.solve(ok, t);
  const want = ok.hostFs('controlplane').read(file);
  c.hostFs('controlplane').write(file, want);
  term.exec('sed -i "s/x/x/" ' + file);
  const r = K.tasks.runChecks(c, t);
  assert.ok(r[0].ok, 'содержимое совпадает');
  assert.ok(!r[1].ok && /vim/.test(r[1].why), 'без vim не засчитано: ' + r[1].why);
});

test('журнал vim/vi: запись из vim, из BusyBox vi в контейнере; сохраняется вместе с кластером', () => {
  const t = V.task('vd:vi/busybox:0:2');
  const c = V.prepare(t, 2);
  assert.deepEqual(c.sim.vimlog, []);
  V.solve(c, t);
  const e = c.sim.vimlog.find((x) => x.editor === 'vi');
  assert.ok(e && e.pod && e.path, 'запись BusyBox vi в журнале');
  const c2 = K.Cluster.fromJSON(JSON.parse(JSON.stringify(c.toJSON())));
  assert.deepEqual(c2.sim.vimlog, c.sim.vimlog);
});

test('формат DOS: файл с CR LF открывается как [dos], ZZ сохраняет CR LF, :set ff=unix убирает их', () => {
  const files = { '/root/a.env': 'A=1\r\nB=2\r\n' };
  const io = { cwd: '/root', home: '/root', env: {}, read: (p) => (p in files ? files[p] : null), exists: (p) => p in files, isDir: (p) => p === '/root', list: () => [], canWrite: () => null, write: (p, s) => ((files[p] = s), null), shell: () => ({ out: '', code: 0 }) };
  let v = new K.Vim({ path: '/root/a.env', text: files['/root/a.env'], io, rows: 20, cols: 80 });
  assert.equal(v.opts.fileformat, 'dos');
  v.feed('A3<Esc>ZZ');
  assert.equal(files['/root/a.env'], 'A=13\r\nB=2\r\n');
  v = new K.Vim({ path: '/root/a.env', text: files['/root/a.env'], io, rows: 20, cols: 80 });
  v.feed(':set ff=unix<CR>ZZ');
  assert.equal(files['/root/a.env'], 'A=13\nB=2\n');
  // смешанный файл — не dos: ^M видны и убираются заменой
  files['/root/b.env'] = 'A=1\r\nB=2\n';
  v = new K.Vim({ path: '/root/b.env', text: files['/root/b.env'], io, rows: 20, cols: 80 });
  assert.equal(v.opts.fileformat, 'unix');
  v.feed(':%s/\\r$//<CR>:wq<CR>');
  assert.equal(files['/root/b.env'], 'A=1\nB=2\n');
});

test('сравнение файлов: первое отличие, CR и хвостовые пробелы названы явно', () => {
  K.i18n.setLang('ru');
  assert.equal(V.compare('a\nb\n', 'a\nb\n', '/f'), true);
  assert.match(V.compare('a\nb \n', 'a\nb\n', '/f'), /строка 2/);
  assert.match(V.compare('a\r\nb\r\n', 'a\nb\n', '/f'), /\^M|CR/);
  assert.match(V.compare(null, 'a\n', '/f'), /нет/);
  const h = V.diffHtml('/f', 'a\nb\n', 'a\nc\n');
  assert.match(h, /lab-vdiff/);
  assert.ok(!/<script/i.test(V.diffHtml('/f', '<script>\n', 'x\n')), 'текст файла экранирован');
});

test('сеанс тренажёра: размер, разные темы, детерминированность', () => {
  const s = V.session('vim', 42);
  assert.equal(s.ids.length, 8);
  assert.deepEqual(s, V.session('vim', 42));
  assert.ok(new Set(s.ids.map((x) => x.split(':')[1])).size >= 6, 'темы по кругу');
  assert.equal(s.pass, 80);
  for (const id of s.ids) assert.ok(V.task(id), id);
  const one = V.session('vim/macro', 1);
  assert.ok(one.ids.length === 5 && one.ids.every((x) => x.startsWith('vd:vim/macro:')));
  assert.ok(V.session('vi', 3).ids.every((x) => x.startsWith('vd:vi/')));
});

const GOOD = {
  title: 'Порт сервиса',
  level: 1,
  minutes: 2,
  topic: 'cw',
  story: 'Откройте `/root/svc.yaml` и поставьте порт 8080.',
  file: '/root/svc.yaml',
  before: 'kind: Service\nport: 80\n',
  after: 'kind: Service\nport: 8080\n',
  keys: 'j$ciw8080<Esc>:wq<CR>',
  hints: ['ciw меняет слово'],
  explain: 'ciw — объект «слово».',
};

test('задания от ИИ: верное принимается, неверные клавиши и пути отклоняются с понятной причиной', () => {
  const ok = V.aiCheck(GOOD, 'vim/edit', 1);
  assert.deepEqual(ok.errors, []);
  assert.ok(ok.ok);
  const t = V.aiCompile(ok.spec, { id: 'vai-x-0', drill: 'vim/edit', set: 'vsx' });
  assert.equal(t.vim, 'vim');
  assert.ok(t.ai && t.hints.length >= 2);
  const wrong = V.aiCheck({ ...GOOD, keys: 'j$ciw8081<Esc>:wq<CR>' }, 'vim/edit', 1);
  assert.ok(!wrong.ok && wrong.errors.some((e) => /after/.test(e)), wrong.errors.join('; '));
  const open = V.aiCheck({ ...GOOD, keys: 'j$ciw8080<Esc>' }, 'vim/edit', 1);
  assert.ok(!open.ok && open.errors.some((e) => /:wq/.test(e)));
  const pathBad = V.aiCheck({ ...GOOD, file: '/etc/passwd' }, 'vim/edit', 1);
  assert.ok(!pathBad.ok && pathBad.errors.some((e) => /file/.test(e)));
  // BusyBox vi: файл в контейнере, текстовых объектов нет — ciw не сработает
  const vi = { ...GOOD, file: '/etc/app/svc.conf', keys: 'j$cw8080<Esc>:wq<CR>' };
  // cw с конца слова в BusyBox заменит только последний символ — эталон должен вести к началу слова
  const viOk = V.aiCheck({ ...vi, keys: 'jWcw8080<Esc>:wq<CR>' }, 'vi/busyedit', 1);
  assert.deepEqual(viOk.errors, []);
  const viObj = V.aiCheck({ ...vi, keys: 'j$ciw8080<Esc>:wq<CR>' }, 'vi/busyedit', 1);
  assert.ok(!viObj.ok, 'ciw в BusyBox vi не работает');
});

test('задания от ИИ: промпт, разбор ответа, наборы из хранилища', () => {
  for (const id of ['vim', 'vim/macro', 'vi']) {
    const m = V.aiMessages(id, V.aiRequest(id, { count: 8, level: 0, note: 'про YAML' }), { k: 1, of: 2, levels: [2, 3, 3, 1] });
    const size = m.reduce((s, x) => s + x.content.length, 0);
    assert.ok(size < 22000, id + ': запрос ' + size + ' символов');
    assert.match(m[0].content, /keys/);
  }
  assert.deepEqual(V.aiLevels(5, 0), [1, 1, 2, 2, 3]);
  assert.equal(V.aiParse('```json\n{"tasks":[{"a":1}]}\n```').length, 1);
  assert.throws(() => V.aiParse('{"x":1}'));
  const sets = V.aiClean([
    { id: 'vs1abc', at: 1, drill: 'vim/edit', level: 0, items: [{ id: 'vai-1abc-0', spec: GOOD }, { id: 'bad', spec: GOOD }], fill: ['vd:vim/edit:0:1', 'kd:scale:0:1'] },
    { id: 'kd-zzz', drill: 'vim', items: [{ id: 'vai-z-0', spec: GOOD }] },
    { id: 'vs2', drill: 'vim/nope', items: [{ id: 'vai-2-0', spec: GOOD }] },
    null,
    'x',
  ]);
  assert.equal(sets.length, 1);
  assert.equal(sets[0].items.length, 1);
  assert.deepEqual(sets[0].fill, ['vd:vim/edit:0:1']);
  const fill = V.aiFill('vim/edit', [1, 3], 9);
  assert.equal(fill.length, 2);
  assert.ok(fill.every((x) => V.task(x)));
  const s = V.aiSession(sets[0], (id) => V.task(id) || { minutes: 3 });
  assert.equal(s.ids.length, 2);
  assert.equal(s.track, 'vim');
});
