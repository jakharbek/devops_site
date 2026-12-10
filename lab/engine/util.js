/* =====================================================================================
 * DV.k8s.util — общие помощники эмулятора: количества ресурсов, селекторы меток, время,
 * детерминированный генератор имён, cron.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});

  const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

  /** Генератор Mulberry32: один seed — одни и те же имена подов в браузере и в тестах. */
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const ALPHA = 'bcdfghjklmnpqrstvwxz2456789'; // алфавит суффиксов Kubernetes (без гласных)
  function hashStr(s) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }
  /** Хеш шаблона пода (pod-template-hash): 10 символов, стабилен для одинакового шаблона. */
  function templateHash(tpl) {
    let h = hashStr(JSON.stringify(sortKeys(tpl)));
    let out = '';
    for (let i = 0; i < 10; i++) {
      out += ALPHA[h % ALPHA.length];
      h = Math.floor(h / ALPHA.length) ^ Math.imul(h, 2654435761) >>> 0;
      h >>>= 0;
    }
    return out;
  }
  function sortKeys(v) {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === 'object') {
      const o = {};
      for (const k of Object.keys(v).sort()) o[k] = sortKeys(v[k]);
      return o;
    }
    return v;
  }

  /* --------------------------------- количества ------------------------------------- */
  const BIN = { Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, Pi: 1024 ** 5 };
  const DEC = { n: 1e-9, u: 1e-6, m: 1e-3, '': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15 };
  /** '100m' → 0.1, '1.5' → 1.5, '128Mi' → 134217728. null — не количество. */
  function parseQuantity(q) {
    if (typeof q === 'number') return q;
    const m = /^\s*([+-]?\d+(?:\.\d+)?|[+-]?\.\d+)([eE][+-]?\d+)?\s*(Ki|Mi|Gi|Ti|Pi|n|u|m|k|K|M|G|T|P)?\s*$/.exec(String(q));
    if (!m) return null;
    let v = Number(m[1] + (m[2] || ''));
    const suf = m[3] || '';
    v *= BIN[suf] || DEC[suf];
    return v;
  }
  const validQuantity = (q) => parseQuantity(q) !== null;
  function fmtCpu(cores) {
    const m = Math.round(cores * 1000);
    return m % 1000 === 0 ? String(m / 1000) : m + 'm';
  }
  function fmtMem(bytes) {
    const units = [['Gi', 1024 ** 3], ['Mi', 1024 ** 2], ['Ki', 1024]];
    for (const [u, n] of units) if (bytes >= n && bytes % n === 0) return bytes / n + u;
    for (const [u, n] of units) if (bytes >= n) return Math.round(bytes / n) + u;
    return String(Math.round(bytes));
  }

  /* --------------------------------- метки ------------------------------------------ */
  /** LabelSelector {matchLabels, matchExpressions} ↔ метки объекта. Пустой селектор — всё. */
  function matchSelector(sel, labels) {
    labels = labels || {};
    if (!sel) return true;
    for (const [k, v] of Object.entries(sel.matchLabels || {})) if (labels[k] !== String(v)) return false;
    for (const e of sel.matchExpressions || []) {
      const has = Object.prototype.hasOwnProperty.call(labels, e.key);
      const vals = (e.values || []).map(String);
      if (e.operator === 'In' && !(has && vals.includes(labels[e.key]))) return false;
      if (e.operator === 'NotIn' && has && vals.includes(labels[e.key])) return false;
      if (e.operator === 'Exists' && !has) return false;
      if (e.operator === 'DoesNotExist' && has) return false;
      if (e.operator === 'Gt' && !(has && Number(labels[e.key]) > Number(vals[0]))) return false;
      if (e.operator === 'Lt' && !(has && Number(labels[e.key]) < Number(vals[0]))) return false;
    }
    return true;
  }
  const matchMap = (map, labels) => matchSelector({ matchLabels: map || {} }, labels);
  const emptySelector = (sel) => !sel || (!Object.keys(sel.matchLabels || {}).length && !(sel.matchExpressions || []).length);

  /** Строка селектора kubectl -l: 'app=web,tier!=db,env in (a,b),!legacy,release'. */
  function parseSelectorString(s) {
    const sel = { matchLabels: {}, matchExpressions: [] };
    const parts = [];
    let depth = 0;
    let cur = '';
    for (const ch of String(s)) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(cur);
        cur = '';
      } else cur += ch;
    }
    if (cur) parts.push(cur);
    for (let p of parts) {
      p = p.trim();
      if (!p) continue;
      let m;
      if ((m = /^([\w./-]+)\s+(in|notin)\s+\(([^)]*)\)$/.exec(p))) sel.matchExpressions.push({ key: m[1], operator: m[2] === 'in' ? 'In' : 'NotIn', values: m[3].split(',').map((x) => x.trim()).filter(Boolean) });
      else if ((m = /^([\w./-]+)\s*!=\s*([\w.-]*)$/.exec(p))) sel.matchExpressions.push({ key: m[1], operator: 'NotIn', values: [m[2]] });
      else if ((m = /^([\w./-]+)\s*==?\s*([\w.-]*)$/.exec(p))) sel.matchLabels[m[1]] = m[2];
      else if ((m = /^!([\w./-]+)$/.exec(p))) sel.matchExpressions.push({ key: m[1], operator: 'DoesNotExist' });
      else if ((m = /^([\w./-]+)$/.exec(p))) sel.matchExpressions.push({ key: m[1], operator: 'Exists' });
      else throw new Error('unable to parse requirement: ' + p);
    }
    return sel;
  }
  function selectorString(sel) {
    if (!sel) return '';
    const out = Object.entries(sel.matchLabels || {}).map(([k, v]) => k + '=' + v);
    for (const e of sel.matchExpressions || []) {
      if (e.operator === 'In') out.push(e.key + ' in (' + e.values.join(',') + ')');
      else if (e.operator === 'NotIn') out.push(e.key + ' notin (' + e.values.join(',') + ')');
      else if (e.operator === 'Exists') out.push(e.key);
      else if (e.operator === 'DoesNotExist') out.push('!' + e.key);
    }
    return out.join(',');
  }

  const DNS1123_SUB = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*$/;
  const DNS1123_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
  const LABEL_VALUE = /^(([A-Za-z0-9][-A-Za-z0-9_.]*)?[A-Za-z0-9])?$/;
  const LABEL_KEY = /^([a-z0-9]([-a-z0-9]*[a-z0-9])?(\.[a-z0-9]([-a-z0-9]*[a-z0-9])?)*\/)?[A-Za-z0-9]([-A-Za-z0-9_.]*[A-Za-z0-9])?$/;

  /* --------------------------------- время ------------------------------------------ */
  /** Возраст как у kubectl (duration.HumanDuration): 45s, 3m12s, 25m, 5h12m, 3d. */
  function age(ms) {
    const sec = Math.max(0, Math.floor(ms / 1000));
    if (sec < 120) return sec + 's';
    const min = Math.floor(sec / 60);
    if (min < 10) return sec % 60 ? min + 'm' + (sec % 60) + 's' : min + 'm';
    if (min < 180) return min + 'm';
    const h = Math.floor(min / 60);
    if (h < 8) return min % 60 ? h + 'h' + (min % 60) + 'm' : h + 'h';
    if (h < 48) return h + 'h';
    if (h < 24 * 8) return h % 24 ? Math.floor(h / 24) + 'd' + (h % 24) + 'h' : Math.floor(h / 24) + 'd';
    if (h < 24 * 365 * 2) return Math.floor(h / 24) + 'd';
    return Math.floor(h / 24 / 365) + 'y';
  }
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

  /* --------------------------------- cron ------------------------------------------- */
  const CRON_MACROS = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *', '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *' };
  function cronField(f, lo, hi) {
    const set = new Set();
    for (const part of f.split(',')) {
      const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part);
      if (!m) return null;
      let a = lo;
      let b = hi;
      if (m[1] !== '*') {
        const r = m[1].split('-').map(Number);
        a = r[0];
        b = r.length > 1 ? r[1] : m[2] ? hi : r[0];
      }
      const step = m[2] ? Number(m[2]) : 1;
      if (a < lo || b > hi || a > b || step < 1) return null;
      for (let x = a; x <= b; x += step) set.add(x);
    }
    return set;
  }
  /** Разбор расписания CronJob: null — расписание неверное. */
  function parseCron(expr) {
    const e = CRON_MACROS[String(expr).trim()] || String(expr).trim();
    const f = e.split(/\s+/);
    if (f.length !== 5) return null;
    const r = [cronField(f[0], 0, 59), cronField(f[1], 0, 23), cronField(f[2], 1, 31), cronField(f[3], 1, 12), cronField(f[4].replace(/7/g, '0'), 0, 6)];
    return r.some((x) => !x) ? null : r;
  }
  function cronMatch(c, ms) {
    const d = new Date(ms);
    return c[0].has(d.getUTCMinutes()) && c[1].has(d.getUTCHours()) && c[2].has(d.getUTCDate()) && c[3].has(d.getUTCMonth() + 1) && c[4].has(d.getUTCDay());
  }

  /** Таблица в стиле kubectl: колонки шириной по содержимому, три пробела между ними. */
  function table(head, rows) {
    const all = head ? [head, ...rows] : rows;
    if (!all.length) return '';
    const w = all[0].map((_, i) => Math.max(...all.map((r) => String(r[i] === undefined ? '' : r[i]).length)));
    return all.map((r) => r.map((c, i) => (i === r.length - 1 ? String(c) : String(c).padEnd(w[i] + 3))).join('').replace(/\s+$/, '')).join('\n');
  }

  function b64enc(s) {
    if (typeof root.btoa === 'function') return root.btoa(unescape(encodeURIComponent(s)));
    return Buffer.from(s, 'utf8').toString('base64');
  }
  function b64dec(s) {
    s = String(s).replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 === 1) return null;
    try {
      if (typeof root.atob === 'function') return decodeURIComponent(escape(root.atob(s)));
      return Buffer.from(s, 'base64').toString('utf8');
    } catch (e) {
      return null;
    }
  }

  /** Расстояние Левенштейна — для подсказок «did you mean». */
  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }

  /** Построчное сравнение (LCS): [{t:' '|'-'|'+', s}] — для diff и kubectl diff. */
  function diffLines(a, b) {
    const n = a.length;
    const m = b.length;
    const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        ops.push({ t: ' ', s: a[i++] });
        j++;
      } else if (L[i + 1][j] >= L[i][j + 1]) ops.push({ t: '-', s: a[i++] });
      else ops.push({ t: '+', s: b[j++] });
    }
    while (i < n) ops.push({ t: '-', s: a[i++] });
    while (j < m) ops.push({ t: '+', s: b[j++] });
    return ops;
  }
  const splitText = (t) => {
    if (t === '') return [];
    const l = t.split('\n');
    if (l[l.length - 1] === '') l.pop();
    return l;
  };
  /** Единый формат (diff -u): заголовки и блоки @@ с контекстом ctx строк. '' — нет различий. */
  function udiff(a, b, nameA, nameB, ctx = 3) {
    const ops = diffLines(splitText(a), splitText(b));
    if (!ops.some((o) => o.t !== ' ')) return '';
    let out = '--- ' + nameA + '\n+++ ' + nameB + '\n';
    // позиции строк
    let ai = 0;
    let bi = 0;
    const pos = ops.map((o) => {
      const p = { a: ai, b: bi };
      if (o.t !== '+') ai++;
      if (o.t !== '-') bi++;
      return p;
    });
    let k = 0;
    while (k < ops.length) {
      if (ops[k].t === ' ') {
        k++;
        continue;
      }
      let start = Math.max(0, k - ctx);
      let end = k;
      // расширяем блок, пока изменения ближе 2*ctx
      let last = k;
      for (let q = k; q < ops.length; q++) {
        if (ops[q].t !== ' ') last = q;
        else if (q - last > 2 * ctx) break;
      }
      end = Math.min(ops.length, last + ctx + 1);
      const h = ops.slice(start, end);
      const na = h.filter((o) => o.t !== '+').length;
      const nb = h.filter((o) => o.t !== '-').length;
      const sa = na ? pos[start].a + 1 : pos[start].a;
      const sb = nb ? pos[start].b + 1 : pos[start].b;
      out += '@@ -' + sa + (na === 1 ? '' : ',' + na) + ' +' + sb + (nb === 1 ? '' : ',' + nb) + ' @@\n';
      for (const o of h) out += o.t + o.s + '\n';
      k = end;
    }
    return out;
  }
  /** Обычный формат diff: 3c3, 5a6, 7d6. */
  function ndiff(a, b) {
    const ops = diffLines(splitText(a), splitText(b));
    let out = '';
    let ai = 0;
    let bi = 0;
    let k = 0;
    const rng = (s, n) => (n <= 1 ? String(n ? s + 1 : s) : s + 1 + ',' + (s + n));
    while (k < ops.length) {
      if (ops[k].t === ' ') {
        ai++;
        bi++;
        k++;
        continue;
      }
      const del = [];
      const add = [];
      while (k < ops.length && ops[k].t !== ' ') (ops[k].t === '-' ? del : add).push(ops[k++].s);
      const op = del.length && add.length ? 'c' : del.length ? 'd' : 'a';
      out += rng(ai, del.length) + op + rng(bi, add.length) + '\n';
      for (const s of del) out += '< ' + s + '\n';
      if (del.length && add.length) out += '---\n';
      for (const s of add) out += '> ' + s + '\n';
      ai += del.length;
      bi += add.length;
    }
    return out;
  }

  K.util = {
    diffLines, udiff, ndiff,
    clone, rng, ALPHA, hashStr, templateHash, sortKeys,
    parseQuantity, validQuantity, fmtCpu, fmtMem,
    matchSelector, matchMap, emptySelector, parseSelectorString, selectorString,
    DNS1123_SUB, DNS1123_LABEL, LABEL_VALUE, LABEL_KEY,
    age, iso, parseCron, cronMatch, table, b64enc, b64dec, lev,
  };
})(typeof window !== 'undefined' ? window : globalThis);
