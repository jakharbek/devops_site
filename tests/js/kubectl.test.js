/* Справочник «Команды kubectl»: страницы собраны из источника, каждая команда и подкоманда разобрана, флаги — настоящие. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { read, exists, ROOT } = require('../helpers.cjs');

const gen = () => import(pathToFileURL(path.join(ROOT, 'tools/kubectl.mjs')).href);
const ids = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
const section = (html, id) => {
  const m = html.match(new RegExp('<section[^>]*\\sid="' + id + '"[^>]*>([\\s\\S]*?)</section>'));
  return m ? m[1] : null;
};

test('kubectl/ собран из tools/kubectl/ и совпадает со справкой kubectl (иначе: node tools/kubectl.mjs)', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'tools/kubectl.mjs'), '--check'], { encoding: 'utf8' });
});

test('статья на каждую команду справки и на kubectl options, первая — шпаргалка', async () => {
  const m = await gen();
  const inHelp = [...m.HELP.groups.flatMap((g) => g.commands), 'options'].sort();
  assert.equal(m.ARTICLES[0].id, 'cheatsheet');
  assert.deepEqual(m.ARTICLES.slice(1).map((a) => a.id).sort(), inHelp);
  for (const a of m.ARTICLES) assert.ok(exists('kubectl/' + a.id + '/index.html'), a.id);
});

test('у каждой подкоманды — свой раздел со ссылкой из оглавления', async () => {
  const m = await gen();
  const index = read('kubectl/index.html');
  for (const a of m.ARTICLES.slice(1)) {
    const html = read('kubectl/' + a.id + '/index.html');
    const have = ids(html);
    for (const s of m.subsOf(a.id)) {
      const anchor = m.subAnchor(s.path);
      assert.ok(have.has(anchor), a.id + ': нет раздела #' + anchor + ' (' + s.path.join(' ') + ')');
      assert.ok(index.includes(a.id + '/index.html#' + anchor), 'оглавление: нет ссылки на ' + a.id + ' ' + s.path.join(' '));
    }
  }
});

test('статьи написаны: обязательные разделы, без заготовок, терминал начинается с команды', async () => {
  const m = await gen();
  for (const a of m.ARTICLES) {
    const src = read('tools/kubectl/articles/' + a.id + '.html');
    assert.ok(!/STUB|TODO/.test(src), a.id + ': заготовка');
    const html = read('kubectl/' + a.id + '/index.html');
    for (const id of a.id === 'cheatsheet' ? ['top25'] : ['about', 'why', 'how', 'examples', 'pitfalls', 'exam', 'related']) {
      assert.ok(section(html, id) !== null, a.id + ': нет раздела #' + id);
    }
    for (const c of src.matchAll(/<pre class="console"[^>]*><code>([\s\S]*?)<\/code><\/pre>/g)) {
      assert.match(c[1], /^\$ /, a.id + ': терминал без команды в начале: ' + c[1].slice(0, 60));
    }
    // образы — с версией, не latest (AGENTS.md: безопасно по умолчанию)
    for (const img of src.matchAll(/--image[= ]([\w./:-]+)/g)) {
      assert.ok(/:[\w.-]+$/.test(img[1]) && !/:latest$/.test(img[1]), a.id + ': образ без версии ' + img[1]);
    }
  }
});

test('флаги в таблицах есть в справке kubectl (у команды, её подкоманд или глобальные)', async () => {
  const m = await gen();
  const global = new Set(m.HELP.commands.options.flags);
  for (const a of m.ARTICLES.slice(1)) {
    const own = new Set([...m.HELP.commands[a.id].flags, ...m.subsOf(a.id).flatMap((s) => s.flags || [])]);
    const src = read('tools/kubectl/articles/' + a.id + '.html');
    const tables = [...src.matchAll(/<table class="data flags">([\s\S]*?)<\/table>/g)].map((t) => t[1]);
    if (own.size) assert.ok(tables.length, a.id + ': у команды есть флаги, а таблицы флагов нет');
    for (const t of tables) {
      for (const row of t.matchAll(/<tr><td>([\s\S]*?)<\/td>/g)) {
        for (const f of row[1].matchAll(/<code>(--?[\w-]+)<\/code>/g)) {
          assert.ok(own.has(f[1]) || global.has(f[1]), a.id + ': флага ' + f[1] + ' нет в справке kubectl ' + m.HELP.kubectl);
        }
      }
    }
  }
});

test('ссылки между статьями ведут на существующие страницы и разделы', async () => {
  const m = await gen();
  const pages = ['index', ...m.ARTICLES.map((a) => a.id)];
  const anchors = Object.fromEntries(pages.map((p) => [p, ids(read('kubectl/' + (p === 'index' ? '' : p + '/') + 'index.html'))]));
  for (const p of pages) {
    const html = read('kubectl/' + (p === 'index' ? '' : p + '/') + 'index.html');
    for (const h of html.matchAll(/href="([^"#:]*?)(?:#([^"]+))?"/g)) {
      const [, rel, hash] = h;
      if (!rel) {
        if (hash) assert.ok(anchors[p].has(hash), p + ': нет якоря #' + hash);
        continue;
      }
      const target = path.posix.normalize(path.posix.join('kubectl/' + (p === 'index' ? '' : p + '/'), rel));
      assert.ok(exists(target), p + ': битая ссылка ' + rel);
      const mm = target.match(/^kubectl\/(?:([\w-]+)\/)?index\.html$/);
      if (hash && mm) assert.ok(anchors[mm[1] || 'index'].has(hash), p + ': нет якоря ' + rel + '#' + hash);
    }
  }
});

test('карточки на главных (ru, en, uz) ведут в справочник и называют верное число команд', async () => {
  const m = await gen();
  const cmds = m.ARTICLES.length - 1;
  const subs = m.ARTICLES.slice(1).reduce((n, a) => n + m.subsOf(a.id).length, 0);
  for (const f of ['index.html', 'en/index.html', 'uz/index.html']) {
    const card = /<a class="card" href="(?:\.\.\/)?kubectl\/index\.html">([\s\S]*?)<\/a>/.exec(read(f));
    assert.ok(card, f + ': нет карточки справочника');
    const nums = [...card[1].matchAll(/\b(\d+)\b/g)].map((x) => Number(x[1]));
    assert.ok(nums.includes(cmds) && nums.includes(subs), f + ': в карточке должно быть ' + cmds + ' команд и ' + subs + ' подкоманд');
  }
});
