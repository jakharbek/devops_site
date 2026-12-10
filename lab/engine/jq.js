/* =====================================================================================
 * DV.k8s.jq — jq 1.7 и yq v4 (mikefarah) для терминала эмулятора.
 *
 *   K.jq.compile(src) → (input, vars) → [результаты]     K.jq.run(name, argv, io, fs, P) → код выхода
 *
 * Язык — подмножество jq, которого хватает для kubectl -o json | jq … и yq по манифестам:
 * пути (.a.b, .["x"], .[0], .[1:3], .[], ..), | , // and or not, сравнения, + - * / %,
 * литералы, [массивы], {объекты}, if/elif/else/end, as $x, присваивания = |= += -= //=, del,
 * функции: length keys values has select map map_values to_entries from_entries with_entries
 * sort sort_by group_by unique unique_by min max add first last reverse tostring tonumber type
 * empty join split test startswith endswith contains ltrimstr rtrimstr ascii_downcase ascii_upcase
 * tojson fromjson any all range limit paths leaf_paths getpath env splits index inside, @base64 @base64d
 * @csv @tsv @json @text @sh. Флаги jq: -r -c -n -s -e -j --arg --argjson -S. yq: e|eval, -i, -o json|yaml,
 * -r (строки без кавычек и так), -I, несколько документов YAML.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});

  class JqError extends Error {}
  const clone = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
  const typeOf = (v) => (v === null || v === undefined ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' : typeof v);
  const truthy = (v) => !(v === null || v === undefined || v === false);
  const ORDER = { null: 0, boolean: 1, number: 2, string: 3, array: 4, object: 5 };
  function cmp(a, b) {
    const ta = typeOf(a);
    const tb = typeOf(b);
    if (ta !== tb) return ORDER[ta] - ORDER[tb];
    if (ta === 'number') return a - b;
    if (ta === 'string') return a < b ? -1 : a > b ? 1 : 0;
    if (ta === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0);
    if (ta === 'array') {
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        const r = cmp(a[i], b[i]);
        if (r) return r;
      }
      return a.length - b.length;
    }
    if (ta === 'object') {
      const ka = Object.keys(a).sort();
      const kb = Object.keys(b).sort();
      const r = cmp(ka, kb);
      if (r) return r;
      for (const k of ka) {
        const r2 = cmp(a[k], b[k]);
        if (r2) return r2;
      }
    }
    return 0;
  }
  const show = (v) => {
    const s = JSON.stringify(v === undefined ? null : v);
    return s.length > 11 ? s.slice(0, 10) + '...' : s;
  };

  /* ------------------------------------ лексер ------------------------------------ */
  function lex(src) {
    const t = [];
    let i = 0;
    const ops = ['|=', '+=', '-=', '*=', '/=', '//=', '//', '==', '!=', '<=', '>=', '..', '?//'];
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) {
        i++;
        continue;
      }
      if (ch === '#') {
        while (i < src.length && src[i] !== '\n') i++;
        continue;
      }
      if (ch === '"') {
        let j = i + 1;
        let s = '';
        const parts = [];
        while (j < src.length && src[j] !== '"') {
          if (src[j] === '\\' && src[j + 1] === '(') {
            // интерполяция \(выражение)
            let depth = 1;
            let q = j + 2;
            let inStr = false;
            for (; q < src.length && depth; q++) {
              const ch = src[q];
              if (inStr) {
                if (ch === '\\') q++;
                else if (ch === '"') inStr = false;
              } else if (ch === '"') inStr = true;
              else if (ch === '(') depth++;
              else if (ch === ')') depth--;
            }
            if (depth) throw new JqError('unterminated string interpolation');
            parts.push(s, { src: src.slice(j + 2, q - 1) });
            s = '';
            j = q;
          } else if (src[j] === '\\') {
            const e = src[j + 1];
            s += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '\r' : e;
            j += 2;
          } else s += src[j++];
        }
        if (j >= src.length) throw new JqError('syntax error, unexpected end of file, expecting QQSTRING_TEXT or QQSTRING_INTERP_START or QQSTRING_END (Unix shell quoting issues?) at <top-level>, line 1:\n' + src);
        if (parts.length) {
          parts.push(s);
          t.push({ k: 'istr', parts });
        } else t.push({ k: 'str', v: s });
        i = j + 1;
        continue;
      }
      let m;
      if ((m = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(i)))) {
        t.push({ k: 'num', v: Number(m[0]) });
        i += m[0].length;
        continue;
      }
      if ((m = /^@[a-z0-9]+/.exec(src.slice(i)))) {
        t.push({ k: 'fmt', v: m[0] });
        i += m[0].length;
        continue;
      }
      if ((m = /^\$[A-Za-z_][\w]*/.exec(src.slice(i)))) {
        t.push({ k: 'var', v: m[0].slice(1) });
        i += m[0].length;
        continue;
      }
      if ((m = /^[A-Za-z_][\w]*/.exec(src.slice(i)))) {
        const w = m[0];
        t.push({ k: ['and', 'or', 'if', 'then', 'elif', 'else', 'end', 'as', 'reduce', 'foreach', 'def', 'try', 'catch', 'label'].includes(w) ? w : 'id', v: w });
        i += w.length;
        continue;
      }
      const op = ops.filter((o) => src.startsWith(o, i)).sort((a, b) => b.length - a.length)[0];
      if (op) {
        t.push({ k: op });
        i += op.length;
        continue;
      }
      if ('.|,()[]{}:;=<>+-*/%?'.includes(ch)) {
        t.push({ k: ch });
        i++;
        continue;
      }
      throw new JqError('syntax error, unexpected INVALID_CHARACTER (Unix shell quoting issues?) at <top-level>, line 1:\n' + src);
    }
    t.push({ k: 'eof' });
    return t;
  }

  /* ------------------------------------ парсер ------------------------------------ */
  function parse(src) {
    const t = lex(src);
    let p = 0;
    const peek = (k) => t[p].k === k;
    const take = (k) => {
      if (t[p].k !== k) throw new JqError('syntax error, unexpected ' + (t[p].k === 'eof' ? 'end of file' : JSON.stringify(t[p].v !== undefined ? t[p].v : t[p].k)) + ', expecting ' + JSON.stringify(k) + ' at <top-level>, line 1:\n' + src);
      return t[p++];
    };
    function pipe() {
      let l = comma();
      if (peek('as')) {
        p++;
        const name = take('var').v;
        take('|');
        return { t: 'as', src: l, name, body: pipe() };
      }
      if (peek('|')) {
        p++;
        return { t: 'pipe', a: l, b: pipe() };
      }
      return l;
    }
    function comma() {
      let l = alt();
      while (peek(',')) {
        p++;
        l = { t: 'comma', a: l, b: alt() };
      }
      return l;
    }
    function alt() {
      const l = assign();
      if (peek('//')) {
        p++;
        return { t: 'alt', a: l, b: alt() };
      }
      return l;
    }
    function assign() {
      const l = or();
      for (const op of ['=', '|=', '+=', '-=', '*=', '/=', '//=']) {
        if (peek(op)) {
          p++;
          return { t: 'assign', op, a: l, b: alt() };
        }
      }
      return l;
    }
    function or() {
      let l = and();
      while (peek('or')) {
        p++;
        l = { t: 'or', a: l, b: and() };
      }
      return l;
    }
    function and() {
      let l = cmpE();
      while (peek('and')) {
        p++;
        l = { t: 'and', a: l, b: cmpE() };
      }
      return l;
    }
    function cmpE() {
      const l = add();
      for (const op of ['==', '!=', '<=', '>=', '<', '>']) {
        if (peek(op)) {
          p++;
          return { t: 'bin', op, a: l, b: add() };
        }
      }
      return l;
    }
    function add() {
      let l = mul();
      while (peek('+') || peek('-')) {
        const op = t[p++].k;
        l = { t: 'bin', op, a: l, b: mul() };
      }
      return l;
    }
    function mul() {
      let l = unary();
      while (peek('*') || peek('/') || peek('%')) {
        const op = t[p++].k;
        l = { t: 'bin', op, a: l, b: unary() };
      }
      return l;
    }
    function unary() {
      if (peek('-')) {
        p++;
        return { t: 'bin', op: '-', a: { t: 'lit', v: 0 }, b: postfix() };
      }
      return postfix();
    }
    function suffixes(node) {
      for (;;) {
        if (peek('.') && (t[p + 1].k === 'id' || t[p + 1].k === 'str' || t[p + 1].k === 'and' || t[p + 1].k === 'or' || t[p + 1].k === 'end' || t[p + 1].k === 'if' || t[p + 1].k === 'then' || t[p + 1].k === 'else' || t[p + 1].k === 'as') && !(t[p + 1].k === 'str' && false)) {
          p++;
          const name = t[p++].v;
          node = { t: 'field', of: node, name };
        } else if (peek('.') && t[p + 1].k === '[') {
          p++;
        } else if (peek('[')) {
          p++;
          if (peek(']')) {
            p++;
            node = { t: 'iter', of: node };
          } else {
            let from = null;
            if (!peek(':')) from = pipe();
            if (peek(':')) {
              p++;
              const to = peek(']') ? null : pipe();
              take(']');
              node = { t: 'slice', of: node, from, to };
            } else {
              take(']');
              node = { t: 'index', of: node, idx: from };
            }
          }
        } else if (peek('?')) {
          p++;
          node = { t: 'try', body: node };
        } else return node;
      }
    }
    function postfix() {
      return suffixes(term());
    }
    function term() {
      const tk = t[p];
      if (tk.k === '.') {
        p++;
        if (peek('id') || peek('str') || ['and', 'or', 'end', 'if', 'then', 'else', 'as'].includes(t[p].k)) {
          const name = t[p++].v;
          return { t: 'field', of: { t: 'id' }, name };
        }
        return { t: 'id' };
      }
      if (tk.k === '..') {
        p++;
        return { t: 'call', name: 'recurse', args: [] };
      }
      if (tk.k === 'istr') {
        p++;
        return { t: 'istr', parts: tk.parts.map((x) => (typeof x === 'string' ? x : parse(x.src))) };
      }
      if (tk.k === 'num' || tk.k === 'str') {
        p++;
        return { t: 'lit', v: tk.v };
      }
      if (tk.k === 'fmt') {
        p++;
        if (peek('str')) return { t: 'lit', v: t[p++].v };
        return { t: 'fmt', name: tk.v };
      }
      if (tk.k === 'var') {
        p++;
        return { t: 'var', name: tk.v };
      }
      if (tk.k === '(') {
        p++;
        const e = pipe();
        take(')');
        return e;
      }
      if (tk.k === '[') {
        p++;
        if (peek(']')) {
          p++;
          return { t: 'arr', e: null };
        }
        const e = pipe();
        take(']');
        return { t: 'arr', e };
      }
      if (tk.k === '{') {
        p++;
        const entries = [];
        while (!peek('}')) {
          let key;
          let val = null;
          if (peek('id') || ['and', 'or', 'end', 'if', 'then', 'else', 'as'].includes(t[p].k)) key = { t: 'lit', v: t[p++].v };
          else if (peek('str')) key = { t: 'lit', v: t[p++].v };
          else if (peek('var')) {
            const n = t[p++].v;
            key = { t: 'lit', v: n };
            val = { t: 'var', name: n };
          } else if (peek('(')) {
            p++;
            key = pipe();
            take(')');
          } else throw new JqError('syntax error: unexpected token in object construction');
          if (peek(':')) {
            p++;
            val = alt();
          } else if (!val) val = { t: 'field', of: { t: 'id' }, name: key.v };
          entries.push({ key, val });
          if (peek(',')) p++;
          else break;
        }
        take('}');
        return { t: 'obj', entries };
      }
      if (tk.k === 'if') {
        p++;
        const cond = pipe();
        take('then');
        const then = pipe();
        let els = { t: 'id' };
        if (peek('elif')) {
          t[p] = { k: 'if' };
          els = term();
          return { t: 'if', cond, then, els };
        }
        if (peek('else')) {
          p++;
          els = pipe();
        }
        take('end');
        return { t: 'if', cond, then, els };
      }
      if (tk.k === 'try') {
        p++;
        const body = postfix();
        let handler = null;
        if (peek('catch')) {
          p++;
          handler = postfix();
        }
        return { t: 'try', body, handler };
      }
      if (tk.k === 'reduce') {
        p++;
        const srcE = postfix();
        take('as');
        const name = take('var').v;
        take('(');
        const init = pipe();
        take(';');
        const upd = pipe();
        take(')');
        return { t: 'reduce', src: srcE, name, init, upd };
      }
      if (tk.k === 'id') {
        p++;
        const args = [];
        if (peek('(')) {
          p++;
          args.push(pipe());
          while (peek(';')) {
            p++;
            args.push(pipe());
          }
          take(')');
        }
        if (tk.v === 'not' && !args.length) return { t: 'call', name: 'not', args };
        return { t: 'call', name: tk.v, args };
      }
      throw new JqError('syntax error, unexpected ' + (tk.k === 'eof' ? 'end of file' : JSON.stringify(tk.v !== undefined ? tk.v : tk.k)) + ' (Unix shell quoting issues?) at <top-level>, line 1:\n' + src);
    }
    const ast = pipe();
    if (!peek('eof')) throw new JqError('syntax error, unexpected ' + JSON.stringify(t[p].v !== undefined ? t[p].v : t[p].k) + ', expecting end of file (Unix shell quoting issues?) at <top-level>, line 1:\n' + src);
    return ast;
  }

  /* ---------------------------------- вычисление ---------------------------------- */
  function idx(v, k) {
    if (v === null || v === undefined) return null;
    if (typeof k === 'string') {
      if (typeOf(v) !== 'object') throw new JqError('Cannot index ' + typeOf(v) + ' with "' + k + '"');
      return v[k] === undefined ? null : v[k];
    }
    if (typeof k === 'number') {
      if (!Array.isArray(v)) throw new JqError('Cannot index ' + typeOf(v) + ' with number');
      const i = k < 0 ? v.length + k : Math.floor(k);
      return v[i] === undefined ? null : v[i];
    }
    throw new JqError('Cannot index ' + typeOf(v) + ' with ' + typeOf(k));
  }
  function iterOf(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') return Object.values(v);
    throw new JqError('Cannot iterate over ' + typeOf(v) + (v === null ? '' : ' (' + show(v) + ')'));
  }
  function binop(op, a, b) {
    switch (op) {
      case '==': return cmp(a, b) === 0;
      case '!=': return cmp(a, b) !== 0;
      case '<': return cmp(a, b) < 0;
      case '>': return cmp(a, b) > 0;
      case '<=': return cmp(a, b) <= 0;
      case '>=': return cmp(a, b) >= 0;
      case '+':
        if (a === null) return b;
        if (b === null) return a;
        if (typeof a === 'number' && typeof b === 'number') return a + b;
        if (typeof a === 'string' && typeof b === 'string') return a + b;
        if (Array.isArray(a) && Array.isArray(b)) return a.concat(b);
        if (typeOf(a) === 'object' && typeOf(b) === 'object') return Object.assign({}, a, b);
        throw new JqError(typeOf(a) + ' (' + show(a) + ') and ' + typeOf(b) + ' (' + show(b) + ') cannot be added');
      case '-':
        if (typeof a === 'number' && typeof b === 'number') return a - b;
        if (Array.isArray(a) && Array.isArray(b)) return a.filter((x) => !b.some((y) => cmp(x, y) === 0));
        throw new JqError(typeOf(a) + ' (' + show(a) + ') and ' + typeOf(b) + ' (' + show(b) + ') cannot be subtracted');
      case '*':
        if (typeof a === 'number' && typeof b === 'number') return a * b;
        if (typeOf(a) === 'object' && typeOf(b) === 'object') return deepMerge(a, b);
        if (typeof a === 'string' && typeof b === 'number') return b > 0 ? a.repeat(b) : null;
        throw new JqError(typeOf(a) + ' (' + show(a) + ') and ' + typeOf(b) + ' (' + show(b) + ') cannot be multiplied');
      case '/':
        if (typeof a === 'number' && typeof b === 'number') {
          if (b === 0) throw new JqError(typeOf(a) + ' (' + show(a) + ') and number (0) cannot be divided because the divisor is zero');
          return a / b;
        }
        if (typeof a === 'string' && typeof b === 'string') return a.split(b);
        throw new JqError(typeOf(a) + ' (' + show(a) + ') and ' + typeOf(b) + ' (' + show(b) + ') cannot be divided');
      case '%':
        if (typeof a === 'number' && typeof b === 'number') return Math.trunc(a) % Math.trunc(b);
        throw new JqError(typeOf(a) + ' and ' + typeOf(b) + ' cannot be divided');
    }
    throw new JqError('unknown operator ' + op);
  }
  function deepMerge(a, b) {
    const r = Object.assign({}, a);
    for (const [k, v] of Object.entries(b)) r[k] = typeOf(r[k]) === 'object' && typeOf(v) === 'object' ? deepMerge(r[k], v) : v;
    return r;
  }
  function getpath(v, path) {
    for (const k of path) {
      if (v === null || v === undefined) return null;
      if (typeof k === 'object' && k !== null) v = Array.isArray(v) ? v.slice(k.start === null ? 0 : k.start, k.end === null ? undefined : k.end) : null;
      else v = idx(v, k);
    }
    return v;
  }
  function setpath(v, path, val) {
    if (!path.length) return val;
    const [k, ...rest] = path;
    if (typeof k === 'string') {
      if (v !== null && v !== undefined && typeOf(v) !== 'object') throw new JqError('Cannot index ' + typeOf(v) + ' with "' + k + '"');
      const o = Object.assign({}, v || {});
      o[k] = setpath(o[k] === undefined ? null : o[k], rest, val);
      return o;
    }
    if (typeof k === 'number') {
      if (v !== null && v !== undefined && !Array.isArray(v)) throw new JqError('Cannot index ' + typeOf(v) + ' with number');
      const a = (v || []).slice();
      const i = k < 0 ? a.length + k : k;
      while (a.length < i) a.push(null);
      a[i] = setpath(a[i] === undefined ? null : a[i], rest, val);
      return a;
    }
    throw new JqError('Invalid path component');
  }
  function delpaths(v, paths) {
    const sorted = paths.slice().sort((a, b) => cmp(b, a));
    for (const pth of sorted) v = delpath(v, pth);
    return v;
  }
  function delpath(v, path) {
    if (v === null || v === undefined) return null;
    if (path.length === 1) {
      const k = path[0];
      if (Array.isArray(v)) {
        const a = v.slice();
        a.splice(k < 0 ? a.length + k : k, 1);
        return a;
      }
      const o = Object.assign({}, v);
      delete o[k];
      return o;
    }
    const [k, ...rest] = path;
    const child = idx(v, k);
    if (child === null) return v;
    if (Array.isArray(v)) {
      const a = v.slice();
      a[k] = delpath(child, rest);
      return a;
    }
    return Object.assign({}, v, { [k]: delpath(child, rest) });
  }
  function allPaths(v, pre, out, leafOnly) {
    if (Array.isArray(v)) v.forEach((x, i) => { if (!leafOnly || (x === null || typeof x !== 'object')) out.push(pre.concat(i)); allPaths(x, pre.concat(i), out, leafOnly); });
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) { const x = v[k]; if (!leafOnly || (x === null || typeof x !== 'object')) out.push(pre.concat(k)); allPaths(x, pre.concat(k), out, leafOnly); }
    return out;
  }
  function recurse(v, out) {
    out.push(v);
    if (Array.isArray(v)) for (const x of v) recurse(x, out);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) recurse(x, out);
    return out;
  }
  const tostr = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  const b64e = (s) => (K.util ? K.util.b64enc(s) : Buffer.from(s).toString('base64'));
  const b64d = (s) => {
    const r = K.util ? K.util.b64dec(String(s).trim()) : Buffer.from(s, 'base64').toString();
    if (r === null) throw new JqError(show(s) + ' is not valid base64 data');
    return r;
  };
  function fmt(name, v) {
    switch (name) {
      case '@text': return tostr(v);
      case '@json': return JSON.stringify(v);
      case '@base64': return b64e(tostr(v));
      case '@base64d': return b64d(tostr(v));
      case '@uri': return encodeURIComponent(tostr(v));
      case '@html': return tostr(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#39;').replace(/"/g, '&quot;');
      case '@sh': return (Array.isArray(v) ? v : [v]).map((x) => (typeof x === 'string' ? "'" + x.replace(/'/g, "'\\''") + "'" : JSON.stringify(x))).join(' ');
      case '@csv':
      case '@tsv':
        if (!Array.isArray(v)) throw new JqError(typeOf(v) + ' (' + show(v) + ') cannot be ' + (name === '@csv' ? 'csv' : 'tsv') + '-formatted, only an array can be');
        return v.map((x) => (typeof x === 'string' ? (name === '@csv' ? '"' + x.replace(/"/g, '""') + '"' : x.replace(/\\/g, '\\\\').replace(/\t/g, '\\t')) : x === null ? '' : String(x))).join(name === '@csv' ? ',' : '\t');
    }
    throw new JqError(name.slice(1) + ' is not a valid format');
  }

  function evalNode(n, input, env) {
    switch (n.t) {
      case 'id': return [input];
      case 'lit': return [n.v];
      case 'var':
        if (n.name === 'ENV' || n.name === '__loc__') return [n.name === 'ENV' ? env.$ENV || {} : { file: '<stdin>', line: 1 }];
        if (!(n.name in env)) throw new JqError('$' + n.name + ' is not defined');
        return [env[n.name]];
      case 'fmt': return [fmt(n.name, input)];
      case 'istr': {
        let acc = [''];
        for (const part of n.parts) {
          if (typeof part === 'string') acc = acc.map((a) => a + part);
          else {
            const vals = evalNode(part, input, env);
            const next = [];
            for (const a of acc) for (const v of vals) next.push(a + tostr(v));
            acc = next;
          }
        }
        return acc;
      }
      case 'field': return evalNode(n.of, input, env).map((v) => idx(v, n.name));
      case 'index': {
        const out = [];
        for (const v of evalNode(n.of, input, env)) for (const k of evalNode(n.idx, input, env)) out.push(idx(v, k));
        return out;
      }
      case 'slice': {
        const out = [];
        for (const v of evalNode(n.of, input, env)) {
          const from = n.from ? evalNode(n.from, input, env)[0] : null;
          const to = n.to ? evalNode(n.to, input, env)[0] : null;
          if (v === null) out.push(null);
          else out.push(v.slice(from === null ? 0 : from, to === null ? undefined : to));
        }
        return out;
      }
      case 'iter': {
        const out = [];
        for (const v of evalNode(n.of, input, env)) out.push(...iterOf(v));
        return out;
      }
      case 'try':
        try {
          return evalNode(n.body, input, env);
        } catch (e) {
          if (!(e instanceof JqError)) throw e;
          return n.handler ? evalNode(n.handler, e.message, env) : [];
        }
      case 'pipe': {
        const out = [];
        for (const v of evalNode(n.a, input, env)) out.push(...evalNode(n.b, v, env));
        return out;
      }
      case 'as': {
        const out = [];
        for (const v of evalNode(n.src, input, env)) out.push(...evalNode(n.body, input, Object.assign({}, env, { [n.name]: v })));
        return out;
      }
      case 'comma': return evalNode(n.a, input, env).concat(evalNode(n.b, input, env));
      case 'alt': {
        let a;
        try {
          a = evalNode(n.a, input, env).filter(truthy);
        } catch (e) {
          if (!(e instanceof JqError)) throw e;
          a = [];
        }
        return a.length ? a : evalNode(n.b, input, env);
      }
      case 'or': {
        const out = [];
        for (const a of evalNode(n.a, input, env)) {
          if (truthy(a)) out.push(true);
          else for (const b of evalNode(n.b, input, env)) out.push(truthy(b));
        }
        return out;
      }
      case 'and': {
        const out = [];
        for (const a of evalNode(n.a, input, env)) {
          if (!truthy(a)) out.push(false);
          else for (const b of evalNode(n.b, input, env)) out.push(truthy(b));
        }
        return out;
      }
      case 'bin': {
        const out = [];
        for (const b of evalNode(n.b, input, env)) for (const a of evalNode(n.a, input, env)) out.push(binop(n.op, a, b));
        return out;
      }
      case 'arr': return [n.e ? evalNode(n.e, input, env) : []];
      case 'obj': {
        let acc = [{}];
        for (const { key, val } of n.entries) {
          const next = [];
          for (const o of acc) for (const k of evalNode(key, input, env)) {
            if (typeof k !== 'string') throw new JqError('Object keys must be strings');
            for (const v of evalNode(val, input, env)) next.push(Object.assign({}, o, { [k]: v }));
          }
          acc = next;
        }
        return acc;
      }
      case 'if': {
        const out = [];
        for (const c of evalNode(n.cond, input, env)) out.push(...evalNode(truthy(c) ? n.then : n.els, input, env));
        return out;
      }
      case 'reduce': {
        let acc = evalNode(n.init, input, env)[0];
        for (const v of evalNode(n.src, input, env)) {
          const r = evalNode(n.upd, acc, Object.assign({}, env, { [n.name]: v }));
          acc = r.length ? r[r.length - 1] : null;
        }
        return [acc];
      }
      case 'assign': {
        const paths = pathsOf(n.a, input, env);
        if (n.op === '=') {
          const out = [];
          for (const v of evalNode(n.b, input, env)) {
            let r = input;
            for (const pth of paths) r = setpath(r, pth, clone(v));
            out.push(r);
          }
          return out;
        }
        if (n.op === '|=') {
          let r = input;
          const del = [];
          for (const pth of paths) {
            const nv = evalNode(n.b, getpath(r, pth), env);
            if (!nv.length) del.push(pth);
            else r = setpath(r, pth, nv[0]);
          }
          return [del.length ? delpaths(r, del) : r];
        }
        const op = n.op.slice(0, -1);
        const out = [];
        for (const v of evalNode(n.b, input, env)) {
          let r = input;
          for (const pth of paths) {
            const cur = getpath(r, pth);
            r = setpath(r, pth, op === '//' ? (truthy(cur) ? cur : v) : binop(op, cur, v));
          }
          out.push(r);
        }
        return out;
      }
      case 'call': return call(n, input, env);
    }
    throw new JqError('internal: ' + n.t);
  }

  /** Пути, которые выбирает выражение (для присваиваний, del, path). */
  function pathsOf(n, input, env, pre) {
    pre = pre || [];
    const here = () => getpath(input, pre);
    switch (n.t) {
      case 'id': return [pre];
      case 'field': return pathsOf(n.of, input, env, pre).map((p) => p.concat(n.name));
      case 'index': {
        const out = [];
        for (const p of pathsOf(n.of, input, env, pre)) for (const k of evalNode(n.idx, input, env)) out.push(p.concat(k));
        return out;
      }
      case 'slice': return pathsOf(n.of, input, env, pre).map((p) => p.concat({ start: n.from ? evalNode(n.from, input, env)[0] : null, end: n.to ? evalNode(n.to, input, env)[0] : null }));
      case 'iter': {
        const out = [];
        for (const p of pathsOf(n.of, input, env, pre)) {
          const v = getpath(input, p);
          if (Array.isArray(v)) v.forEach((_, i) => out.push(p.concat(i)));
          else if (v && typeof v === 'object') for (const k of Object.keys(v)) out.push(p.concat(k));
          else if (v !== null) throw new JqError('Cannot iterate over ' + typeOf(v));
        }
        return out;
      }
      case 'pipe': {
        const out = [];
        for (const p of pathsOf(n.a, input, env, pre)) out.push(...pathsOf(n.b, input, env, p));
        return out;
      }
      case 'comma': return pathsOf(n.a, input, env, pre).concat(pathsOf(n.b, input, env, pre));
      case 'try':
        try {
          return pathsOf(n.body, input, env, pre);
        } catch (e) {
          if (e instanceof JqError) return [];
          throw e;
        }
      case 'if': {
        const out = [];
        for (const c of evalNode(n.cond, here(), env)) out.push(...pathsOf(truthy(c) ? n.then : n.els, input, env, pre));
        return out;
      }
      case 'alt': {
        const a = pathsOf(n.a, input, env, pre).filter((p) => truthy(getpath(input, p)));
        return a.length ? a : pathsOf(n.b, input, env, pre);
      }
      case 'call': {
        if (n.name === 'select') return evalNode(n.args[0], here(), env).some(truthy) ? [pre] : [];
        if (n.name === 'empty') return [];
        if (n.name === 'recurse' && !n.args.length) return [pre].concat(allPaths(here(), pre, []));
        if (n.name === 'first' && n.args.length) return pathsOf(n.args[0], input, env, pre).slice(0, 1);
        if (n.name === 'last' && n.args.length) return pathsOf(n.args[0], input, env, pre).slice(-1);
        if (n.name === 'first' && !n.args.length) return [pre.concat(0)];
        if (n.name === 'last' && !n.args.length) return [pre.concat(-1)];
        if (n.name === 'getpath') return evalNode(n.args[0], here(), env).map((p) => pre.concat(p));
        if (n.name === 'paths') return allPaths(here(), pre, []);
        if (n.name === 'map') {
          const v = here();
          const out = [];
          iterOf(v).forEach((_, i) => out.push(...pathsOf(n.args[0], input, env, pre.concat(Array.isArray(v) ? i : Object.keys(v)[i]))));
          return out;
        }
        break;
      }
    }
    throw new JqError('Invalid path expression with result ' + show(evalNode(n, here(), env)[0]));
  }

  const ARITY = {};
  function call(n, input, env) {
    const A = n.args;
    const one = (i, v = input) => evalNode(A[i], v, env);
    const f1 = (i, v = input) => {
      const r = one(i, v);
      return r[0];
    };
    switch (n.name + '/' + A.length) {
      case 'empty/0': return [];
      case 'not/0': return [!truthy(input)];
      case 'length/0':
        if (input === null) return [0];
        if (typeof input === 'string' || Array.isArray(input)) return [input.length];
        if (typeof input === 'object') return [Object.keys(input).length];
        if (typeof input === 'number') return [Math.abs(input)];
        throw new JqError('boolean (' + input + ') has no length');
      case 'utf8bytelength/0': return [new TextEncoder().encode(String(input)).length];
      case 'keys/0':
      case 'keys_unsorted/0':
        if (Array.isArray(input)) return [input.map((_, i) => i)];
        if (typeOf(input) !== 'object') throw new JqError(typeOf(input) + ' (' + show(input) + ') has no keys');
        return [n.name === 'keys' ? Object.keys(input).sort() : Object.keys(input)];
      case 'values/0': return input === null ? [] : [input];
      case 'has/1': {
        const k = f1(0);
        return [Array.isArray(input) ? k >= 0 && k < input.length : typeOf(input) === 'object' ? Object.prototype.hasOwnProperty.call(input, k) : (() => { throw new JqError('Cannot check whether ' + typeOf(input) + ' has a key'); })()];
      }
      case 'in/1': return [(() => { const o = f1(0); return Array.isArray(o) ? input >= 0 && input < o.length : Object.prototype.hasOwnProperty.call(o, input); })()];
      case 'select/1': return one(0).some(truthy) ? [input] : [];
      case 'map/1': {
        const out = [];
        for (const x of iterOf(input)) out.push(...one(0, x));
        return [out];
      }
      case 'map_values/1': {
        if (Array.isArray(input)) return [input.map((x) => one(0, x)[0]).filter((x) => x !== undefined)];
        const o = {};
        for (const [k, v] of Object.entries(input || {})) {
          const r = one(0, v);
          if (r.length) o[k] = r[0];
        }
        return [o];
      }
      case 'to_entries/0': return [Object.entries(input || {}).map(([key, value]) => ({ key, value }))];
      case 'from_entries/0': {
        const o = {};
        for (const e of input || []) {
          const k = e.key !== undefined ? e.key : e.k !== undefined ? e.k : e.name !== undefined ? e.name : e.Name !== undefined ? e.Name : e.Key;
          o[typeof k === 'string' ? k : JSON.stringify(k)] = e.value !== undefined ? e.value : e.v !== undefined ? e.v : e.Value !== undefined ? e.Value : null;
        }
        return [o];
      }
      case 'with_entries/1': {
        const ent = Object.entries(input || {}).map(([key, value]) => ({ key, value }));
        const out = [];
        for (const e of ent) out.push(...one(0, e));
        return call({ name: 'from_entries', args: [] }, out, env);
      }
      case 'add/0': {
        const arr = iterOf(input);
        return [arr.reduce((a, b) => (a === undefined ? b : binop('+', a, b)), undefined) ?? null];
      }
      case 'add/1': {
        const arr = one(0);
        return [arr.reduce((a, b) => (a === undefined ? b : binop('+', a, b)), undefined) ?? null];
      }
      case 'any/0': return [iterOf(input).some(truthy)];
      case 'all/0': return [iterOf(input).every(truthy)];
      case 'any/1': return [iterOf(input).some((x) => one(0, x).some(truthy))];
      case 'all/1': return [iterOf(input).every((x) => one(0, x).every(truthy))];
      case 'range/1': {
        const out = [];
        for (let i = 0; i < f1(0); i++) out.push(i);
        return out;
      }
      case 'range/2': {
        const out = [];
        for (let i = f1(0); i < f1(1); i++) out.push(i);
        return out;
      }
      case 'floor/0': return [Math.floor(input)];
      case 'sqrt/0': return [Math.sqrt(input)];
      case 'round/0': return [Math.round(input)];
      case 'ceil/0': return [Math.ceil(input)];
      case 'sort/0': return [iterOf(input).slice().sort(cmp)];
      case 'sort_by/1': return [iterOf(input).map((x) => [one(0, x), x]).sort((a, b) => cmp(a[0], b[0])).map((x) => x[1])];
      case 'group_by/1': {
        const s = iterOf(input).map((x) => [one(0, x), x]).sort((a, b) => cmp(a[0], b[0]));
        const out = [];
        for (const [k, x] of s) {
          if (out.length && cmp(out[out.length - 1].k, k) === 0) out[out.length - 1].v.push(x);
          else out.push({ k, v: [x] });
        }
        return [out.map((g) => g.v)];
      }
      case 'unique/0': return [iterOf(input).slice().sort(cmp).filter((x, i, a) => i === 0 || cmp(a[i - 1], x) !== 0)];
      case 'unique_by/1': {
        const s = iterOf(input).map((x) => [one(0, x), x]).sort((a, b) => cmp(a[0], b[0]));
        return [s.filter((x, i) => i === 0 || cmp(s[i - 1][0], x[0]) !== 0).map((x) => x[1])];
      }
      case 'min/0': return [iterOf(input).slice().sort(cmp)[0] ?? null];
      case 'max/0': return [iterOf(input).slice().sort(cmp).pop() ?? null];
      case 'min_by/1': return [iterOf(input).map((x) => [one(0, x), x]).sort((a, b) => cmp(a[0], b[0])).map((x) => x[1])[0] ?? null];
      case 'max_by/1': return [iterOf(input).map((x) => [one(0, x), x]).sort((a, b) => cmp(a[0], b[0])).map((x) => x[1]).pop() ?? null];
      case 'first/0': return [idx(input, 0)];
      case 'last/0': return [idx(input, -1)];
      case 'first/1': return one(0).slice(0, 1);
      case 'last/1': return one(0).slice(-1);
      case 'limit/2': return one(1).slice(0, Math.max(0, f1(0)));
      case 'nth/1': return [idx(input, f1(0))];
      case 'reverse/0': return [typeof input === 'string' ? input.split('').reverse().join('') : input === null ? [] : input.slice().reverse()];
      case 'tostring/0': return [tostr(input)];
      case 'tonumber/0': {
        const v = Number(input);
        if (typeof input !== 'number' && (typeof input !== 'string' || input.trim() === '' || Number.isNaN(v))) throw new JqError('Cannot parse ' + show(input) + ' as JSON');
        return [v];
      }
      case 'tojson/0': return [JSON.stringify(input)];
      case 'fromjson/0':
        try {
          return [JSON.parse(input)];
        } catch (e) {
          throw new JqError(show(input) + ' (while parsing \'' + input + '\')');
        }
      case 'type/0': return [typeOf(input)];
      case 'arrays/0': return Array.isArray(input) ? [input] : [];
      case 'objects/0': return typeOf(input) === 'object' ? [input] : [];
      case 'strings/0': return typeof input === 'string' ? [input] : [];
      case 'numbers/0': return typeof input === 'number' ? [input] : [];
      case 'booleans/0': return typeof input === 'boolean' ? [input] : [];
      case 'nulls/0': return input === null ? [input] : [];
      case 'scalars/0': return input === null || typeof input !== 'object' ? [input] : [];
      case 'iterables/0': return input && typeof input === 'object' ? [input] : [];
      case 'join/1': {
        const sep = f1(0);
        return [iterOf(input).map((x) => (x === null ? '' : typeof x === 'object' ? (() => { throw new JqError('Cannot join with ' + typeOf(x)); })() : String(x))).join(sep)];
      }
      case 'split/1': return [String(input).split(f1(0))];
      case 'splits/1': return String(input).split(new RegExp(f1(0)));
      case 'test/1':
      case 'test/2': return [new RegExp(f1(0), A[1] ? String(f1(1)).replace(/[^gimsuy]/g, '') : '').test(String(input))];
      case 'match/1': {
        const m = new RegExp(f1(0)).exec(String(input));
        return m ? [{ offset: m.index, length: m[0].length, string: m[0], captures: m.slice(1).map((s) => ({ string: s ?? null })) }] : [];
      }
      case 'capture/1': {
        const m = new RegExp(f1(0)).exec(String(input));
        return m ? [Object.assign({}, m.groups)] : [];
      }
      case 'sub/2': return [String(input).replace(new RegExp(f1(0)), f1(1))];
      case 'gsub/2': return [String(input).replace(new RegExp(f1(0), 'g'), f1(1))];
      case 'ascii_downcase/0': return [String(input).toLowerCase()];
      case 'ascii_upcase/0': return [String(input).toUpperCase()];
      case 'startswith/1':
        if (typeof input !== 'string') throw new JqError('startswith() requires string inputs');
        return [input.startsWith(f1(0))];
      case 'endswith/1':
        if (typeof input !== 'string') throw new JqError('endswith() requires string inputs');
        return [input.endsWith(f1(0))];
      case 'ltrimstr/1': {
        const s = f1(0);
        return [typeof input === 'string' && input.startsWith(s) ? input.slice(s.length) : input];
      }
      case 'rtrimstr/1': {
        const s = f1(0);
        return [typeof input === 'string' && s && input.endsWith(s) ? input.slice(0, -s.length) : input];
      }
      case 'trim/0': return [String(input).trim()];
      case 'contains/1': return [contains(input, f1(0))];
      case 'inside/1': return [contains(f1(0), input)];
      case 'index/1': {
        const s = f1(0);
        const i = typeof input === 'string' ? input.indexOf(s) : -1;
        return [i < 0 ? null : i];
      }
      case 'recurse/0': return recurse(input, []);
      case 'recurse/1': {
        const out = [];
        const go = (v) => {
          out.push(v);
          for (const x of one(0, v)) if (x !== null) go(x);
        };
        go(input);
        return out;
      }
      case 'paths/0': return allPaths(input, [], []);
      case 'paths/1': return allPaths(input, [], []).filter((p) => one(0, getpath(input, p)).some(truthy));
      case 'leaf_paths/0': return allPaths(input, [], [], true);
      case 'path/1': return pathsOf(A[0], input, env);
      case 'getpath/1': return [getpath(input, f1(0))];
      case 'setpath/2': return [setpath(input, f1(0), f1(1))];
      case 'del/1': return [delpaths(input, pathsOf(A[0], input, env))];
      case 'delpaths/1': return [delpaths(input, f1(0))];
      case 'to_number/0': return [Number(input)];
      case 'env/0': return [env.$ENV || {}];
      case 'error/0': throw new JqError(tostr(input));
      case 'error/1': throw new JqError(tostr(f1(0)));
      case 'ascii/0': return [String.fromCharCode(input)];
      case 'explode/0': return [Array.from(String(input)).map((c) => c.codePointAt(0))];
      case 'implode/0': return [String.fromCodePoint(...input)];
      case 'tostream/0': return allPaths(input, [], [], true).map((p) => [p, getpath(input, p)]);
      case 'input_line_number/0': return [0];
      case 'now/0': return [Math.floor(Date.now() / 1000)];
      case 'isempty/1': return [one(0).length === 0];
      case 'splits/2': return String(input).split(new RegExp(f1(0)));
      case 'ltrimstr/0': return [input];
      case 'base64d/0': return [b64d(input)];
      case 'base64/0': return [b64e(tostr(input))];
      case 'flatten/0':
      case 'flatten/1': {
        const depth = A.length ? f1(0) : 1e9;
        const fl = (a, d) => a.reduce((r, x) => (Array.isArray(x) && d > 0 ? r.concat(fl(x, d - 1)) : r.concat([x])), []);
        return [fl(iterOf(input), depth)];
      }
      case 'abs/0': return [Math.abs(input)];
      case 'debug/0': return [input];
      case 'halt/0': return [];
      case 'input/0':
      case 'inputs/0': return [];
      case 'splits/0': return [input];
    }
    if (ARITY[n.name] === undefined) throw new JqError(n.name + '/' + A.length + ' is not defined at <top-level>, line 1:');
    return [];
  }
  function contains(a, b) {
    if (typeOf(a) !== typeOf(b)) throw new JqError(typeOf(a) + ' (' + show(a) + ') and ' + typeOf(b) + ' (' + show(b) + ') cannot have their containment checked');
    if (typeof a === 'string') return a.includes(b);
    if (Array.isArray(a)) return b.every((y) => a.some((x) => typeOf(x) === typeOf(y) && contains(x, y)));
    if (a && typeof a === 'object') return Object.keys(b).every((k) => k in a && typeOf(a[k]) === typeOf(b[k]) && contains(a[k], b[k]));
    return cmp(a, b) === 0;
  }

  function compile(src) {
    const ast = parse(src.trim() === '' ? '.' : src);
    return (input, vars) => evalNode(ast, input === undefined ? null : input, vars || {});
  }

  /* ------------------------------------ вывод ------------------------------------- */
  function jsonText(v, compact, sortKeys, indent) {
    const ind = indent === undefined ? 2 : indent;
    const norm = sortKeys ? K.util.sortKeys(v) : v;
    if (compact || ind === 0) return JSON.stringify(norm === undefined ? null : norm);
    return JSON.stringify(norm === undefined ? null : norm, null, ind);
  }
  function parseJsonStream(text) {
    const out = [];
    let i = 0;
    const s = text;
    while (i < s.length) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (i >= s.length) break;
      // находим конец значения
      let j = i;
      if (s[i] === '{' || s[i] === '[') {
        let depth = 0;
        let inStr = false;
        for (; j < s.length; j++) {
          const ch = s[j];
          if (inStr) {
            if (ch === '\\') j++;
            else if (ch === '"') inStr = false;
          } else if (ch === '"') inStr = true;
          else if (ch === '{' || ch === '[') depth++;
          else if (ch === '}' || ch === ']') {
            depth--;
            if (depth === 0) {
              j++;
              break;
            }
          }
        }
      } else if (s[i] === '"') {
        j = i + 1;
        while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
        j++;
      } else {
        while (j < s.length && !/[\s{[]/.test(s[j])) j++;
      }
      const chunk = s.slice(i, j);
      try {
        out.push(JSON.parse(chunk));
      } catch (e) {
        const line = s.slice(0, j).split('\n').length;
        if (j >= s.length) throw new JqError('Unfinished JSON term at EOF at line ' + line + ', column 0');
        throw new JqError('Invalid numeric literal at line ' + line + ', column ' + (j - s.lastIndexOf('\n', j - 1)));
      }
      i = j;
    }
    return out;
  }

  /** Запуск jq или yq из терминала. */
  function run(name, argv, io, fs, P, envVars) {
    const isYq = name === 'yq';
    const args = argv.slice(1);
    const opt = { raw: isYq, compact: false, nullIn: false, slurp: false, exit: false, join: false, sort: false, inPlace: false, outFmt: isYq ? 'yaml' : 'json', indent: 2, tab: false };
    const vars = { $ENV: Object.assign({}, envVars || {}) };
    let filter = null;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (isYq && files.length === 0 && filter === null && (a === 'e' || a === 'eval' || a === 'eval-all' || a === 'ea')) continue;
      if (a === '--arg') {
        vars[args[i + 1]] = args[i + 2];
        i += 2;
      } else if (a === '--argjson') {
        try {
          vars[args[i + 1]] = JSON.parse(args[i + 2]);
        } catch (e) {
          io.err(name + ': Invalid JSON text passed to --argjson\n');
          return 2;
        }
        i += 2;
      } else if (a === '-o' || a === '--output-format' || a === '-p' || a === '--input-format') {
        if (a === '-o' || a === '--output-format') opt.outFmt = args[i + 1];
        i++;
      } else if (/^(-o=|--output-format=)/.test(a)) opt.outFmt = a.split('=')[1];
      else if (a === '-I' || a === '--indent') {
        opt.indent = Number(args[++i]);
      } else if (/^--indent=/.test(a)) opt.indent = Number(a.split('=')[1]);
      else if (a === '--tab') opt.tab = true;
      else if (a === '--raw-output' || a === '--raw-output0') opt.raw = true;
      else if (a === '--compact-output') opt.compact = true;
      else if (a === '--null-input') opt.nullIn = true;
      else if (a === '--slurp') opt.slurp = true;
      else if (a === '--exit-status') opt.exit = true;
      else if (a === '--join-output') opt.join = opt.raw = true;
      else if (a === '--sort-keys') opt.sort = true;
      else if (a === '--inplace') opt.inPlace = true;
      else if (a === '--help' || a === '-h') {
        io.out(isYq ? 'Usage:\n  yq [flags]\n  yq [command]\n\nExamples:\n\n# yq tries to auto-detect the file format based off the extension, and defaults to YAML if it\'s unknown (or piping through STDIN)\n# Use the \'-p/--input-format\' flag to specify a format type.\ncat file.xml | yq -p xml\n\n# read the "stuff" node from "myfile.yml"\nyq \'.stuff\' < myfile.yml\n\n# update myfile.yml in place\nyq -i \'.stuff = "foo"\' myfile.yml\n' : 'Usage:\tjq [OPTIONS] FILTER [FILES...]\n\n  -n, --null-input          use `null` as the single input value;\n  -r, --raw-output          output strings without escapes and quotes;\n  -j, --join-output         implies -r and output without newline after each output;\n  -c, --compact-output      compact instead of pretty-printed output;\n  -s, --slurp               read all inputs into an array and use it as the single input value;\n  -S, --sort-keys           sort keys of each object on output;\n  -e, --exit-status         set exit status code based on the output;\n      --arg name value      set $name to the string value;\n      --argjson name value  set $name to the JSON value;\n');
        return 0;
      } else if (a === '--version' || a === '-V') {
        io.out(isYq ? 'yq (https://github.com/mikefarah/yq/) version v4.47.2\n' : 'jq-1.7.1\n');
        return 0;
      } else if (/^-[a-zA-Z]+$/.test(a) && a !== '-') {
        for (const ch of a.slice(1)) {
          if (ch === 'r') opt.raw = true;
          else if (ch === 'c') opt.compact = true;
          else if (ch === 'n') opt.nullIn = true;
          else if (ch === 's') opt.slurp = true;
          else if (ch === 'e') opt.exit = isYq ? opt.exit : true;
          else if (ch === 'j') opt.join = opt.raw = true;
          else if (ch === 'S') opt.sort = true;
          else if (ch === 'i' && isYq) opt.inPlace = true;
          else if (ch === 'M' || ch === 'C' || ch === 'P') continue;
          else {
            io.err(isYq ? 'Error: unknown shorthand flag: \'' + ch + '\' in ' + a + '\n' : 'jq: Unknown option: ' + a + '\nUse jq --help for help with command-line options,\nor see the jq manpage, or online docs  at https://jqlang.org\n');
            return 2;
          }
        }
      } else if (filter === null) filter = a;
      else files.push(a);
    }
    if (filter === null) {
      if (isYq) filter = '.';
      else {
        io.err('Usage:\tjq [OPTIONS] FILTER [FILES...]\n\tjq [OPTIONS] --args FILTER [ARGUMENTS...]\n\tjq [OPTIONS] --jsonargs FILTER [JSON_VALUES...]\n\nUse jq --help for help with command-line options,\nor see the jq manpage, or online docs  at https://jqlang.org\n');
        return 2;
      }
    }
    // yq: если «фильтр» — существующий файл и других файлов нет, это файл
    if (isYq && files.length === 0 && filter !== '.' && fs.read(P(filter)) !== null && !/^[.\[{]/.test(filter)) {
      files.push(filter);
      filter = '.';
    }
    let prog;
    try {
      prog = compile(filter);
    } catch (e) {
      if (!(e instanceof JqError)) throw e;
      io.err(isYq ? 'Error: ' + e.message.split('\n')[0] + '\n' : 'jq: error: ' + e.message + '\njq: 1 compile error\n');
      return 3;
    }
    // входные данные
    const sources = files.length ? files.map((f) => [f, fs.read(P(f))]) : [[null, io.stdin || '']];
    let code = 0;
    const emitAll = [];
    for (const [fname, text] of sources) {
      if (text === null) {
        io.err(isYq ? 'Error: open ' + fname + ': no such file or directory\n' : 'jq: error: Could not open ' + fname + ': No such file or directory\n');
        code = 2;
        continue;
      }
      let inputs;
      try {
        if (opt.nullIn) inputs = [null];
        else if (isYq) {
          const t = text.trim();
          inputs = t.startsWith('{') || t.startsWith('[') ? parseJsonStream(text) : DV.yaml.parseAll(text).filter((d) => d !== undefined);
          if (!inputs.length) inputs = [null];
        } else inputs = parseJsonStream(text);
      } catch (e) {
        io.err(isYq ? 'Error: bad file \'' + (fname || '-') + '\': yaml: ' + e.message + '\n' : 'jq: error (at ' + (fname || '<stdin>') + ':' + Math.max(1, (text.match(/\n/g) || []).length) + '): ' + e.message + '\n');
        return 2;
      }
      if (opt.slurp) inputs = [inputs];
      const results = [];
      for (const inp of inputs) {
        try {
          results.push(...prog(inp, vars));
        } catch (e) {
          if (!(e instanceof JqError)) throw e;
          io.err(isYq ? 'Error: ' + e.message + '\n' : 'jq: error (at ' + (fname || '<stdin>') + ':0): ' + e.message + '\n');
          code = 5;
        }
      }
      if (opt.inPlace && fname) {
        fs.write(P(fname), results.map((r) => fmtOut(r, opt, true)).join(isYq && opt.outFmt !== 'json' ? '---\n' : ''));
        continue;
      }
      emitAll.push(...results);
    }
    let text = '';
    emitAll.forEach((r, i) => {
      if (isYq && opt.outFmt !== 'json' && opt.outFmt !== 'j' && i > 0 && r && typeof r === 'object' && emitAll.length > 1 && files.length <= 1 && filter === '.') text += '---\n';
      text += fmtOut(r, opt, false);
    });
    io.out(text);
    if (opt.exit && code === 0) {
      if (!emitAll.length) return 4;
      const last = emitAll[emitAll.length - 1];
      return last === null || last === false ? 1 : 0;
    }
    return code;
  }
  function fmtOut(v, opt, inPlace) {
    const isYaml = opt.outFmt === 'yaml' || opt.outFmt === 'y';
    if (typeof v === 'string' && opt.raw && !inPlace) return v + (opt.join ? '' : '\n');
    if (isYaml) {
      if (v === null || typeof v !== 'object') return (v === null ? 'null' : typeof v === 'string' ? v : String(v)) + '\n';
      if (Array.isArray(v) && !v.length) return '[]\n';
      if (!Array.isArray(v) && !Object.keys(v).length) return '{}\n';
      return DV.yaml.stringify(v);
    }
    return jsonText(v, opt.compact, opt.sort, opt.tab ? '\t' : opt.indent) + (opt.join ? '' : '\n');
  }

  K.jq = { compile, run, Error: JqError, parseJsonStream };
})(typeof window !== 'undefined' ? window : globalThis);
