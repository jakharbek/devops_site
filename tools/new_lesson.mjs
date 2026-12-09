#!/usr/bin/env node
/**
 * Заготовка урока.
 *
 *   node tools/new_lesson.mjs 1.1 "Файлы и процессы"            # русская страница + запись в программе
 *   node tools/new_lesson.mjs 1.1 --translate                    # копии en/ и uz/ с той же разметкой для перевода
 *
 * Первая команда создаёт lessons/lesson_1_1/index.html с рекомендуемыми разделами и добавляет урок в
 * assets/js/course.js (status: 'draft', ruOnly: true — на сайте он «скоро», пока вы не поставите 'ready').
 * Вторая — копирует русскую страницу в en/lessons/… и uz/lessons/…: переведите текст, не меняя разметку
 * (тест tests/js/i18n.test.js сверяет структуру), добавьте переводы в TR и снимите ruOnly.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [id, ...rest] = process.argv.slice(2);
const fail = (m) => {
  console.error('✗ ' + m);
  process.exit(1);
};
if (!/^\d+\.\d+$/.test(id || '')) fail('укажите номер урока вида 1.1: node tools/new_lesson.mjs 1.1 "Название"');
const folder = 'lesson_' + id.replace('.', '_');
const ruFile = path.join(ROOT, 'lessons', folder, 'index.html');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

if (rest.includes('--translate')) {
  if (!fs.existsSync(ruFile)) fail('сначала создайте русскую страницу: ' + path.relative(ROOT, ruFile));
  const ru = fs.readFileSync(ruFile, 'utf8');
  for (const lang of ['en', 'uz']) {
    const out = path.join(ROOT, lang, 'lessons', folder, 'index.html');
    if (fs.existsSync(out)) {
      console.log('· уже есть ' + path.relative(ROOT, out));
      continue;
    }
    const page = ru
      .replace('<html lang="ru"', '<html lang="' + lang + '"')
      .replace(/(href|src)="\.\.\/\.\.\//g, '$1="../../../')
      .replace('data-root="../../"', 'data-root="../../../"')
      .replace(/data-scripts="([^"]*)"/, (m, list) => 'data-scripts="' + list.split(',').filter(Boolean).map((s) => '../../../lessons/' + folder + '/' + s.trim()).join(',') + '"');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, page);
    console.log('✓ ' + path.relative(ROOT, out) + ' — переведите текст, разметку не меняйте');
  }
  console.log('Дальше: переводы урока в TR (assets/js/course.js), снять ruOnly, node --test "tests/js/*.test.js".');
  process.exit(0);
}

const title = rest.find((a) => !a.startsWith('--'));
if (!title) fail('укажите название урока');
const part = Number(id.split('.')[0]);
const courseFile = path.join(ROOT, 'assets/js/course.js');
let course = fs.readFileSync(courseFile, 'utf8');
if (!new RegExp('\\{ id: ' + part + ', ').test(course)) fail('в PARTS нет части ' + part);
const lessonsSrc = (/const LESSONS = \[[\s\S]*?\n?\s*\];/.exec(course) || [''])[0];
if (lessonsSrc.includes("id: '" + id + "'")) fail('урок ' + id + ' уже есть в программе');
if (fs.existsSync(ruFile)) fail('уже есть ' + path.relative(ROOT, ruFile));

const page = `<!doctype html>
<html lang="ru" data-lesson="${id}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${id} ${esc(title)} — DevOps по косточкам</title>
  <meta name="description" content="">
  <link rel="icon" href="../../assets/img/favicon.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600&family=STIX+Two+Text:ital,wght@0,400;0,500;1,400&family=JetBrains+Mono:wght@400&display=swap">
  <link rel="stylesheet" href="../../assets/css/site.css">
  <script src="../../assets/js/boot.js" data-root="../../"></script>
</head>
<body>
<main class="lesson" id="lesson">

  <section id="why">
    <h2>Зачем это нужно</h2>
    <p class="lead"></p>
  </section>

  <section id="intuition">
    <h2>Интуиция</h2>
    <p></p>
  </section>

  <section id="inside">
    <h2>Как устроено</h2>
    <p></p>
  </section>

  <section id="bones">
    <h2>Разбор по косточкам</h2>
    <div class="bones">
      <details class="bone"><summary></summary><div class="bone-body"><p></p></div></details>
    </div>
  </section>

  <section id="hands-on">
    <h2>Руками</h2>
    <pre class="console"><code>$ </code></pre>
  </section>

  <section id="mistakes">
    <h2>Частые ошибки</h2>
    <div class="env warn"><p></p></div>
  </section>

  <section id="tasks">
    <h2>Задачи</h2>
    <div class="exercise" data-stars="1">
      <p></p>
      <details><summary>Решение</summary><div class="sol"><p></p></div></details>
    </div>
  </section>

  <section id="summary" class="unnumbered">
    <h2>Итоги</h2>
    <div class="takeaway"><ul><li></li></ul></div>
  </section>

  <section id="quiz" class="unnumbered">
    <h2>Проверь себя</h2>
    <div class="quiz"><script type="application/json">[
      {"q": "", "options": ["", ""], "answer": 0, "explain": ""}
    ]</script></div>
  </section>

</main>
</body>
</html>
`;
fs.mkdirSync(path.dirname(ruFile), { recursive: true });
fs.writeFileSync(ruFile, page);

const q = (s) => "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const entry = `    {
      id: '${id}', part: ${part}, status: 'draft', ruOnly: true,
      title: ${q(title)}, short: ${q(title)},
      subtitle: '', summary: '',
      minutes: 30, level: 1,
      objectives: [], keywords: [],
    },
`;
const before = course;
course = course.replace(/const LESSONS = \[\];/, 'const LESSONS = [\n' + entry + '  ];').replace(/(const LESSONS = \[\n[\s\S]*?)(\n  \];)/, (m, body, end) => (m.includes("id: '" + id + "'") ? m : body + '\n' + entry.replace(/\n$/, '') + end));
if (course === before) fail('не удалось добавить урок в assets/js/course.js — добавьте запись вручную:\n' + entry);
fs.writeFileSync(courseFile, course);
console.log('✓ ' + path.relative(ROOT, ruFile));
console.log('✓ урок ' + id + ' добавлен в assets/js/course.js (status: draft, ruOnly: true)');
console.log('Дальше: напишите урок, заполните запись (subtitle, summary, objectives…), поставьте status: \'ready\'.');
