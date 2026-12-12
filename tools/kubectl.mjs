#!/usr/bin/env node
/**
 * Раздел «Команды kubectl» (kubectl/): оглавление и статьи — по одной на каждую команду kubectl.
 *
 *   node tools/kubectl.mjs            # записать kubectl/index.html и kubectl/<команда>/index.html
 *   node tools/kubectl.mjs --check    # только сверить (так делает тест tests/js/kubectl.test.js)
 *
 * Источники:
 *   tools/kubectl/help.json          — снимок справки настоящего kubectl (tools/kubectl/snapshot.mjs):
 *                                      состав команд и подкоманд, официальные описания, синтаксис, флаги;
 *   tools/kubectl/inventory.mjs      — русские названия групп, подзаголовки, связи статей, версия проверки;
 *   tools/kubectl/articles/<id>.html — текст статьи: разделы <section id><h2>…</h2>…</section>.
 * Генератор добавляет к статье шапку «Коротко» (что делает, описание из справки, группа, подкоманды,
 * синтаксис, ссылка на kubernetes.io, на чём проверено), «Связанные команды» и переходы между статьями.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKED, GROUPS, CHEATSHEET, COMMANDS, officialUrl } from './kubectl/inventory.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'tools/kubectl');
export const HELP = JSON.parse(fs.readFileSync(path.join(SRC, 'help.json'), 'utf8'));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nb = (s) => esc(s).replace(/ (—|–) /g, '&nbsp;$1 ');
const plural = (n, [one, few, many]) => {
  const a = n % 10;
  const b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};

/** Группа команды по снимку справки («Options» — у kubectl options). */
export function groupOf(id) {
  const g = HELP.groups.find((x) => x.commands.includes(id));
  return g ? g.title : 'Options';
}

/** Все подкоманды команды: [{path: ['secret', 'generic'], short}] — в порядке справки. */
export function subsOf(id) {
  const out = [];
  const walk = (node, pre) => {
    for (const [name, sub] of Object.entries(node.subs || {})) {
      out.push({ path: [...pre, name], short: sub.short, usage: sub.usage, flags: sub.flags, hasSubs: !!sub.subs });
      walk(sub, [...pre, name]);
    }
  };
  walk(HELP.commands[id], []);
  return out;
}
export const subAnchor = (p) => 'sub-' + p.join('-');

/** Статьи по порядку: шпаргалка, затем команды. */
export const ARTICLES = [CHEATSHEET, ...COMMANDS];
const numOf = (id) => ARTICLES.findIndex((a) => a.id === id) + 1;
const titleOf = (a) => (a.id === CHEATSHEET.id ? a.short : 'kubectl ' + a.id);

function head({ title, desc, root, docMeta, data }) {
  return `<!doctype html>
<!-- Страницу собирает tools/kubectl.mjs из tools/kubectl/ — не правьте её руками. -->
<html lang="ru" data-kubectl="${esc(data)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${esc(title)} — DevOps по косточкам</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="icon" href="${root}assets/img/favicon.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600&family=STIX+Two+Text:ital,wght@0,400;0,500;1,400&family=JetBrains+Mono:wght@400&display=swap">
  <link rel="stylesheet" href="${root}assets/css/site.css">
  <script src="${root}assets/js/boot.js" data-root="${root}" data-page="doc"></script>
  <script type="application/json" id="dv-doc">${JSON.stringify(docMeta).replace(/</g, '\\u003c')}</script>
</head>
<body>
<main class="lesson kref">
`;
}
const foot = '\n</main>\n</body>\n</html>\n';

const checkedLine = () =>
  'kubectl ' + CHECKED.client + ' и настоящий кластер Kubernetes ' + CHECKED.server + ' (' + CHECKED.cluster + '), ' + CHECKED.date.split('-').reverse().join('.');

/* ------------------------------------ статья ------------------------------------- */
function article(a, i) {
  const file = path.join(SRC, 'articles', a.id + '.html');
  if (!fs.existsSync(file)) throw new Error('нет текста статьи: tools/kubectl/articles/' + a.id + '.html');
  const body = fs.readFileSync(file, 'utf8').trim();
  const isCmd = a.id !== CHEATSHEET.id;
  const prev = ARTICLES[i - 1];
  const next = ARTICLES[i + 1];
  const link = (x) => x && { href: 'kubectl/' + x.id + '/index.html', n: String(numOf(x.id)), title: titleOf(x) };
  const group = isCmd ? GROUPS[groupOf(a.id)] : null;
  const docMeta = {
    up: { href: 'kubectl/index.html', text: 'Команды kubectl' },
    kicker: 'Статья ' + (i + 1) + ' из ' + ARTICLES.length + (group ? ' · ' + group.title : ''),
    title: isCmd ? 'kubectl ' + a.id : a.title,
    subtitle: a.subtitle,
    nav: { prev: link(prev), next: link(next), label: 'Соседние статьи' },
  };

  let about = '';
  if (isCmd) {
    const h = HELP.commands[a.id];
    const subs = subsOf(a.id);
    const g = groupOf(a.id);
    const rows = [
      ['Что делает', esc(a.title)],
      ['В справке kubectl', '<span lang="en">' + esc(h.short) + '</span>'],
      ['Группа', '<a href="../index.html#g-' + GROUPS[g].id + '">' + esc(GROUPS[g].title) + '</a> <span class="kref-en" lang="en">' + esc(g) + '</span>'],
    ];
    if (subs.length)
      rows.push([
        'Подкоманды',
        '<span class="kref-subs">' + subs.map((s) => '<a href="#' + subAnchor(s.path) + '"><code>' + esc(s.path.join(' ')) + '</code></a>').join(' ') + '</span>',
      ]);
    rows.push(['Официальная справка', '<a href="' + officialUrl(a.id) + '">kubernetes.io › kubectl ' + esc(a.id) + '</a>']);
    rows.push(['Проверено', esc(checkedLine())]);
    about = `  <section class="unnumbered" id="about">
    <h2>Коротко</h2>
    <div class="table-wrap"><table class="data kref-facts">
      <tbody>
${rows.map(([k, v]) => '        <tr><td>' + k + '</td><td>' + v + '</td></tr>').join('\n')}
      </tbody>
    </table></div>
    <pre data-title="Синтаксис"><code class="language-plaintext">${esc(h.usage.join('\n'))}</code></pre>
  </section>

`;
  }

  const rel = (a.related || [])
    .map((id) => COMMANDS.find((c) => c.id === id))
    .map((c) => '      <li><a href="../' + c.id + '/index.html"><code>kubectl ' + esc(c.id) + '</code></a> — ' + esc(c.title.charAt(0).toLowerCase() + c.title.slice(1)) + '</li>')
    .join('\n');
  const related = rel
    ? `

  <section class="unnumbered" id="related">
    <h2>Связанные команды</h2>
    <ul class="kref-rel">
${rel}
    </ul>
    <p class="kref-back"><a href="../index.html">Все команды kubectl</a> · <a href="../cheatsheet/index.html">Шпаргалка</a></p>
  </section>`
    : '';

  const desc = isCmd ? 'kubectl ' + a.id + ': ' + a.subtitle + '. Синтаксис, флаги, примеры с настоящим выводом, частые ошибки.' : a.summary;
  return head({ title: docMeta.title + ' · Команды kubectl', desc, root: '../../', docMeta, data: a.id }) + about + body + related + foot;
}

/* ------------------------------------ оглавление ---------------------------------- */
function index() {
  const nSubs = COMMANDS.reduce((s, c) => s + subsOf(c.id).length, 0);
  const docMeta = {
    kicker: 'Справочник · kubectl ' + CHECKED.client,
    title: 'Команды kubectl',
    subtitle: 'Все команды и подкоманды kubectl — по статье на каждую: зачем, синтаксис, флаги, примеры с настоящим выводом, подводные камни',
  };
  const groups = [...HELP.groups.map((g) => g.title), 'Options'];
  const sections = groups
    .map((g) => {
      const G = GROUPS[g];
      const ids = g === 'Options' ? ['options'] : HELP.groups.find((x) => x.title === g).commands;
      const rows = ids
        .map((id) => {
          const c = COMMANDS.find((x) => x.id === id);
          const subs = subsOf(id);
          const subHtml = subs.length
            ? '<span class="kref-subs">' + subs.map((s) => '<a href="' + id + '/index.html#' + subAnchor(s.path) + '" title="' + esc(s.short) + '"><code>' + esc(s.path.join(' ')) + '</code></a>').join(' ') + '</span>'
            : '<span class="kref-none">—</span>';
          return '          <tr><td><span class="kref-n">' + numOf(id) + '</span><a href="' + id + '/index.html"><code>' + esc(id) + '</code></a></td><td>' + nb(c.title) + '</td><td>' + subHtml + '</td></tr>';
        })
        .join('\n');
      return `  <section id="g-${G.id}">
    <h2>${esc(G.title)}</h2>
    <p>${esc(G.about)} <span class="kref-en" lang="en">${esc(g === 'Options' ? 'kubectl options' : g)}</span></p>
    <div class="table-wrap"><table class="data kref-list">
      <thead><tr><th>Команда</th><th>Что делает</th><th>Подкоманды</th></tr></thead>
      <tbody>
${rows}
      </tbody>
    </table></div>${
      g === 'Other Commands'
        ? `
    <p class="kref-note">Группы <code>kubectl alpha</code> в справке нет: в kubectl ${esc(HELP.kubectl)} она пуста («${esc(HELP.alpha)}»). Новые возможности появляются как флаги существующих команд или как отдельные команды в статусе beta — например, <a href="kuberc/index.html"><code>kuberc</code></a>.</p>`
        : ''
    }
  </section>`;
    })
    .join('\n\n');

  const body = `  <section class="unnumbered" id="about">
    <h2>О разделе</h2>
    <p class="lead">kubectl — клиент командной строки Kubernetes: каждая его команда — это один или несколько запросов к API-серверу кластера. Здесь собраны все команды kubectl ${esc(HELP.kubectl)} — ${COMMANDS.length} ${plural(COMMANDS.length, ['команда', 'команды', 'команд'])} и ${nSubs} ${plural(nSubs, ['подкоманда', 'подкоманды', 'подкоманд'])}, — и о каждой команде написана статья.</p>
    <div class="cert-stats">
      <div><b>${ARTICLES.length}</b><span>${plural(ARTICLES.length, ['статья', 'статьи', 'статей'])}: шпаргалка и по одной на команду</span></div>
      <div><b>${COMMANDS.length}</b><span>${plural(COMMANDS.length, ['команда', 'команды', 'команд'])} в ${groups.length} группах, как в <code>kubectl --help</code></span></div>
      <div><b>${nSubs}</b><span>${plural(nSubs, ['подкоманда', 'подкоманды', 'подкоманд'])} — разобраны внутри статей</span></div>
      <div><b>${HELP.commands.options.flags.length}</b><span>глобальных ${plural(HELP.commands.options.flags.length, ['флаг', 'флага', 'флагов'])} — в статье <a href="options/index.html">kubectl options</a></span></div>
    </div>
    <p>Как устроена статья: «Коротко» (что делает команда, её описание в справке kubectl, синтаксис и ссылка на официальную справку kubernetes.io), затем как команда работает, главные флаги, примеры, частые ошибки и советы для экзаменов CKA и CKS. Состав команд, синтаксис и флаги сверены со справкой настоящего kubectl; каждая команда в примерах запускалась, и вывод в терминалах — настоящий: ${esc(checkedLine())}. У вас будут другие имена узлов, IP-адреса, суффиксы подов и возраст объектов.</p>
    <p>Потренироваться можно без своего кластера — в <a href="../lab/index.html">эмуляторе Kubernetes</a>: там те же команды kubectl и задачи по главам <a href="../cka/index.html">CKA</a> и <a href="../cks/index.html">CKS</a>.</p>
  </section>

  <section id="start">
    <h2>Начните со шпаргалки</h2>
    <div class="cards">
      <a class="card" href="cheatsheet/index.html"><span class="kicker">Статья 1</span><b>${esc(CHEATSHEET.title)}</b><p>${esc(CHEATSHEET.summary)}</p><span class="go">Открыть шпаргалку →</span></a>
    </div>
  </section>

${sections}`;
  return head({ title: 'Команды kubectl: справочник', desc: 'Все команды и подкоманды kubectl ' + HELP.kubectl + ' — по статье на каждую: синтаксис, флаги, примеры с настоящим выводом, частые ошибки. Шпаргалка для CKA.', root: '../', docMeta, data: 'index' }) + body + foot;
}

/* ------------------------------------ сборка ------------------------------------- */
export function pages() {
  const out = { 'kubectl/index.html': index() };
  ARTICLES.forEach((a, i) => (out['kubectl/' + a.id + '/index.html'] = article(a, i)));
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  // каждая команда справки — в инвентаризации, и наоборот
  const inHelp = [...HELP.groups.flatMap((g) => g.commands), 'options'].sort();
  const inInv = COMMANDS.map((c) => c.id).sort();
  if (JSON.stringify(inHelp) !== JSON.stringify(inInv)) {
    console.error('✗ инвентаризация не совпадает со справкой kubectl:\n  справка: ' + inHelp.join(' ') + '\n  статьи:  ' + inInv.join(' '));
    process.exit(1);
  }
  let stale = 0;
  for (const [rel, html] of Object.entries(pages())) {
    const file = path.join(ROOT, rel);
    const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (old === html) continue;
    stale += 1;
    if (check) console.error('✗ устарела: ' + rel);
    else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, html);
    }
  }
  if (check && stale) process.exit(1);
  console.log(check ? '✓ раздел kubectl актуален' : '✓ раздел kubectl: ' + (ARTICLES.length + 1) + ' страниц, обновлено ' + stale);
}
