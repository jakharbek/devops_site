/* Ссылки: каждый локальный href/src на страницах ведёт на существующий файл, якоря на главной есть. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { read, exists, htmlFiles } = require('../helpers.cjs');

test('локальные ссылки и ресурсы страниц существуют', () => {
  const missing = [];
  for (const f of htmlFiles()) {
    const html = read(f);
    for (const m of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      const url = m[1];
      if (/^(https?:|mailto:|#|data:|javascript:)/.test(url)) continue;
      const clean = url.split('#')[0].split('?')[0];
      if (!clean) continue;
      const target = clean.startsWith('/') ? clean.slice(1) : path.posix.normalize(path.posix.join(path.posix.dirname(f), clean));
      if (!exists(target || 'index.html')) missing.push(f + ' → ' + url);
    }
  }
  assert.deepEqual(missing, []);
});

test('главная: якоря шапки (#program, #howto) есть на всех языках', () => {
  for (const f of ['index.html', 'en/index.html', 'uz/index.html']) {
    const html = read(f);
    for (const id of ['program', 'howto', 'parts', 'loop', 'loop-caption', 'hero-art', 'start']) assert.match(html, new RegExp('id="' + id + '"'), f + ' #' + id);
  }
});

test('каждая страница подключает boot.js и site.css и задаёт язык', () => {
  for (const f of htmlFiles()) {
    const html = read(f);
    assert.match(html, /<html lang="(ru|en|uz)"/, f);
    assert.match(html, /assets\/js\/boot\.js/, f);
    assert.match(html, /assets\/css\/site\.css/, f);
    assert.match(html, /<meta name="viewport"/, f);
  }
});
