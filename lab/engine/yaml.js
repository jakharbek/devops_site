/* =====================================================================================
 * DV.yaml — YAML для эмулятора Kubernetes: разбор манифестов и вывод -o yaml.
 *
 * Поддерживается то, что встречается в манифестах Kubernetes: отображения и списки блоками
 * (в том числе список на уровне ключа: «containers:\n- name: x»), скаляры без кавычек, в
 * одинарных и двойных кавычках, потоковые [a, b] и {a: 1}, блочные строки | |- > >-, комментарии,
 * несколько документов через ---. Ошибки — с номером строки и в словах настоящего kubectl
 * (sigs.k8s.io/yaml): «yaml: line 7: mapping values are not allowed in this context».
 *
 *   DV.yaml.parseAll(text)  → [объект, …]  (пустые документы пропускаются)
 *   DV.yaml.parse(text)     → первый документ
 *   DV.yaml.stringify(obj)  → текст, ключи по алфавиту — как у kubectl get -o yaml
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});

  class YAMLError extends Error {
    constructor(line, msg) {
      super('yaml: line ' + line + ': ' + msg);
      this.line = line;
      this.yaml = true;
    }
  }

  /** Убирает комментарий: # в начале строки или после пробела, не внутри кавычек. */
  function stripComment(s) {
    let q = null;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (q) {
        if (ch === '\\' && q === '"') i++;
        else if (ch === q) q = null;
      } else if (ch === '"' || ch === "'") {
        // кавычка открывает строку только в начале значения
        const prev = s.slice(0, i).trimEnd();
        if (prev === '' || /[:\-\[{,]$/.test(prev)) q = ch;
      } else if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i);
    }
    return s;
  }

  function splitDocs(text) {
    const docs = [];
    let cur = [];
    let start = 1;
    const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
    lines.forEach((ln, i) => {
      if (/^---(\s|$)/.test(ln)) {
        docs.push({ lines: cur, start });
        cur = [];
        start = i + 2;
        const rest = ln.slice(3).trim();
        if (rest && !rest.startsWith('#')) cur.push(rest);
        else cur.push('');
        start = i + 1;
        return;
      }
      if (/^\.\.\.\s*$/.test(ln)) return;
      cur.push(ln);
    });
    docs.push({ lines: cur, start });
    return docs;
  }

  /* --------------------------------- скаляры ---------------------------------------- */
  function plain(s, line) {
    if (s === '' || s === '~' || /^(null|Null|NULL)$/.test(s)) return null;
    if (/^(true|True|TRUE)$/.test(s)) return true;
    if (/^(false|False|FALSE)$/.test(s)) return false;
    if (/^[-+]?(0|[1-9][0-9]*)$/.test(s)) return Number(s);
    if (/^0o[0-7]+$/.test(s)) return parseInt(s.slice(2), 8);
    if (/^0x[0-9a-fA-F]+$/.test(s)) return parseInt(s, 16);
    if (/^[-+]?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?$/.test(s)) return Number(s);
    if (/^[-+]?\.(inf|Inf|INF)$/.test(s)) return s[0] === '-' ? -Infinity : Infinity;
    if (/^[&*!]/.test(s) && !/^!!(str|int)/.test(s)) throw new YAMLError(line, 'anchors, aliases and tags are not supported here');
    if (/^[@`]/.test(s)) throw new YAMLError(line, 'found character that cannot start any token');
    if (/^[|>]/.test(s)) throw new YAMLError(line, 'did not find expected key');
    return s;
  }

  function unquote(s, line) {
    const q = s[0];
    let i = 1;
    let out = '';
    while (i < s.length) {
      const ch = s[i];
      if (q === "'" && ch === "'") {
        if (s[i + 1] === "'") {
          out += "'";
          i += 2;
          continue;
        }
        return { value: out, rest: s.slice(i + 1) };
      }
      if (q === '"' && ch === '\\') {
        const n = s[i + 1];
        out += { n: '\n', t: '\t', '"': '"', '\\': '\\', '/': '/', r: '\r', '0': '\0' }[n] !== undefined ? { n: '\n', t: '\t', '"': '"', '\\': '\\', '/': '/', r: '\r', '0': '\0' }[n] : n;
        i += 2;
        continue;
      }
      if (q === '"' && ch === '"') return { value: out, rest: s.slice(i + 1) };
      out += ch;
      i++;
    }
    throw new YAMLError(line, 'found unexpected end of stream');
  }

  /** Значение после «ключ:» или «- » в одной строке (без вложенного блока). */
  function inlineValue(s, line) {
    s = s.trim();
    if (s === '') return null;
    if (s[0] === '"' || s[0] === "'") {
      const r = unquote(s, line);
      const rest = r.rest.trim();
      if (rest) {
        if (/^:(\s|$)/.test(rest)) throw new YAMLError(line, 'mapping values are not allowed in this context');
        throw new YAMLError(line, 'did not find expected key');
      }
      return r.value;
    }
    if (s[0] === '[' || s[0] === '{') return flow(s, line);
    if (/:\s/.test(s) || /:$/.test(s)) throw new YAMLError(line, 'mapping values are not allowed in this context');
    if (s.startsWith('- ')) throw new YAMLError(line, 'block sequence entries are not allowed in this context');
    return plain(s, line);
  }

  /** Потоковая запись: [a, "b", {c: 1}] и {a: 1, b: [x]}. */
  function flow(s, line) {
    let i = 0;
    const ws = () => {
      while (i < s.length && /\s/.test(s[i])) i++;
    };
    function val() {
      ws();
      const ch = s[i];
      if (ch === '[') {
        i++;
        const arr = [];
        ws();
        if (s[i] === ']') {
          i++;
          return arr;
        }
        for (;;) {
          arr.push(val());
          ws();
          if (s[i] === ',') {
            i++;
            ws();
            if (s[i] === ']') {
              i++;
              return arr;
            }
            continue;
          }
          if (s[i] === ']') {
            i++;
            return arr;
          }
          throw new YAMLError(line, "did not find expected ',' or ']'");
        }
      }
      if (ch === '{') {
        i++;
        const obj = {};
        ws();
        if (s[i] === '}') {
          i++;
          return obj;
        }
        for (;;) {
          ws();
          const k = scalarTok(true);
          ws();
          if (s[i] !== ':') throw new YAMLError(line, "did not find expected ',' or '}'");
          i++;
          obj[String(k)] = val();
          ws();
          if (s[i] === ',') {
            i++;
            continue;
          }
          if (s[i] === '}') {
            i++;
            return obj;
          }
          throw new YAMLError(line, "did not find expected ',' or '}'");
        }
      }
      return scalarTok(false);
    }
    function scalarTok(isKey) {
      ws();
      if (s[i] === '"' || s[i] === "'") {
        const r = unquote(s.slice(i), line);
        i = s.length - r.rest.length;
        return r.value;
      }
      let j = i;
      while (j < s.length && !/[,\]}]/.test(s[j]) && !(isKey && s[j] === ':' && /[\s]/.test(s[j + 1] || ' '))) j++;
      const tok = s.slice(i, j).trim();
      i = j;
      return isKey ? tok : plain(tok, line);
    }
    const v = val();
    ws();
    if (i < s.length) throw new YAMLError(line, 'did not find expected <document start>');
    return v;
  }

  /* --------------------------------- блоки ------------------------------------------ */
  function parseDoc(rawLines, startLine) {
    const lines = [];
    rawLines.forEach((raw, idx) => {
      const n = startLine + idx;
      if (/^\s*\t/.test(raw) || /^\t/.test(raw)) {
        const lead = raw.match(/^[ \t]*/)[0];
        if (lead.includes('\t') && raw.trim()) throw new YAMLError(n, 'found character that cannot start any token');
      }
      lines.push({ raw, n });
    });
    // строки без комментариев; пустые помечены
    const L = lines.map((l) => {
      const t = stripComment(l.raw).replace(/\s+$/, '');
      const ind = t.match(/^ */)[0].length;
      return { n: l.n, raw: l.raw, ind, text: t.slice(ind), empty: t.trim() === '' };
    });
    let pos = 0;
    const skip = () => {
      while (pos < L.length && L[pos].empty) pos++;
    };
    const peek = () => {
      skip();
      return L[pos];
    };

    function isSeqItem(t) {
      return t === '-' || t.startsWith('- ');
    }
    function keyMatch(t) {
      // "ключ": значение | 'ключ': значение | ключ: значение
      let m = /^"((?:[^"\\]|\\.)*)"\s*:(\s+|$)(.*)$/.exec(t) || /^'((?:[^']|'')*)'\s*:(\s+|$)(.*)$/.exec(t);
      if (m) return { key: m[1], rest: m[3] };
      if (t[0] === '[' || t[0] === '{' || t[0] === '"' || t[0] === "'") return null;
      m = /^([^:#][^:]*?|[^:#]*?:[^\s][^:]*?)\s*:(\s+|$)(.*)$/.exec(t);
      if (m) return { key: m[1], rest: m[3] };
      return null;
    }

    function block(ind) {
      const l = peek();
      if (!l) return null;
      if (isSeqItem(l.text)) return seq(l.ind);
      if (keyMatch(l.text)) return map(l.ind);
      // скаляр (возможно, многострочный plain)
      pos++;
      let s = l.text;
      while (peek() && L[pos].ind > ind - 1 && L[pos].ind >= l.ind && !keyMatch(L[pos].text) && !isSeqItem(L[pos].text)) {
        s += ' ' + L[pos].text;
        pos++;
      }
      return inlineValue(s, l.n);
    }

    function blockScalar(header, parentInd, line) {
      const style = header[0];
      const chomp = header.includes('-') ? 'strip' : header.includes('+') ? 'keep' : 'clip';
      const explicit = /\d/.test(header) ? Number(header.match(/\d/)[0]) : 0;
      const out = [];
      let ind = explicit ? parentInd + explicit : -1;
      while (pos < L.length) {
        const r = L[pos].raw.replace(/\s+$/, '');
        if (r.trim() === '') {
          out.push('');
          pos++;
          continue;
        }
        const ri = r.match(/^ */)[0].length;
        if (ind < 0) {
          if (ri <= parentInd) break;
          ind = ri;
        }
        if (ri < ind) break;
        out.push(r.slice(ind));
        pos++;
      }
      // хвостовые пустые строки
      let tail = 0;
      while (out.length && out[out.length - 1] === '') {
        out.pop();
        tail++;
      }
      let text;
      if (style === '|') text = out.join('\n');
      else {
        text = '';
        out.forEach((ln, i) => {
          if (i === 0) text = ln;
          else if (ln === '' ) text += '\n';
          else if (out[i - 1] === '' || /^\s/.test(ln)) text += ln;
          else text += ' ' + ln;
        });
      }
      if (chomp === 'clip') text += out.length ? '\n' : '';
      else if (chomp === 'keep') text += '\n' + '\n'.repeat(tail);
      if (line && !out.length && chomp !== 'keep') return '';
      return text;
    }

    function valueAfter(rest, ownInd, line, inSeq) {
      rest = rest.trim();
      if (/^[|>][-+0-9]*$/.test(rest)) return blockScalar(rest, ownInd, line);
      if (rest === '') {
        const nx = peek();
        if (!nx) return null;
        if (nx.ind > ownInd) return block(nx.ind);
        if (nx.ind === ownInd && isSeqItem(nx.text) && !inSeq) return seq(ownInd);
        return null;
      }
      if ((rest[0] === '[' || rest[0] === '{') && !balanced(rest)) {
        // потоковая запись на нескольких строках
        let s = rest;
        while (pos < L.length && !balanced(s)) {
          if (!L[pos].empty) s += ' ' + L[pos].text;
          pos++;
        }
        return flow(s, line);
      }
      const v = inlineValue(rest, line);
      // продолжение plain-строки на следующих строках с большим отступом
      if (typeof v === 'string' && rest[0] !== '"' && rest[0] !== "'") {
        let s = v;
        while (peek() && L[pos].ind > ownInd && !keyMatch(L[pos].text) && !isSeqItem(L[pos].text)) {
          s += ' ' + L[pos].text;
          pos++;
        }
        return s;
      }
      return v;
    }

    function balanced(s) {
      let d = 0;
      let q = null;
      for (const ch of s) {
        if (q) {
          if (ch === q) q = null;
        } else if (ch === '"' || ch === "'") q = ch;
        else if (ch === '[' || ch === '{') d++;
        else if (ch === ']' || ch === '}') d--;
      }
      return d <= 0;
    }

    function map(ind) {
      const obj = {};
      for (;;) {
        const l = peek();
        if (!l || l.ind < ind) break;
        if (l.ind > ind) throw new YAMLError(l.n, 'mapping values are not allowed in this context');
        if (isSeqItem(l.text)) {
          throw new YAMLError(l.n, 'did not find expected key');
        }
        const km = keyMatch(l.text);
        if (!km) {
          throw new YAMLError(l.n, 'could not find expected \':\'');
        }
        pos++;
        if (Object.prototype.hasOwnProperty.call(obj, km.key)) throw new YAMLError(l.n, 'key "' + km.key + '" already set in map');
        obj[km.key] = valueAfter(km.rest, ind, l.n, false);
        const nx = peek();
        if (nx && nx.ind > ind) {
          throw new YAMLError(nx.n, keyMatch(nx.text) ? 'mapping values are not allowed in this context' : 'did not find expected key');
        }
      }
      return obj;
    }

    function seq(ind) {
      const arr = [];
      for (;;) {
        const l = peek();
        if (!l || l.ind < ind) break;
        if (l.ind > ind) throw new YAMLError(l.n, 'did not find expected \'-\' indicator');
        if (!isSeqItem(l.text)) {
          if (keyMatch(l.text)) break; // ключ того же уровня (список на уровне ключа)
          throw new YAMLError(l.n, 'did not find expected \'-\' indicator');
        }
        const content = l.text === '-' ? '' : l.text.slice(2);
        const lead = l.text === '-' ? 0 : 2 + (content.match(/^ */)[0].length);
        const c = content.trim();
        if (c === '') {
          pos++;
          const nx = peek();
          arr.push(nx && nx.ind > ind ? block(nx.ind) : null);
          continue;
        }
        if (isSeqItem(c) || keyMatch(c)) {
          // элемент — вложенный блок, начинающийся в этой же строке
          L[pos] = { n: l.n, raw: l.raw, ind: ind + lead, text: c, empty: false };
          arr.push(block(ind + lead));
          continue;
        }
        pos++;
        arr.push(valueAfter(c, ind, l.n, true));
      }
      return arr;
    }

    const first = peek();
    if (!first) return undefined;
    const v = block(first.ind);
    const rest = peek();
    if (rest) throw new YAMLError(rest.n, rest.ind < first.ind ? 'did not find expected <document start>' : 'did not find expected key');
    return v;
  }

  function parseAll(text) {
    const out = [];
    for (const d of splitDocs(text)) {
      const v = parseDoc(d.lines, d.start);
      if (v !== undefined && v !== null) out.push(v);
    }
    return out;
  }

  /* --------------------------------- вывод ------------------------------------------ */
  const NEEDS_QUOTE = /^(|~|null|Null|NULL|true|True|TRUE|false|False|FALSE|yes|no|on|off|Yes|No|On|Off|y|n|Y|N|[-+]?\d[\d_]*(\.\d*)?([eE][-+]?\d+)?|[-+]?\.\d+|0x[0-9a-fA-F]+|0o[0-7]+|\.inf|\.nan)$/;
  function scalar(v) {
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'boolean' || typeof v === 'number') return String(v);
    const s = String(v);
    if (NEEDS_QUOTE.test(s) || /^[\s?:,\[\]{}#&*!|>'"%@`]/.test(s) || /^-( |$)/.test(s) || /:\s|\s#|:$|\s$/.test(s)) return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
    return s;
  }
  function stringify(obj, opts = {}) {
    const sort = opts.sort !== false;
    const out = [];
    const keys = (o) => (sort ? Object.keys(o).sort() : Object.keys(o)).filter((k) => o[k] !== undefined);
    function emit(v, ind, prefix) {
      const pad = ' '.repeat(ind);
      if (Array.isArray(v)) {
        if (!v.length) return void out.push(prefix + ' []');
        out.push(prefix);
        for (const it of v) item(it, ind);
        return;
      }
      if (v && typeof v === 'object') {
        const ks = keys(v);
        if (!ks.length) return void out.push(prefix + ' {}');
        out.push(prefix);
        for (const k of ks) emit(v[k], ind + 2, pad + '  ' + scalarKey(k) + ':');
        return;
      }
      if (typeof v === 'string' && v.includes('\n')) {
        const strip = !v.endsWith('\n');
        out.push(prefix + ' |' + (strip ? '-' : ''));
        for (const ln of v.replace(/\n$/, '').split('\n')) out.push(ln ? pad + '  ' + ln : '');
        return;
      }
      out.push(prefix + ' ' + scalar(v));
    }
    function item(it, ind) {
      const pad = ' '.repeat(ind);
      if (it && typeof it === 'object' && !Array.isArray(it)) {
        const ks = keys(it);
        if (!ks.length) return void out.push(pad + '- {}');
        ks.forEach((k, i) => {
          const pre = i === 0 ? pad + '- ' : pad + '  ';
          emit(it[k], ind + 2, pre + scalarKey(k) + ':');
        });
        return;
      }
      if (Array.isArray(it)) {
        if (!it.length) return void out.push(pad + '- []');
        out.push(pad + '-');
        for (const x of it) item(x, ind + 2);
        return;
      }
      if (typeof it === 'string' && it.includes('\n')) {
        out.push(pad + '- |' + (it.endsWith('\n') ? '' : '-'));
        for (const ln of it.replace(/\n$/, '').split('\n')) out.push(pad + '  ' + ln);
        return;
      }
      out.push(pad + '- ' + scalar(it));
    }
    function top(v) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        for (const k of keys(v)) emit(v[k], 0, scalarKey(k) + ':');
      } else if (Array.isArray(v)) for (const it of v) item(it, 0);
      else out.push(scalar(v));
    }
    top(obj);
    return out.join('\n') + '\n';
  }
  function scalarKey(k) {
    return /^[A-Za-z0-9_.\/-][A-Za-z0-9_.\/\- ]*$/.test(k) && !NEEDS_QUOTE.test(k) ? k : scalar(k);
  }

  DV.yaml = {
    parseAll,
    parse: (t) => parseAll(t)[0],
    stringify,
    YAMLError,
  };
})(typeof window !== 'undefined' ? window : globalThis);
