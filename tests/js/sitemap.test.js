/* sitemap.xml совпадает с тем, что собирает tools/sitemap.mjs из программы. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { read, ROOT } = require('../helpers.cjs');

test('sitemap.xml актуален (иначе: node tools/sitemap.mjs)', () => {
  const fresh = execFileSync(process.execPath, [path.join(ROOT, 'tools/sitemap.mjs'), '--stdout'], { encoding: 'utf8' });
  assert.equal(read('sitemap.xml'), fresh);
});

test('robots.txt указывает на sitemap.xml', () => {
  assert.match(read('robots.txt'), /^Sitemap: https:\/\/devops\.javharbek\.uz\/sitemap\.xml$/m);
});
