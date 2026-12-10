/* Книги подготовки к сертификации (CKA, CKS): страницы собраны из источника, программа CNCF покрыта целиком. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { read, ROOT } = require('../helpers.cjs');

const gen = () => import(pathToFileURL(path.join(ROOT, 'tools/cert.mjs')).href);

test('cka/ и cks/ собраны из tools/cert/*.mjs (иначе: node tools/cert.mjs)', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'tools/cert.mjs'), '--check'], { encoding: 'utf8' });
});

test('веса доменов дают 100 %, каждая компетенция разобрана хотя бы в одной главе', async () => {
  const m = await gen();
  for (const id of m.BOOKS) {
    const b = m.build(await m.load(id));
    assert.equal(b.book.domains.reduce((s, d) => s + d.weight, 0), 100, id);
    for (const c of b.coverage) {
      assert.ok(c.chapters.length, id + ': у домена ' + c.domain.id + ' нет глав');
      for (const k of c.competencies) assert.ok(k.chapters.length, id + ': не разобрано «' + k.text + '»');
      assert.ok(Math.abs(c.share * 100 - c.domain.weight) <= 8, id + ': доля домена ' + c.domain.id + ' в книге далека от веса на экзамене');
      for (const ch of c.chapters) for (const i of ch.cover) assert.ok(i >= 0 && i < c.domain.competencies.length, id + ': гл. ' + ch.n + ' ссылается на компетенцию ' + i);
    }
  }
});

test('у каждого параграфа есть пункты и материалы, id на странице уникальны', async () => {
  const m = await gen();
  for (const id of m.BOOKS) {
    const b = m.build(await m.load(id));
    for (const ch of b.chapters) {
      assert.ok(ch.goal, id + ' гл. ' + ch.n + ': нет цели');
      for (const p of ch.paras) {
        assert.ok(p.points.length >= 2, id + ' ' + p.n + ': мало пунктов');
        assert.ok(Object.keys(p.mat).length, id + ' ' + p.n + ': нет материалов');
      }
    }
    assert.equal(b.tot.mocks, 4, id + ': четыре пробных экзамена');
    const ids = [...read(id + '/index.html').matchAll(/\sid="([^"]+)"/g)].map((x) => x[1]);
    assert.equal(new Set(ids).size, ids.length, id + ': повтор id');
    const anchors = [...read(id + '/index.html').matchAll(/href="#([^"]+)"/g)].map((x) => x[1]);
    for (const a of anchors) assert.ok(ids.includes(a), id + ': нет якоря #' + a);
  }
});

test('главная: число глав на карточках книг совпадает с книгами', async () => {
  const m = await gen();
  const words = { 'index.html': 'глав', 'en/index.html': 'chapters', 'uz/index.html': 'bob' };
  for (const id of m.BOOKS) {
    const n = m.build(await m.load(id)).tot.chapters;
    for (const [f, w] of Object.entries(words)) {
      const card = new RegExp('href="(?:\\.\\./)?' + id + '/index\\.html"[^]*?' + '— (\\d+) ' + w).exec(read(f));
      assert.ok(card, f + ': карточка ' + id);
      assert.equal(Number(card[1]), n, f + ': ' + id);
    }
  }
});
