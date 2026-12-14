#!/usr/bin/env node
/**
 * Страницы-оглавления книг подготовки к сертификации (CKA, CKS).
 *
 *   node tools/cert.mjs            # записать cka/index.html и cks/index.html
 *   node tools/cert.mjs --check    # только сверить (так делает тест tests/js/cert.test.js)
 *
 * Источник — tools/cert/<id>.mjs: части → главы → параграфы с пунктами и числом материалов.
 * Генератор нумерует главы и параграфы, считает «Книгу в цифрах», время, долю доменов,
 * план по неделям и собирает полное содержание в конце страницы.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BOOKS = ['cka', 'cks'];

/* Задачи эмулятора (lab/engine/tasks.js): у главы — ссылки на её задачи в эмуляторе. */
const require = createRequire(import.meta.url);
for (const f of ['i18n', 'util', 'yaml', 'jq', 'schema', 'sh', 'cluster', 'runtime', 'gateway', 'printers', 'kustomize', 'helm', 'kubectl', 'vim', 'busyvi', 'term', 'tasks', 'gen', 'drills', 'vimdrills']) require(path.join(ROOT, 'lab/engine', f + '.js'));
export const LAB_TASKS = globalThis.DV.k8s.tasks.list;
let currentBook = null;

/* ------------------------------------ материалы ------------------------------------ */
/** Коды материалов параграфа: подпись, форма для числа, минут на единицу. */
export const KINDS = {
  e: { label: 'Примеры', one: ['пример', 'примера', 'примеров'], min: 4, about: 'разобранные примеры: команда или манифест, вывод и что в нём важно' },
  r: { label: 'Рецепты', one: ['рецепт', 'рецепта', 'рецептов'], min: 4, about: 'готовые решения «задача → команды → проверка», которые можно повторить на экзамене' },
  t: { label: 'Советы', one: ['совет', 'совета', 'советов'], min: 1, about: 'приёмы, экономящие время на экзамене' },
  p: { label: 'Ловушки', one: ['ловушка', 'ловушки', 'ловушек'], min: 1, about: 'частые ошибки: как их заметить и как исправить' },
  l: { label: 'Лабораторные', one: ['лабораторная', 'лабораторные', 'лабораторных'], min: 20, about: 'работа руками в своём кластере, с ожидаемым результатом и проверкой' },
  k: { label: 'Задачи', one: ['задача', 'задачи', 'задач'], min: 7, about: 'задачи в формате экзамена: условие, вес, время, решение и критерий проверки' },
  q: { label: 'Вопросы', one: ['вопрос', 'вопроса', 'вопросов'], min: 1, about: 'контрольные вопросы на понимание; ответы — в приложении' },
};
const ORDER = ['e', 'r', 't', 'p', 'l', 'k', 'q'];
const THEORY_MIN = 15; // чтение текста параграфа
const CHAPTER_LAB_MIN = 45; // сквозная лабораторная главы
const REVIEW_MIN = 15; // разбор контрольной работы
const MOCK_MIN = 120; // пробный экзамен и его разбор
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const LETTERS = 'АБВГДЕЖИКЛМН';
const MOCK_WORDS = ['пробный экзамен', 'пробных экзамена', 'пробных экзаменов'];

export const plural = (n, [one, few, many]) => {
  const a = n % 10;
  const b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? few : many;
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nb = (s) => esc(s).replace(/ (\d)/g, '&nbsp;$1');
const hours = (min) => {
  const h = min / 60;
  return h < 1 ? Math.round(min) + '&nbsp;мин' : '≈&nbsp;' + (h < 10 ? (Math.round(h * 2) / 2).toString().replace('.', ',') : Math.round(h)) + '&nbsp;ч';
};

/** Разбор строки материалов 'e3 r2 q5' → {e: 3, r: 2, q: 5}. */
export function parseMat(spec) {
  const out = {};
  for (const tok of spec.trim().split(/\s+/).filter(Boolean)) {
    const m = /^([a-z])(\d+)$/.exec(tok);
    if (!m || !KINDS[m[1]]) throw new Error('непонятный код материалов: ' + tok + ' в «' + spec + '»');
    if (out[m[1]]) throw new Error('код повторяется: ' + tok);
    out[m[1]] = Number(m[2]);
  }
  return out;
}

/* ------------------------------------ модель --------------------------------------- */
/** Нумерует книгу и считает всё, что показывает страница. */
export function build(book) {
  const domains = new Map(book.domains.map((d) => [d.id, d]));
  const tot = { parts: book.parts.length, chapters: 0, paras: 0, points: 0, chLabs: 0, tests: 0, testTasks: 0, mocks: 0, mockTasks: 0, partMocks: 0, partMockTasks: 0, min: 0, appendices: book.appendices.length };
  for (const k of ORDER) tot[k] = 0;
  let chN = 0;
  const parts = book.parts.map((part, pi) => {
    const pt = { min: 0, paras: 0 };
    for (const k of ORDER) pt[k] = 0;
    const chapters = part.chapters.map((ch) => {
      chN += 1;
      if (ch.domain && !domains.has(ch.domain)) throw new Error('глава «' + ch.title + '»: нет домена ' + ch.domain);
      const ct = { min: 0, q: 0 };
      const paras = ch.paras.map(([title, spec, points], i) => {
        const mat = parseMat(spec);
        const isMock = /^Пробный экзамен/.test(title);
        let min = isMock ? MOCK_MIN + 60 : THEORY_MIN;
        for (const k of ORDER) {
          const n = mat[k] || 0;
          if (!isMock || k !== 'k') min += n * KINDS[k].min;
          tot[k] += n;
          pt[k] += n;
        }
        if (isMock) {
          tot.mocks += 1;
          tot.mockTasks += mat.k;
        }
        ct.q += mat.q || 0;
        ct.min += min;
        tot.points += points.length;
        return { n: chN + '.' + (i + 1), id: 'p-' + chN + '-' + (i + 1), title, mat, points, min, isMock };
      });
      const [tasks, tmin] = ch.test || [0, 0];
      const hasMockParas = paras.some((p) => p.isMock);
      const withLab = !hasMockParas && ch.lab !== false;
      if (withLab) {
        ct.min += CHAPTER_LAB_MIN;
        tot.chLabs += 1;
      }
      if (tasks) {
        ct.min += tmin + REVIEW_MIN;
        tot.tests += 1;
        tot.testTasks += tasks;
      }
      tot.chapters += 1;
      tot.paras += paras.length;
      pt.min += ct.min;
      pt.paras += paras.length;
      return { n: chN, id: 'ch-' + chN, title: ch.title, goal: ch.goal, domain: ch.domain ? domains.get(ch.domain) : null, cover: ch.cover || [], test: [tasks, tmin], lab: withLab, paras, min: ct.min, q: ct.q };
    });
    if (part.mock) {
      pt.min += part.mock[1] + 20;
      tot.partMocks += 1;
      tot.partMockTasks += part.mock[0];
    }
    tot.min += pt.min;
    return { n: ROMAN[pi], id: 'part-' + (pi + 1), title: part.title, summary: part.summary, mock: part.mock, chapters, stats: pt };
  });
  const chapters = parts.flatMap((p) => p.chapters);

  // покрытие компетенций CNCF: компетенция → главы
  const coverage = book.domains.map((d) => ({
    domain: d,
    chapters: chapters.filter((c) => c.domain === d),
    competencies: d.competencies.map((text, i) => ({ text, chapters: chapters.filter((c) => c.domain === d && c.cover.includes(i)) })),
  }));
  const domainMin = coverage.reduce((s, c) => s + c.chapters.reduce((a, ch) => a + ch.min, 0), 0);
  for (const c of coverage) c.share = c.chapters.reduce((a, ch) => a + ch.min, 0) / domainMin;

  // план по неделям: главы подряд, примерно поровну часов
  const target = tot.min / book.weeks;
  const weeks = [];
  let cur = { chapters: [], min: 0 };
  let acc = 0;
  for (const ch of chapters) {
    const part = parts.find((p) => p.chapters.includes(ch));
    const isLastInPart = part.chapters[part.chapters.length - 1] === ch;
    const add = ch.min + (isLastInPart && part.mock ? part.mock[1] + 20 : 0);
    if (cur.chapters.length && acc + add / 2 > target * (weeks.length + 1) && weeks.length < book.weeks - 1) {
      weeks.push(cur);
      cur = { chapters: [], min: 0 };
    }
    cur.chapters.push(ch);
    cur.min += add;
    acc += add;
  }
  weeks.push(cur);

  const appendices = book.appendices.map(([title, about], i) => ({ n: LETTERS[i], id: 'app-' + (i + 1), title, about }));
  return { book, parts, chapters, tot, coverage, weeks, appendices };
}

/* ------------------------------------ разметка ------------------------------------- */
const matLine = (mat) =>
  ORDER.filter((k) => mat[k])
    .map((k) => '<span class="m-' + k + '" title="' + KINDS[k].label + '">' + KINDS[k].label + '&nbsp;<b>' + mat[k] + '</b></span>')
    .join('');

const domainLabel = (d) => (d ? esc(d.title) + ' (' + d.weight + '&nbsp;%)' : 'вне доменов: подготовка');

function chapterHtml(ch) {
  const out = [];
  out.push('      <article class="cert-ch" id="' + ch.id + '">');
  out.push('        <header class="cert-ch-h">');
  out.push('          <span class="cert-ch-n">Глава ' + ch.n + '</span>');
  out.push('          <h3>' + esc(ch.title) + '</h3>');
  out.push('          <p class="cert-ch-meta"><span>' + domainLabel(ch.domain) + '</span><span>' + ch.paras.length + '&nbsp;' + plural(ch.paras.length, ['параграф', 'параграфа', 'параграфов']) + '</span><span>' + hours(ch.min) + '</span></p>');
  out.push('          <p class="cert-ch-goal">' + nb(ch.goal) + '</p>');
  out.push('        </header>');
  out.push('        <ol class="cert-paras">');
  for (const p of ch.paras) {
    out.push('          <li class="cert-p" id="' + p.id + '">');
    out.push('            <div class="cert-p-h"><span class="n">' + p.n + '</span><b>' + esc(p.title) + '</b><span class="t">' + hours(p.min) + '</span></div>');
    out.push('            <ul class="cert-pts">' + p.points.map((s) => '<li>' + nb(s) + '</li>').join('') + '</ul>');
    out.push('            <p class="cert-mat">' + matLine(p.mat) + '</p>');
    out.push('          </li>');
  }
  out.push('        </ol>');
  const after = [];
  after.push('<li>Итоги главы и шпаргалка на одну страницу</li>');
  if (ch.lab) after.push('<li>Сквозная лабораторная работа главы, ≈&nbsp;' + CHAPTER_LAB_MIN + '&nbsp;мин</li>');
  if (ch.test[0]) after.push('<li>Контрольная работа: ' + ch.test[0] + '&nbsp;' + plural(ch.test[0], KINDS.k.one) + ' за ' + ch.test[1] + '&nbsp;мин, затем разбор</li>');
  after.push('<li>Контрольных вопросов в главе: ' + ch.q + '; ответы — в приложении</li>');
  const lab = LAB_TASKS.filter((t) => t.track === currentBook && t.chapter === ch.n);
  if (lab.length) after.push('<li>В эмуляторе: ' + lab.map((t) => '<a href="../lab/index.html#' + t.id + '">' + esc(t.title) + '</a>').join(', ') + '</li>');
  out.push('        <div class="cert-after"><span class="cert-after-h">После главы</span><ul>' + after.join('') + '</ul></div>');
  out.push('      </article>');
  return out.join('\n');
}

function partHtml(part) {
  const out = [];
  out.push('    <section class="unnumbered cert-part" id="' + part.id + '">');
  out.push('      <h2>Часть ' + part.n + '. ' + esc(part.title) + '</h2>');
  out.push('      <p class="cert-part-sum">' + nb(part.summary) + '</p>');
  out.push('      <p class="cert-ch-meta"><span>' + part.chapters.length + '&nbsp;' + plural(part.chapters.length, ['глава', 'главы', 'глав']) + '</span><span>' + part.stats.paras + '&nbsp;' + plural(part.stats.paras, ['параграф', 'параграфа', 'параграфов']) + '</span><span>' + hours(part.stats.min) + '</span></p>');
  for (const ch of part.chapters) out.push(chapterHtml(ch));
  const after = ['<li>Привал: итоги части и карта понятий</li>', '<li>Интервальное повторение: вопросы части через 1, 3 и 7 дней</li>'];
  if (part.mock) after.push('<li>Промежуточный экзамен части: ' + part.mock[0] + '&nbsp;' + plural(part.mock[0], KINDS.k.one) + ' за ' + part.mock[1] + '&nbsp;мин в формате экзамена</li>');
  out.push('      <div class="cert-after part"><span class="cert-after-h">После части ' + part.n + '</span><ul>' + after.join('') + '</ul></div>');
  out.push('    </section>');
  return out.join('\n');
}

function statsHtml(m) {
  const t = m.tot;
  const allTasks = t.k + t.testTasks + t.partMockTasks;
  const labs = t.l + t.chLabs;
  const cells = [
    [t.parts, ['часть', 'части', 'частей']],
    [t.chapters, ['глава', 'главы', 'глав']],
    [t.paras, ['параграф', 'параграфа', 'параграфов']],
    [t.points, ['пункт', 'пункта', 'пунктов']],
    [t.e, KINDS.e.one],
    [t.r, KINDS.r.one],
    [t.t, KINDS.t.one],
    [t.p, KINDS.p.one],
    [labs, ['лабораторная', 'лабораторные', 'лабораторных']],
    [allTasks, ['задача в формате экзамена', 'задачи в формате экзамена', 'задач в формате экзамена']],
    [t.q, ['контрольный вопрос', 'контрольных вопроса', 'контрольных вопросов']],
    [t.mocks, MOCK_WORDS],
    [t.tests, ['контрольная работа', 'контрольные работы', 'контрольных работ']],
    [t.partMocks, ['промежуточный экзамен', 'промежуточных экзамена', 'промежуточных экзаменов']],
    [t.appendices, ['приложение', 'приложения', 'приложений']],
    [Math.round(t.min / 60), ['час занятий', 'часа занятий', 'часов занятий']],
  ];
  const out = [];
  out.push('      <div class="cert-stats">' + cells.map(([n, f]) => '<div><b>' + n + '</b><span>' + plural(n, f) + '</span></div>').join('') + '</div>');
  out.push('      <p>Задачи в формате экзамена: ' + t.k + ' после параграфов (из них ' + t.mockTasks + ' — в пробных экзаменах), ' + t.testTasks + ' в контрольных работах глав и ' + t.partMockTasks + ' в промежуточных экзаменах частей. Лабораторные: ' + t.l + ' после параграфов и ' + t.chLabs + ' сквозных — по одной на главу, кроме вводных глав и пробных экзаменов.</p>');
  out.push('      <h3>По частям</h3>');
  out.push('      <div class="table-wrap"><table class="data cert-table">');
  out.push('        <thead><tr><th>Часть</th><th class="num">Глав</th><th class="num">Параграфов</th>' + ORDER.map((k) => '<th class="num">' + KINDS[k].label + '</th>').join('') + '<th class="num">Время</th></tr></thead>');
  out.push('        <tbody>');
  for (const p of m.parts) out.push('          <tr><td><a href="#' + p.id + '">' + p.n + '. ' + esc(p.title) + '</a></td><td class="num">' + p.chapters.length + '</td><td class="num">' + p.stats.paras + '</td>' + ORDER.map((k) => '<td class="num">' + p.stats[k] + '</td>').join('') + '<td class="num">' + hours(p.stats.min) + '</td></tr>');
  out.push('          <tr class="hl"><td>Всего</td><td class="num">' + t.chapters + '</td><td class="num">' + t.paras + '</td>' + ORDER.map((k) => '<td class="num">' + t[k] + '</td>').join('') + '<td class="num">' + hours(t.min) + '</td></tr>');
  out.push('        </tbody>');
  out.push('      </table></div>');
  return out.join('\n');
}

function legendHtml(m) {
  const out = [];
  out.push('      <p>Каждый параграф устроен одинаково: короткая теория «по косточкам» — зачем это нужно, как устроено, руками, проверка, — а после неё материалы для закрепления. Число каждого вида указано в строке под параграфом.</p>');
  out.push('      <div class="table-wrap"><table class="data cert-legend">');
  out.push('        <thead><tr><th>После параграфа</th><th>Что это</th><th class="num">Всего</th></tr></thead><tbody>');
  for (const k of ORDER) out.push('          <tr><td><span class="cert-mat"><span class="m-' + k + '">' + KINDS[k].label + '</span></span></td><td>' + esc(KINDS[k].about) + '</td><td class="num">' + m.tot[k] + '</td></tr>');
  out.push('        </tbody></table></div>');
  out.push('      <p><strong>После главы:</strong> итоги и шпаргалка на одну страницу, сквозная лабораторная работа, контрольная работа на время с разбором, ответы на вопросы. <strong>После части:</strong> привал с картой понятий, интервальное повторение и промежуточный экзамен по домену. <strong>В конце книги:</strong> тренировки на скорость, ' + m.tot.mocks + ' ' + plural(m.tot.mocks, MOCK_WORDS) + ', две сессии симулятора killer.sh и приложения.</p>');
  out.push('      <div class="env note"><p>Время — оценка для того, кто читает текст, повторяет примеры и выполняет лабораторные руками: ' + THEORY_MIN + '&nbsp;мин на теорию параграфа, ' + KINDS.l.min + '&nbsp;мин на лабораторную, ' + KINDS.k.min + '&nbsp;мин на задачу, ' + MOCK_MIN + '&nbsp;мин на пробный экзамен и час на его разбор.</p></div>');
  return out.join('\n');
}

function coverageHtml(m) {
  const out = [];
  out.push('      <p>Каждая компетенция официальной программы разобрана хотя бы в одной главе. Доля книги — сколько времени занимают главы домена; её сравнивают с весом домена на экзамене. Расхождение в несколько процентов ожидаемо: основы (поды, контроллеры, сетевые политики) занимают больше места, чем весят, потому что на них опираются остальные домены.</p>');
  out.push('      <div class="table-wrap"><table class="data">');
  out.push('        <thead><tr><th>Домен</th><th class="num">Вес на экзамене</th><th class="num">Глав</th><th class="num">Доля книги</th></tr></thead><tbody>');
  for (const c of m.coverage) out.push('          <tr><td>' + esc(c.domain.title) + ' <span class="muted" lang="en">' + esc(c.domain.en) + '</span></td><td class="num">' + c.domain.weight + '&nbsp;%</td><td class="num">' + c.chapters.length + '</td><td class="num">' + Math.round(c.share * 100) + '&nbsp;%</td></tr>');
  out.push('        </tbody></table></div>');
  for (const c of m.coverage) {
    out.push('      <div class="cert-dom">');
    out.push('        <h3>' + esc(c.domain.title) + ' — ' + c.domain.weight + '&nbsp;%</h3>');
    out.push('        <ol>' + c.competencies.map((k) => '<li>' + nb(k.text) + ' <span class="cert-refs">→ ' + k.chapters.map((ch) => '<a href="#' + ch.id + '">гл.&nbsp;' + ch.n + '</a>').join(', ') + '</span></li>').join('') + '</ol>');
    out.push('      </div>');
  }
  return out.join('\n');
}

function scheduleHtml(m) {
  const out = [];
  out.push('      <p>Главы идут подряд, примерно поровну часов в неделю. Если времени меньше — растяните план, но не меняйте порядок: каждая глава опирается на предыдущие.</p>');
  out.push('      <div class="table-wrap"><table class="data">');
  out.push('        <thead><tr><th>Неделя</th><th>Главы</th><th class="num">Время</th></tr></thead><tbody>');
  m.weeks.forEach((w, i) => out.push('          <tr><td>' + (i + 1) + '</td><td>' + w.chapters.map((ch) => '<a href="#' + ch.id + '">' + ch.n + '.&nbsp;' + esc(ch.title) + '</a>').join('<br>') + '</td><td class="num">' + hours(w.min) + '</td></tr>'));
  out.push('        </tbody></table></div>');
  out.push('      <p>Симулятор killer.sh: первую сессию — после пробного экзамена 2, вторую — за 3–4 дня до экзамена.</p>');
  return out.join('\n');
}

function appendixHtml(m) {
  return '      <ol class="cert-app">' + m.appendices.map((a) => '<li id="' + a.id + '"><span class="n">' + a.n + '</span><div><b>' + esc(a.title) + '</b><p>' + nb(a.about) + '</p></div></li>').join('') + '</ol>';
}

function contentsHtml(m) {
  const row = (cls, href, n, title, right) => '<li class="' + cls + '"><a href="#' + href + '"><span class="n">' + n + '</span><span class="tt">' + esc(title) + '</span><span class="dots" aria-hidden="true"></span><span class="pg">' + right + '</span></a></li>';
  const out = ['      <ol class="cert-toc">'];
  const front = [
    ['about', 'Об экзамене'],
    ['numbers', 'Книга в цифрах'],
    ['legend', 'Как устроена книга'],
    ['domains', 'Программа CNCF и главы книги'],
  ];
  for (const [id, t] of front) out.push('        ' + row('fm', id, '', t, ''));
  for (const p of m.parts) {
    out.push('        ' + row('pt', p.id, 'Часть ' + p.n, p.title, hours(p.stats.min)));
    for (const ch of p.chapters) {
      out.push('        ' + row('ch', ch.id, 'Глава ' + ch.n, ch.title, hours(ch.min)));
      for (const pa of ch.paras) out.push('        ' + row('pa', pa.id, pa.n, pa.title, hours(pa.min)));
    }
  }
  out.push('        ' + row('pt', 'appendix', '', 'Приложения', ''));
  for (const a of m.appendices) out.push('        ' + row('pa', a.id, a.n, a.title, ''));
  out.push('        ' + row('fm', 'schedule', '', 'План по неделям', ''));
  out.push('      </ol>');
  return out.join('\n');
}

export function render(book) {
  currentBook = book.id;
  const m = build(book);
  const facts = book.facts.map(([k, v]) => '          <tr><td>' + esc(k) + '</td><td>' + nb(v) + '</td></tr>').join('\n');
  const sources = book.sources.map(([t, u]) => '<a href="' + esc(u) + '">' + esc(t) + '</a>').join(', ');
  const other = BOOKS.filter((b) => b !== book.id);
  const docMeta = JSON.stringify({ kicker: 'Подготовка к сертификации · ' + book.code + ' · ' + book.name, title: book.title, subtitle: book.subtitle });
  const desc = 'Подробный план подготовки к экзамену ' + book.code + ' (' + book.name + '): ' + m.tot.chapters + ' глав, ' + m.tot.paras + ' параграфов, ' + m.tot.mocks + ' ' + plural(m.tot.mocks, MOCK_WORDS) + '.';
  return `<!doctype html>
<!-- Страницу собирает tools/cert.mjs из tools/cert/${book.id}.mjs — не правьте её руками. -->
<html lang="ru" data-cert="${book.id}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(book.title)}: план подготовки — DevOps по косточкам</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="icon" href="../assets/img/favicon.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600&family=STIX+Two+Text:ital,wght@0,400;0,500;1,400&family=JetBrains+Mono:wght@400&display=swap">
  <link rel="stylesheet" href="../assets/css/site.css">
  <script src="../assets/js/boot.js" data-root="../" data-page="doc"></script>
  <script type="application/json" id="dv-doc">${docMeta.replace(/</g, '\\u003c')}</script>
</head>
<body>
<main class="lesson cert">

    <section class="unnumbered" id="about">
      <h2>Об экзамене</h2>
      <p class="lead">${esc(book.code)} (${esc(book.name)}) — практический экзамен CNCF и Linux Foundation: никаких вариантов ответа, только задачи в настоящем кластере. Эта книга ведёт к нему по косточкам — от устройства до пробных экзаменов. Сейчас здесь только содержание: главы будут написаны по нему.</p>
      <div class="table-wrap"><table class="data cert-facts">
        <tbody>
${facts}
        </tbody>
      </table></div>
      <p class="muted">Сверено с официальными страницами ${esc(book.checked)}: ${sources}. Программа меняется вместе с версиями Kubernetes — перед экзаменом проверьте её ещё раз.</p>
      <p>Вторая книга серии: ${other.map((o) => '<a href="../' + o + '/index.html">' + o.toUpperCase() + ' по косточкам</a>').join(', ')}.</p>
    </section>

    <section class="unnumbered" id="numbers">
      <h2>Книга в цифрах</h2>
${statsHtml(m)}
    </section>

    <section class="unnumbered" id="legend">
      <h2>Как устроена книга</h2>
${legendHtml(m)}
    </section>

    <section class="unnumbered" id="domains">
      <h2>Программа CNCF и главы книги</h2>
${coverageHtml(m)}
    </section>

${m.parts.map(partHtml).join('\n\n')}

    <section class="unnumbered" id="appendix">
      <h2>Приложения</h2>
${appendixHtml(m)}
    </section>

    <section class="unnumbered" id="schedule">
      <h2>План по неделям</h2>
${scheduleHtml(m)}
    </section>

    <section class="unnumbered" id="contents">
      <h2>Полное содержание</h2>
${contentsHtml(m)}
    </section>

</main>
</body>
</html>
`;
}

export async function load(id) {
  const mod = await import(pathToFileURL(path.join(ROOT, 'tools/cert', id + '.mjs')).href);
  return mod.default;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const id of BOOKS) {
    const book = await load(id);
    const html = render(book);
    const file = path.join(ROOT, id, 'index.html');
    const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (old === html) {
      console.log('· ' + id + '/index.html актуален');
      continue;
    }
    if (check) {
      stale += 1;
      console.error('✗ ' + id + '/index.html устарел: node tools/cert.mjs');
      continue;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, html);
    const t = build(book).tot;
    console.log('✓ ' + id + '/index.html: ' + t.chapters + ' глав, ' + t.paras + ' параграфов, ≈ ' + Math.round(t.min / 60) + ' ч');
  }
  if (stale) process.exit(1);
}
