#!/usr/bin/env node
/**
 * Проверка страниц в браузере (Playwright): ошибки JS, горизонтальная прокрутка, каркас страницы,
 * блоки кода, вкладки и тесты — в светлой и тёмной теме, на широком экране и на 390 px.
 *
 *   node tools/qa.mjs                    # главные трёх языков, готовые уроки, образец оформления, 404
 *   node tools/qa.mjs --only 1.2         # один урок; также home, styleguide, cka, cks, lab, 404,
 *                                        # kubectl (весь справочник) или kubectl/get (одна статья)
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
  if (lang === 'ru') {
    list.push({ id: 'styleguide', url: 'styleguide/index.html', kind: 'doc' }, { id: 'cka', url: 'cka/index.html', kind: 'doc' }, { id: 'cks', url: 'cks/index.html', kind: 'doc' }, { id: 'lab', url: 'lab/index.html', kind: 'app' });
    // справочник «Команды kubectl»: --only kubectl — весь раздел, --only kubectl/get — одна статья
    const kdir = path.join(ROOT, 'kubectl');
    if (fs.existsSync(kdir)) {
      list.push({ id: 'kubectl', url: 'kubectl/index.html', kind: 'doc', section: 'kubectl' });
      for (const d of fs.readdirSync(kdir).sort()) if (fs.existsSync(path.join(kdir, d, 'index.html'))) list.push({ id: 'kubectl/' + d, url: 'kubectl/' + d + '/index.html', kind: 'doc', section: 'kubectl' });
    }
  } else list.push({ id: 'lab', url: lang + '/lab/index.html', kind: 'app' });
  for (const p of list) if ((!only || p.id === only || p.section === only) && (p.kind === '404' || fs.existsSync(path.join(ROOT, p.url)))) pages.push({ ...p, lang });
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
        // шапка: название не налезает на меню, ссылка на эмулятор видна (текстом или значком)
        const vis = (e) => e && e.offsetParent && getComputedStyle(e).display !== 'none';
        const brand = document.querySelector('.site-header .brand');
        const tools = document.querySelector('.site-header .tools');
        out.headOverlap = !!(brand && tools && brand.getBoundingClientRect().right > tools.getBoundingClientRect().left + 1);
        out.labLink = [...document.querySelectorAll('.site-header .lab-nav, .site-header .lab-btn')].some(vis);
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
      if (r.headOverlap) report(pg, theme, width, 'в шапке название налезает на меню');
      if (!r.labLink) report(pg, theme, width, 'в шапке не видно ссылки на эмулятор');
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
        await page.screenshot({ path: path.join(shots, [pg.lang, pg.id.replace(/\//g, '_'), theme, width].join('-') + '.png'), fullPage: true });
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
        if (pg.kind === 'app') {
          // эмулятор на языке страницы: задача от поломки до «Задача решена» через интерфейс, редактор vim.
          // Подписи ищем по переводу русского источника (DV.k8s.RU), на en и uz — ещё и русский текст на экране.
          await page.evaluate(() => localStorage.removeItem('dv:lab:state'));
          await page.goto(base + pg.url + '#cka-imagepull', { waitUntil: 'load' });
          await page.waitForTimeout(500);
          const mobile = width < 900;
          const L = (ru) => page.evaluate((x) => DV.k8s.RU(x).trim(), ru);
          const cyr = async (where) => {
            if (pg.lang === 'ru') return;
            const t = await page.evaluate(() => document.body.innerText);
            const m = t.match(/[^\n]{0,40}[\u0400-\u04FF]+[^\n]{0,40}/g);
            if (m) report(pg, theme, width, 'эмулятор, ' + where + ': русский текст: ' + m.slice(0, 3).join(' | '));
          };
          const sw = await page.locator('.site-header .langs a').evaluateAll((a) => a.map((x) => x.getAttribute('href')));
          if (!sw.some((h) => /(^|\/)lab\/$/.test(h) && !/(en|uz)\/lab\/$/.test(h)) || !sw.some((h) => /en\/lab\/$/.test(h)) || !sw.some((h) => /uz\/lab\/$/.test(h))) report(pg, theme, width, 'переключатель языка не ведёт на эмулятор: ' + sw.join(', '));
          await cyr('задача');
          await page.click('.lab-actions .b1');
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          await page.locator('.lab-card button', { hasText: await L('Показать решение') }).click();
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
          // настоящий vim: режимы, отступ YAML, yyp/u, :%s, :wq — клавишами, как в терминале
          await page.fill('.term-in', 'vim qa.yaml');
          await page.press('.term-in', 'Enter');
          if (!(await page.waitForSelector('.lab-vim:not([hidden])', { timeout: 4000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: vim не открылся');
          if (!/"qa\.yaml" \[New\]/.test(await page.textContent('.vim-screen'))) report(pg, theme, width, 'эмулятор: vim не показал «[New]»');
          await page.keyboard.type('ikind: Pod');
          await page.keyboard.press('Enter');
          await page.keyboard.type('metadata:');
          await page.keyboard.press('Enter');
          await page.keyboard.type('name: qa');
          if (!/-- INSERT --/.test(await page.textContent('.vim-screen'))) report(pg, theme, width, 'эмулятор: vim не показал «-- INSERT --»');
          await page.keyboard.press('Escape');
          await page.keyboard.type('yypu:%s/qa/web/');
          await page.keyboard.press('Enter');
          if (!(await page.$('.vim-screen .v-hk'))) report(pg, theme, width, 'эмулятор: vim без подсветки YAML');
          await cyr('vim');
          if (shots) await page.screenshot({ path: path.join(shots, 'vim-' + pg.lang + '-' + theme + '-' + width + '.png') });
          await page.keyboard.type(':wq');
          await page.keyboard.press('Enter');
          if (await page.isVisible('.lab-vim')) report(pg, theme, width, 'эмулятор: vim не закрылся после :wq');
          await page.fill('.term-in', 'cat qa.yaml');
          await page.press('.term-in', 'Enter');
          if (!(await page.textContent('.term-out')).includes('kind: Pod\nmetadata:\n  name: web\n')) report(pg, theme, width, 'эмулятор: vim записал не то: ожидался YAML с отступом и заменой');
          // BusyBox vi в контейнере: kubectl exec -it … -- sh, vi, вставка, :wq, файл в контейнере
          for (const line of ['kubectl run bb --image=busybox:1.36 -- sleep 3600', 'kubectl wait --for=condition=Ready pod/bb', 'kubectl exec -it bb -- sh', 'vi /tmp/q.txt']) {
            await page.fill('.term-in', line);
            await page.press('.term-in', 'Enter');
          }
          if (!(await page.waitForSelector('.lab-vim:not([hidden])', { timeout: 4000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: BusyBox vi не открылся в контейнере');
          else {
            if (!/BusyBox 1\.36\.1/.test(await page.textContent('.lab-vim'))) report(pg, theme, width, 'эмулятор: в заголовке нет «BusyBox 1.36.1»');
            await page.keyboard.type('ihello busybox');
            await page.keyboard.press('Escape');
            if (!/- \/tmp\/q\.txt \[Modified\] 1\/1 100%/.test(await page.textContent('.vim-screen'))) report(pg, theme, width, 'эмулятор: строка статуса BusyBox vi не та');
            await page.keyboard.type('ZX');
            await page.keyboard.type(':nosuch');
            await page.keyboard.press('Enter');
            if (!(await page.$('.vim-screen .v-rev'))) report(pg, theme, width, 'эмулятор: сообщение об ошибке BusyBox vi не инверсное');
            await cyr('BusyBox vi');
            if (shots) await page.screenshot({ path: path.join(shots, 'busyvi-' + pg.lang + '-' + theme + '-' + width + '.png') });
            await page.keyboard.type(':wq');
            await page.keyboard.press('Enter');
            if (await page.isVisible('.lab-vim')) report(pg, theme, width, 'эмулятор: BusyBox vi не закрылся после :wq');
          }
          await page.fill('.term-in', 'cat /tmp/q.txt');
          await page.press('.term-in', 'Enter');
          if (!(await page.textContent('.term-out')).includes('hello busybox\n')) report(pg, theme, width, 'эмулятор: BusyBox vi не записал файл в контейнере');
          await page.fill('.term-in', 'exit');
          await page.press('.term-in', 'Enter');
          await page.fill('.term-in', 'cat /root/qa.txt');
          await page.press('.term-in', 'Enter');
          // вставка из буфера Windows (\r\n, неразрывный пробел): раньше строка с \r вешала страницу навсегда
          {
            const t0 = Date.now();
            await page.evaluate(() => {
              const dt = new DataTransfer();
              dt.setData('text/plain', 'echo\u00a0pasted-ok\r\nkubectl get ns kube-system -o name\r\n');
              document.querySelector('.term-in').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
            });
            const tout = await page.textContent('.term-out');
            if (Date.now() - t0 > 3000 || !/\npasted-ok\n/.test(tout) || !tout.includes('namespace/kube-system\n')) report(pg, theme, width, 'эмулятор: вставка с переводами строк Windows не выполнилась');
          }
          // Ctrl+R — обратный поиск по истории
          await page.focus('.term-in');
          await page.keyboard.press('Control+r');
          await page.keyboard.type('qa.t');
          if ((await page.inputValue('.term-in')) !== 'cat /root/qa.txt') report(pg, theme, width, 'эмулятор: Ctrl+R не нашёл команду');
          if (!/reverse-i-search/.test(await page.textContent('.term-ps'))) report(pg, theme, width, 'эмулятор: нет приглашения reverse-i-search');
          await page.keyboard.press('Control+c');
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          await cyr('решённая задача, vim, Ctrl+R');
          if (mobile) await page.click('.lab-switch [data-v="cluster"]');
          await cyr('карта кластера');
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
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          await cyr('экзамен');
          if (shots) {
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            await page.screenshot({ path: path.join(shots, pg.id + '-exam-' + theme + '-' + width + '.png') });
          }
          await page.evaluate(() => DV.app.examFinish());
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          if (!(await page.$('.lab-exscore'))) report(pg, theme, width, 'эмулятор: нет итога экзамена');
          await cyr('итог экзамена');
          if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-examres-' + theme + '-' + width + '.png') });
          if (!/cat \/root\/qa\.txt/.test(await page.textContent('.term-out'))) report(pg, theme, width, 'эмулятор: после экзамена не вернулся прежний сеанс');
          await page.evaluate(() => localStorage.removeItem('dv:lab:exam'));
          // тренажёры по командам kubectl (только ru): список с поиском, карточка, сеанс как экзамен, решение командой
          if (pg.lang === 'ru') {
            await page.evaluate(() => DV.app.openTask(null));
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            await page.evaluate(() => DV.app.openTask('__drills'));
            const rows = await page.locator('[data-drill]').count();
            const nDrills = await page.evaluate(() => DV.k8s.drills.TARGETS.length);
            if (rows !== nDrills) report(pg, theme, width, 'эмулятор: в списке тренажёров ' + rows + ' строк вместо ' + nDrills);
            await page.fill('.lab-dq', 'rollout undo');
            if ((await page.locator('[data-drill]').count()) !== 2) report(pg, theme, width, 'эмулятор: поиск тренажёра «rollout undo» нашёл не 2 строки');
            if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-drills-' + theme + '-' + width + '.png') });
            await page.click('[data-drill="rollout"]');
            if (!/kubectl rollout/.test(await page.textContent('.lab-card h1'))) report(pg, theme, width, 'эмулятор: карточка тренажёра rollout не открылась');
            if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-drill-' + theme + '-' + width + '.png') });
            await page.evaluate(() => DV.app.drillStart('scale'));
            if ((await page.locator('.lab-exnav button').count()) !== 5) report(pg, theme, width, 'эмулятор: в тренажёре scale не 5 заданий');
            if (!/Тренажёр · kubectl scale/.test(await page.textContent('.lab-exam .kicker'))) report(pg, theme, width, 'эмулятор: нет подписи тренажёра');
            // время не ограничено: часы — секундомер, тренажёр не завершается сам даже через два часа
            await page.evaluate(() => (DV.app.exam.started -= 2 * 3600000 + 5000));
            await page.waitForTimeout(1300);
            const clock = await page.evaluate(() => ({ run: !DV.app.exam.finished, t: document.querySelector('.term-timer').textContent, low: document.querySelector('.term-timer').classList.contains('low') }));
            if (!clock.run || !/^2:00:0\d$/.test(clock.t) || clock.low) report(pg, theme, width, 'эмулятор: часы тренажёра — не секундомер: ' + JSON.stringify(clock));
            await page.evaluate(() => (DV.app.exam.started += 2 * 3600000 + 5000));
            // первое задание — эталонным решением через терминал
            const sol = await page.evaluate(() => DV.k8s.drills.task(DV.app.exam.ids[0]).solution);
            for (const line of sol) {
              await page.fill('.term-in', line);
              await page.press('.term-in', 'Enter');
            }
            // задание тренажёра — как обычная задача: «Проверить», режим проверки, критерии, «Задача решена», подсказки, решение
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            await page.evaluate(() => localStorage.setItem('dv:lab:checkmode', JSON.stringify('emu')));
            await page.click('.lab-exam .lab-check');
            if (!(await page.$('.lab-exam .lab-win'))) report(pg, theme, width, 'эмулятор: «Проверить» в тренажёре не показал «Задача решена»');
            const crit = await page.evaluate(() => ({ ok: document.querySelectorAll('.lab-exam .lab-crit li.ok').length, all: document.querySelectorAll('.lab-exam .lab-crit li').length }));
            if (!crit.all || crit.ok !== crit.all) report(pg, theme, width, 'эмулятор: критерии задания тренажёра не отмечены: ' + JSON.stringify(crit));
            for (const [sel, what] of [['.lab-exam .lab-mode', 'переключателя «ИИ + эмулятор / Только эмулятор»'], ['.lab-exam .lab-hints, .lab-exam .lab-sec button', 'подсказок'], ['.lab-exam .lab-solved', 'строки «Решено за …»']]) if (!(await page.$(sel))) report(pg, theme, width, 'эмулятор: в задании тренажёра нет ' + what);
            if (!mobile && (await page.isHidden('.lab-tabs .lab-tab:nth-child(2)'))) report(pg, theme, width, 'эмулятор: в тренажёре скрыта карта кластера');
            if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-drillexam-' + theme + '-' + width + '.png') });
            // второе задание: проверка до решения — не решено; «Начать заново» — новый кластер задания
            await page.click('.lab-exam .lab-win button');
            if ((await page.evaluate(() => DV.app.exam.at)) !== 1) report(pg, theme, width, 'эмулятор: «Следующее задание» не открыл задание 2');
            await page.click('.lab-exam .lab-check');
            if (await page.$('.lab-exam .lab-win')) report(pg, theme, width, 'эмулятор: нерешённое задание тренажёра засчитано');
            if (!(await page.$('.lab-exam .lab-crit li.bad'))) report(pg, theme, width, 'эмулятор: у нерешённого задания нет невыполненных критериев');
            const seed0 = await page.evaluate(() => DV.app.exam.seeds[DV.app.exam.ids[1]]);
            const rb = page.locator('.lab-exam .lab-actions button', { hasText: 'Начать заново' });
            await rb.click();
            await page.locator('.lab-exam .lab-actions button', { hasText: 'Нажмите ещё раз' }).click();
            const after = await page.evaluate(() => ({ seed: DV.app.exam.seeds[DV.app.exam.ids[1]], crit: document.querySelectorAll('.lab-exam .lab-crit li.bad').length }));
            if (after.seed === seed0 || after.crit) report(pg, theme, width, 'эмулятор: «Начать заново» не пересоздал задание тренажёра');
            await page.evaluate(() => localStorage.removeItem('dv:lab:checkmode'));
            await page.evaluate(() => DV.app.examFinish());
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            const res = await page.evaluate(() => DV.app.exam && DV.app.exam.finished && DV.app.exam.finished.per[DV.app.exam.ids[0]]);
            if (res !== 100) report(pg, theme, width, 'эмулятор: задание тренажёра, решённое эталоном, получило ' + res + ' %');
            if (!(await page.$('.lab-exscore'))) report(pg, theme, width, 'эмулятор: нет итога тренажёра');
            if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-drillres-' + theme + '-' + width + '.png') });
            const hist = await page.evaluate(() => (JSON.parse(localStorage.getItem('dv:lab:drills') || '[]')).length);
            if (!hist) report(pg, theme, width, 'эмулятор: попытка тренажёра не попала в историю');
            await page.click('.lab-card > .lab-actions button:nth-child(2)'); // «К тренажёру» закрывает итог
            if (!/kubectl scale/.test(await page.textContent('.lab-card h1'))) report(pg, theme, width, 'эмулятор: «К тренажёру» не открыл карточку тренажёра');
            if (!(await page.$('.lab-exhist li'))) report(pg, theme, width, 'эмулятор: в карточке тренажёра нет попытки');
            // задания тренажёра от ИИ (подставной наставник): одно верное, одно решается не той командой →
            // отбраковка после исправления, пустые места — встроенные; набор проходится как тренажёр
            await page.evaluate(() => {
              localStorage.removeItem('dv:lab:drillai');
              window.__qaDrillMsgs = [];
              const good = { title: 'QA: четыре реплики', level: 1, minutes: 3, topic: '--replicas', story: 'В namespace `web` есть Deployment `api`. Сделайте **4** реплики.', setup: ['kubectl create namespace web', 'kubectl -n web create deployment api --image=nginx:1.27'], checks: [{ text: '4 реплики', cmd: "kubectl -n web get deploy api -o jsonpath='{.spec.replicas}'", op: 'equals', value: '4' }], hints: ['Флаг `--replicas`.'], solution: ['kubectl -n web scale deployment api --replicas=4'], explain: '`kubectl scale` меняет `spec.replicas`.' };
              const wrong = Object.assign({}, good, { title: 'QA: не той командой', solution: ['kubectl -n web patch deployment api -p \'{"spec":{"replicas":4}}\''] });
              DV.assistant.ping = async () => ({ online: true });
              DV.assistant.complete = async (msgs) => {
                window.__qaDrillMsgs.push(msgs);
                return JSON.stringify({ tasks: /эмулятор его не принял/.test(msgs[1].content) ? [wrong] : [good, wrong] });
              };
              DV.app.openTask('__drill:scale');
            });
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            if (!(await page.$('.lab-dai'))) report(pg, theme, width, 'эмулятор: в карточке тренажёра нет заказа заданий у ИИ');
            await page.locator('.lab-dai .lab-seg').nth(0).locator('button', { hasText: /^3$/ }).click();
            await page.locator('.lab-dai .lab-seg').nth(1).locator('button').first().click();
            await page.click('.lab-dai > .lab-actions .b1');
            if (!(await page.waitForSelector('.lab-dset', { timeout: 15000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: набор заданий от ИИ не появился: ' + (await page.textContent('.lab-dai .lab-omsg').catch(() => '')));
            else {
              const info = await page.evaluate(() => ({ rows: document.querySelectorAll('.lab-dset .lab-task').length, calls: window.__qaDrillMsgs.length, ref: /СПРАВКА kubectl v1\.\d+/.test(window.__qaDrillMsgs[0][0].content), ok: !!document.querySelector('.lab-dai .lab-omsg-box.ok'), set: JSON.parse(localStorage.getItem('dv:lab:drillai') || '[]')[0] }));
              if (info.rows !== 3) report(pg, theme, width, 'эмулятор: в наборе от ИИ ' + info.rows + ' заданий вместо 3 (1 от ИИ + 2 встроенных)');
              if (info.calls !== 2) report(pg, theme, width, 'эмулятор: запросов к ИИ ' + info.calls + ' вместо 2 (заказ и исправление)');
              if (!info.ref) report(pg, theme, width, 'эмулятор: в промпте нет справки kubectl (kref.js не подгрузился)');
              if (!info.ok || !info.set || info.set.items.length !== 1 || info.set.fill.length !== 2) report(pg, theme, width, 'эмулятор: набор от ИИ сохранён неверно');
              await cyr('набор от ИИ');
              if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-drillai-' + theme + '-' + width + '.png'), fullPage: !mobile });
              await page.click('.lab-dset .lab-actions .b1');
              if ((await page.locator('.lab-exnav button').count()) !== 3) report(pg, theme, width, 'эмулятор: в тренажёре из набора ИИ не 3 задания');
              if (!/задания от ИИ/.test(await page.textContent('.lab-exam .kicker'))) report(pg, theme, width, 'эмулятор: нет подписи «задания от ИИ»');
              for (const line of ['kubectl -n web scale deployment api --replicas=4']) {
                await page.fill('.term-in', line);
                await page.press('.term-in', 'Enter');
              }
              await page.evaluate(() => DV.app.examFinish());
              if (mobile) await page.click('.lab-switch [data-v="task"]');
              const res = await page.evaluate(() => DV.app.exam.finished.per[DV.app.exam.ids[0]]);
              if (res !== 100) report(pg, theme, width, 'эмулятор: задание от ИИ, решённое командой scale, получило ' + res + ' %');
              const h = await page.evaluate(() => JSON.parse(localStorage.getItem('dv:lab:drills') || '[]').pop());
              if (!h || !h.set) report(pg, theme, width, 'эмулятор: попытка набора от ИИ не отмечена в истории');
              await page.click('.lab-card > .lab-actions button:nth-child(2)');
              if (!(await page.$('.lab-dset'))) report(pg, theme, width, 'эмулятор: после тренажёра в карточке нет набора от ИИ');
              // задание набора по одному: подсказки, решение и «Проверить», как у обычной задачи
              await page.evaluate(() => DV.app.openTask(JSON.parse(localStorage.getItem('dv:lab:drillai'))[0].items[0].id));
              if (!/задание от ИИ/.test(await page.textContent('.lab-card .lab-meta'))) report(pg, theme, width, 'эмулятор: задание от ИИ открылось без подписи тренажёра');
            }
            await page.evaluate(() => { localStorage.removeItem('dv:lab:drills'); localStorage.removeItem('dv:lab:drillai'); localStorage.removeItem('dv:lab:exam'); DV.app.openTask(null); });
          } else if (await page.evaluate(() => !!document.querySelector('[data-drill]'))) report(pg, theme, width, 'эмулятор: тренажёры kubectl показаны не на русском');
          // тренажёр vim и vi (три языка): список тем, карточка со шпаргалкой, задание — правка файла в vim клавишами,
          // счётчик нажатий, «Проверить»; серия как пробный экзамен; набор заданий от подставного ИИ (прогон в редакторе)
          {
            const vimType = async (keys) => {
              for (const m of keys.matchAll(/<([^>]+)>|([\s\S])/g)) {
                if (m[2] !== undefined) await page.keyboard.type(m[2]);
                else if ({ Esc: 1, CR: 1, BS: 1 }[m[1]]) await page.keyboard.press({ Esc: 'Escape', CR: 'Enter', BS: 'Backspace' }[m[1]]);
                else await page.keyboard.type('<' + m[1] + '>');
              }
            };
            await page.evaluate(() => { localStorage.removeItem('dv:lab:exam'); localStorage.removeItem('dv:lab:vimai'); DV.app.openTask('__vims'); });
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            const vrows = await page.locator('[data-drill]').count();
            const nV = await page.evaluate(() => DV.k8s.vimdrills.TARGETS.length);
            if (vrows !== nV) report(pg, theme, width, 'эмулятор: в списке тем vim и vi ' + vrows + ' строк вместо ' + nV);
            await cyr('тренажёр vim: список');
            if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-vims-' + theme + '-' + width + '.png') });
            await page.click('[data-drill="vim/search"]');
            if (!(await page.$('.lab-vcheat dt'))) report(pg, theme, width, 'эмулятор: в карточке темы vim нет шпаргалки');
            if (!(await page.$('.lab-dai'))) report(pg, theme, width, 'эмулятор: в карточке темы vim нет заказа заданий у ИИ');
            await cyr('тренажёр vim: карточка');
            if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-vimcard-' + theme + '-' + width + '.png'), fullPage: !mobile });
            // одно задание: «C и D» в /root/app.env — клавишами в настоящем vim
            const vid = 'vd:vim/edit:3:5';
            await page.evaluate((id) => DV.app.openTask(id), vid);
            if (!(await page.$('.lab-vdiff .del')) || !(await page.$('.lab-vdiff .add'))) report(pg, theme, width, 'эмулятор: в задании vim нет разницы «было / стало»');
            await page.click('.lab-card .lab-actions .b1');
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-vimtask-' + theme + '-' + width + '.png'), fullPage: !mobile });
            const vt = await page.evaluate((id) => { const t = DV.k8s.vimdrills.task(id); return { sol: t.solution, golf: t.golf }; }, vid);
            if (mobile) await page.click('.lab-switch [data-v="term"]');
            await page.fill('.term-in', vt.sol[0]);
            await page.press('.term-in', 'Enter');
            if (!(await page.waitForSelector('.lab-vim:not([hidden])', { timeout: 4000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: задание vim — редактор не открылся');
            for (const line of vt.sol.slice(1)) {
              const m = /^# vim: (.*?)(?: ## .*)?$/.exec(line);
              if (m) await vimType(m[1]);
            }
            if (await page.isVisible('.lab-vim')) report(pg, theme, width, 'эмулятор: задание vim — редактор не закрылся после :wq');
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            const kc = Number(await page.textContent('.lab-keys b').catch(() => 'NaN'));
            if (kc !== vt.golf) report(pg, theme, width, 'эмулятор: счётчик нажатий ' + kc + ', а эталон ' + vt.golf);
            await page.evaluate(() => localStorage.setItem('dv:lab:checkmode', JSON.stringify('emu')));
            await page.click('.lab-check');
            if (!(await page.waitForSelector('.lab-win', { timeout: 8000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: задание vim, решённое клавишами, не засчитано: ' + (await page.textContent('.lab-crit')));
            await page.locator('.lab-card button', { hasText: await L('Показать решение') }).click();
            if ((await page.locator('.lab-sol-why').count()) < 2) report(pg, theme, width, 'эмулятор: в решении vim нет пояснений к шагам');
            await cyr('задание vim');
            if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-vimsolved-' + theme + '-' + width + '.png'), fullPage: !mobile });
            // поиск по темам — как в тренажёрах kubectl
            await page.evaluate(() => DV.app.openTask('__vims'));
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            await page.fill('.lab-dq', ':g');
            const found = await page.locator('[data-drill]').count();
            if (!found || found >= nV || !(await page.$('[data-drill="vim/ex"]'))) report(pg, theme, width, 'эмулятор: поиск по темам vim нашёл ' + found + ' строк');
            await page.fill('.lab-dq', 'zzzz-nothing');
            if (await page.$('[data-drill]')) report(pg, theme, width, 'эмулятор: поиск по темам vim не отсеял лишнее');
            // «Следующий шаг» в открытом vim: ИИ даёт клавиши (первый ответ с ошибкой — исправление по пробе),
            // эмулятор нажимает их на копии редактора, «Нажать в редакторе» — по-настоящему
            const sid = 'vd:vim/edit:3:6';
            const st2 = await page.evaluate((id) => { const t = DV.k8s.vimdrills.task(id); return { sol: t.solution }; }, sid);
            const allKeys = st2.sol.slice(1).map((l) => (/^# vim: (.*?)(?: ## .*)?$/.exec(l) || [])[1]).filter(Boolean).join('');
            await page.evaluate(({ id, keys }) => {
              const G = DV.k8s.gen;
              window.__qaKeyMsgs = [];
              DV.assistant.ping = async () => ({ online: true });
              DV.assistant.complete = async (msgs, o) => {
                if (o.jsonSchema !== G.KEYS_SCHEMA) throw new Error('не тот запрос');
                window.__qaKeyMsgs.push(msgs);
                const fixed = msgs[1].content.includes(DV.k8s.RU('Твой прошлый ответ на этот запрос не подошёл. Эмулятор нажал клавиши на копии редактора:'));
                return JSON.stringify({ done: false, title: fixed ? 'Fix the file and save' : 'Try a command', why: 'Edit **both** lines, then save.', keys: fixed ? keys : ':nosuchcmd<CR>', what: '- `:wq` — write and quit', expect: 'The file matches the task.', caution: '', after: 'Press `Check`.' });
              };
              DV.app.openTask(id);
            }, { id: sid, keys: allKeys });
            await page.click('.lab-card .lab-actions .b1');
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            if (!(await page.$('.lab-vcheatd'))) report(pg, theme, width, 'эмулятор: в задании vim нет шпаргалки темы');
            if (mobile) await page.click('.lab-switch [data-v="term"]');
            await page.fill('.term-in', st2.sol[0]);
            await page.press('.term-in', 'Enter');
            await page.waitForSelector('.lab-vim:not([hidden])', { timeout: 4000 }).catch(() => null);
            await page.locator('.lab-vim button', { hasText: await L('Следующий шаг') }).click();
            if (!(await page.waitForSelector('.lab-step .st-keys', { timeout: 10000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: «Следующий шаг» в vim не показал клавиши');
            else {
              const sinfo = await page.evaluate(() => ({ calls: window.__qaKeyMsgs.length, keys: document.querySelector('.lab-step .st-keys').textContent, ok: !!document.querySelector('.lab-step .st-dry.ok'), note: (document.querySelector('.lab-step .st-dry .lab-note') || {}).textContent || '', buf: /Vim 9\.1/.test(window.__qaKeyMsgs[0][0].content) && window.__qaKeyMsgs[0][1].content.includes('app.env') }));
              if (sinfo.calls !== 2 || sinfo.keys !== allKeys || !sinfo.ok || !sinfo.buf) report(pg, theme, width, 'эмулятор: шаг в vim: ' + JSON.stringify(sinfo));
              if (!sinfo.note.includes(await L('Файл совпадёт с заданием.'))) report(pg, theme, width, 'эмулятор: проба клавиш не сверила файл с заданием: ' + sinfo.note);
              await cyr('шаг в vim');
              if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-vimstep-' + theme + '-' + width + '.png') });
              await page.click('.lab-step .st-actions .b1');
              if (await page.isVisible('.lab-step')) report(pg, theme, width, 'эмулятор: окно шага в vim не закрылось после «Нажать в редакторе»');
              if (await page.isVisible('.lab-vim')) report(pg, theme, width, 'эмулятор: клавиши шага не нажаты в редакторе (vim не закрылся после :wq)');
              if (mobile) await page.click('.lab-switch [data-v="task"]');
              await page.click('.lab-check');
              if (!(await page.waitForSelector('.lab-win', { timeout: 8000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: задание vim, решённое клавишами шага, не засчитано');
              const used = await page.evaluate(() => (JSON.parse(localStorage.getItem('dv:lab:steps') || '[]').pop() || {}).used || []);
              if (!used.includes('press')) report(pg, theme, width, 'эмулятор: в истории шагов нет пометки «нажат в редакторе»');
            }
            // история шагов — пустая для следующих проверок: очищаем через интерфейс
            await page.keyboard.press('Alt+Shift+N');
            if (await page.waitForSelector('.lab-step:not([hidden])', { timeout: 3000 }).catch(() => null)) {
              await page.locator('.lab-step .st-actions button', { hasText: await L('Очистить историю') }).click();
              await page.locator('.lab-step .st-actions button', { hasText: await L('Да, очистить') }).click();
              await page.keyboard.press('Escape');
            }
            // серия «Текстовые объекты» как пробный экзамен
            await page.evaluate(() => DV.app.drillStart('vim/textobj'));
            if ((await page.locator('.lab-exnav button').count()) !== 5) report(pg, theme, width, 'эмулятор: в тренажёре vim/textobj не 5 заданий');
            if (!(await page.textContent('.lab-exam .kicker')).includes(await L('Тренажёр · '))) report(pg, theme, width, 'эмулятор: нет подписи тренажёра vim');
            if (!(await page.$('.lab-exam .lab-keys'))) report(pg, theme, width, 'эмулятор: в задании тренажёра vim нет счётчика нажатий');
            await page.evaluate(() => DV.app.examFinish());
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            if (!(await page.$('.lab-exscore'))) report(pg, theme, width, 'эмулятор: нет итога тренажёра vim');
            const vh = await page.evaluate(() => JSON.parse(localStorage.getItem('dv:lab:drills') || '[]').pop());
            if (!vh || vh.drill !== 'vim/textobj') report(pg, theme, width, 'эмулятор: попытка тренажёра vim не попала в историю');
            await cyr('итог тренажёра vim');
            await page.click('.lab-card > .lab-actions button:nth-child(2)'); // «К тренажёру» закрывает итог
            // задания от ИИ: верное принимается, неверные клавиши — отбраковка после исправления, пустые места — встроенные
            await page.evaluate(() => {
              localStorage.removeItem('dv:lab:exam');
              window.__qaVimMsgs = [];
              const good = { title: 'QA: service port', level: 1, minutes: 2, topic: 'ciw', story: 'Open `/root/svc.yaml` and set the port to **8080**.', file: '/root/svc.yaml', before: 'kind: Service\nport: 80\n', after: 'kind: Service\nport: 8080\n', keys: 'j$ciw8080<Esc>:wq<CR>', hints: ['`ciw` changes a word.'], explain: '`ciw` is the inner word object.' };
              const wrong = Object.assign({}, good, { title: 'QA: wrong keys', keys: 'j$ciw9090<Esc>:wq<CR>' });
              DV.assistant.ping = async () => ({ online: true });
              DV.assistant.complete = async (msgs) => {
                window.__qaVimMsgs.push(msgs);
                return JSON.stringify({ tasks: /эмулятор его не принял/.test(msgs[1].content) ? [wrong] : [good, wrong] });
              };
              DV.app.openTask('__drill:vim/edit');
            });
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            await page.locator('.lab-dai .lab-seg').nth(0).locator('button', { hasText: /^3$/ }).click();
            await page.locator('.lab-dai .lab-seg').nth(1).locator('button').first().click();
            await page.click('.lab-dai > .lab-actions .b1');
            if (!(await page.waitForSelector('.lab-dset', { timeout: 15000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: набор заданий vim от ИИ не появился: ' + (await page.textContent('.lab-dai .lab-omsg').catch(() => '')));
            else {
              const info = await page.evaluate(() => ({ rows: document.querySelectorAll('.lab-dset .lab-task').length, calls: window.__qaVimMsgs.length, keys: /keys/.test(window.__qaVimMsgs[0][0].content), set: JSON.parse(localStorage.getItem('dv:lab:vimai') || '[]')[0] }));
              if (info.rows !== 3 || info.calls !== 2 || !info.keys) report(pg, theme, width, 'эмулятор: набор vim от ИИ: ' + JSON.stringify({ rows: info.rows, calls: info.calls, keys: info.keys }));
              if (!info.set || info.set.items.length !== 1 || info.set.fill.length !== 2) report(pg, theme, width, 'эмулятор: набор vim от ИИ сохранён неверно');
              await cyr('набор vim от ИИ');
              if (shots) await page.screenshot({ path: path.join(shots, pg.id + '-vimai-' + theme + '-' + width + '.png'), fullPage: !mobile });
              await page.click('.lab-dset .lab-actions .b1');
              if ((await page.locator('.lab-exnav button').count()) !== 3) report(pg, theme, width, 'эмулятор: в тренажёре vim из набора ИИ не 3 задания');
              await page.evaluate(() => DV.app.examFinish());
              if (mobile) await page.click('.lab-switch [data-v="task"]');
              await page.click('.lab-card > .lab-actions button:nth-child(2)');
            }
            await page.evaluate(() => { for (const k of ['drills', 'vimai', 'exam', 'checkmode']) localStorage.removeItem('dv:lab:' + k); DV.app.openTask(null); });
          }
          // заказ задач у ИИ (подставной наставник): прогон в эмуляторе, отбраковка, проверка решения ИИ
          await page.evaluate(() => {
            localStorage.removeItem('dv:lab:orders');
            localStorage.removeItem('dv:lab:checkmode');
            const G = DV.k8s.gen;
            window.__qaOnline = false;
            DV.assistant.ping = async () => ({ online: window.__qaOnline });
            DV.assistant.complete = async (msgs, o) => {
              if (o.jsonSchema === G.CHECK_SCHEMA) return JSON.stringify({ verdict: 'pass', summary: 'Селектор исправлен.', criteria: [{ text: '', ok: true, why: '' }, { text: '', ok: true, why: '' }, { text: '', ok: true, why: '' }], next: 'Начинайте с `kubectl get endpoints`.' });
              const broken = Object.assign({}, G.EXAMPLE, { title: 'QA unfixable', solution: ['kubectl get po'] });
              const refused = DV.k8s.RU('\n\nТы прислал задачу, но эмулятор её не принял:\n').trim();
              return JSON.stringify({ tasks: msgs[1].content.includes(refused) ? [broken] : [G.EXAMPLE, broken] });
            };
            DV.app.openTask('__order');
          });
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          await cyr('заказ у ИИ');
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
              const dom = DV.k8s.RU('. Домен: ');
              const n = req.split('\n').filter((l) => /^\d+$/.test(l.split(dom)[0]) && l.includes(dom)).length || 1;
              const broken = Object.assign({}, G.EXAMPLE, { title: 'QA exam: unfixable', solution: ['kubectl get po'] });
              if (req.includes(DV.k8s.RU('\n\nТы прислал задачу, но эмулятор её не принял:\n').trim())) return JSON.stringify({ tasks: [broken] });
              const first = req.includes('\n1' + dom + G.TRACKS.cka.topics[0][1]);
              return JSON.stringify({ tasks: Array.from({ length: n }, (_, k) => (first && k === 1 ? broken : Object.assign({}, G.EXAMPLE, { title: 'QA exam ' + Math.random().toString(36).slice(2, 6) }))) });
            };
            DV.app.openTask('__exam');
          });
          if (mobile) await page.click('.lab-switch [data-v="task"]');
          if (await page.$('.lab-exscore')) await page.click('.lab-card > .lab-actions .b1'); // «Новый экзамен» после итога прежнего
          await cyr('экзамен от ИИ');
          await page.locator('.lab-xai .lab-seg button', { hasText: await L('Короткий · ') }).click();
          if ((await page.locator('.lab-xplan .lab-stars').count()) !== 4) report(pg, theme, width, 'эмулятор: план экзамена от ИИ — не 4 вопроса');
          await page.click('.lab-xai > .lab-actions button');
          if (!(await page.waitForSelector('.lab-xready', { timeout: 30000 }).catch(() => null))) report(pg, theme, width, 'эмулятор: экзамен от ИИ не составлен');
          else {
            if ((await page.locator('.lab-xq li').count()) !== 4) report(pg, theme, width, 'эмулятор: в экзамене от ИИ не 4 вопроса');
            if ((await page.locator('.lab-xq li', { hasText: await L('встроенная задача вместо не прошедшей проверку') }).count()) !== 1) report(pg, theme, width, 'эмулятор: не прошедшая прогон задача ИИ не заменена встроенной');
            if (shots) {
              await page.locator('.lab-xai').scrollIntoViewIfNeeded();
              await page.screenshot({ path: path.join(shots, pg.id + '-xready-' + theme + '-' + width + '.png') });
            }
            await page.click('.lab-xready .lab-actions .b1');
            const ex = await page.evaluate(() => DV.app.exam && { n: DV.app.exam.ids.length, ai: !!DV.app.exam.ai });
            if (!ex || ex.n !== 4 || !ex.ai) report(pg, theme, width, 'эмулятор: экзамен от ИИ не начался');
            if (mobile) await page.click('.lab-switch [data-v="task"]');
            if (!(await page.textContent('.lab-exam .kicker')).includes(await L(' · от ИИ'))) report(pg, theme, width, 'эмулятор: в экзамене нет пометки «от ИИ»');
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
              const fixed = msgs[1].content.includes(DV.k8s.RU('Твой прошлый ответ на этот запрос не подошёл. Пробный запуск на копии кластера:'));
              // ответ подставного ИИ — без кириллицы: на en и uz сценарий ищет русский текст на экране
              return JSON.stringify({ done: false, title: fixed ? 'Check the cluster nodes' : 'Open the file', why: 'First make sure **all nodes** are ready: `kubectl get nodes`.', commands: [fixed ? 'kubectl get nodes' : 'vim /root/a.yaml'], what: '- `get nodes` — nodes and their state', expect: 'Three nodes in the `Ready` state.', caution: '', after: 'Then look at the pods.' });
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
              if (!/Check the cluster nodes/.test(await page.textContent('.lab-step .sh-row')) || !(await page.textContent('.lab-step .sh-row')).includes(await L('выполнен'))) report(pg, theme, width, 'эмулятор: в истории нет шага с пометкой «выполнен»');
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
              await cyr('история шагов');
              await page.locator('.lab-step .st-actions button', { hasText: await L('Очистить историю') }).click();
              await page.locator('.lab-step .st-actions button', { hasText: await L('Да, очистить') }).click();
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
