/* Программа (assets/js/course.js): части, уроки, папки и переводы согласованы. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSite, exists } = require('../helpers.cjs');

const DV = loadSite('ru');
const { PARTS, LESSONS, TR } = DV.course.source;

test('части пронумерованы подряд с 1, у каждой есть название и описание', () => {
  assert.ok(PARTS.length > 0);
  PARTS.forEach((p, i) => {
    assert.equal(p.id, i + 1, 'номер части');
    assert.ok(p.title && p.summary, 'часть ' + p.id + ': название и описание');
  });
});

test('уроки: номер «часть.порядок», часть существует, номера не повторяются', () => {
  const seen = new Set();
  for (const l of LESSONS) {
    assert.match(l.id, /^\d+\.\d+$/, 'номер урока ' + l.id);
    assert.equal(Number(l.id.split('.')[0]), l.part, 'урок ' + l.id + ' лежит в части ' + l.part);
    assert.ok(PARTS.some((p) => p.id === l.part), 'часть урока ' + l.id);
    assert.ok(!seen.has(l.id), 'повтор номера ' + l.id);
    seen.add(l.id);
    assert.ok(['ready', 'draft', 'soon'].includes(l.status), 'статус урока ' + l.id);
    assert.ok(l.title && l.short, 'название урока ' + l.id);
  }
});

test('у готового урока есть страница, цели, уровень и время', () => {
  for (const l of DV.course.ready()) {
    const folder = 'lesson_' + l.id.replace('.', '_');
    assert.ok(exists('lessons/' + folder + '/index.html'), 'страница урока ' + l.id);
    assert.ok(l.subtitle && l.summary, 'подзаголовок и описание урока ' + l.id);
    assert.ok(l.level >= 1 && l.level <= 4, 'уровень урока ' + l.id);
    assert.ok(l.minutes > 0, 'время урока ' + l.id);
    assert.ok(Array.isArray(l.objectives) && l.objectives.length, 'цели урока ' + l.id);
  }
});

test('переводы: каждая часть и каждый готовый переведённый урок есть в en и uz', () => {
  for (const lang of ['en', 'uz']) {
    assert.ok(TR[lang].site.title && TR[lang].site.subtitle, lang + ': название сайта');
    for (const p of PARTS) assert.ok(TR[lang].parts[p.id] && TR[lang].parts[p.id].title && TR[lang].parts[p.id].summary, lang + ': часть ' + p.id);
    for (const l of LESSONS.filter((x) => x.status === 'ready' && !x.ruOnly)) {
      const t = TR[lang].lessons[l.id];
      assert.ok(t && t.title && t.short && t.subtitle && t.summary, lang + ': урок ' + l.id);
      assert.equal((t.objectives || []).length, l.objectives.length, lang + ': цели урока ' + l.id);
      assert.ok(exists(lang + '/lessons/lesson_' + l.id.replace('.', '_') + '/index.html'), lang + ': страница урока ' + l.id);
    }
  }
});

test('ссылки программы: адреса уроков и главной на трёх языках', () => {
  assert.equal(DV.course.href('2.3', '../../'), '../../lessons/lesson_2_3/index.html');
  assert.equal(DV.course.href('2.3', '', 'en'), 'en/lessons/lesson_2_3/index.html');
  assert.equal(DV.course.home('../', 'uz'), '../uz/index.html');
  assert.equal(DV.course.home('', 'ru'), 'index.html');
});

test('на en и uz урок без перевода показан как «скоро»', () => {
  const en = loadSite('en');
  for (const l of en.course.lessons) if (l.ruOnly || !TR.en.lessons[l.id]) assert.notEqual(l.status, 'ready', l.id);
  loadSite('ru');
});
