#!/usr/bin/env node
/**
 * Карта сайта для поисковиков: главная и готовые уроки на трёх языках со ссылками hreflang,
 * книги подготовки к сертификации (cka/, cks/), справочник «Команды kubectl» (kubectl/ — оглавление и статьи).
 *
 *   node tools/sitemap.mjs            # записать sitemap.xml
 *   node tools/sitemap.mjs --stdout   # вывести, не записывая (так его сверяет тест)
 *
 * Запускайте после того, как урок получил status: 'ready' или перевод.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://devops.javharbek.uz/';

globalThis.document = { documentElement: { lang: 'ru' } };
require(path.join(ROOT, 'assets/js/core.js'));
require(path.join(ROOT, 'assets/js/course.js'));
delete globalThis.document;
const { LESSONS, TR } = globalThis.DV.course.source;

const pre = (lang) => (lang === 'ru' ? '' : lang + '/');
const groups = [{ ru: '', en: 'en/', uz: 'uz/' }, { ru: 'cka/' }, { ru: 'cks/' }, { ru: 'lab/', en: 'en/lab/', uz: 'uz/lab/' }]; // книги подготовки к сертификации — пока только по-русски
// справочник «Команды kubectl» (пока только по-русски): оглавление и статьи в порядке tools/kubectl/inventory.mjs
const kref = await import(new URL('./kubectl/inventory.mjs', import.meta.url).href);
groups.push({ ru: 'kubectl/' }, ...[kref.CHEATSHEET, ...kref.COMMANDS].map((a) => ({ ru: 'kubectl/' + a.id + '/' })));
for (const l of LESSONS.filter((x) => x.status === 'ready')) {
  const rel = 'lessons/lesson_' + l.id.replace('.', '_') + '/';
  const g = { ru: rel };
  for (const lang of ['en', 'uz']) if (!l.ruOnly && TR[lang].lessons[l.id]) g[lang] = pre(lang) + rel;
  groups.push(g);
}

const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'];
for (const g of groups) {
  for (const lang of Object.keys(g)) {
    lines.push('  <url>', '    <loc>' + SITE + g[lang] + '</loc>');
    if (Object.keys(g).length > 1) {
      for (const alt of Object.keys(g)) lines.push('    <xhtml:link rel="alternate" hreflang="' + alt + '" href="' + SITE + g[alt] + '"/>');
      lines.push('    <xhtml:link rel="alternate" hreflang="x-default" href="' + SITE + g.ru + '"/>');
    }
    lines.push('  </url>');
  }
}
lines.push('</urlset>', '');
const xml = lines.join('\n');
if (process.argv.includes('--stdout')) process.stdout.write(xml);
else {
  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), xml);
  console.log('✓ sitemap.xml: ' + (lines.filter((s) => s.includes('<loc>')).length) + ' адресов');
}
