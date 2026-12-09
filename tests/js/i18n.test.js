/* Языки: тексты интерфейса и страницы en/uz повторяют русские полностью. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadSite, read, exists, htmlFiles, visibleText, skeleton } = require('../helpers.cjs');

const DV = loadSite('ru');
const S = DV.i18n.strings;

function keys(obj, pre = '') {
  return Object.keys(obj).sort().flatMap((k) => (obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k]) ? keys(obj[k], pre + k + '.') : [pre + k]));
}

test('тексты интерфейса: в en и uz те же ключи, что в ru', () => {
  for (const lang of ['en', 'uz']) assert.deepEqual(keys(S[lang]), keys(S.ru), lang);
});

test('тексты интерфейса en и uz — без кириллицы', () => {
  for (const lang of ['en', 'uz']) {
    const flat = JSON.stringify(S[lang], (k, v) => (typeof v === 'function' ? v('1', '2', '3') + '' : v));
    assert.doesNotMatch(flat, /[А-Яа-яЁё]/, lang);
  }
});

const pairs = htmlFiles().filter((f) => /^(en|uz)\//.test(f)).map((f) => ({ f, ru: f.replace(/^(en|uz)\//, '') }));

test('у каждой страницы en/uz есть русский оригинал', () => {
  assert.ok(pairs.length >= 2);
  for (const p of pairs) assert.ok(exists(p.ru), p.f + ' → ' + p.ru);
});

test('страницы en/uz: та же разметка, что у русской (id, class, data-*)', () => {
  for (const p of pairs) assert.deepEqual(skeleton(read(p.f)), skeleton(read(p.ru)), p.f);
});

test('страницы en/uz: верный lang и текст без кириллицы', () => {
  for (const p of pairs) {
    const html = read(p.f);
    const lang = p.f.slice(0, 2);
    assert.match(html, new RegExp('<html lang="' + lang + '"'), p.f);
    const cyr = visibleText(html).match(/[А-Яа-яЁё]+/g);
    assert.equal(cyr, null, p.f + ': ' + (cyr || []).slice(0, 5).join(' '));
  }
});

test('подписи петли DevOps и о программе — на трёх языках', () => {
  const home = require('node:fs').readFileSync(require('node:path').join(__dirname, '../../assets/js/home.js'), 'utf8');
  for (const lang of ['ru', 'en', 'uz']) assert.match(home, new RegExp('\\n    ' + lang + ': \\{\\n      names:'), lang);
});
