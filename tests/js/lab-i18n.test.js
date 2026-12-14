/* Эмулятор на трёх языках: у каждой русской строки (RU('…') и тексты задач) есть перевод en и uz,
 * в переводах нет кириллицы, страницы en/lab и uz/lab подключают свой словарь, задачи решаются на любом языке. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT, read } = require('../helpers.cjs');

const ENGINE = ['i18n', 'util', 'yaml', 'jq', 'schema', 'sh', 'cluster', 'runtime', 'gateway', 'printers', 'kustomize', 'helm', 'kubectl', 'kref', 'vim', 'busyvi', 'term', 'tasks', 'gen', 'drills', 'vimdrills'];
delete globalThis.DV;
require(path.join(ROOT, 'lab/engine/i18n.js'));
require(path.join(ROOT, 'lab/i18n/en.js'));
require(path.join(ROOT, 'lab/i18n/uz.js'));
for (const f of ENGINE.slice(1)) require(path.join(ROOT, 'lab/engine', f + '.js'));
const K = globalThis.DV.k8s;
const CYR = /[Ѐ-ӿ]/;
const FILES = ['lab/lab.js', ...ENGINE.map((f) => 'lab/engine/' + f + '.js')];

/** Строковые литералы — первые аргументы RU(…) в исходниках. */
function ruLiterals() {
  const out = new Map();
  const re = /\bRU\(\s*('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")\s*[,)]/g;
  for (const f of FILES) {
    const src = read(f);
    for (const m of src.matchAll(re)) out.set(Function('return ' + m[1])(), f);
  }
  return out;
}

/** Тексты задач, которые видит ученик (переводятся K.tasks.localize). */
function taskTexts() {
  const out = new Set();
  for (const t of K.tasks.list) {
    out.add(t._src.title);
    out.add(t._src.story);
    t._src.hints.forEach((h) => out.add(h));
    t.checks.forEach((ch) => out.add(ch.src));
  }
  return out;
}

test('каждая строка RU(…) и каждый текст задачи переведены на en и uz', () => {
  const lits = ruLiterals();
  assert.ok(lits.size > 500, 'найдено строк: ' + lits.size);
  const all = [...lits.keys(), ...taskTexts()].filter((s) => CYR.test(s));
  for (const lang of ['en', 'uz']) {
    const miss = all.filter((s) => !K.i18n.has(lang, s));
    assert.deepEqual(miss.slice(0, 10), [], lang + ': нет перевода (' + miss.length + ')');
    const used = new Set([...lits.keys(), ...taskTexts()]);
    const stale = Object.keys(K.i18n.dicts[lang]).filter((s) => !used.has(s));
    assert.deepEqual(stale.slice(0, 10), [], lang + ': перевод строки, которой больше нет в коде (' + stale.length + ')');
  }
});

test('в переводах нет кириллицы, пробелы по краям — как в русском источнике', () => {
  for (const lang of ['en', 'uz']) {
    for (const [s, v] of Object.entries(K.i18n.dicts[lang])) {
      assert.ok(!CYR.test(v), lang + ': кириллица в переводе «' + v.slice(0, 80) + '»');
      assert.equal(v.match(/^\s*/)[0], s.match(/^\s*/)[0], lang + ': начало «' + s.slice(0, 60) + '»');
      assert.equal(v.match(/\s*$/)[0], s.match(/\s*$/)[0], lang + ': конец «' + s.slice(0, 60) + '»');
    }
  }
});

test('узбекский: o‘ и g‘ через U+2018, без апострофов-заменителей', () => {
  for (const v of Object.values(K.i18n.dicts.uz)) {
    assert.ok(!/[oOgG]['`ʻ]/.test(v.replace(/<code>.*?<\/code>|`[^`]*`/g, '')), 'o‘/g‘: «' + v.slice(0, 80) + '»');
  }
});

test('страницы en/lab и uz/lab: язык, словарь сразу после i18n.js, те же модули, что у ru', () => {
  const ru = /data-scripts="([^"]+)"/.exec(read('lab/index.html'))[1].split(',');
  for (const lang of ['en', 'uz']) {
    const html = read(lang + '/lab/index.html');
    assert.match(html, new RegExp('<html lang="' + lang + '"'));
    assert.match(html, /data-root="\.\.\/\.\.\/"/);
    const list = /data-scripts="([^"]+)"/.exec(html)[1].split(',');
    const want = ru.map((f) => '../../lab/' + f);
    want.splice(1, 0, '../../lab/i18n/' + lang + '.js');
    assert.deepEqual(list, want);
    assert.ok(!CYR.test(html), lang + '/lab/index.html без кириллицы');
    assert.match(html, /hreflang="ru" href="https:\/\/devops\.javharbek\.uz\/lab\/"/);
  }
  assert.match(read('lab/lab.js'), /alt: \{ ru: 'lab\/', en: 'en\/lab\/', uz: 'uz\/lab\/' \}/);
});

test('на английском и узбекском задачи переведены и решаются так же', () => {
  for (const lang of ['en', 'uz']) {
    K.i18n.setLang(lang);
    assert.equal(K.i18n.lang, lang);
    for (const t of K.tasks.list) {
      assert.ok(!CYR.test(t.title + t.story + t.hints.join('') + t.checks.map((c) => c.text).join('')), lang + ': ' + t.id);
    }
    // несколько задач целиком: поломка → решение → все проверки
    for (const t of K.tasks.list.filter((x, i) => i % 9 === 0)) {
      const c = K.tasks.prepare(t, 7);
      assert.ok(K.tasks.runChecks(c, t).some((r) => !r.ok && !CYR.test(r.why)), lang + ' ' + t.id + ': до решения');
      const term = new K.Term(c);
      for (const line of t.solution) {
        term.exec(line);
        c.tick(5);
      }
      c.tick(60);
      const res = K.tasks.runChecks(c, t);
      assert.ok(res.every((r) => r.ok === true), lang + ' ' + t.id + ': ' + JSON.stringify(res.filter((r) => r.ok !== true)));
    }
    // сообщения движка — на языке страницы
    const out = new K.Term(K.Cluster.fresh(1)).exec('kubectl proxy').chunks.map((x) => x.s).join('');
    assert.match(out, /emul/, lang + ': ' + out);
    assert.ok(!CYR.test(out), lang + ': ' + out);
  }
  K.i18n.setLang('ru');
  assert.ok(CYR.test(K.tasks.list[0].title));
});

test('склонение: en — одна/много, uz — одна форма', () => {
  K.i18n.setLang('en');
  assert.equal(K.i18n.plural(1, 'задача', 'задачи', 'задач'), K.RU('задача'));
  assert.equal(K.i18n.plural(5, 'задача', 'задачи', 'задач'), K.RU('задач'));
  K.i18n.setLang('uz');
  assert.equal(K.i18n.plural(5, 'задача', 'задачи', 'задач'), K.RU('задача'));
  K.i18n.setLang('ru');
  assert.equal(K.i18n.plural(3, 'задача', 'задачи', 'задач'), 'задачи');
});
