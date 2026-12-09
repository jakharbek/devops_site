/* Аналитика: включается только на сайте, по https, без отказа посетителя и при заданном ID потока. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { enabled, GA_ID, HOSTS } = require('../../assets/js/analytics.js');

const store = (v = null) => {
  const m = { 'dv:analytics': v };
  return { getItem: (k) => m[k] ?? null, setItem: (k, x) => (m[k] = x), removeItem: (k) => (m[k] = null) };
};
const site = { protocol: 'https:', hostname: 'devops.javharbek.uz', search: '' };
const ID = 'G-TEST123';

test('ID потока: пустой (аналитика выключена) или вида G-XXXX', () => {
  assert.ok(GA_ID === '' || /^G-[A-Z0-9]+$/.test(GA_ID));
  assert.deepEqual(HOSTS, ['devops.javharbek.uz']);
});

test('на сайте по https — включена', () => {
  assert.equal(enabled(ID, site, {}, {}, store()), true);
});

test('без ID, локально, по http, в тестах браузера — выключена', () => {
  assert.equal(enabled('', site, {}, {}, store()), false);
  assert.equal(enabled(ID, { ...site, hostname: '127.0.0.1' }, {}, {}, store()), false);
  assert.equal(enabled(ID, { ...site, protocol: 'http:' }, {}, {}, store()), false);
  assert.equal(enabled(ID, site, { webdriver: true }, {}, store()), false);
});

test('Do Not Track, Global Privacy Control и ?analytics=off — выключена; ?analytics=on снимает отказ', () => {
  assert.equal(enabled(ID, site, { doNotTrack: '1' }, {}, store()), false);
  assert.equal(enabled(ID, site, { globalPrivacyControl: true }, {}, store()), false);
  const s = store();
  assert.equal(enabled(ID, { ...site, search: '?analytics=off' }, {}, {}, s), false);
  assert.equal(enabled(ID, site, {}, {}, s), false, 'отказ запомнился');
  assert.equal(enabled(ID, { ...site, search: '?analytics=on' }, {}, {}, s), true);
});
