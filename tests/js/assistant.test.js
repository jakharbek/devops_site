/* ИИ-наставник (assets/js/assistant.js, markdown.js): разбор ответа, сборка запроса, подключение на страницах. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT, read } = require('../helpers.cjs');

// Модули — обычные скрипты: в Node им хватает document с языком страницы
delete globalThis.DV;
globalThis.document = { documentElement: { lang: 'ru' } };
for (const f of ['core.js', 'markdown.js', 'assistant.js']) require(path.join(ROOT, 'assets/js', f));
delete globalThis.document;
const DV = globalThis.DV;
const A = DV.assistant._pure;
const types = (nodes) => nodes.map((n) => n.t);
const textOf = (nodes) => nodes.map((n) => n.v || '').join('');

test('Markdown: $ — переменные оболочки, а не формулы', () => {
  const [p] = DV.md.parse('Путь $HOME/$USER и $(kubectl get ns) и $$ и \\(x\\) остаются текстом, `kubectl get po` — кодом.');
  assert.ok(!p.c.some((n) => n.t === 'math'), 'формул нет');
  assert.match(textOf(p.c.filter((n) => n.t === 'text')), /\$HOME\/\$USER и \$\(kubectl get ns\) и \$\$ и \(x\)/);
  assert.deepEqual(p.c.filter((n) => n.t === 'code').map((n) => n.v), ['kubectl get po']);
  const ast = DV.md.parse('Строка\n$$\nне формула\n$$');
  assert.deepEqual(types(ast), ['p'], 'строки с $$ — обычный абзац');
});

test('Markdown: блоки кода bash и yaml, списки, таблица; ссылки только http/https', () => {
  const ast = DV.md.parse(['## Шаги', '1. посмотрите события', '2. исправьте образ', '', '```bash', 'kubectl -n shop describe pod  # **не жирный**', '```', '', '```yaml', 'image: nginx:1.27', '```', '', '| поле | значение |', '|---|---|', '| replicas | 3 |'].join('\n'));
  assert.deepEqual(types(ast), ['h', 'list', 'codeblock', 'codeblock', 'table']);
  assert.equal(ast[2].lang, 'bash');
  assert.equal(ast[2].v, 'kubectl -n shop describe pod  # **не жирный**');
  assert.equal(ast[3].lang, 'yaml');
  const [p] = DV.md.parse('[док](https://kubernetes.io/docs/) и [плохо](javascript:alert(1))');
  assert.deepEqual(p.c.filter((n) => n.t === 'link').map((n) => n.href), ['https://kubernetes.io/docs/']);
});

test('Промпт: наставник DevOps-сайта, на трёх языках с одинаковыми ключами', () => {
  const keys = (o) => Object.keys(o).sort();
  for (const lang of ['en', 'uz']) assert.deepEqual(keys(A.I18N[lang]), keys(A.I18N.ru), lang);
  for (const lang of ['ru', 'en', 'uz']) {
    const L = A.I18N[lang];
    assert.match(L.system, /devops\.javharbek\.uz/);
    assert.match(L.system, /CKA/);
    assert.match(L.system, /\/lab\//);
    assert.match(L.system, /v1\.37/);
    assert.ok(L.chipsLab.length && L.chipsExam.length, lang + ': подсказки эмулятора');
    assert.doesNotMatch(L.system, /блог|blog/i, lang + ': не промпт блога');
    assert.doesNotMatch(L.system, /LaTeX/, lang + ': формул на сайте нет');
  }
  for (const lang of ['en', 'uz']) assert.doesNotMatch(A.I18N[lang].system, /[а-яё]/i, lang + ': без кириллицы');
});

test('Запрос: контекст страницы и раздела, общий размер в пределах лимита', () => {
  const page = { title: 'CKA по косточкам', kicker: 'Подготовка к сертификации', dek: 'План', outline: ['О книге', 'Содержание'], url: 'https://devops.javharbek.uz/cka/' };
  const big = 'kubectl get pods -A\n'.repeat(3000);
  const turns = [];
  for (let i = 0; i < 30; i++) turns.push({ role: 'user', text: 'вопрос ' + i + ' ' + 'x'.repeat(900) }, { role: 'assistant', text: 'ответ ' + 'y'.repeat(2000) });
  turns.push({ role: 'user', text: 'Почему под не стартует?', quote: 'ImagePullBackOff', section: 'Опечатка в образе', context: big });
  const msgs = A.buildMessages(page, turns);
  const size = msgs.reduce((s, m) => s + m.content.length + 12, 0);
  assert.ok(size <= A.LIMITS.total, 'размер ' + size);
  assert.equal(msgs[0].role, 'system');
  assert.match(msgs[0].content, /CKA по косточкам/);
  assert.match(msgs[0].content, /devops\.javharbek\.uz\/cka\//);
  const last = msgs[msgs.length - 1];
  assert.equal(last.role, 'user');
  assert.match(last.content, /«ImagePullBackOff»/);
  assert.match(last.content, /Почему под не стартует\?/);
  assert.equal(msgs[1].role, 'user', 'история начинается с вопроса');
  // запрос не включает инструменты Claude Code
  for (const m of msgs) assert.doesNotMatch(JSON.stringify(m), /allow_tools|permission_mode|"cwd"/);
});

test('SSE: поток разбирается по кускам, [DONE] — конец', () => {
  const got = [];
  const p = A.sseParser((ev) => got.push(ev));
  p.feed('data: {"choices":[{"delta":{"content":"kube"}}]}\n\nda');
  p.feed('ta: {"choices":[{"delta":{"content":"ctl"}}]}\n\ndata: [DONE]\n\n');
  p.end();
  assert.deepEqual(got.slice(0, 2).map((e) => e.choices[0].delta.content), ['kube', 'ctl']);
  assert.equal(got[2], '[DONE]');
  assert.equal(A.normalizeUrl('http://127.0.0.1:8137/v1/'), 'http://127.0.0.1:8137');
  assert.equal(A.normalizeUrl('javascript:alert(1)'), null);
});

test('Подключение: boot.js грузит наставника на всех страницах, site.css — его стили, эмулятор отдаёт контекст', () => {
  const boot = read('assets/js/boot.js');
  assert.match(boot, /'markdown\.js', 'assistant\.js'/);
  assert.match(read('assets/css/site.css'), /@import url\("assistant\.css"\)/);
  const js = read('assets/js/assistant.js');
  assert.doesNotMatch(js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''), /innerHTML|html:/, 'ответ модели — только через textContent');
  assert.match(js, /DV\.bus\.on\('pageready'/);
  const lab = read('lab/lab.js');
  assert.match(lab, /DV\.app = \{ init, context,/);
  assert.match(lab, /DV\.bus\.emit\('appcontext'\)/, 'смена задачи — свой диалог');
  assert.match(lab, /if \(!examStrict\(\)\) \{[\s\S]*?Эталонное решение/, 'эталон не уходит во время пробного экзамена (в тренажёре kubectl — уходит, как у обычной задачи)');
  const css = read('assets/css/assistant.css');
  // правила, без которых панель ломается: телефон, печать, выбор области снимка, цвет текста в поле ввода
  for (const rule of ['@media (max-width: 640px)', '@media print', '.assistant-region {', '.assistant-region-box {', 'body.assistant-shooting .toast', '.assistant textarea,', '.assistant-toggle[aria-pressed="true"]']) assert.ok(css.includes(rule), 'в assistant.css есть ' + rule);
  assert.doesNotMatch(css, /^\.toast \{/m, 'всплывающее сообщение — из site.css');
  for (const m of css.matchAll(/border-radius: ([^;]+);/g)) assert.match(m[1], /^(4px|2px|3px|50%|var\(--radius-sm\))$/, 'радиус ' + m[1]);
});
