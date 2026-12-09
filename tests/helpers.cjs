/* Общие помощники тестов: корень репозитория, загрузка модулей сайта в Node, разбор HTML. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

/** Свежая загрузка core.js + course.js в globalThis.DV (язык lang — как будто это <html lang>). */
function loadSite(lang = 'ru') {
  delete globalThis.DV;
  for (const f of ['assets/js/core.js', 'assets/js/course.js']) delete require.cache[path.join(ROOT, f)];
  globalThis.document = { documentElement: { lang } };
  require(path.join(ROOT, 'assets/js/core.js'));
  require(path.join(ROOT, 'assets/js/course.js'));
  delete globalThis.document;
  return globalThis.DV;
}

/** Все .html файлы сайта (без node_modules и служебных папок). */
function htmlFiles(dir = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'tests' || e.name === 'tools') continue;
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...htmlFiles(rel));
    else if (e.name.endsWith('.html')) out.push(rel.split(path.sep).join('/'));
  }
  return out.sort();
}

/** Текст без <script>, <style> и комментариев — для проверки языка. */
const visibleText = (html) => html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<!--[\s\S]*?-->/g, '');

/**
 * «Скелет» разметки: последовательность открывающих тегов с id, class и data-* (кроме переводимых
 * data-label, data-title, data-name). У перевода он должен совпадать с русской страницей.
 */
const TRANSLATABLE = new Set(['data-label', 'data-title', 'data-name']);
function skeleton(html) {
  const body = (/<body[^>]*>([\s\S]*)<\/body>/.exec(html) || [, html])[1].replace(/<script type="application\/json"[\s\S]*?<\/script>/g, '<script type="application/json"></script>');
  const out = [];
  for (const m of body.matchAll(/<([a-z][a-z0-9-]*)(\s[^>]*)?>/gi)) {
    const attrs = [];
    for (const a of (m[2] || '').matchAll(/([\w:-]+)(?:="([^"]*)"|='([^']*)')?/g)) {
      const k = a[1];
      if (k === 'id' || k === 'class' || (k.startsWith('data-') && !TRANSLATABLE.has(k))) attrs.push(k + '=' + (a[2] ?? a[3] ?? ''));
    }
    out.push(m[1].toLowerCase() + (attrs.length ? '[' + attrs.join(' ') + ']' : ''));
  }
  return out;
}

module.exports = { ROOT, read, exists, loadSite, htmlFiles, visibleText, skeleton };
