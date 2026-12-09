/* Главная: этапы петли DevOps стоят на кривой, внутри рамки и ведут к существующим частям. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { loadSite, ROOT } = require('../helpers.cjs');

const DV = loadSite('ru');
require(path.join(ROOT, 'assets/js/home.js'));

test('восемь этапов, у каждого — существующая часть и подпись на трёх языках', () => {
  assert.equal(DV.home.STAGES.length, 8);
  for (const st of DV.home.STAGES) {
    assert.ok(DV.course.part(st.part), st.key);
    assert.ok(DV.home.LOOP_TEXT.names[st.key] && DV.home.LOOP_TEXT.about[st.key], st.key);
  }
});

test('лемниската помещается в рамку 1000 × 400 и симметрична', () => {
  for (let i = 0; i < 200; i++) {
    const [x, y] = DV.home.lemniscate((i / 200) * 2 * Math.PI);
    assert.ok(x >= 60 && x <= 940 && y >= 40 && y <= 360, x + ', ' + y);
  }
  const [x1, y1] = DV.home.lemniscate(0.3);
  const [x2, y2] = DV.home.lemniscate(Math.PI + 0.3);
  assert.ok(Math.abs(x1 + x2 - 1000) < 1e-9 && Math.abs(y1 - y2) < 1e-9, "правая петля — зеркало левой");
});
