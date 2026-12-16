#!/usr/bin/env node
/**
 * ИИ-наставник в браузере (Playwright) — сквозной сценарий с ПОДСТАВНЫМ claude-server (к Claude не обращается):
 *
 *   1. образец оформления: кнопка в шапке, панель без сервера — инструкция «сервер не запущен»;
 *   2. с сервером: выделение текста → «Спросить ИИ» → вопрос с фрагментом и разделом → ответ потоком
 *      (блок кода bash подсвечен, «$HOME» остаётся текстом), диалог сохраняется после перезагрузки;
 *   3. эмулятор: в запросе — задача, проверки, вывод терминала и эталон; на пробном экзамене эталона нет;
 *   4. главная на трёх языках и 390 px: панель на всю ширину, без горизонтальной прокрутки; обе темы.
 *
 *   node tools/qa_assistant.mjs [--shots out/]
 *
 * Свой Chromium — переменная CHROMIUM_PATH.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const shots = args.includes('--shots') ? args[args.indexOf('--shots') + 1] : null;
if (shots) fs.mkdirSync(shots, { recursive: true });

/* ------------------------------ сайт ------------------------------ */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' };
const site = http.createServer((req, res) => {
  let p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (p.startsWith(ROOT) && fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(ROOT) || !fs.existsSync(p)) {
    res.writeHead(404, { 'Content-Type': TYPES['.html'] }); // как GitHub Pages: неизвестный адрес — 404.html
    return fs.createReadStream(path.join(ROOT, '404.html')).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});

/* ------------------------------ подставной claude-server ------------------------------ */
const ANSWER = 'Проверьте события пода — переменная `$HOME` тут ни при чём, а $HOME/$USER — текст:\n\n```bash\nkubectl -n shop describe pod\n```\n\nЗатем **исправьте** образ.';
const requests = [];
const fake = http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': req.headers.origin || '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    return res.end();
  }
  if (req.url === '/health') {
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, images: true }));
  }
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', async () => {
    const json = JSON.parse(body || '{}');
    if (!json.messages) {
      res.writeHead(400, { ...cors, 'Content-Type': 'application/json' });
      return res.end('{"error":{"message":"no messages"}}');
    }
    requests.push(json);
    res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream' });
    for (const piece of ANSWER.match(/[\s\S]{1,18}/g)) {
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: piece } }] }) + '\n\n');
      await new Promise((r) => setTimeout(r, 15));
    }
    res.end('data: [DONE]\n\n');
  });
});

await new Promise((r) => site.listen(0, '127.0.0.1', r));
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + site.address().port + '/';
const serverUrl = 'http://127.0.0.1:' + fake.address().port;
const deadUrl = 'http://127.0.0.1:9'; // порт, где никого нет

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let problems = 0;
const check = (ok, msg) => {
  if (ok) console.log('  ✓ ' + msg);
  else {
    problems += 1;
    console.log('  ✗ ' + msg);
  }
};

async function open(url, { width = 1440, theme = 'light', server = serverUrl, lang = 'ru', storage = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, deviceScaleFactor: shots ? 2 : 1 });
  await ctx.addInitScript(([u, l, st]) => {
    if (!sessionStorage.getItem('qa-init')) {
      sessionStorage.setItem('qa-init', '1');
      localStorage.setItem('dv:assistant:settings', JSON.stringify({ url: u }));
      localStorage.setItem('dv:lang', JSON.stringify(l));
      if (st) for (const [k, v] of Object.entries(st)) localStorage.setItem(k, v);
    }
  }, [server, lang, storage]);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|net::ERR|fonts\.g|googletagmanager|127\.0\.0\.1:9/.test(m.text())) page.errors.push(m.text());
  });
  await page.goto(base + url, { waitUntil: 'load' });
  await page.waitForSelector('.assistant-toggle');
  return { ctx, page };
}
const shot = async (page, name) => shots && page.screenshot({ path: path.join(shots, name + '.png') });
const lastBody = () => requests[requests.length - 1] || { messages: [] };
const lastUser = () => {
  const m = lastBody().messages;
  return m.length ? String(m[m.length - 1].content) : '';
};

/* 1. без сервера */
console.log('1. Образец оформления, сервер не запущен');
{
  const { ctx, page } = await open('styleguide/index.html', { server: deadUrl });
  check(await page.$eval('.assistant-toggle', (b) => b.parentElement.classList.contains('tools')), 'кнопка наставника в шапке, рядом с темой');
  await page.click('.assistant-toggle');
  await page.waitForSelector('.assistant:not([hidden])');
  await page.waitForSelector('.assistant[data-status="offline"]', { timeout: 6000 });
  check(await page.isVisible('.assistant-offline'), 'инструкция «сервер не запущен» видна');
  check((await page.textContent('.assistant-offline .cmd code')) === 'npm start', 'локальная страница: команда npm start');
  check(await page.isVisible('.assistant-offline a[href$="claude-server.apk"]'), 'ссылка на приложение для Android');
  await shot(page, '1-offline');
  await page.keyboard.press('Escape');
  check(await page.isHidden('.assistant'), 'Esc закрывает панель');
  check(!page.errors.length, 'без ошибок JS ' + page.errors.join('; '));
  await ctx.close();
}

/* 2. вопрос по выделенному фрагменту */
console.log('2. Вопрос по выделенному фрагменту');
{
  const { ctx, page } = await open('styleguide/index.html');
  // выделяем первый абзац в разделе с заголовком h2
  const target = await page.evaluate(() => {
    const p = Array.from(document.querySelectorAll('main section p')).find((x) => x.textContent.trim().length > 40 && x.closest('section').querySelector('h2'));
    p.scrollIntoView({ block: 'center', behavior: 'instant' });
    return { text: p.textContent.trim().slice(0, 30), section: p.closest('section').querySelector('h2').textContent.replace(/^\d+/, '').trim() };
  });
  await page.waitForTimeout(400);
  const box = await page.evaluate(() => {
    const p = Array.from(document.querySelectorAll('main section p')).find((x) => x.textContent.trim().length > 40 && x.closest('section').querySelector('h2'));
    const r = p.getBoundingClientRect();
    return { x: r.left + 2, y: r.top + 8, x2: r.left + Math.min(260, r.width - 4) };
  });
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x2, box.y, { steps: 5 });
  await page.mouse.up();
  await page.waitForSelector('.assistant-ask.show', { timeout: 3000 }).catch(() => null);
  check(await page.isVisible('.assistant-ask'), 'кнопка «Спросить ИИ» у выделения');
  await shot(page, '2-ask');
  await page.click('.assistant-ask');
  await page.waitForSelector('.assistant[data-status="online"]', { timeout: 6000 });
  check(await page.isVisible('.assistant-quote'), 'фрагмент над полем ввода');
  const chips = await page.$$eval('.assistant-chip', (b) => b.map((x) => x.textContent));
  check(chips.includes('Покажите пример команды или манифеста'), 'подсказки-вопросы о DevOps');
  await page.fill('.assistant-input textarea', 'Что здесь главное?');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.assistant-msg.bot .assistant-actions .icon-btn', { timeout: 8000 });
  const sys = String(lastBody().messages[0].content);
  check(/devops\.javharbek\.uz/.test(sys) && /Образец оформления|styleguide/i.test(sys), 'системное сообщение: наставник сайта и страница');
  check(lastUser().includes('Что здесь главное?') && lastUser().includes('раздел «' + target.section), 'вопрос с фрагментом и разделом «' + target.section + '»');
  check(!/allow_tools|permission_mode|"cwd"/.test(JSON.stringify(lastBody())), 'запрос без инструментов Claude Code');
  const ans = await page.$eval('.assistant-msg.bot .assistant-answer', (a) => ({ text: a.textContent, pre: !!a.querySelector('pre code'), hl: !!a.querySelector('pre code.hljs, pre code [class^="hljs-"]'), strong: !!a.querySelector('strong') }));
  check(ans.pre && ans.strong, 'ответ: блок кода и жирный');
  check(ans.hl, 'код в ответе подсвечен highlight.js');
  check(ans.text.includes('$HOME/$USER — текст'), '«$HOME/$USER» показан как текст, не формула');
  await shot(page, '2-answer');
  // во весь экран: кнопка в шапке панели, Esc возвращает сбоку, выбор запоминается
  const geo = () => page.evaluate(() => {
    const r = document.querySelector('.assistant').getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, vw: innerWidth, log: document.querySelector('.assistant-log').getBoundingClientRect().width, full: document.body.classList.contains('assistant-full'), label: document.querySelector('.assistant-full-btn').getAttribute('aria-label') };
  });
  check((await geo()).label === 'Во весь экран', 'кнопка «Во весь экран» в шапке панели');
  await page.click('.assistant-full-btn');
  await page.waitForTimeout(300);
  let g = await geo();
  check(g.full && g.left === 0 && g.top === 0 && g.width === g.vw && g.label === 'Вернуть сбоку (Esc)', 'панель во весь экран ' + JSON.stringify(g));
  check(g.log <= 860 && g.log > 700, 'лента — колонкой по центру (' + g.log + ' px)');
  await shot(page, '2-full');
  await page.click('.assistant-answer');
  await page.keyboard.press('Escape');
  g = await geo();
  check(!g.full && g.width < g.vw && (await page.isVisible('.assistant')), 'Esc возвращает панель сбоку, не закрывая');
  await page.dblclick('.assistant-title');
  await page.waitForTimeout(300);
  check((await geo()).full, 'двойной щелчок по заголовку — во весь экран');
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.assistant-toggle');
  await page.click('.assistant-toggle');
  await page.waitForTimeout(300);
  check((await geo()).full, 'выбор «во весь экран» запомнился');
  await page.setViewportSize({ width: 390, height: 844 });
  g = await geo();
  check(g.width === 390 && (await page.isHidden('.assistant-full-btn')) && (await page.evaluate(() => document.documentElement.scrollWidth <= 390)), '390 px: панель во весь экран, кнопки нет, без горизонтальной прокрутки ' + JSON.stringify([g, await page.isHidden('.assistant-full-btn'), await page.evaluate(() => document.documentElement.scrollWidth)]));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('.assistant-full-btn');
  check(!(await geo()).full, 'кнопка возвращает панель сбоку');
  check((await page.$$('.assistant-msg')).length === 2, 'диалог сохранился после перезагрузки');
  check(!page.errors.length, 'без ошибок JS ' + page.errors.join('; '));
  await ctx.close();
}

/* 3. эмулятор */
console.log('3. Эмулятор: контекст задачи и терминала');
{
  const { ctx, page } = await open('lab/index.html');
  const id = await page.evaluate(() => DV.k8s.tasks.list.find((t) => t.track === 'cka').id);
  await page.evaluate((x) => DV.app.start(x), id);
  await page.evaluate(() => DV.app.submit('kubectl get nodes'));
  await page.waitForTimeout(300);
  await page.click('.assistant-toggle');
  await page.waitForSelector('.assistant[data-status="online"]', { timeout: 6000 });
  const chips = await page.$$eval('.assistant-chip', (b) => b.map((x) => x.textContent));
  check(chips.includes('Дайте подсказку, но не решение'), 'подсказки-вопросы эмулятора');
  check((await page.textContent('.assistant-empty')).includes('вывод терминала'), 'пустой чат объясняет, что видит наставник');
  await page.click('.assistant-chip >> nth=0');
  await page.waitForSelector('.assistant-msg.bot .assistant-actions .icon-btn', { timeout: 8000 });
  const u = lastUser();
  const title = await page.evaluate((x) => DV.k8s.tasks.list.find((t) => t.id === x).title, id);
  check(u.includes('Задача: «' + title + '»') && u.includes('Что проверяется:'), 'в запросе задача и проверки');
  check(/controlplane\s+Ready/.test(u), 'в запросе вывод терминала (kubectl get nodes)');
  check(u.includes('Эталонное решение'), 'наставник знает эталон (вне экзамена)');
  await shot(page, '3-lab');
  // выделение строки вывода терминала → «Спросить ИИ»
  await page.evaluate(() => {
    const out = document.querySelector('.term-out');
    const r = document.createRange();
    r.selectNodeContents(out);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await page.keyboard.down('Alt');
  await page.keyboard.press('KeyI');
  await page.keyboard.up('Alt');
  check(await page.isVisible('.assistant-quote'), 'Alt+I с выделенным выводом терминала — цитата в панели');
  // у другой задачи — свой диалог, у прежней он сохраняется
  const other = await page.evaluate((x) => DV.k8s.tasks.list.find((t) => t.track === 'cka' && t.id !== x).id, id);
  await page.evaluate((x) => DV.app.start(x), other);
  await page.waitForTimeout(200);
  check((await page.$$('.assistant-msg')).length === 0, 'другая задача — пустой диалог');
  await page.evaluate((x) => DV.app.start(x), id);
  await page.waitForTimeout(200);
  check((await page.$$('.assistant-msg')).length === 2, 'вернулись к задаче — её диалог на месте');
  // пробный экзамен — без эталона
  await page.evaluate(() => DV.assistant.close());
  await page.evaluate(() => DV.app.examStart('cka'));
  await page.waitForTimeout(300);
  await page.click('.assistant-toggle');
  check((await page.$$('.assistant-msg')).length === 0, 'у экзамена свой, пустой диалог');
  const examChips = await page.$$eval('.assistant-chip', (b) => b.map((x) => x.textContent));
  check(examChips.length === 3 && examChips.some((x) => /документации/.test(x)), 'на экзамене — общие вопросы без просьбы о решении');
  check(/Наставник видит: Экзамен CKA: вопрос 1 из \d+/.test(await page.textContent('.assistant-ctx summary')), '«Наставник видит» на экзамене: вопрос и время');
  // команда и файл в редакторе — наставник получает их сам
  await page.evaluate(() => DV.app.submit('kubectl get nodes'));
  await page.waitForTimeout(400);
  check(/команды: 1/.test(await page.textContent('.assistant-ctx summary')), '«Наставник видит» обновился после команды');
  await page.evaluate(() => DV.app.submit('vim /root/notes.yaml'));
  await page.evaluate(() => DV.assistant.ask(null, 'Что означает ошибка в последнем выводе?')); // редактор во весь экран — вопрос без щелчка
  await page.waitForSelector('.assistant-msg.bot .assistant-actions .icon-btn', { timeout: 8000 });
  const ue = lastUser();
  check(ue.includes('Идёт пробный экзамен') && !ue.includes('Эталонное решение'), 'на экзамене эталон не уходит наставнику');
  check(/осталось \d/.test(ue) && ue.includes('Последние команды ученика в этом вопросе') && ue.includes('$ kubectl get nodes'), 'на экзамене наставник получает время и команды вопроса');
  check(ue.includes('Состояние кластера сейчас') && /controlplane Ready/.test(ue), 'наставник получает состояние кластера');
  check(ue.includes('Сейчас открыт редактор') && ue.includes('/root/notes.yaml'), 'наставник получает файл из редактора');
  await page.click('.assistant-ctx summary');
  await page.waitForTimeout(200);
  check(await page.isVisible('.assistant-ctx-text'), '«Наставник видит» раскрывается и показывает текст контекста');
  await page.evaluate(() => DV.app.examGo(1));
  await page.waitForTimeout(300);
  check((await page.$$('.assistant-msg')).length === 0, 'у следующего вопроса экзамена свой диалог');
  await page.evaluate(() => DV.app.examFinish());
  check(!page.errors.length, 'без ошибок JS ' + page.errors.join('; '));
  await ctx.close();
}

/* 4. языки, тема, телефон */
console.log('4. Главная на трёх языках, 390 px, тёмная тема');
for (const [lang, url, label] of [['ru', 'index.html', 'Спросить ИИ'], ['en', 'en/index.html', 'Ask AI'], ['uz', 'uz/index.html', 'AI dan so‘rash']]) {
  const { ctx, page } = await open(url, { width: 390, theme: 'dark', lang });
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  check(fits, lang + ': шапка с кнопкой наставника помещается в 390 px');
  await page.click('.assistant-toggle');
  await page.waitForSelector('.assistant[data-status="online"]', { timeout: 6000 });
  const w = await page.$eval('.assistant', (a) => Math.round(a.getBoundingClientRect().width));
  check(w === 390, lang + ': панель на всю ширину (' + w + ' px)');
  const look = await page.evaluate(() => {
    const a = document.querySelector('.assistant');
    const ta = a.querySelector('textarea');
    return { top: Math.round(a.getBoundingClientRect().top), ta: getComputedStyle(ta).color, fg: getComputedStyle(document.body).color, locked: getComputedStyle(document.body).overflow };
  });
  check(look.top === 0 && look.locked === 'hidden', lang + ': на телефоне панель во весь экран, страница под ней не прокручивается');
  check(look.ta === look.fg, lang + ': текст вопроса цветом текста сайта (' + look.ta + ')');
  const ask = await page.$eval('.assistant-ask', (b) => b.textContent);
  check(ask === label, lang + ': подпись «' + ask + '»');
  await page.fill('.assistant-input textarea', 'test');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.assistant-msg.bot .assistant-actions .icon-btn', { timeout: 8000 });
  check(String(lastBody().messages[0].content).includes(lang === 'ru' ? 'на русском' : lang === 'en' ? 'in English' : 'o‘zbek tilida'), lang + ': системный промпт на языке страницы');
  await shot(page, '4-phone-' + lang + '-dark');
  check(!page.errors.length, lang + ': без ошибок JS ' + page.errors.join('; '));
  await ctx.close();
}
{
  const { ctx, page } = await open('cka/index.html', { theme: 'dark' });
  await page.click('.assistant-toggle');
  await page.waitForSelector('.assistant[data-status="online"]', { timeout: 6000 });
  const shifted = await page.evaluate(() => getComputedStyle(document.body).paddingRight);
  check(shifted === '420px', 'широкий экран: страница сдвигается, панель её не закрывает');
  await shot(page, '4-cka-dark');
  await ctx.close();
}

console.log('5. Печать, 404, страница с диска');
{
  const { ctx, page } = await open('no-such-page/');
  check(await page.isVisible('.assistant-toggle'), '404: кнопка наставника есть');
  await page.emulateMedia({ media: 'print' });
  check(await page.isHidden('.assistant-toggle'), 'при печати кнопки нет');
  check(!page.errors.length, '404: без ошибок JS ' + page.errors.join('; '));
  await ctx.close();
}
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript((u) => localStorage.setItem('dv:assistant:settings', JSON.stringify({ url: u })), serverUrl);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('file://' + path.join(ROOT, 'styleguide/index.html'));
  await page.waitForSelector('.assistant-toggle');
  await page.click('.assistant-toggle');
  await page.fill('.assistant-input textarea', 'с диска');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.assistant-msg.bot .assistant-actions .icon-btn', { timeout: 8000 }).catch(() => null);
  check(lastUser().includes('с диска'), 'страница с диска (file://) задаёт вопрос серверу');
  check(!errors.length, 'file://: без ошибок JS ' + errors.join('; '));
  await ctx.close();
}

await browser.close();
site.close();
fake.close();
console.log(problems ? '\n✗ проблем: ' + problems : '\n✓ ИИ-наставник в порядке');
process.exit(problems ? 1 : 0);
