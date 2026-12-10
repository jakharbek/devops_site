#!/usr/bin/env node
/**
 * Проверка страниц в браузере (Playwright): ошибки JS, горизонтальная прокрутка, каркас страницы,
 * блоки кода, вкладки и тесты — в светлой и тёмной теме, на широком экране и на 390 px.
 *
 *   node tools/qa.mjs                    # главные трёх языков, готовые уроки, образец оформления, 404
 *   node tools/qa.mjs --only 1.2         # один урок; также home, styleguide, cka, cks, lab, 404
 *   node tools/qa.mjs --lang en          # только один язык: ru, en или uz
 *   node tools/qa.mjs --shots out/       # сохранить скриншоты (полная страница)
 *
 * Нужен пакет playwright (npm i, затем npx playwright install chromium).
 * Локальный сервер, как GitHub Pages, отвечает на неизвестный адрес страницей 404.html.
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
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const only = opt('--only');
const shots = opt('--shots');
const widths = (opt('--widths') || '1440,390').split(',').map(Number);
const themes = (opt('--themes') || 'light,dark').split(',');
const langs = (opt('--lang') || 'ru,en,uz').split(',');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (p.startsWith(ROOT) && fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!p.startsWith(ROOT) || !fs.existsSync(p)) {
    res.writeHead(404, { 'Content-Type': TYPES['.html'] });
    return fs.createReadStream(path.join(ROOT, '404.html')).pipe(res);
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port + '/';

// Список страниц — из программы (course.js — обычный скрипт, в Node он кладёт DV в globalThis)
globalThis.document = { documentElement: { lang: 'ru' } };
require(path.join(ROOT, 'assets/js/core.js'));
require(path.join(ROOT, 'assets/js/course.js'));
delete globalThis.document;
const pages = [];
for (const lang of langs) {
  const pre = lang === 'ru' ? '' : lang + '/';
  const list = [{ id: 'home', url: pre + 'index.html', kind: 'home' }, ...globalThis.DV.course.ready().map((l) => ({ id: l.id, url: pre + 'lessons/' + l.folder + '/index.html', kind: 'lesson' })), { id: '404', url: pre + 'no-such-page/', kind: '404' }];
  if (lang === 'ru') list.push({ id: 'styleguide', url: 'styleguide/index.html', kind: 'doc' }, { id: 'cka', url: 'cka/index.html', kind: 'doc' }, { id: 'cks', url: 'cks/index.html', kind: 'doc' }, { id: 'lab', url: 'lab/index.html', kind: 'app' });
  else list.push({ id: 'lab', url: lang + '/lab/index.html', kind: 'app-i18n' });
  for (const p of list) if ((!only || p.id === only) && (p.kind === '404' || fs.existsSync(path.join(ROOT, p.url)))) pages.push({ ...p, lang });
}

// CHROMIUM_PATH — свой Chromium вместо скачанного npx playwright install
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
let problems = 0;
const report = (pg, theme, width, msg) => {
  problems += 1;
  console.log('  ✗ ' + pg.lang + ' ' + pg.id + ' [' + theme + ', ' + width + 'px]: ' + msg);
};
for (const pg of pages) {
  for (const theme of themes) {
    for (const width of widths) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, deviceScaleFactor: 1, locale: { ru: 'ru-RU', en: 'en-US', uz: 'uz-UZ' }[pg.lang] });
      // без перенаправления корневой главной: каждую языковую версию проверяем как есть
      await ctx.addInitScript((lang) => localStorage.setItem('dv:lang', JSON.stringify(lang)), pg.lang);
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
      page.on('console', (m) => {
        if (m.type() === 'error' && !/Failed to load resource|net::ERR|fonts\.g|googletagmanager/.test(m.text())) errors.push('console: ' + m.text());
      });
      const resp = await page.goto(base + pg.url, { waitUntil: 'load' });
      await page.waitForTimeout(900);
      errors.forEach((e) => report(pg, theme, width, e));
      if (pg.kind === '404' && resp.status() !== 404) report(pg, theme, width, 'ожидался ответ 404, получен ' + resp.status());

      const r = await page.evaluate(() => {
        const out = {};
        out.overflow = document.documentElement.scrollWidth - window.innerWidth;
        out.wide = Array.from(document.querySelectorAll('body *')).filter((el) => {
          const b = el.getBoundingClientRect();
          return b.width > 0 && b.right > window.innerWidth + 1 && !el.closest('pre, .table-wrap, svg.bg, .hero, .skip');
        }).slice(0, 3).map((el) => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''));
        out.header = !!document.querySelector('.site-header .brand');
        out.assistant = !!document.querySelector('.site-header .assistant-toggle');
        out.footer = !!document.querySelector('.site-footer');
        out.langs = document.querySelectorAll('.langs a').length;
        out.current = (document.querySelector('.langs a[aria-current="true"]') || {}).lang || null;
        out.lang = document.documentElement.lang;
        out.pres = document.querySelectorAll('main pre:not(.tree)').length;
        out.figs = document.querySelectorAll('main figure.code').length;
        out.copy = document.querySelectorAll('main figure.code .code-copy').length;
        out.parts = document.querySelectorAll('#parts .part').length;
        out.stages = document.querySelectorAll('#loop .stage').length;
        out.quiz = document.querySelectorAll('.quiz .quiz-q').length;
        out.quizRaw = document.querySelectorAll('.quiz script[type="application/json"]').length;
        out.tabs = document.querySelectorAll('.tabs [role="tab"]').length;
        out.toc = document.querySelectorAll('.toc a').length;
        out.empty = Array.from(document.querySelectorAll('main a[href]')).filter((a) => !a.textContent.trim() && !a.querySelector('svg, img')).length;
        return out;
      });
      if (r.overflow > 0) report(pg, theme, width, 'горизонтальная прокрутка на ' + r.overflow + ' px: ' + r.wide.join(', '));
      if (!r.header || (!r.footer && !pg.kind.startsWith('app'))) report(pg, theme, width, 'нет шапки или подвала');
      if (r.langs !== 3 || r.current !== pg.lang || r.lang !== pg.lang) report(pg, theme, width, 'переключатель языка: ' + JSON.stringify([r.langs, r.current, r.lang]));
      if (r.empty) report(pg, theme, width, 'пустых ссылок: ' + r.empty);
      if (!r.assistant) report(pg, theme, width, 'нет кнопки ИИ-наставника в шапке (подробная проверка — tools/qa_assistant.mjs)');
      if (pg.kind === 'home') {
        if (r.parts < 1) report(pg, theme, width, 'программа не построилась');
        if (r.stages !== 8) report(pg, theme, width, 'этапов петли: ' + r.stages);
      }
      if (pg.kind === 'lesson' || pg.kind === 'doc') {
        if (r.figs !== r.pres) report(pg, theme, width, 'блоков кода без шапки: ' + (r.pres - r.figs));
        if (r.copy !== r.figs) report(pg, theme, width, 'нет кнопки «Копировать» у ' + (r.figs - r.copy));
        if (r.quizRaw) report(pg, theme, width, 'тест не построился');
        if (!r.toc && width >= 1200) report(pg, theme, width, 'нет оглавления');
      }

      if (shots) {
        fs.mkdirSync(shots, { recursive: true });
        await page.screenshot({ path: path.join(shots, [pg.lang, pg.id, theme, width].join('-') + '.png'), fullPage: true });
      }

      // взаимодействие — один раз на страницу
      if (theme === themes[0] && width === widths[0]) {
        const before = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
        await page.click('#theme-toggle');
        const after = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
        if (!after || after === before) report(pg, theme, width, 'кнопка темы не переключает тему');
        if (r.tabs) {
          const ok = await page.evaluate(() => {
            const groups = Array.from(document.querySelectorAll('.tabs[data-group="os"]'));
            if (groups.length < 2) return true;
            groups[0].querySelectorAll('[role="tab"]')[1].click();
            return groups.every((g) => g.querySelectorAll('[role="tab"]')[1].getAttribute('aria-selected') === 'true');
          });
          if (!ok) report(pg, theme, width, 'вкладки одной группы не переключаются вместе');
        }
        if (r.copy) {
          await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
          const term = await page.$('figure.code.is-term .code-copy');
          if (term) {
            await term.click();
            const text = await page.evaluate(() => navigator.clipboard.readText().catch(() => null));
            if (text !== null && /^\$ |\n\$ /.test(text)) report(pg, theme, width, 'в буфер попало приглашение «$»');
          }
        }
        if (pg.kind === 'app-i18n') {
          // эмулятор на en/uz: интерфейс, задача, подсказки, решение и сообщения — без русского текста
          await page.evaluate(() => localStorage.removeItem('dv:lab:state'));
          await page.goto(base + pg.url + '#cks-psa', { waitUntil: 'load' });
          await page.waitForTimeout(500);
          const cyr = async (where) => {
            const t = await page.evaluate(() => document.body.innerText);
            const m = t.match(/[^\n]{0,40}[\u0400-\u04FF]+[^\n]{0,40}/g);
            if (m) report(pg, theme, width, where + ': русский текст: ' + m.slice(0, 3).join(' | '));
          };
          await cyr('эмулятор');
          const mobile = width < 900;
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          await page.click('.lab-actions .b1');
          for (const ru of ['Показать подсказку (1 из ', 'Показать решение']) {
            const name = await page.evaluate((s) => window.DV.k8s.RU(s).trim(), ru);
            const b = page.locator('.lab-card button', { hasText: name }).first();
            if (await b.count()) await b.click();
            else report(pg, theme, width, 'нет кнопки «' + name + '»');
          }
          if (mobile) await page.click('.lab-switch [data-v="term"]');
          await page.fill('.term-in', 'kubectl proxy');
          await page.press('.term-in', 'Enter');
          await page.waitForTimeout(200);
          await cyr('после проверки и команды');
          const sw = await page.locator('.site-header .langs a').evaluateAll((a) => a.map((x) => x.getAttribute('href')));
          if (!sw.some((h) => /(^|\/)lab\/$/.test(h)) || !sw.some((h) => /uz\/lab\/$/.test(h))) report(pg, theme, width, 'переключатель языка не ведёт на эмулятор: ' + sw.join(', '));
        }
        if (pg.kind === 'app') {
          // эмулятор: задача от поломки до «Задача решена» через интерфейс, редактор vim
          await page.evaluate(() => localStorage.removeItem('dv:lab:state'));
          await page.goto(base + pg.url + '#cka-imagepull', { waitUntil: 'load' });
          await page.waitForTimeout(500);
          const mobile = width < 900;
          await page.click('.lab-actions .b1');
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          await page.click('text=Показать решение');
          const n = await page.locator('.lab-sol li').count();
          for (let i = 0; i < n; i++) {
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            await page.locator('.lab-sol li').nth(i).locator('.lab-mini').first().click();
            await page.press('.term-in', 'Enter');
          }
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          await page.click('.lab-check');
          if (!(await page.waitForSelector('.lab-win', { timeout: 8000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: решение задачи не засчитано');
          if (mobile) await page.click('.lab-switch [data-v="term"]');
          await page.fill('.term-in', 'vim /root/qa.txt');
          await page.press('.term-in', 'Enter');
          await page.fill('.ed-text', 'qa\n');
          await page.press('.ed-text', 'Escape');
          await page.keyboard.type('wq');
          await page.keyboard.press('Enter');
          await page.fill('.term-in', 'cat /root/qa.txt');
          await page.press('.term-in', 'Enter');
          if (!/\nqa\n/.test(await page.textContent('.term-out'))) report(pg, theme, width, 'эмулятор: vim не сохранил файл');
          if (await page.isVisible('.lab-ed')) report(pg, theme, width, 'эмулятор: редактор не закрылся');
          // Ctrl+R — обратный поиск по истории
          await page.focus('.term-in');
          await page.keyboard.press('Control+r');
          await page.keyboard.type('qa.t');
          if ((await page.inputValue('.term-in')) !== 'cat /root/qa.txt') report(pg, theme, width, 'эмулятор: Ctrl+R не нашёл команду');
          if (!/reverse-i-search/.test(await page.textContent('.term-ps'))) report(pg, theme, width, 'эмулятор: нет приглашения reverse-i-search');
          await page.keyboard.press('Control+c');
          // пробный экзамен: свой кластер у вопроса, переход сохраняет состояние, итог, возврат сеанса
          await page.evaluate(() => { localStorage.removeItem('dv:lab:exam'); DV.app.examStart('cka'); });
          if ((await page.locator('.lab-exnav button').count()) !== 8) report(pg, theme, width, 'эмулятор: в экзамене не 8 вопросов');
          if (!(await page.isVisible('.term-timer'))) report(pg, theme, width, 'эмулятор: нет таймера экзамена');
          await page.fill('.term-in', 'echo exam-q1');
          await page.press('.term-in', 'Enter');
          await page.evaluate(() => DV.app.examGo(1));
          if (/exam-q1/.test(await page.textContent('.term-out'))) report(pg, theme, width, 'эмулятор: у вопроса 2 экран вопроса 1');
          await page.evaluate(() => DV.app.examGo(0));
          if (!/exam-q1/.test(await page.textContent('.term-out'))) report(pg, theme, width, 'эмулятор: вопрос 1 не сохранил терминал');
          if (shots) {
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            await page.screenshot({ path: path.join(shots, pg.id + '-exam-' + theme + '-' + width + '.png') });
          }
          await page.evaluate(() => DV.app.examFinish());
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          if (!(await page.$('.lab-exscore'))) report(pg, theme, width, 'эмулятор: нет итога экзамена');
          if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-examres-' + theme + '-' + width + '.png') });
          if (!/cat \/root\/qa\.txt/.test(await page.textContent('.term-out'))) report(pg, theme, width, 'эмулятор: после экзамена не вернулся прежний сеанс');
          await page.evaluate(() => localStorage.removeItem('dv:lab:exam'));
          // заказ задач у ИИ (подставной наставник): прогон в эмуляторе, отбраковка, проверка решения ИИ
          await page.evaluate(() => {
            localStorage.removeItem('dv:lab:orders');
            localStorage.removeItem('dv:lab:checkmode');
            const G = DV.k8s.gen;
            window.__qaOnline = false;
            DV.assistant.ping = async () => ({ online: window.__qaOnline });
            DV.assistant.complete = async (msgs, o) => {
              if (o.jsonSchema === G.CHECK_SCHEMA) return JSON.stringify({ verdict: 'pass', summary: 'Селектор исправлен.', criteria: [{ text: '', ok: true, why: '' }, { text: '', ok: true, why: '' }, { text: '', ok: true, why: '' }], next: 'Начинайте с `kubectl get endpoints`.' });
              const broken = Object.assign({}, G.EXAMPLE, { title: 'Не чинится', solution: ['kubectl get po'] });
              return JSON.stringify({ tasks: msgs[1].content.includes('эмулятор её не принял') ? [broken] : [G.EXAMPLE, broken] });
            };
            DV.app.openTask('__order');
          });
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          await page.click('.lab-order .lab-actions .b1');
          if (!(await page.waitForSelector('.lab-omsg-box.off', { timeout: 5000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: заказ без ИИ не предложил запуск или встроенные задачи');
          await page.evaluate(() => (window.__qaOnline = true));
          await page.click('.lab-order .lab-actions .b1');
          await page.waitForFunction(() => DV.app.orders.length === 1 && !document.querySelector('.lab-obusy'), null, { timeout: 30000 }).catch(() => null);
          const got = await page.evaluate(() => (DV.app.orders[0] ? DV.app.orders[0].items.length : 0));
          if (got !== 1) report(pg, theme, width, 'эмулятор: из двух задач ИИ (одна неверная) принято ' + got + ', а нужно 1');
          if ((await page.locator('.lab-obatch-new .lab-task').count()) !== got) report(pg, theme, width, 'эмулятор: итог заказа не показан строками задач');
          if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-order-' + theme + '-' + width + '.png') });
          // список: вкладка «Заказанные у ИИ» выбрана после заказа и показывает заказ; «Встроенные» — все встроенные
          await page.evaluate(() => DV.app.openTask(null));
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          if (!(await page.$('.lab-src [data-source="ordered"][aria-selected="true"]')) || (await page.locator('.lab-orders .lab-task').count()) !== got) report(pg, theme, width, 'эмулятор: вкладка «Заказанные у ИИ» не показывает заказ');
          if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-ordered-' + theme + '-' + width + '.png') });
          await page.click('.lab-src [data-source="builtin"]');
          if ((await page.locator('.lab-task').count()) !== (await page.evaluate(() => DV.k8s.tasks.list.length))) report(pg, theme, width, 'эмулятор: вкладка «Встроенные» показывает не все задачи');
          const aiId = await page.evaluate(() => DV.app.orders[0] && DV.app.orders[0].items[0].id);
          if (aiId) {
            await page.evaluate((id) => { DV.app.openTask(id); DV.app.start(id); for (const l of DV.k8s.gen.EXAMPLE.solution) DV.app.submit(l); }, aiId);
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            await page.click('.lab-check');
            if (!(await page.waitForSelector('.lab-aiv.ok', { timeout: 5000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: нет вердикта ИИ после проверки');
            await page.click('.lab-mode button:nth-child(2)');
            await page.click('.lab-check');
            await page.waitForTimeout(300);
            if ((await page.$('.lab-aiv')) || (await page.locator('.lab-crit li.ok').count()) !== 3) report(pg, theme, width, 'эмулятор: режим «Только эмулятор» не проверил задачу сам');
            if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-aicheck-' + theme + '-' + width + '.png') });
          }
          // пробный экзамен от ИИ: план по доменам, одна задача не проходит прогон → встроенная замена
          await page.evaluate(() => {
            const G = DV.k8s.gen;
            window.__qaOnline = true;
            DV.assistant.complete = async (msgs) => {
              const req = msgs[msgs.length - 1].content;
              const n = (req.match(/^\d+\. Домен: /gm) || []).length || 1;
              const broken = Object.assign({}, G.EXAMPLE, { title: 'Экзамен: не чинится', solution: ['kubectl get po'] });
              if (req.includes('эмулятор её не принял')) return JSON.stringify({ tasks: [broken] });
              const first = /^1\. Домен: Архитектура/m.test(req);
              return JSON.stringify({ tasks: Array.from({ length: n }, (_, k) => (first && k === 1 ? broken : Object.assign({}, G.EXAMPLE, { title: 'Экзамен ' + Math.random().toString(36).slice(2, 6) }))) });
            };
            DV.app.openTask('__exam');
          });
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          if (await page.$('.lab-exscore')) await page.click('.lab-card > .lab-actions .b1'); // «Новый экзамен» после итога прежнего
          await page.click('.lab-xai .lab-seg button:has-text("Короткий")');
          if ((await page.locator('.lab-xplan .lab-stars').count()) !== 4) report(pg, theme, width, 'эмулятор: план экзамена от ИИ — не 4 вопроса');
          await page.click('.lab-xai > .lab-actions button');
          if (!(await page.waitForSelector('.lab-xready', { timeout: 30000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: экзамен от ИИ не составлен');
          else {
            if ((await page.locator('.lab-xq li').count()) !== 4) report(pg, theme, width, 'эмулятор: в экзамене от ИИ не 4 вопроса');
            if ((await page.locator('.lab-xq li:has-text("встроенная задача")').count()) !== 1) report(pg, theme, width, 'эмулятор: не прошедшая прогон задача ИИ не заменена встроенной');
            if (shots) {
              await page.locator('.lab-xai').scrollIntoViewIfNeeded();
              await page.screenshot({ path: path.join(shots, pg.id + '-xready-' + theme + '-' + width + '.png') });
            }
            await page.click('.lab-xready .lab-actions .b1');
            const ex = await page.evaluate(() => DV.app.exam && { n: DV.app.exam.ids.length, ai: !!DV.app.exam.ai });
            if (!ex || ex.n !== 4 || !ex.ai) report(pg, theme, width, 'эмулятор: экзамен от ИИ не начался');
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            if (!/от ИИ/.test(await page.textContent('.lab-exam .kicker'))) report(pg, theme, width, 'эмулятор: в экзамене нет пометки «от ИИ»');
            await page.evaluate(() => DV.app.examFinish());
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            if (!(await page.$('.lab-exscore'))) report(pg, theme, width, 'эмулятор: нет итога экзамена от ИИ');
          }
          await page.evaluate(() => { for (const k of ['exam', 'examready', 'examorder', 'exams']) localStorage.removeItem('dv:lab:' + k); });
          // «Следующий шаг»: ИИ сначала предлагает редактор (эмулятор отклоняет), затем исправленный шаг; «Вставить и выполнить»
          await page.evaluate(() => {
            const G = DV.k8s.gen;
            window.__qaOnline = true;
            DV.assistant.complete = async (msgs, o) => {
              if (o.jsonSchema !== G.STEP_SCHEMA) throw new Error('не тот запрос');
              const fixed = msgs[1].content.includes('не подошёл');
              return JSON.stringify({ done: false, title: fixed ? 'Смотрим узлы кластера' : 'Открываем файл', why: 'Сначала убедимся, что **все узлы** готовы: `kubectl get nodes`.', commands: [fixed ? 'kubectl get nodes' : 'vim /root/a.yaml'], what: '- `get nodes` — список узлов и их состояние', expect: 'Три узла в состоянии `Ready`.', caution: '', after: 'Посмотрим поды.' });
            };
          });
          if (mobile) await page.click('.lab-switch [data-v="term"]');
          await page.click('.term-step');
          if (!(await page.waitForSelector('.lab-step .st-cmd', { timeout: 10000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: «Следующий шаг» не показал команду');
          else {
            if (!/kubectl get nodes/.test(await page.textContent('.lab-step .st-cmd'))) report(pg, theme, width, 'эмулятор: шаг с редактором не исправлен по пробе эмулятора');
            if (!(await page.$('.lab-step .st-dry.ok'))) report(pg, theme, width, 'эмулятор: нет отметки о пробном запуске шага');
            if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-step-' + theme + '-' + width + '.png') });
            await page.click('.lab-step .st-actions .b1');
            if (await page.isVisible('.lab-step')) report(pg, theme, width, 'эмулятор: окно шага не закрылось после «Вставить и выполнить»');
            if (!/node02\s+Ready/.test(await page.textContent('.term-out'))) report(pg, theme, width, 'эмулятор: команда шага не выполнилась в терминале');
            // история шагов: значок со счётчиком, запись с пометкой «выполнен», запись целиком, вставка, очистка
            if ((await page.textContent('.term-hist .n')).trim() !== '1') report(pg, theme, width, 'эмулятор: у значка истории шагов нет счётчика');
            await page.click('.term-hist');
            if (!(await page.waitForSelector('.lab-step .sh-row', { timeout: 5000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: история шагов пуста');
            else {
              if (!/Смотрим узлы кластера/.test(await page.textContent('.lab-step .sh-row')) || !/выполнен/.test(await page.textContent('.lab-step .sh-row'))) report(pg, theme, width, 'эмулятор: в истории нет шага с пометкой «выполнен»');
              if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-history-' + theme + '-' + width + '.png') });
              await page.click('.lab-step .sh-row');
              if (!/kubectl get nodes/.test(await page.textContent('.lab-step .st-cmd').catch(() => ''))) report(pg, theme, width, 'эмулятор: запись истории не открылась целиком');
              await page.keyboard.press('Escape');
              if (!(await page.$('.lab-step .sh-row'))) report(pg, theme, width, 'эмулятор: Esc в записи не вернул к списку истории');
              await page.click('.lab-step .sh-row');
              await page.click('.lab-step .st-actions .b2');
              if (await page.isVisible('.lab-step') || (await page.inputValue('.term-in')) !== 'kubectl get nodes') report(pg, theme, width, 'эмулятор: «Вставить в терминал» из истории не вставил команду');
              await page.keyboard.press('Alt+Shift+N');
              if (!(await page.waitForSelector('.lab-step:not([hidden]) .sh-row', { timeout: 3000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: Alt+Shift+N не открыл историю');
              await page.click('.lab-step .st-actions button:has-text("Очистить историю")');
              await page.click('.lab-step .st-actions button:has-text("Да, очистить")');
              if (!(await page.$('.lab-step .sh-empty'))) report(pg, theme, width, 'эмулятор: история шагов не очистилась');
              await page.keyboard.press('Escape');
            }
          }
          await page.evaluate(() => { localStorage.removeItem('dv:lab:orders'); localStorage.removeItem('dv:lab:steps'); localStorage.removeItem('dv:lab:checkmode'); localStorage.removeItem('dv:lab:list'); });
        }
        if (r.quiz) {
          await page.click('.quiz .quiz-opt');
          if (!(await page.$('.quiz-foot:not([hidden])'))) report(pg, theme, width, 'тест не считает ответы');
        }
      }
      await ctx.close();
    }
  }
  console.log((problems ? '·' : '✓') + ' ' + pg.lang + ' ' + pg.id);
}
await browser.close();
server.close();
console.log(problems ? '\n✗ проблем: ' + problems : '\n✓ все страницы в порядке (' + pages.length + ' × ' + themes.length + ' темы × ' + widths.length + ' ширины)');
process.exit(problems ? 1 : 0);
