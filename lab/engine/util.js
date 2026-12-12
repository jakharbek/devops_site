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

  /**
   * PEM-файлы эмулятора (ключ, запрос на сертификат, сертификат). Внутри — метка с субъектом
   * «CN=…, O=…»: по ней openssl x509 -subject, kubectl (учётные данные) и kube-controller-manager
   * (подпись CSR) узнают субъекта. Сертификаты с префиксом MIIDJzCCAg+gAwIBAgIIX подписаны CA кластера.
   */
  function pem(type, subj, seed) {
    const h = hashStr(String(subj) + '|' + (seed || '')).toString(36);
    if (type === 'key') return '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC' + h + '\n-----END PRIVATE KEY-----\n';
    if (type === 'csr') return '-----BEGIN CERTIFICATE REQUEST-----\nMIICWjCCAUICAQAwFTETMBEGA1UEAwwK' + h + '\n(' + subj + ')\n-----END CERTIFICATE REQUEST-----\n';
    return '-----BEGIN CERTIFICATE-----\nMIIDJzCCAg+gAwIBAgIIX' + h + 'AoGCCqGSM49BAMCMBUxEzARBgNVBAMTCmt1YmVy\n(' + subj + ')\n-----END CERTIFICATE-----\n';
  }
  /** Субъект из PEM эмулятора: [['CN', 'jane'], ['O', 'devs']] в порядке записи. */
  function pemSubject(text) {
    const m = /\(([^)\n]*\b(?:CN|O)=[^)\n]*)\)/.exec(text || '') || /\b(CN=[^,)\n]+)/.exec(text || '');
    if (!m) return null;
    return m[1].split(/,\s*/).map((x) => /^(CN|O|OU|C|ST|L)=(.*)$/.exec(x.replace(/^.*?\b(?=(CN|O|OU|C|ST|L)=)/, ''))).filter(Boolean).map((x) => [x[1], x[2].trim()]);
  }
  /** Длительность как у kubectl (duration.HumanDuration) из секунд: 10m, 24h, 2d. */
  function humanSec(sec) {
    return age(sec * 1000);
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

  /* =================================================================================
   * awk — подмножество POSIX awk для терминала эмулятора: BEGIN/END, шаблоны (регулярные
   * выражения, сравнения, &&, ||, !, диапазоны нет), действия: print, printf, присваивания,
   * += -= ++ --, if/else, for (;;) и for (k in a), next, массивы, функции length, substr,
   * index, split, toupper, tolower, sub, gsub, int, sprintf. -F и -v.
   * Возвращает {out, err, code}.
   * ================================================================================= */
  function awk(prog, text, opts) {
    opts = opts || {};
    // ---------- лексер ----------
    const toks = [];
    let i = 0;
    const src = String(prog);
    let lastSig = null; // для различения деления и регулярного выражения
    const KW = new Set(['BEGIN', 'END', 'print', 'printf', 'if', 'else', 'for', 'in', 'next', 'while', 'exit', 'delete', 'getline']);
    while (i < src.length) {
      const ch = src[i];
      if (ch === '\n' || ch === ';') {
        toks.push({ t: 'nl' });
        lastSig = null;
        i++;
        continue;
      }
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === '#') {
        while (i < src.length && src[i] !== '\n') i++;
        continue;
      }
      if (ch === '"') {
        let s = '';
        i++;
        while (i < src.length && src[i] !== '"') {
          if (src[i] === '\\' && i + 1 < src.length) {
            const e = src[++i];
            s += e === 'n' ? '\n' : e === 't' ? '\t' : e === '"' ? '"' : e === '\\' ? '\\' : e === '/' ? '/' : '\\' + e;
          } else s += src[i];
          i++;
        }
        i++;
        toks.push((lastSig = { t: 'str', v: s }));
        continue;
      }
      const regexOk = !lastSig || (lastSig.t === 'op' && !/^[)\]]$/.test(lastSig.v)) || lastSig.t === 'kw';
      if (ch === '/' && regexOk) {
        let s = '';
        i++;
        while (i < src.length && src[i] !== '/') {
          if (src[i] === '\\' && src[i + 1] === '/') {
            s += '/';
            i += 2;
            continue;
          }
          s += src[i++];
        }
        i++;
        toks.push((lastSig = { t: 're', v: s }));
        continue;
      }
      const num = /^(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)/.exec(src.slice(i));
      if (num) {
        toks.push((lastSig = { t: 'num', v: Number(num[1]) }));
        i += num[1].length;
        continue;
      }
      const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      if (id) {
        const w = id[0];
        toks.push((lastSig = KW.has(w) ? { t: 'kw', v: w } : { t: 'id', v: w }));
        i += w.length;
        continue;
      }
      const op = /^(\+\+|--|\+=|-=|\*=|\/=|%=|==|!=|<=|>=|&&|\|\||!~|[-+*\/%<>=!~(){}\[\],$?:^|])/.exec(src.slice(i));
      if (!op) return { out: '', err: 'awk: syntax error at source line 1\n context is\n\t' + src.slice(Math.max(0, i - 10), i + 10) + '\nawk: bailing out\n', code: 2 };
      toks.push((lastSig = { t: 'op', v: op[1] }));
      i += op[1].length;
    }
    // ---------- парсер ----------
    let p = 0;
    const peek = (k) => toks[p + (k || 0)];
    const is = (t, v, k) => {
      const x = peek(k);
      return x && x.t === t && (v === undefined || x.v === v);
    };
    const syntax = () => {
      throw new Error('syntax');
    };
    const eat = (t, v) => {
      if (!is(t, v)) syntax();
      return toks[p++];
    };
    const skipNl = () => {
      while (is('nl')) p++;
    };
    function primary() {
      const x = peek();
      if (!x) syntax();
      if (x.t === 'num') return p++, { k: 'num', v: x.v };
      if (x.t === 'str') return p++, { k: 'str', v: x.v };
      if (x.t === 're') return p++, { k: 're', v: x.v };
      if (is('op', '$')) {
        p++;
        return { k: 'field', e: is('op', '(') ? primary() : primary() };
      }
      if (is('op', '(')) {
        p++;
        const e = expr();
        eat('op', ')');
        return e;
      }
      if (is('op', '!')) {
        p++;
        return { k: 'not', e: unary() };
      }
      if (is('op', '-')) {
        p++;
        return { k: 'neg', e: unary() };
      }
      if (is('op', '+')) {
        p++;
        return { k: 'pos', e: unary() };
      }
      if (is('op', '++') || is('op', '--')) {
        const o = toks[p++].v;
        return { k: 'preinc', o, e: lvalue() };
      }
      if (x.t === 'id') {
        p++;
        if (is('op', '(')) {
          p++;
          const args = [];
          if (!is('op', ')')) {
            args.push(expr());
            while (is('op', ',')) {
              p++;
              args.push(expr());
            }
          }
          eat('op', ')');
          return { k: 'call', f: x.v, args };
        }
        if (is('op', '[')) {
          p++;
          const idx = [expr()];
          while (is('op', ',')) {
            p++;
            idx.push(expr());
          }
          eat('op', ']');
          return { k: 'idx', n: x.v, idx };
        }
        if (x.v === 'length') return { k: 'call', f: 'length', args: [] };
        return { k: 'var', n: x.v };
      }
      syntax();
    }
    function lvalue() {
      const e = primary();
      if (!['var', 'idx', 'field'].includes(e.k)) syntax();
      return e;
    }
    function postfix() {
      const e = primary();
      if ((is('op', '++') || is('op', '--')) && ['var', 'idx', 'field'].includes(e.k)) return { k: 'postinc', o: toks[p++].v, e };
      return e;
    }
    function pow() {
      const e = postfix();
      if (is('op', '^')) {
        p++;
        return { k: 'bin', o: '^', a: e, b: unary() };
      }
      return e;
    }
    function unary() {
      if (is('op', '!')) {
        p++;
        return { k: 'not', e: unary() };
      }
      if (is('op', '-')) {
        p++;
        return { k: 'neg', e: unary() };
      }
      return pow();
    }
    function mul() {
      let e = unary();
      while (is('op', '*') || is('op', '/') || is('op', '%')) e = { k: 'bin', o: toks[p++].v, a: e, b: unary() };
      return e;
    }
    function add() {
      let e = mul();
      while (is('op', '+') || is('op', '-')) e = { k: 'bin', o: toks[p++].v, a: e, b: mul() };
      return e;
    }
    const startsPrimary = () => {
      const x = peek();
      if (!x) return false;
      if (['num', 'str', 'id'].includes(x.t)) return true;
      if (x.t === 'op' && ['$', '(', '!', '++', '--', '-'].includes(x.v)) return x.v !== '-' ? true : false;
      return false;
    };
    function concat(noGt) {
      let e = add();
      while (startsPrimary() && !(is('kw', 'in'))) e = { k: 'cat', a: e, b: add() };
      return e;
    }
    function cmp(noGt) {
      let e = concat();
      for (;;) {
        if (is('op', '<') || is('op', '<=') || is('op', '==') || is('op', '!=') || is('op', '>=') || (!noGt && is('op', '>'))) e = { k: 'cmp', o: toks[p++].v, a: e, b: concat() };
        else if (is('op', '~') || is('op', '!~')) e = { k: 'match', o: toks[p++].v, a: e, b: concat() };
        else break;
      }
      return e;
    }
    function inExpr(noGt) {
      let e = cmp(noGt);
      while (is('kw', 'in')) {
        p++;
        e = { k: 'in', key: e, n: eat('id').v };
      }
      return e;
    }
    function and(noGt) {
      let e = inExpr(noGt);
      while (is('op', '&&')) {
        p++;
        skipNl();
        e = { k: 'and', a: e, b: inExpr(noGt) };
      }
      return e;
    }
    function or(noGt) {
      let e = and(noGt);
      while (is('op', '||')) {
        p++;
        skipNl();
        e = { k: 'or', a: e, b: and(noGt) };
      }
      return e;
    }
    function ternary(noGt) {
      const e = or(noGt);
      if (is('op', '?')) {
        p++;
        const a = ternary(noGt);
        eat('op', ':');
        return { k: 'tern', c: e, a, b: ternary(noGt) };
      }
      return e;
    }
    function expr(noGt) {
      const save = p;
      if (peek() && (peek().t === 'id' || is('op', '$'))) {
        try {
          const lv = lvalue();
          if (is('op', '=') || is('op', '+=') || is('op', '-=') || is('op', '*=') || is('op', '/=') || is('op', '%=')) {
            const o = toks[p++].v;
            return { k: 'assign', o, l: lv, r: expr(noGt) };
          }
        } catch (e) {
          /* не присваивание */
        }
        p = save;
      }
      return ternary(noGt);
    }
    function simple() {
      if (is('kw', 'print') || is('kw', 'printf')) {
        const kind = toks[p++].v;
        const args = [];
        let paren = false;
        if (is('op', '(')) {
          // print(a, b) — скобки вокруг списка
          const save = p;
          p++;
          try {
            const list = [expr()];
            while (is('op', ',')) {
              p++;
              list.push(expr());
            }
            eat('op', ')');
            if (is('nl') || is('op', '}') || is('op', '>') || !peek()) {
              args.push(...list);
              paren = true;
            } else p = save;
          } catch (e) {
            p = save;
          }
        }
        if (!paren && !is('nl') && !is('op', '}') && !is('op', '>') && peek()) {
          args.push(expr(true));
          while (is('op', ',')) {
            p++;
            args.push(expr(true));
          }
        }
        let redir = null;
        if (is('op', '>')) {
          p++;
          redir = expr(true);
        }
        return { k: kind, args, redir };
      }
      if (is('kw', 'next')) return p++, { k: 'next' };
      if (is('kw', 'exit')) {
        p++;
        return { k: 'exit', e: is('nl') || is('op', '}') || !peek() ? null : expr() };
      }
      if (is('kw', 'delete')) {
        p++;
        const n = eat('id').v;
        let idx = null;
        if (is('op', '[')) {
          p++;
          idx = [expr()];
          eat('op', ']');
        }
        return { k: 'delete', n, idx };
      }
      return { k: 'expr', e: expr() };
    }
    function stmt() {
      skipNl();
      if (is('op', '{')) return block();
      if (is('kw', 'if')) {
        p++;
        eat('op', '(');
        const c = expr();
        eat('op', ')');
        const a = stmt();
        let save = p;
        skipNl();
        let b = null;
        if (is('kw', 'else')) {
          p++;
          b = stmt();
        } else p = save;
        return { k: 'if', c, a, b };
      }
      if (is('kw', 'while')) {
        p++;
        eat('op', '(');
        const c = expr();
        eat('op', ')');
        return { k: 'while', c, body: stmt() };
      }
      if (is('kw', 'for')) {
        p++;
        eat('op', '(');
        if (is('id') && is('kw', 'in', 1)) {
          const v = toks[p].v;
          p += 2;
          const n = eat('id').v;
          eat('op', ')');
          return { k: 'forin', v, n, body: stmt() };
        }
        const init = is('nl') ? null : simple();
        eat('nl');
        const c = is('nl') ? null : expr();
        eat('nl');
        const step = is('op', ')') ? null : simple();
        eat('op', ')');
        return { k: 'for', init, c, step, body: stmt() };
      }
      const s = simple();
      if (is('nl')) p++;
      return s;
    }
    function block() {
      eat('op', '{');
      const list = [];
      skipNl();
      while (!is('op', '}')) {
        if (!peek()) syntax();
        list.push(stmt());
        skipNl();
      }
      eat('op', '}');
      return { k: 'block', list };
    }
    const rules = [];
    try {
      skipNl();
      while (peek()) {
        let pat = null;
        if (is('kw', 'BEGIN') || is('kw', 'END')) pat = { k: toks[p++].v };
        else if (!is('op', '{')) pat = expr();
        let act = null;
        if (is('op', '{')) act = block();
        rules.push({ pat, act });
        skipNl();
      }
    } catch (e) {
      return { out: '', err: 'awk: syntax error at source line 1\n context is\n\t' + src + '\nawk: bailing out near line 1\n', code: 2 };
    }
    // ---------- выполнение ----------
    const V = Object.assign({ FS: opts.fs || ' ', OFS: ' ', ORS: '\n', NR: 0, NF: 0, SUBSEP: '\x1c' }, opts.vars || {});
    const ARR = {};
    let fields = [];
    let rec = '';
    let out = '';
    const files = {};
    const toNum = (v) => {
      if (typeof v === 'number') return v;
      const m = /^\s*[-+]?(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)/.exec(String(v));
      return m ? Number(m[0]) : 0;
    };
    const fmtNum = (n) => (Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(6))));
    const toStr = (v) => (typeof v === 'number' ? fmtNum(v) : String(v === undefined ? '' : v));
    const looksNum = (v) => typeof v === 'number' || /^\s*[-+]?(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+)\s*$/.test(String(v));
    const split = (s, fs) => {
      if (fs === ' ') return s.trim() ? s.trim().split(/[ \t\n]+/) : [];
      if (fs.length === 1 && fs !== '\\') return s.split(fs);
      return s.split(new RegExp(fs));
    };
    const setRec = (s) => {
      rec = s;
      fields = split(s, V.FS);
      V.NF = fields.length;
    };
    const rebuild = () => {
      rec = fields.join(V.OFS);
    };
    const getField = (n) => (n === 0 ? rec : fields[n - 1] === undefined ? '' : fields[n - 1]);
    const arr = (n) => ARR[n] || (ARR[n] = {});
    const key = (idx) => idx.map((x) => toStr(ev(x))).join(V.SUBSEP);
    const get = (lv) => (lv.k === 'var' ? V[lv.n] : lv.k === 'idx' ? arr(lv.n)[key(lv.idx)] : getField(toNum(ev(lv.e))));
    const set = (lv, val) => {
      if (lv.k === 'var') V[lv.n] = val;
      else if (lv.k === 'idx') arr(lv.n)[key(lv.idx)] = val;
      else {
        const n = toNum(ev(lv.e));
        if (n === 0) setRec(toStr(val));
        else {
          while (fields.length < n) fields.push('');
          fields[n - 1] = toStr(val);
          V.NF = fields.length;
          rebuild();
        }
      }
      return val;
    };
    const re = (x) => new RegExp(x.k === 're' ? x.v : toStr(ev(x)));
    const truthy = (v) => (typeof v === 'number' ? v !== 0 : v !== '' && v !== undefined);
    function sprintf(args) {
      const f = toStr(args[0]);
      let k = 1;
      return f.replace(/%([-+ 0#]*)(\d+|\*)?(?:\.(\d+))?([sdicfeEgGxXou%])/g, (m, fl, w, pr, conv) => {
        if (conv === '%') return '%';
        let v = args[k++];
        if (w === '*') w = String(toNum(v)), (v = args[k++]);
        let s;
        if (conv === 's') s = toStr(v === undefined ? '' : v), (s = pr !== undefined ? s.slice(0, +pr) : s);
        else if (conv === 'd' || conv === 'i') s = String(Math.trunc(toNum(v)));
        else if (conv === 'c') s = typeof v === 'number' ? String.fromCharCode(v) : toStr(v).charAt(0);
        else if (conv === 'f') s = toNum(v).toFixed(pr === undefined ? 6 : +pr);
        else if (conv === 'e' || conv === 'E') s = toNum(v).toExponential(pr === undefined ? 6 : +pr).replace(/e([+-])(\d)$/, 'e$10$2');
        else if (conv === 'x' || conv === 'X') s = Math.trunc(toNum(v)).toString(16);
        else if (conv === 'o') s = Math.trunc(toNum(v)).toString(8);
        else s = fmtNum(toNum(v));
        if (conv === 'X' || conv === 'E') s = s.toUpperCase();
        if (/\+/.test(fl) && /[dife]/.test(conv) && toNum(v) >= 0) s = '+' + s;
        const width = w ? +w : 0;
        if (s.length < width) s = /-/.test(fl) ? s.padEnd(width) : /0/.test(fl) && conv !== 's' ? s.padStart(width, '0') : s.padStart(width);
        return s;
      });
    }
    const FN = {
      length: (a) => (a.length ? (a[0].k === 'var' && ARR[a[0].n] ? Object.keys(ARR[a[0].n]).length : toStr(ev(a[0])).length) : rec.length),
      substr: (a) => {
        const s = toStr(ev(a[0]));
        const m = Math.round(toNum(ev(a[1])));
        const n = a.length > 2 ? Math.round(toNum(ev(a[2]))) : Infinity;
        const from = Math.max(1, m);
        const to = n === Infinity ? s.length + 1 : m + n;
        return to <= from ? '' : s.slice(from - 1, to - 1);
      },
      index: (a) => toStr(ev(a[0])).indexOf(toStr(ev(a[1]))) + 1,
      split: (a) => {
        const parts = split(toStr(ev(a[0])), a.length > 2 ? (a[2].k === 're' ? a[2].v : toStr(ev(a[2]))) : V.FS);
        const t = (ARR[a[1].n] = {});
        parts.forEach((x, j) => (t[j + 1] = x));
        return parts.length;
      },
      toupper: (a) => toStr(ev(a[0])).toUpperCase(),
      tolower: (a) => toStr(ev(a[0])).toLowerCase(),
      int: (a) => Math.trunc(toNum(ev(a[0]))),
      sqrt: (a) => Math.sqrt(toNum(ev(a[0]))),
      sprintf: (a) => sprintf(a.map(ev)),
      match: (a) => {
        const m = re(a[1]).exec(toStr(ev(a[0])));
        V.RSTART = m ? m.index + 1 : 0;
        V.RLENGTH = m ? m[0].length : -1;
        return V.RSTART;
      },
      sub: (a, g) => {
        const target = a[2] || { k: 'field', e: { k: 'num', v: 0 } };
        const s = toStr(get(target));
        const r = new RegExp(a[0].k === 're' ? a[0].v : toStr(ev(a[0])), g ? 'g' : '');
        const rep = toStr(ev(a[1]));
        let n = 0;
        const res = s.replace(r, (m) => (n++, rep.replace(/\\&/g, '\x00').replace(/&/g, m).replace(/\x00/g, '&')));
        if (n) set(target, res);
        return n;
      },
    };
    FN.gsub = (a) => FN.sub(a, true);
    class Next {}
    class Exit {
      constructor(code) {
        this.code = code;
      }
    }
    function ev(e) {
      switch (e.k) {
        case 'num': return e.v;
        case 'str': return e.v;
        case 're': return re(e).test(rec) ? 1 : 0;
        case 'field': return getField(toNum(ev(e.e)));
        case 'var': return V[e.n] === undefined ? '' : V[e.n];
        case 'idx': {
          const t = arr(e.n);
          const kk = key(e.idx);
          if (!(kk in t)) t[kk] = '';
          return t[kk];
        }
        case 'not': return truthy(ev(e.e)) ? 0 : 1;
        case 'neg': return -toNum(ev(e.e));
        case 'pos': return toNum(ev(e.e));
        case 'bin': {
          const a = toNum(ev(e.a));
          const b = toNum(ev(e.b));
          return e.o === '+' ? a + b : e.o === '-' ? a - b : e.o === '*' ? a * b : e.o === '/' ? a / b : e.o === '%' ? a % b : Math.pow(a, b);
        }
        case 'cat': return toStr(ev(e.a)) + toStr(ev(e.b));
        case 'cmp': {
          const a = ev(e.a);
          const b = ev(e.b);
          const num = looksNum(a) && looksNum(b) && !(e.a.k === 'str' || e.b.k === 'str');
          const x = num ? toNum(a) : toStr(a);
          const y = num ? toNum(b) : toStr(b);
          const r = { '<': x < y, '<=': x <= y, '>': x > y, '>=': x >= y, '==': x === y, '!=': x !== y }[e.o];
          return r ? 1 : 0;
        }
        case 'match': {
          const ok = re(e.b).test(toStr(ev(e.a)));
          return (e.o === '~' ? ok : !ok) ? 1 : 0;
        }
        case 'and': return truthy(ev(e.a)) && truthy(ev(e.b)) ? 1 : 0;
        case 'or': return truthy(ev(e.a)) || truthy(ev(e.b)) ? 1 : 0;
        case 'tern': return truthy(ev(e.c)) ? ev(e.a) : ev(e.b);
        case 'in': return key([e.key]) in arr(e.n) ? 1 : 0;
        case 'assign': {
          const r = ev(e.r);
          if (e.o === '=') return set(e.l, r);
          const a = toNum(get(e.l));
          const b = toNum(r);
          return set(e.l, e.o === '+=' ? a + b : e.o === '-=' ? a - b : e.o === '*=' ? a * b : e.o === '/=' ? a / b : a % b);
        }
        case 'preinc': return set(e.e, toNum(get(e.e)) + (e.o === '++' ? 1 : -1));
        case 'postinc': {
          const v = toNum(get(e.e));
          set(e.e, v + (e.o === '++' ? 1 : -1));
          return v;
        }
        case 'call': {
          const f = FN[e.f];
          if (!f) throw new Error('calling undefined function ' + e.f);
          return f(e.args);
        }
      }
      return '';
    }
    let steps = 0;
    function run(s) {
      if (++steps > 200000) throw new Error('too many steps');
      switch (s.k) {
        case 'block': for (const x of s.list) run(x); return;
        case 'print':
        case 'printf': {
          let text;
          if (s.k === 'print') text = (s.args.length ? s.args.map((a) => toStr(ev(a))).join(V.OFS) : rec) + V.ORS;
          else text = sprintf(s.args.map(ev));
          if (s.redir) {
            const f = toStr(ev(s.redir));
            files[f] = (files[f] || '') + text;
          } else out += text;
          return;
        }
        case 'next': throw new Next();
        case 'exit': throw new Exit(s.e ? toNum(ev(s.e)) : 0);
        case 'delete':
          if (s.idx) delete arr(s.n)[key(s.idx)];
          else ARR[s.n] = {};
          return;
        case 'expr': ev(s.e); return;
        case 'if':
          if (truthy(ev(s.c))) run(s.a);
          else if (s.b) run(s.b);
          return;
        case 'while':
          while (truthy(ev(s.c))) run(s.body);
          return;
        case 'for':
          for (s.init && run(s.init); !s.c || truthy(ev(s.c)); s.step && run(s.step)) run(s.body);
          return;
        case 'forin':
          for (const kk of Object.keys(arr(s.n))) {
            V[s.v] = kk;
            run(s.body);
          }
          return;
      }
    }
    let code = 0;
    try {
      try {
        for (const r of rules) if (r.pat && r.pat.k === 'BEGIN') run(r.act);
        const mains = rules.filter((r) => !r.pat || (r.pat.k !== 'BEGIN' && r.pat.k !== 'END'));
        const hasEnd = rules.some((r) => r.pat && r.pat.k === 'END');
        if (mains.length || hasEnd) {
          const lines = String(text || '').split('\n');
          if (lines[lines.length - 1] === '') lines.pop();
          for (const l of lines) {
            V.NR++;
            setRec(l);
            try {
              for (const r of mains) if (!r.pat || truthy(ev(r.pat))) {
                if (r.act) run(r.act);
                else out += rec + V.ORS;
              }
            } catch (e) {
              if (!(e instanceof Next)) throw e;
            }
          }
        }
      } catch (e) {
        if (!(e instanceof Exit)) throw e;
        code = e.code;
      }
      for (const r of rules) if (r.pat && r.pat.k === 'END') run(r.act);
    } catch (e) {
      if (e instanceof Exit) code = e.code;
      else return { out, err: 'awk: ' + e.message + '\n', code: 2, files };
    }
    return { out, err: '', code, files };
  }

  /**
   * Сторож времени: одна команда терминала не должна подвешивать страницу. Term.exec ставит
   * срок (K.watch.until), долгие циклы модели (часы кластера, циклы оболочки) сверяются с ним
   * и бросают K.Overtime — команда прерывается, как по Ctrl+C.
   */
  class Overtime extends Error {}
  K.Overtime = Overtime;
  K.watch = { until: 0, ms: 4000, fired: false };
  K.watchCheck = () => {
    if (K.watch.until && Date.now() > K.watch.until) {
      K.watch.fired = true; // даже если ошибку где-то перехватят, Term.exec узнает о прерывании
      throw new Overtime('overtime');
    }
  };
  K.util = {
    diffLines, udiff, ndiff,
    clone, rng, ALPHA, hashStr, templateHash, sortKeys,
    parseQuantity, validQuantity, fmtCpu, fmtMem,
    matchSelector, matchMap, emptySelector, parseSelectorString, selectorString,
    DNS1123_SUB, DNS1123_LABEL, LABEL_VALUE, LABEL_KEY,
    age, iso, parseCron, cronMatch, table, b64enc, b64dec, lev, pem, pemSubject, humanSec, awk,
  };
})(typeof window !== 'undefined' ? window : globalThis);
