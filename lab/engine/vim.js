/* =====================================================================================
 * DV.k8s.Vim — модальный редактор vim для эмулятора (как vim 9.1 на Ubuntu 24.04).
 *
 *   const v = new DV.k8s.Vim({path: 'pod.yaml', text, io, rows: 30, cols: 100});
 *   v.feed('ggdd:wq<CR>')   // клавиши в нотации vim; v.key('<Esc>') — одна клавиша
 *   v.screen()              // что нарисовать: строки экрана с классами, строка состояния
 *   v.closed                // {code} — редактор закрыт (:q, :wq, ZZ…)
 *
 * Режимы: обычный, вставка, замена (R), выделение v / V / Ctrl+V, командная строка : / ?,
 * подтверждение :s///c, экран вывода («Press ENTER»). Движения, операторы со счётом,
 * текстовые объекты, регистры, отмена и повтор, точка, макросы, метки, список переходов,
 * команды Ex с диапазонами, поиск и замена с регулярными выражениями vim, :set, :map,
 * ~/.vimrc, :!команда через оболочку узла, подсветка YAML/JSON/sh. Без DOM — работает и в
 * node --test. io: {read(p), write(p, text) → null | 'ошибка', exists(p), isDir(p),
 * list(prefix), shell(cmd, stdin) → {out, code}, cwd, home, clipboard(text)}.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const RU = (s, v) => (K.RU ? K.RU(s, v) : s); // перевод: lab/engine/i18n.js

  const VERSION = '9.1.16';

  /* ------------------------------------ клавиши ------------------------------------ */
  const SPECIAL = {
    esc: '<Esc>', 'c-[': '<Esc>', cr: '<CR>', enter: '<CR>', return: '<CR>', 'c-m': '<CR>', nl: '<NL>', 'c-j': '<NL>',
    bs: '<BS>', backspace: '<BS>', 'c-h': '<BS>', tab: '<Tab>', 'c-i': '<Tab>', 's-tab': '<S-Tab>', del: '<Del>', delete: '<Del>',
    up: '<Up>', down: '<Down>', left: '<Left>', right: '<Right>', home: '<Home>', end: '<End>', pageup: '<PageUp>', pagedown: '<PageDown>',
    insert: '<Insert>', space: ' ', lt: '<', bar: '|', bslash: '\\', leader: '\\', 's-left': '<S-Left>', 's-right': '<S-Right>',
  };
  function keyName(inner) {
    const l = inner.toLowerCase();
    if (SPECIAL[l]) return SPECIAL[l];
    let m = /^c-(.)$/i.exec(inner);
    if (m) {
      const ch = m[1].toLowerCase();
      if (/[a-z@[\]\\^_ ]/.test(ch)) return SPECIAL['c-' + ch] || '<C-' + ch + '>';
    }
    m = /^f([1-9]|1[0-2])$/i.exec(inner);
    if (m) return '<F' + m[1] + '>';
    return null;
  }
  /** 'dd:wq<CR>' → ['d', 'd', ':', 'w', 'q', '<CR>'] */
  function parseKeys(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '<') {
        const m = /^<([^<>\s]{1,12})>/.exec(s.slice(i));
        const k = m && keyName(m[1]);
        if (k) {
          out.push(k);
          i += m[0].length - 1;
          continue;
        }
      }
      out.push(s[i]);
    }
    return out;
  }
  const PRIV = ['<Up>', '<Down>', '<Left>', '<Right>', '<Home>', '<End>', '<PageUp>', '<PageDown>', '<Del>', '<Insert>', '<S-Tab>', '<S-Left>', '<S-Right>'];
  /** Клавиши → текст регистра (макросы q): Esc — ^[, Enter — ^M, стрелки — частные символы. */
  function keysToText(keys) {
    return keys.map((k) => {
      if (k.length === 1) return k;
      if (k === '<Esc>') return '\x1b';
      if (k === '<CR>') return '\r';
      if (k === '<NL>') return '\n';
      if (k === '<Tab>') return '\t';
      if (k === '<BS>') return '\x08';
      const m = /^<C-([a-z])>$/.exec(k);
      if (m) return String.fromCharCode(m[1].charCodeAt(0) - 96);
      const i = PRIV.indexOf(k);
      return i >= 0 ? String.fromCharCode(0xe000 + i) : '';
    }).join('');
  }
  function textToKeys(t) {
    const out = [];
    for (const ch of t) {
      const code = ch.charCodeAt(0);
      if (ch === '\x1b') out.push('<Esc>');
      else if (ch === '\r') out.push('<CR>');
      else if (ch === '\n') out.push('<NL>');
      else if (ch === '\t') out.push('<Tab>');
      else if (ch === '\x08') out.push('<BS>');
      else if (code >= 1 && code <= 26) out.push('<C-' + String.fromCharCode(code + 96) + '>');
      else if (code >= 0xe000 && code < 0xe000 + PRIV.length) out.push(PRIV[code - 0xe000]);
      else out.push(ch);
    }
    return out;
  }
  /** Как vim показывает символ: управляющие — ^X. */
  function visChar(ch) {
    const code = ch.charCodeAt(0);
    if (code === 0) return '^@';
    if (code < 32) return '^' + String.fromCharCode(code + 64);
    if (code === 127) return '^?';
    if (code >= 0xe000 && code < 0xe000 + PRIV.length) return PRIV[code - 0xe000];
    return ch;
  }
  const keyShow = (k) => (k.length === 1 ? visChar(k) : k === '<Esc>' ? '^[' : k === '<CR>' ? '^M' : k === '<Tab>' ? '^I' : k === '<BS>' ? '^H' : /^<C-.>$/.test(k) ? '^' + k[3].toUpperCase() : k);

  /* ------------------------------------- текст ------------------------------------- */
  const WORD_RE = /[\p{L}\p{N}_]/u;
  const isBlank = (ch) => ch === ' ' || ch === '\t';
  const clsOf = (ch, big) => (isBlank(ch) ? 0 : big ? 1 : WORD_RE.test(ch) ? 2 : 1);
  const lead = (s) => /^[ \t]*/.exec(s)[0];
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const utf8 = (s) => {
    let n = 0;
    for (const ch of s) {
      const c = ch.codePointAt(0);
      n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    }
    return n;
  };
  const rot13 = (s) => s.replace(/[a-zA-Z]/g, (c) => String.fromCharCode(((c.charCodeAt(0) - (c <= 'Z' ? 65 : 97) + 13) % 26) + (c <= 'Z' ? 65 : 97)));
  const swapCase = (s) => s.replace(/./gu, (c) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()));

  class VimErr extends Error {}
  const err = (m) => new VimErr(m);
  const NEED = { need: true };

  /* --------------------------- регулярные выражения vim ---------------------------- */
  const CLS = {
    s: '[ \\t]', S: '[^ \\t]', d: '[0-9]', D: '[^0-9]', w: '[0-9A-Za-z_]', W: '[^0-9A-Za-z_]', a: '[A-Za-z]', A: '[^A-Za-z]',
    l: '[a-z]', L: '[^a-z]', u: '[A-Z]', U: '[^A-Z]', x: '[0-9A-Fa-f]', X: '[^0-9A-Fa-f]', o: '[0-7]', O: '[^0-7]', h: '[A-Za-z_]',
    H: '[^A-Za-z_]', k: '[\\p{L}\\p{N}_]', i: '[\\p{L}\\p{N}_]', K: '[\\p{L}_]', I: '[\\p{L}_]', f: '[\\p{L}\\p{N}_\\/.\\-+,#$%~=]',
    F: '[\\p{L}_\\/.\\-+,#$%~=]', p: '[^\\p{Cc}]', P: '[^\\p{Cc}\\p{N}]',
  };
  const ESC1 = { t: '\\t', e: '\\x1b', r: '\\r', n: '\\n', b: '\\x08' };
  const BOW = '(?<![\\p{L}\\p{N}_])(?=[\\p{L}\\p{N}_])';
  const EOW = '(?<=[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_])';
  const POSIX = { alpha: '\\p{L}', digit: '0-9', alnum: '\\p{L}\\p{N}', lower: '\\p{Ll}', upper: '\\p{Lu}', space: '\\s', blank: ' \\t', punct: '!-\\/:-@\\[-`{-~', xdigit: '0-9A-Fa-f', cntrl: '\\p{Cc}', print: ' -~', graph: '!-~', return: '\\r', tab: '\\t', escape: '\\x1b', backspace: '\\x08' };
  const reEsc = (s) => s.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

  function parseClass(p, i, nl) {
    let j = i + 1;
    let out = '[';
    if (p[j] === '^') {
      out += '^';
      j++;
    }
    if (p[j] === ']') {
      out += '\\]';
      j++;
    }
    while (j < p.length && p[j] !== ']') {
      const ch = p[j];
      if (ch === '[' && p[j + 1] === ':') {
        const m = /^\[:(\w+):\]/.exec(p.slice(j));
        if (m && POSIX[m[1]] !== undefined) {
          out += POSIX[m[1]];
          j += m[0].length;
          continue;
        }
      }
      if (ch === '\\' && j + 1 < p.length) {
        const n = p[j + 1];
        if (ESC1[n]) {
          out += ESC1[n];
          j += 2;
          continue;
        }
        if ('\\]^-'.includes(n)) {
          out += '\\' + n;
          j += 2;
          continue;
        }
        out += '\\\\';
        j++;
        continue;
      }
      out += ch === '[' ? '\\[' : ch;
      j++;
    }
    if (j >= p.length) return null;
    return { src: out + (nl ? '\\n' : '') + ']', end: j + 1 };
  }

  /** Шаблон vim → источник RegExp (флаги u, m). Режимы \v \m \M \V, \c \C, \< \>, \zs \ze, \{n,m}. */
  function convertPattern(pat, o) {
    o = o || {};
    let mode = o.magic === false ? 1 : 2; // 3 \v, 2 magic, 1 \M, 0 \V
    let ic = null;
    let out = '';
    let zs = -1;
    let ze = -1;
    const stack = [];
    let canRep = false;
    let branch = true;
    let hasNL = false;
    let i = 0;
    const n = pat.length;
    const atom = (s) => {
      out += s;
      canRep = true;
      branch = false;
    };
    const atEnd = (j) => {
      const r = pat.slice(j);
      return r === '' || (mode === 3 ? /^[|)]/.test(r) : /^\\[|)]/.test(r));
    };
    while (i < n) {
      let ch = pat[i++];
      let special;
      if (ch === '\\') {
        if (i >= n) {
          atom('\\\\');
          break;
        }
        const c2 = pat[i++];
        if (/[A-Za-z0-9]/.test(c2)) {
          if (c2 === 'v') mode = 3;
          else if (c2 === 'm') mode = 2;
          else if (c2 === 'M') mode = 1;
          else if (c2 === 'V') mode = 0;
          else if (c2 === 'c') ic = true;
          else if (c2 === 'C') ic = false;
          else if (c2 === 'z') {
            const z = pat[i++];
            if (z === 's') {
              if (!stack.length) zs = out.length;
            } else if (z === 'e') {
              if (!stack.length) ze = out.length;
            } else throw err('E68: Invalid character after \\z');
          } else if (c2 === '_') {
            const x = pat[i++];
            hasNL = true;
            if (x === '.') atom('[^]');
            else if (x === '^') out += '^';
            else if (x === '$') out += '$';
            else if (x === '[') {
              const cl = parseClass(pat, i - 1, true);
              if (!cl) throw err('E769: Missing ] after \\_[');
              atom(cl.src);
              i = cl.end;
            } else if (CLS[x]) atom('(?:' + CLS[x] + '|\\n)');
            else throw err('E63: Invalid use of \\_');
          } else if (/[1-9]/.test(c2)) atom('\\' + c2);
          else if (CLS[c2]) atom(CLS[c2]);
          else if (ESC1[c2]) {
            if (c2 === 'n') hasNL = true;
            atom(ESC1[c2]);
          } else atom(reEsc(c2));
          continue;
        }
        special = mode === 3 ? false : mode === 2 ? '+?={}()|<>@%&'.includes(c2) : '.*[~+?={}()|<>@%&'.includes(c2);
        ch = c2;
        if (!special) {
          atom(reEsc(ch));
          continue;
        }
      } else {
        special = mode === 3 ? '^$.*[~+?={()|<>@%&'.includes(ch) : mode === 2 ? '^$.*[~'.includes(ch) : mode === 1 ? '^$'.includes(ch) : (ch === '^' && branch) || (ch === '$' && atEnd(i));
        if (!special) {
          atom(reEsc(ch));
          continue;
        }
      }
      switch (ch) {
        case '^':
          if (branch) out += '^';
          else atom('\\^');
          break;
        case '$':
          if (atEnd(i)) {
            out += '$';
            canRep = false;
          } else atom('\\$');
          break;
        case '.':
          atom('.');
          break;
        case '*':
          if (!canRep) atom('\\*');
          else {
            out += '*';
            canRep = false;
          }
          break;
        case '+':
        case '?':
        case '=':
          if (!canRep) atom(reEsc(ch));
          else {
            out += ch === '+' ? '+' : '?';
            canRep = false;
          }
          break;
        case '{': {
          const m = /^(-?)(\d*)(?:(,)(\d*))?\\?\}/.exec(pat.slice(i));
          if (!m) throw err('E554: Syntax error in \\{...}');
          i += m[0].length;
          if (!canRep) break;
          let q;
          if (!m[3]) q = m[2] === '' ? '*' : '{' + m[2] + '}';
          else q = '{' + (m[2] || '0') + ',' + m[4] + '}';
          out += q + (m[1] && q !== '{' + m[2] + '}' ? '?' : '');
          canRep = false;
          break;
        }
        case '(':
          stack.push(out.length);
          out += '(';
          canRep = false;
          branch = true;
          break;
        case ')':
          if (!stack.length) throw err('E55: Unmatched \\)');
          stack.pop();
          atom(')');
          break;
        case '|':
          out += '|';
          canRep = false;
          branch = true;
          break;
        case '<':
          out += BOW;
          branch = false;
          break;
        case '>':
          out += EOW;
          break;
        case '[': {
          const cl = parseClass(pat, i - 1, false);
          if (!cl) atom('\\[');
          else {
            atom(cl.src);
            i = cl.end;
          }
          break;
        }
        case '~':
          atom('(?:' + reEsc(o.lastRep || '') + ')');
          break;
        case '%': {
          const x = pat[i];
          if (x === '(') {
            i++;
            stack.push(out.length);
            out += '(?:';
            canRep = false;
            branch = true;
            break;
          }
          const m = /^d(\d+)|^x([0-9a-fA-F]{1,2})|^u([0-9a-fA-F]{1,4})/.exec(pat.slice(i));
          if (m) {
            i += m[0].length;
            atom('\\u{' + (m[1] ? Number(m[1]).toString(16) : m[2] || m[3]) + '}');
            break;
          }
          throw err(RU('эмулятор: такой элемент шаблона не поддерживается: ') + '\\%' + (x || ''));
        }
        default:
          throw err(RU('эмулятор: такой элемент шаблона не поддерживается: ') + '\\' + ch);
      }
    }
    if (stack.length) throw err('E54: Unmatched \\(');
    let src = out;
    if (zs >= 0 || ze >= 0) {
      const a = zs >= 0 ? zs : 0;
      const b = ze >= 0 && ze >= a ? ze : out.length;
      src = (a > 0 ? '(?<=' + out.slice(0, a) + ')' : '') + out.slice(a, b) + (b < out.length ? '(?=' + out.slice(b) + ')' : '');
    }
    if (ic === null) ic = !!o.ic && !(o.scs && /[A-Z]/.test(pat.replace(/\\./g, '')));
    return { src, ic, hasNL };
  }
  function compilePattern(pat, o) {
    const c = convertPattern(pat, o);
    try {
      return { re: new RegExp(c.src, 'gmu' + (c.ic ? 'i' : '')), hasNL: c.hasNL };
    } catch (e) {
      throw err('E383: Invalid search string: ' + pat);
    }
  }

  /** Строка замены :s: & \0-\9 \r \n \t \u \U \l \L \e \E. */
  function expandRep(rep, m, magic) {
    let out = '';
    let one = null;
    let all = null;
    const add = (s) => {
      for (const ch of s) {
        let c = ch;
        if (one) {
          c = one === 'u' ? c.toUpperCase() : c.toLowerCase();
          one = null;
        } else if (all) c = all === 'U' ? c.toUpperCase() : c.toLowerCase();
        out += c;
      }
    };
    for (let i = 0; i < rep.length; i++) {
      const ch = rep[i];
      if (ch === '\\' && i + 1 < rep.length) {
        const n = rep[++i];
        if (/[0-9]/.test(n)) add(m[Number(n)] || '');
        else if (n === 'n') out += '\0';
        else if (n === 'r') out += '\n';
        else if (n === 't') out += '\t';
        else if (n === 'u' || n === 'l') one = n;
        else if (n === 'U' || n === 'L') all = n;
        else if (n === 'e' || n === 'E') {
          one = null;
          all = null;
        } else add(n);
      } else if (ch === '&' && magic) add(m[0]);
      else if (ch === '\r') out += '\n';
      else add(ch);
    }
    return out;
  }

  /* ------------------------------------ настройки ---------------------------------- */
  const OPTS = [
    ['autoindent', 'ai', 'b', false], ['autoread', 'ar', 'b', false], ['background', 'bg', 's', 'dark'], ['backspace', 'bs', 's', 'indent,eol,start'],
    ['colorcolumn', 'cc', 's', ''], ['compatible', 'cp', 'b', false], ['cursorcolumn', 'cuc', 'b', false], ['cursorline', 'cul', 'b', false],
    ['encoding', 'enc', 's', 'utf-8'], ['endofline', 'eol', 'b', true], ['errorbells', 'eb', 'b', false], ['expandtab', 'et', 'b', false],
    ['fileencoding', 'fenc', 's', 'utf-8'], ['fileformat', 'ff', 's', 'unix'], ['fileformats', 'ffs', 's', 'unix,dos'], ['filetype', 'ft', 's', ''], ['fixendofline', 'fixeol', 'b', true],
    ['hidden', 'hid', 'b', false], ['history', 'hi', 'n', 200], ['hlsearch', 'hls', 'b', false], ['ignorecase', 'ic', 'b', false],
    ['incsearch', 'is', 'b', true], ['iskeyword', 'isk', 's', '@,48-57,_,192-255'], ['joinspaces', 'js', 'b', false], ['laststatus', 'ls', 'n', 1],
    ['list', 'list', 'b', false], ['magic', 'magic', 'b', true], ['matchpairs', 'mps', 's', '(:),{:},[:]'], ['modified', 'mod', 'b', false],
    ['mouse', 'mouse', 's', 'a'], ['nrformats', 'nf', 's', 'bin,hex'], ['number', 'nu', 'b', false], ['numberwidth', 'nuw', 'n', 4],
    ['paste', 'paste', 'b', false], ['readonly', 'ro', 'b', false], ['relativenumber', 'rnu', 'b', false], ['report', 'report', 'n', 2],
    ['ruler', 'ru', 'b', true], ['scroll', 'scr', 'n', 0], ['scrolloff', 'so', 'n', 5], ['shell', 'sh', 's', '/bin/bash'], ['shiftround', 'sr', 'b', false],
    ['shiftwidth', 'sw', 'n', 8], ['showcmd', 'sc', 'b', true], ['showmatch', 'sm', 'b', false], ['showmode', 'smd', 'b', true],
    ['sidescroll', 'ss', 'n', 0], ['smartcase', 'scs', 'b', false], ['smartindent', 'si', 'b', false], ['smarttab', 'sta', 'b', false],
    ['softtabstop', 'sts', 'n', 0], ['spell', 'spell', 'b', false], ['startofline', 'sol', 'b', false], ['syntax', 'syn', 's', ''],
    ['tabstop', 'ts', 'n', 8], ['termguicolors', 'tgc', 'b', false], ['textwidth', 'tw', 'n', 0], ['timeout', 'to', 'b', true],
    ['timeoutlen', 'tm', 'n', 1000], ['title', 'title', 'b', false], ['undolevels', 'ul', 'n', 1000], ['virtualedit', 've', 's', ''],
    ['visualbell', 'vb', 'b', false], ['whichwrap', 'ww', 's', 'b,s'], ['wildmenu', 'wmnu', 'b', true], ['wrap', 'wrap', 'b', true],
    ['wrapscan', 'ws', 'b', true],
  ];
  const OPT_BY = {};
  for (const [name, short, type, def] of OPTS) OPT_BY[name] = OPT_BY[short] = { name, short, type, def };

  /* --------------------------------- команды Ex ------------------------------------ */
  // [полное имя, кратчайшее сокращение]
  const EX = [
    ['append', 'a'], ['buffers', 'buffers'], ['bnext', 'bn'], ['bprevious', 'bp'], ['bdelete', 'bd'], ['buffer', 'b'], ['center', 'ce'], ['changes', 'changes'],
    ['colorscheme', 'colo'], ['copy', 'co'], ['cquit', 'cq'], ['delete', 'd'], ['display', 'di'], ['echo', 'ec'], ['edit', 'e'], ['enew', 'ene'],
    ['exit', 'exi'], ['file', 'f'], ['files', 'files'], ['filetype', 'filet'], ['global', 'g'], ['help', 'h'], ['highlight', 'hi'], ['history', 'his'],
    ['imap', 'im'], ['inoremap', 'ino'], ['iunmap', 'iu'], ['join', 'j'], ['jumps', 'ju'], ['k', 'k'], ['left', 'le'], ['let', 'let'], ['list', 'l'],
    ['ls', 'ls'], ['map', 'map'], ['mapclear', 'mapc'], ['mark', 'ma'], ['marks', 'marks'], ['messages', 'mes'], ['move', 'm'], ['new', 'new'],
    ['next', 'n'], ['nmap', 'nm'], ['nnoremap', 'nn'], ['nohlsearch', 'noh'], ['noremap', 'no'], ['normal', 'norm'], ['number', 'nu'],
    ['nunmap', 'nun'], ['only', 'on'], ['omap', 'om'], ['onoremap', 'ono'], ['print', 'p'], ['put', 'pu'], ['pwd', 'pw'], ['qall', 'qa'],
    ['quit', 'q'], ['quitall', 'quita'], ['read', 'r'], ['redo', 'red'], ['registers', 'reg'], ['retab', 'ret'], ['right', 'ri'], ['saveas', 'sav'],
    ['set', 'se'], ['setglobal', 'setg'], ['setlocal', 'setl'], ['shell', 'sh'], ['sort', 'sor'], ['source', 'so'], ['split', 'sp'],
    ['startinsert', 'star'], ['stopinsert', 'stopi'], ['substitute', 's'], ['syntax', 'sy'], ['t', 't'], ['tabnew', 'tabnew'], ['tabedit', 'tabe'],
    ['terminal', 'ter'], ['undo', 'u'], ['unmap', 'unm'], ['update', 'up'], ['version', 've'], ['vglobal', 'v'], ['vmap', 'vm'], ['vnew', 'vne'],
    ['vnoremap', 'vn'], ['vsplit', 'vs'], ['vunmap', 'vu'], ['wall', 'wa'], ['wq', 'wq'], ['wqall', 'wqa'], ['write', 'w'], ['xall', 'xa'],
    ['xit', 'x'], ['xmap', 'xm'], ['xnoremap', 'xn'], ['yank', 'y'], ['cmap', 'cm'], ['cnoremap', 'cno'],
  ];
  const EX_NAMES = EX.map((e) => e[0]).sort();
  function exLookup(name) {
    let best = null;
    for (const [full, abbr] of EX) {
      if (full === name) return full;
      if (!best && name.startsWith(abbr) && full.startsWith(name)) best = full;
    }
    return best;
  }
  const MAP_CMDS = {
    map: ['nvo', 0], noremap: ['nvo', 1], nmap: ['n', 0], nnoremap: ['n', 1], vmap: ['v', 0], vnoremap: ['v', 1], xmap: ['v', 0], xnoremap: ['v', 1],
    omap: ['o', 0], onoremap: ['o', 1], imap: ['i', 0], inoremap: ['i', 1], cmap: ['c', 0], cnoremap: ['c', 1],
  };
  const UNMAP_CMDS = { unmap: 'nvo', nunmap: 'n', vunmap: 'v', iunmap: 'i' };
  const UNSUPPORTED_EX = ['split', 'vsplit', 'new', 'vnew', 'tabnew', 'tabedit', 'buffer', 'bnext', 'bprevious', 'bdelete', 'terminal', 'shell', 'only', 'next', 'append', 'changes'];

  /* ----------------------------------- типы файлов --------------------------------- */
  function detectFt(path, text) {
    const b = String(path || '').split('/').pop().toLowerCase();
    if (/\.ya?ml$/.test(b)) return 'yaml';
    if (/\.json$/.test(b)) return 'json';
    if (/\.(sh|bash)$/.test(b) || /^\.?(bashrc|profile|bash_profile|bash_aliases)$/.test(b) || /^#!.*\b(ba)?sh\b/.test(text || '')) return 'sh';
    if (b === 'dockerfile' || /^dockerfile\./.test(b) || /\.dockerfile$/.test(b) || b === 'containerfile') return 'dockerfile';
    if (/\.(ini|cfg|toml)$/.test(b)) return 'dosini';
    if (/\.(conf)$/.test(b) || b === 'config') return 'conf';
    if (/\.vim$/.test(b) || b === '.vimrc' || b === 'vimrc') return 'vim';
    if (/\.(md|markdown)$/.test(b)) return 'markdown';
    if (/\.(service|socket|timer)$/.test(b)) return 'systemd';
    if (/^apiVersion:/m.test(text || '') && /^kind:/m.test(text || '')) return 'yaml';
    return '';
  }

  /* ------------------------------------ подсветка ---------------------------------- */
  // классы: hk ключ/инструкция, hs строка, hn число, hb true/false/null, hc комментарий, hp знаки, hd ---, ha якорь/переменная
  function hlYaml(lines) {
    const res = [];
    let block = -1;
    for (const s of lines) {
      const k = new Array(s.length).fill('');
      const fill = (a, b, c) => {
        for (let i = a; i < b && i < s.length; i++) k[i] = c;
      };
      res.push(k);
      const ind = lead(s).length;
      if (block >= 0) {
        if (!s.trim() || ind > block) {
          fill(ind, s.length, 'hs');
          continue;
        }
        block = -1;
      }
      if (/^(---|\.\.\.)(\s|$)/.test(s)) {
        fill(0, 3, 'hd');
        const c = s.indexOf('#', 3);
        if (c >= 0) fill(c, s.length, 'hc');
        continue;
      }
      if (s[0] === '%') {
        fill(0, s.length, 'hd');
        continue;
      }
      let i = ind;
      let dash = -1;
      while (s[i] === '-' && (i + 1 === s.length || s[i + 1] === ' ')) {
        k[i] = 'hp';
        dash = i;
        i++;
        while (s[i] === ' ') i++;
      }
      if (s[i] === '#') {
        fill(i, s.length, 'hc');
        continue;
      }
      const km = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#:"'{[][^:#]*?)(\s*)(:)(?=\s|$)/.exec(s.slice(i));
      if (km) {
        fill(i, i + km[1].length, 'hk');
        k[i + km[1].length + km[2].length] = 'hp';
        i += km[0].length;
      }
      while (s[i] === ' ') i++;
      if (i >= s.length) continue;
      if (/^[|>][-+0-9]*\s*(#.*)?$/.test(s.slice(i))) {
        k[i] = 'hp';
        const c = s.indexOf('#', i);
        if (c >= 0) fill(c, s.length, 'hc');
        block = dash >= 0 && !km ? dash : ind;
        continue;
      }
      let flow = 0;
      while (i < s.length) {
        const ch = s[i];
        if (ch === ' ') {
          i++;
          continue;
        }
        if (ch === '#' && (i === 0 || s[i - 1] === ' ')) {
          fill(i, s.length, 'hc');
          break;
        }
        if (ch === '"' || ch === "'") {
          let j = i + 1;
          while (j < s.length && s[j] !== ch) j += s[j] === '\\' && ch === '"' ? 2 : 1;
          fill(i, j + 1, 'hs');
          i = j + 1;
          continue;
        }
        if ((ch === '&' || ch === '*' || ch === '!') && /\S/.test(s[i + 1] || '')) {
          let j = i;
          while (j < s.length && !/[\s,\]}]/.test(s[j])) j++;
          fill(i, j, 'ha');
          i = j;
          continue;
        }
        if ('[{'.includes(ch)) flow++;
        if (']}'.includes(ch)) flow = Math.max(0, flow - 1);
        if ('[]{},'.includes(ch) || (ch === ':' && flow)) {
          k[i] = 'hp';
          i++;
          continue;
        }
        let j = i;
        while (j < s.length && !(s[j] === ' ' && s[j + 1] === '#') && !(flow && /[,\]}:]/.test(s[j]))) j++;
        const w = s.slice(i, j).replace(/\s+$/, '');
        const cls = /^(true|false|yes|no|on|off|null|~)$/i.test(w) ? 'hb' : /^[-+]?(\d[\d_]*(\.\d*)?([eE][-+]?\d+)?|0x[0-9a-fA-F]+|0o[0-7]+|\.inf|\.nan)$/i.test(w) ? 'hn' : 'hs';
        fill(i, i + w.length, cls);
        i = j;
      }
    }
    return res;
  }
  function hlJson(lines) {
    return lines.map((s) => {
      const k = new Array(s.length).fill('');
      for (let i = 0; i < s.length;) {
        const ch = s[i];
        if (ch === '"') {
          let j = i + 1;
          while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
          const key = /^\s*:/.test(s.slice(j + 1));
          for (let x = i; x <= j && x < s.length; x++) k[x] = key ? 'hk' : 'hs';
          i = j + 1;
          continue;
        }
        const m = /^(-?\d+(\.\d+)?([eE][-+]?\d+)?|true|false|null)/.exec(s.slice(i));
        if (m && !/\w/.test(s[i - 1] || '')) {
          for (let x = i; x < i + m[0].length; x++) k[x] = /\d/.test(m[0]) ? 'hn' : 'hb';
          i += m[0].length;
          continue;
        }
        if ('{}[],:'.includes(ch)) k[i] = 'hp';
        i++;
      }
      return k;
    });
  }
  const SH_KW = /^(if|then|else|elif|fi|for|while|until|do|done|case|esac|in|function|return|export|local|break|continue|select)$/;
  function hlSh(lines, dockerfile) {
    return lines.map((s) => {
      const k = new Array(s.length).fill('');
      let i = 0;
      if (dockerfile) {
        const m = /^(\s*)(FROM|RUN|CMD|LABEL|EXPOSE|ENV|ADD|COPY|ENTRYPOINT|VOLUME|USER|WORKDIR|ARG|ONBUILD|STOPSIGNAL|HEALTHCHECK|SHELL|MAINTAINER)\b/i.exec(s);
        if (m) for (let x = m[1].length; x < m[0].length; x++) k[x] = 'hk';
      }
      let word = true;
      while (i < s.length) {
        const ch = s[i];
        if (ch === '#' && (i === 0 || /\s/.test(s[i - 1]))) {
          for (let x = i; x < s.length; x++) k[x] = 'hc';
          break;
        }
        if (ch === '"' || ch === "'") {
          let j = i + 1;
          while (j < s.length && s[j] !== ch) j += s[j] === '\\' && ch === '"' ? 2 : 1;
          for (let x = i; x <= j && x < s.length; x++) k[x] = 'hs';
          if (ch === '"') {
            const sub = s.slice(i, j);
            const re = /\$(\{[^}]*\}|\w+)/g;
            let m;
            while ((m = re.exec(sub))) for (let x = i + m.index; x < i + m.index + m[0].length; x++) k[x] = 'ha';
          }
          i = j + 1;
          word = false;
          continue;
        }
        if (ch === '$') {
          const m = /^\$(\{[^}]*\}|\(|\w+|[?#@*$!])/.exec(s.slice(i));
          const len = m ? m[0].length : 1;
          for (let x = i; x < i + len; x++) k[x] = 'ha';
          i += len;
          continue;
        }
        if (/[A-Za-z_]/.test(ch) && (i === 0 || /[\s;|&(]/.test(s[i - 1]))) {
          const m = /^[A-Za-z_][\w-]*/.exec(s.slice(i));
          if (SH_KW.test(m[0]) && !dockerfile) for (let x = i; x < i + m[0].length; x++) k[x] = 'hk';
          i += m[0].length;
          word = false;
          continue;
        }
        if ('|&;<>'.includes(ch)) k[i] = 'hp';
        i++;
      }
      void word;
      return k;
    });
  }
  function hlConf(lines, ini) {
    return lines.map((s) => {
      const k = new Array(s.length).fill('');
      const t = lead(s).length;
      if (s[t] === '#' || (ini && s[t] === ';')) {
        for (let x = t; x < s.length; x++) k[x] = 'hc';
        return k;
      }
      if (s[t] === '[') {
        for (let x = t; x < s.length; x++) k[x] = 'hk';
        return k;
      }
      const m = /^(\s*)([\w.-]+)(\s*[=:]|\s)/.exec(s);
      if (m) for (let x = m[1].length; x < m[1].length + m[2].length; x++) k[x] = 'hk';
      return k;
    });
  }
  function hlVim(lines) {
    return lines.map((s) => {
      const k = new Array(s.length).fill('');
      const t = lead(s).length;
      if (s[t] === '"') {
        for (let x = t; x < s.length; x++) k[x] = 'hc';
        return k;
      }
      const m = /^(\s*)(\w+)/.exec(s);
      if (m) for (let x = m[1].length; x < m[0].length; x++) k[x] = 'hk';
      return k;
    });
  }
  function highlight(lines, ft) {
    if (ft === 'yaml') return hlYaml(lines);
    if (ft === 'json') return hlJson(lines);
    if (ft === 'sh') return hlSh(lines, false);
    if (ft === 'dockerfile') return hlSh(lines, true);
    if (ft === 'conf' || ft === 'dosini' || ft === 'systemd') return hlConf(lines, ft === 'dosini' || ft === 'systemd');
    if (ft === 'vim') return hlVim(lines);
    return null;
  }

  const HELP = () => RU('Шпаргалка vim (эмулятор, как vim 9.1)\n\nРежимы:   i a I A o O — вставка · v V Ctrl+V — выделение · R — замена · : — команда · Esc — обычный режим\nДвижения: h j k l · w b e W B E ge · 0 ^ $ · gg G 5G · f t F T ; , · % · { } ( ) · H M L · Ctrl+D Ctrl+U Ctrl+F Ctrl+B\nПравка:   x X dd D cc C cw ciw ci" dap yy Y p P J r R ~ >> << = . u Ctrl+R · 3dd, d2w, y$ — со счётом\nРегистры: "ayy "ap "Ayy — добавить · "0p — последнее скопированное · "+y — системный буфер · :reg\nПоиск:    /шаблон ?шаблон n N * # · :set hls ic scs · :noh — снять подсветку\nЗамена:   :%s/старое/новое/g · :s///gc — с подтверждением · :g/шаблон/d · :v/шаблон/d · :sort u\nФайлы:    :w :w файл :wq :x ZZ :q :q! ZQ :e файл :e! :r файл :sav файл\nОболочка: :!kubectl apply -f % · :r !kubectl get po · :%!sort · :w !kubectl apply -f -\nНастройки: :set nu rnu list paste et sw=2 ts=2 sts=2 ai · :set sw? · ~/.vimrc читается при запуске\nМакросы и метки: qa … q, @a, @@, 5@a · ma, \'a, `a · :marks · Ctrl+O Ctrl+I · gv\nОтображения: :inoremap jk <Esc> · :nnoremap <leader>w :w<CR> · :map\n\nВ браузере Ctrl+W, Ctrl+N и Ctrl+T заняты самим браузером — на телефоне и в таких случаях пользуйтесь кнопкой Ctrl на панели клавиш.');

  /* =================================================================================
   * Редактор
   * ================================================================================= */
  const MOTIONS = new Set(['h', 'j', 'k', 'l', '<Left>', '<Right>', '<Up>', '<Down>', '<BS>', ' ', '0', '^', '$', '<Home>', '<End>', 'w', 'W', 'b', 'B', 'e', 'E', '|', 'G', 'H', 'M', 'L', ';', ',', '%', '{', '}', '(', ')', 'n', 'N', '*', '#', '_', '+', '-', '<CR>', '<NL>', '<C-n>', '<C-p>', '<S-Right>', '<S-Left>']);
  const G_MOTIONS = ['gg', 'ge', 'gE', 'g_', 'g0', 'g^', 'g$', 'gm', 'gM', 'gj', 'gk', 'g*', 'g#', 'go', 'g<Down>', 'g<Up>', 'g<Home>', 'g<End>'];
  const G_ACTIONS = ['gi', 'gI', 'gv', 'gJ', 'gp', 'gP', 'ga', 'g&', 'gf', 'g<C-g>', 'g8'];
  const ACTIONS = new Set(['x', 'X', 'D', 'C', 's', 'S', 'Y', 'R', 'J', 'p', 'P', '~', 'u', 'U', '<C-r>', '.', 'i', 'a', 'I', 'A', 'o', 'O', 'v', 'V', '<C-v>', ':', '<Del>', '<Insert>', '<C-a>', '<C-x>', '<C-e>', '<C-y>', '<C-d>', '<C-u>', '<C-f>', '<C-b>', '<PageUp>', '<PageDown>', '<C-g>', '&', '<C-o>', '<Tab>', '<C-l>', '<C-c>', '<Esc>', 'K', '<C-]>', '<C-^>', '<F1>', '<C-s>', '<C-q>']);
  const ARG_ACTIONS = ['r', 'q', '@', 'm'];
  const BIG_DEL = ['%', '(', ')', '`', '/', '?', 'n', 'N', '{', '}'];

  class Vim {
    constructor(o) {
      o = o || {};
      this.io = o.io || {};
      this.now = o.now || (() => Date.now());
      this.rows = o.rows || 24;
      this.cols = o.cols || 80;
      this.cwd = o.cwd || this.io.cwd || '/root';
      this.home = this.io.home || '/root';
      this.opts = {};
      for (const [n, , , d] of OPTS) this.opts[n] = d;
      this.nid = 0;
      this.regs = {};
      this.marks = {};
      this.jumps = [];
      this.jumpIdx = 0;
      this.hist = { ':': [], '/': [] };
      this.maps = { n: {}, v: {}, o: {}, i: {}, c: {} };
      this.mapPending = [];
      this.msgs = [];
      this.bells = 0;
      this.syntaxOn = true;
      this.mode = 'normal';
      this.vkind = 'v';
      this.pend = [];
      this.lastSearch = null;
      this.searchDir = 1;
      this.lastSub = null;
      this.lastRep = null;
      this.lastFind = null;
      this.dot = null;
      this.recording = null;
      this.recKeys = [];
      this.lastMacro = null;
      this.lastEx = null;
      this.lastBang = null;
      this.lastInserted = '';
      this.closed = null;
      this.more = null;
      this.msg = null;
      this.cmdline = null;
      this.confirm = null;
      this.ins = null;
      this.oneShot = false;
      this.nohl = false;
      this.top = 0;
      this.leftcol = 0;
      this.aiLine = -1;
      this.alt = '';
      this.writes = 0;
      this.leader = '\\';
      this.tick = 0;
      this.readonlyBuf = !!o.readonly;
      // ~/.vimrc, затем файл (как vim: ftplugin применяется после vimrc)
      const rcErrs = [];
      this.lines = [''];
      this.ids = [0];
      this.cur = { r: 0, c: 0 };
      if (o.vimrc !== false && this.io.read) {
        const rcPath = this.home + '/.vimrc';
        const rc = this.io.read(rcPath);
        if (rc) this._source(rc, rcPath, rcErrs);
      }
      this._load(o.path || '', o.text, o.isNew, true);
      if (this.readonlyBuf) this.opts.readonly = true;
      if (o.line) this._gotoLine(o.line === '$' ? this.lines.length : Number(o.line));
      this.intro = !this.path && !this.lines.join('');
      if (rcErrs.length) this._showMore(rcErrs, 'err');
    }

    /* ------------------------------ буфер ------------------------------ */
    _load(path, text, isNew, first) {
      this.path = path || '';
      const t = text == null ? '' : String(text);
      this.lines = t === '' ? [''] : t.replace(/\n$/, '').split('\n');
      this.noEol = t !== '' && !t.endsWith('\n');
      // 'fileformats' unix,dos: если каждая строка кончается на CR LF — файл DOS: ^M не видны, :w пишет CR LF обратно
      const ended = this.noEol ? this.lines.slice(0, -1) : this.lines;
      const dos = t !== '' && ended.length > 0 && ended.every((l) => l.endsWith('\r')) && String(this.opts.fileformats || '').split(',').includes('dos');
      this.opts.fileformat = dos ? 'dos' : 'unix';
      if (dos) this.lines = this.lines.map((l, i) => (i < ended.length || l.endsWith('\r') ? l.replace(/\r$/, '') : l));
      this.ffLoaded = this.opts.fileformat;
      this.mlEmpty = t === '';
      this.ids = this.lines.map(() => ++this.nid);
      this.saved = this.lines.join('\n');
      this.isNewFile = !!isNew;
      this.undo = [];
      this.redo = [];
      this.seq = 0;
      this.ug = null;
      this.cur = { r: 0, c: 0 };
      this.want = 0;
      this.top = 0;
      this.tick++;
      for (const m of Object.keys(this.marks)) if (/[a-z<>[\]'".^]/.test(m)) delete this.marks[m];
      this._applyFt(detectFt(this.path, t));
      if (!first) this.intro = false;
      this._openMsg(t, isNew);
    }
    _openMsg(t, isNew) {
      if (!this.path) return;
      if (isNew) {
        const dir = this._abs(this.path).replace(/\/[^/]*$/, '') || '/';
        const nodir = this.io.isDir && !this.io.isDir(dir);
        this.say('"' + this.path + '" ' + (nodir ? '[New DIRECTORY]' : '[New]'));
        return;
      }
      const n = t === '' ? 0 : this.lines.length;
      this.say('"' + this.path + '" ' + (this.noEol ? '[noeol] ' : '') + (this.opts.fileformat === 'dos' ? '[dos] ' : '') + n + 'L, ' + utf8(t) + 'B');
    }
    _applyFt(ft) {
      this.opts.filetype = ft;
      this.opts.syntax = ft;
      if (ft === 'yaml') {
        // ftplugin/yaml.vim (yaml_recommended_style)
        this.opts.expandtab = true;
        this.opts.shiftwidth = 2;
        this.opts.softtabstop = 2;
      }
    }
    get modified() {
      return this.lines.join('\n') !== this.saved || this.forceMod === true || (this.ffLoaded !== undefined && this.opts.fileformat !== this.ffLoaded);
    }
    text() {
      return this.lines.join('\n');
    }
    /** Текст, который запишет :w (с последним переводом строки, как fixeol). */
    fileText() {
      if (this.mlEmpty && this.lines.length === 1 && this.lines[0] === '') return '';
      const nl = this.opts.fileformat === 'dos' ? '\r\n' : '\n';
      return this.lines.join(nl) + (this.noEol && !this.opts.fixendofline ? '' : nl);
    }
    _abs(p) {
      let s = String(p || '');
      if (s === '~' || s.startsWith('~/')) s = this.home + s.slice(1);
      if (K.norm) return K.norm(s, this.cwd);
      return s.startsWith('/') ? s : this.cwd.replace(/\/$/, '') + '/' + s;
    }
    _splice(r, del, add) {
      if (!this.ug) this.ug = { before: this.lines.slice(), cur: Object.assign({}, this.cmdCur || this.cur), tick: this.tick };
      const ids = add.map(() => ++this.nid);
      this.lines.splice(r, del, ...add);
      this.ids.splice(r, del, ...ids);
      this.tick++;
      const delta = add.length - del;
      if (delta) {
        for (const name of Object.keys(this.marks)) {
          const m = this.marks[name];
          if (m.r >= r + del) m.r += delta;
          else if (m.r >= r + add.length) {
            if (/[a-z]/.test(name)) delete this.marks[name];
            else m.r = Math.max(0, r + add.length - 1);
          }
        }
        for (const j of this.jumps) if (j.r >= r + del) j.r += delta;
      }
      if (!this.lines.length) {
        this.lines.push('');
        this.ids.push(++this.nid);
        this.mlEmpty = true;
      } else this.mlEmpty = this.mlEmpty && !add.some(Boolean) && this.lines.length === 1 && !this.lines[0];
      this.marks['.'] = { r: Math.min(r, this.lines.length - 1), c: 0 };
      this.intro = false;
    }
    setLine(r, s) {
      if (this.lines[r] === s) return;
      if (!this.ug) this.ug = { before: this.lines.slice(), cur: Object.assign({}, this.cmdCur || this.cur), tick: this.tick };
      this.lines[r] = s;
      this.tick++;
      if (s) this.mlEmpty = false;
      this.marks['.'] = { r, c: Math.min(this.cur.c, s.length) };
      this.intro = false;
    }
    _restore(lines) {
      this.lines = lines.slice();
      this.mlEmpty = lines.length === 1 && !lines[0];
      this.ids = lines.map(() => ++this.nid);
      this.tick++;
      for (const m of Object.values(this.marks)) m.r = Math.min(m.r, this.lines.length - 1);
    }
    _closeUndo() {
      const ug = this.ug;
      if (!ug) return;
      this.ug = null;
      if (ug.tick === this.tick) return;
      if (ug.before.join('\n') === this.lines.join('\n')) return;
      this.undo.push({ before: ug.before, after: this.lines.slice(), curBefore: ug.cur, curAfter: Object.assign({}, this.cur), seq: ++this.seq, time: this.now() });
      if (this.undo.length > Math.max(1, this.opts.undolevels)) this.undo.shift();
      this.redo = [];
    }
    fnb(r) {
      const s = this.lines[r] || '';
      return lead(s).length < s.length ? lead(s).length : Math.max(0, s.length - 1);
    }
    _clamp() {
      const L = this.lines;
      this.cur.r = Math.max(0, Math.min(L.length - 1, this.cur.r));
      const len = L[this.cur.r].length;
      const insert = this.mode === 'insert' || this.mode === 'replace';
      this.cur.c = Math.max(0, Math.min(insert ? len : Math.max(0, len - 1), this.cur.c));
    }
    _colWant(r) {
      const s = this.lines[r];
      if (this.want === Infinity) return Math.max(0, s.length - 1);
      // желаемая экранная колонка → индекс символа
      const ts = this.opts.tabstop;
      let v = 0;
      for (let i = 0; i < s.length; i++) {
        const w = s[i] === '\t' ? ts - (v % ts) : 1;
        if (v + w > this.want) return i;
        v += w;
      }
      return Math.max(0, s.length - (this.mode === 'insert' ? 0 : 1));
    }
    _vcol(r, c) {
      const s = this.lines[r];
      const ts = this.opts.tabstop;
      let v = 0;
      for (let i = 0; i < c && i < s.length; i++) v += s[i] === '\t' ? ts - (v % ts) : s[i] < ' ' ? 2 : 1;
      return v;
    }
    _setWant() {
      this.want = this._vcol(this.cur.r, this.cur.c);
    }
    say(text, kind) {
      this.msg = { text: String(text), kind: kind || '' };
      this.msgs.push(this.msg.text);
      if (this.msgs.length > 200) this.msgs.shift();
      if (this.msg.text.length > this.cols - 1 && this.mode !== 'more' && !this.quiet) {
        const lines = [];
        for (let i = 0; i < this.msg.text.length; i += this.cols) lines.push(this.msg.text.slice(i, i + this.cols));
        this._showMore(lines, kind);
      }
    }
    fail(text) {
      this.say(text, 'err');
      this.bell();
    }
    bell() {
      this.bells++;
      if (this.macroDepth) this.abort = true;
    }

    /* ------------------------------ ввод ------------------------------ */
    key(k) {
      this.feedKeys([k]);
    }
    feed(s) {
      this.feedKeys(parseKeys(s));
    }
    feedKeys(keys) {
      for (const k of keys) {
        if (this.closed) return;
        this._typed(k);
      }
    }
    /** Вставка из буфера обмена (как bracketed paste): текст как есть, без автоотступа. */
    paste(text) {
      const t = String(text).replace(/\r\n?/g, '\n');
      if (!t || this.closed) return;
      if (this.mode === 'cmdline') {
        const cl = this.cmdline;
        const one = t.split('\n')[0];
        cl.text = cl.text.slice(0, cl.pos) + one + cl.text.slice(cl.pos);
        cl.pos += one.length;
        return;
      }
      if (this.mode === 'more') this._closeMore();
      const back = this.mode !== 'insert' && this.mode !== 'replace';
      if (back) {
        if (this.mode === 'visual') this._exitVisual();
        this.pend = [];
        this.cmdCur = Object.assign({}, this.cur);
        this._startInsert({ kind: 'i', keys: ['i'], dot: true });
      }
      const save = this.opts.paste;
      this.opts.paste = true;
      for (const ch of t) {
        if (ch === '\n') this._newline();
        else this._insRaw(ch);
        this.ins.keys.push(ch === '\n' ? '<CR>' : ch === '\t' ? '<Tab>' : ch);
      }
      this.opts.paste = save;
      if (back) this._dispatch('<Esc>');
      this._scroll();
    }
    _typed(k) {
      if (this.recording) this.recKeys.push(k);
      if (this.intro && k !== ':' && this.mode !== 'cmdline') this.intro = false;
      this._mapIn(k);
    }
    _mapMode() {
      if (this.mode === 'insert' || this.mode === 'replace') return this.ins && (this.ins.ctrlV || this.ins.ctrlR) ? null : 'i';
      if (this.mode === 'visual') return this.pend.length && this._expectsChar() ? null : 'v';
      if (this.mode === 'cmdline') return 'c';
      if (this.mode === 'normal') {
        if (this.pend.length && this._expectsChar()) return null;
        return this.pend.some((k) => 'dcy<>=!'.includes(k) || (k === 'g' && false)) ? 'o' : 'n';
      }
      return null;
    }
    _expectsChar() {
      const last = this.pend[this.pend.length - 1];
      return ['f', 't', 'F', 'T', 'r', 'm', "'", '`', '"', 'q', '@'].includes(last) && !(last === 'q' && this.recording);
    }
    get waitingMap() {
      return this.mapPending.length > 0;
    }
    _mapIn(k) {
      const mm = this._mapMode();
      const table = mm && this.maps[mm];
      if (!table || !Object.keys(table).length) {
        this._dispatch(k);
        return;
      }
      this.mapPending.push(k);
      this._mapResolve(false);
    }
    /** Истёк timeoutlen: ожидавшие клавиши — как есть (или по более короткому отображению). */
    timeout() {
      if (this.mapPending.length) this._mapResolve(true);
      this._scroll();
    }
    _mapResolve(timeout) {
      while (this.mapPending.length) {
        const table = this.maps[this._mapMode()] || {};
        const s = this.mapPending.join('\u0001');
        let exact = null;
        let longer = false;
        for (const lhs of Object.keys(table)) {
          if (lhs === s) exact = table[lhs];
          else if (lhs.startsWith(s + '\u0001')) longer = true;
        }
        if (longer && !timeout) return;
        if (exact) {
          this.mapPending = [];
          this._runMap(exact);
          return;
        }
        let done = false;
        for (let n = this.mapPending.length - 1; n >= 1; n--) {
          const pre = this.mapPending.slice(0, n).join('\u0001');
          if (table[pre]) {
            const rest = this.mapPending.slice(n);
            this.mapPending = [];
            this._runMap(table[pre]);
            for (const r of rest) this._mapIn(r);
            done = true;
            break;
          }
        }
        if (done) return;
        const first = this.mapPending.shift();
        this._dispatch(first);
        timeout = false;
      }
    }
    _runMap(m) {
      this.mapDepth = (this.mapDepth || 0) + 1;
      try {
        if (this.mapDepth > 50) {
          this.fail('E223: recursive mapping');
          return;
        }
        for (const k of m.rhs) {
          if (this.closed) return;
          if (m.noremap) this._dispatch(k);
          else this._mapIn(k);
        }
      } finally {
        this.mapDepth--;
      }
    }
    _dispatch(k) {
      if (this.closed) return;
      try {
        switch (this.mode) {
          case 'more':
            this._moreKey(k);
            break;
          case 'confirm':
            this._confirmKey(k);
            break;
          case 'cmdline':
            this._cmdKey(k);
            break;
          case 'insert':
          case 'replace':
            this._insKey(k);
            break;
          default:
            this._normKey(k);
        }
      } catch (e) {
        if (!(e instanceof VimErr)) throw e;
        this.pend = [];
        this.fail(e.message);
      }
      if (!this.holdUndo && this.mode !== 'insert' && this.mode !== 'replace' && this.mode !== 'confirm' && !this.oneShot && !(this.mode === 'cmdline' && this.cmdline && this.cmdline.from === 'insert')) this._closeUndo();
      this._scroll();
    }
    /** Набрать клавиши без отображений (точка, :normal!) или с ними (макрос). */
    _runKeys(keys, remap) {
      for (const k of keys) {
        if (this.closed || this.abort) break;
        if (remap) this._mapIn(k);
        else this._dispatch(k);
      }
    }

    /* ------------------------------ обычный режим ------------------------------ */
    _normKey(k) {
      if (!this.pend.length) this.cmdCur = Object.assign({}, this.cur);
      this.pend.push(k);
      let cmd;
      try {
        cmd = this._parse(this.pend, this.mode === 'visual');
      } catch (e) {
        if (e === NEED) return;
        throw e;
      }
      const keys = this.pend;
      this.pend = [];
      if (!cmd) {
        this.bell();
        return;
      }
      cmd.count = cmd.n1 || cmd.n2 ? (cmd.n1 || 1) * (cmd.n2 || 1) : 0;
      cmd.keys = keys.slice(cmd.start);
      if (cmd.search && !cmd.op && !cmd.vop) this._startCmd(cmd.search, '', { count: cmd.count });
      else if (this.mode === 'visual') this._execVisual(cmd);
      else if (cmd.op) this._execOp(cmd);
      else if (cmd.motion) this._doMotion(cmd);
      else this._execAct(cmd);
      if (this.oneShot && this.mode === 'normal') {
        this.oneShot = false;
        this.mode = 'insert';
        this._clamp();
      }
    }
    _parse(keys, visual) {
      let i = 0;
      const nx = () => {
        if (i >= keys.length) throw NEED;
        return keys[i++];
      };
      const cmd = { reg: null, n1: 0, n2: 0 };
      for (;;) {
        const k = nx();
        if (k === '"') {
          const r = nx();
          if (!/^[a-zA-Z0-9"\-_+*.:%#/]$/.test(r)) return null;
          cmd.reg = r;
          continue;
        }
        if (/^[1-9]$/.test(k) || (k === '0' && cmd.n1)) {
          cmd.n1 = cmd.n1 * 10 + Number(k);
          continue;
        }
        i--;
        break;
      }
      cmd.start = i;
      const k = nx();
      let key = k;
      let op = null;
      if (k.length === 1 && 'dcy<>=!'.includes(k)) op = k;
      else if (k === 'g') {
        const g = nx();
        if (g.length === 1 && '~uU?q'.includes(g)) op = 'g' + g;
        else key = 'g' + g;
      }
      if (op && visual) {
        cmd.vop = op;
        return cmd;
      }
      if (op) {
        cmd.op = op;
        for (;;) {
          const d = nx();
          if (/^[1-9]$/.test(d) || (d === '0' && cmd.n2)) {
            cmd.n2 = cmd.n2 * 10 + Number(d);
            continue;
          }
          i--;
          break;
        }
        let m = nx();
        if (m === 'v' || m === 'V' || m === '<C-v>') {
          cmd.force = m;
          m = nx();
        }
        if (op.length === 1 && m === op) cmd.line = true;
        else if (op.length === 2 && m === op[1]) cmd.line = true;
        else if (op.length === 2 && m === 'g') {
          const m2 = nx();
          if (m2 === op[1]) cmd.line = true;
          else if (G_MOTIONS.includes('g' + m2)) cmd.motion = { k: 'g' + m2 };
          else return null;
        } else if (m === 'i' || m === 'a') cmd.obj = m + nx();
        else if (m === '/' || m === '?') cmd.search = m;
        else {
          const mo = this._motionKey(m, nx);
          if (!mo) return null;
          cmd.motion = mo;
        }
        return cmd;
      }
      if (G_MOTIONS.includes(key)) {
        cmd.motion = { k: key };
        return cmd;
      }
      if (key !== k) {
        if (G_ACTIONS.includes(key)) {
          cmd.act = key;
          return cmd;
        }
        return null;
      }
      if (visual && (k === 'i' || k === 'a')) {
        cmd.obj = k + nx();
        return cmd;
      }
      if (visual && 'oOIAuUrJpPxXDCSRYsc~'.includes(k) && k.length === 1) {
        cmd.act = k;
        if (k === 'r') cmd.arg = nx();
        return cmd;
      }
      if (k === '/' || k === '?') {
        cmd.search = k;
        return cmd;
      }
      const mo = this._motionKey(k, nx);
      if (mo) {
        cmd.motion = mo;
        return cmd;
      }
      if (ARG_ACTIONS.includes(k)) {
        cmd.act = k;
        if (k === 'q' && this.recording) return cmd;
        cmd.arg = nx();
        if (k === 'r' && (cmd.arg === '<C-v>' || cmd.arg === '<C-q>')) cmd.arg = nx();
        return cmd;
      }
      if (k === 'Z') {
        cmd.act = 'Z' + nx();
        return cmd.act === 'ZZ' || cmd.act === 'ZQ' ? cmd : null;
      }
      if (k === 'z') {
        cmd.act = 'z' + nx();
        return cmd;
      }
      if (k === '<C-w>') {
        nx();
        cmd.act = '<C-w>';
        return cmd;
      }
      if (ACTIONS.has(k)) {
        cmd.act = k;
        return cmd;
      }
      return null;
    }
    _motionKey(m, nx) {
      if (m.length === 1 && 'fFtT'.includes(m)) {
        let a = nx();
        if (a === '<C-v>' || a === '<C-q>') a = nx();
        const ch = a.length === 1 ? a : a === '<Tab>' ? '\t' : null;
        return ch === null ? null : { k: m, arg: ch };
      }
      if (m === "'" || m === '`') return { k: m, arg: nx() };
      if (m === 'g') {
        const g = nx();
        return G_MOTIONS.includes('g' + g) ? { k: 'g' + g } : null;
      }
      if (m === '[' || m === ']') {
        const b = nx();
        return '({)}[]'.includes(b) && b.length === 1 ? { k: m + b } : null;
      }
      return MOTIONS.has(m) ? { k: m } : null;
    }

    /* ------------------------------ движения ------------------------------ */
    _cls(p, big) {
      const s = this.lines[p.r];
      if (p.c >= s.length) return s.length ? 0 : -1;
      return clsOf(s[p.c], big);
    }
    _next(p) {
      const s = this.lines[p.r];
      if (p.c < s.length) return { r: p.r, c: p.c + 1 };
      if (p.r < this.lines.length - 1) return { r: p.r + 1, c: 0 };
      return null;
    }
    _prev(p) {
      if (p.c > 0) return { r: p.r, c: p.c - 1 };
      if (p.r > 0) return { r: p.r - 1, c: this.lines[p.r - 1].length };
      return null;
    }
    _w(p, big) {
      let q = p;
      const k = this._cls(q, big);
      if (k > 0) while (q && this._cls(q, big) === k) q = this._next(q);
      else if (k === -1) q = this._next(q);
      while (q && this._cls(q, big) === 0) q = this._next(q);
      return q;
    }
    _e(p, big) {
      let q = this._next(p);
      while (q && this._cls(q, big) <= 0) q = this._next(q);
      if (!q) return null;
      const k = this._cls(q, big);
      for (;;) {
        const n = this._next(q);
        if (!n || n.r !== q.r || this._cls(n, big) !== k) break;
        q = n;
      }
      return q;
    }
    _b(p, big) {
      let q = this._prev(p);
      while (q && this._cls(q, big) === 0) q = this._prev(q);
      if (!q) return null;
      const k = this._cls(q, big);
      if (k === -1) return q;
      for (;;) {
        const n = this._prev(q);
        if (!n || n.r !== q.r || this._cls(n, big) !== k) break;
        q = n;
      }
      return q;
    }
    _ge(p, big) {
      let q = p;
      const k = this._cls(q, big);
      if (k > 0) while (q && this._cls(q, big) === k) q = this._prev(q);
      else q = this._prev(q);
      while (q && this._cls(q, big) === 0) q = this._prev(q);
      return q;
    }
    _isWordEnd(q, big) {
      const k = this._cls(q, big);
      if (k <= 0) return false;
      const n = this._next(q);
      return !n || n.r !== q.r || this._cls(n, big) !== k;
    }
    _sentStarts() {
      const L = this.lines;
      const res = [];
      let need = true;
      for (let r = 0; r < L.length; r++) {
        const s = L[r];
        if (!s.trim()) {
          res.push({ r, c: 0 });
          need = true;
          continue;
        }
        for (let c = 0; c < s.length; c++) {
          if (need && !isBlank(s[c])) {
            res.push({ r, c });
            need = false;
          }
          if ('.!?'.includes(s[c])) {
            let j = c + 1;
            while (j < s.length && ')]"\''.includes(s[j])) j++;
            if (j >= s.length || isBlank(s[j])) {
              need = true;
              c = j - 1;
            }
          }
        }
      }
      return res;
    }
    _bracket(p, open, close, dir) {
      let depth = 0;
      let q = p;
      for (;;) {
        q = dir > 0 ? this._next(q) : this._prev(q);
        if (!q) return null;
        const x = this.lines[q.r][q.c];
        if (x === (dir > 0 ? open : close)) depth++;
        else if (x === (dir > 0 ? close : open)) {
          if (!depth) return q;
          depth--;
        }
      }
    }
    _pct() {
      const s = this.lines[this.cur.r];
      const pairs = '(){}[]';
      let c = this.cur.c;
      while (c < s.length && !pairs.includes(s[c])) c++;
      if (c >= s.length) return null;
      const idx = pairs.indexOf(s[c]);
      const open = idx % 2 === 0;
      return this._bracket({ r: this.cur.r, c }, pairs[open ? idx : idx - 1], pairs[open ? idx + 1 : idx], open ? 1 : -1);
    }
    _botLine() {
      const tw = Math.max(1, this.cols - this._nuw());
      let used = 0;
      let r = this.top;
      for (; r < this.lines.length; r++) {
        const n = this.opts.wrap ? this._lineRows(r, tw) : 1;
        if (used + n > this.rows) break;
        used += n;
      }
      return Math.max(this.top, r - 1);
    }
    _target(mo, count, op) {
      const L = this.lines;
      const last = L.length - 1;
      const n = count || 1;
      const { r, c } = this.cur;
      const len = L[r].length;
      switch (mo.k) {
        case 'h':
        case '<Left>':
        case '<BS>':
          if (c === 0) {
            if (mo.k === '<BS>' && r > 0 && !op) return { r: r - 1, c: Math.max(0, L[r - 1].length - 1) };
            return null;
          }
          return { r, c: Math.max(0, c - n) };
        case 'l':
        case '<Right>':
        case ' ': {
          const max = op ? len : Math.max(0, len - 1);
          if (c >= max) {
            if (mo.k === ' ' && r < last && !op) return { r: r + 1, c: 0 };
            return null;
          }
          return { r, c: Math.min(max, c + n) };
        }
        case 'j':
        case '<Down>':
        case '<C-n>':
        case '<NL>':
        case 'gj':
        case 'g<Down>':
          if (r >= last) return null;
          return { r: Math.min(last, r + n), c: null, lw: true };
        case 'k':
        case '<Up>':
        case '<C-p>':
        case 'gk':
        case 'g<Up>':
          if (r <= 0) return null;
          return { r: Math.max(0, r - n), c: null, lw: true };
        case '+':
        case '<CR>': {
          if (r >= last) return null;
          const nr = Math.min(last, r + n);
          return { r: nr, c: this.fnb(nr), lw: true };
        }
        case '-': {
          if (r <= 0) return null;
          const nr = Math.max(0, r - n);
          return { r: nr, c: this.fnb(nr), lw: true };
        }
        case '_': {
          const nr = Math.min(last, r + n - 1);
          return { r: nr, c: this.fnb(nr), lw: true };
        }
        case '0':
        case '<Home>':
        case 'g0':
        case 'g<Home>':
          return { r, c: 0 };
        case '^':
        case 'g^':
          return { r, c: this.fnb(r) };
        case '$':
        case '<End>':
        case 'g$':
        case 'g<End>': {
          const nr = Math.min(last, r + n - 1);
          if (r + n - 1 > last) return null;
          return { r: nr, c: Math.max(0, L[nr].length - 1), incl: true, want: Infinity };
        }
        case 'g_': {
          const nr = Math.min(last, r + n - 1);
          return { r: nr, c: Math.max(0, L[nr].replace(/[ \t]+$/, '').length - 1), incl: true };
        }
        case 'gm':
          return { r, c: Math.min(Math.max(0, len - 1), Math.floor((this.cols - this._nuw()) / 2)) };
        case 'gM':
          return { r, c: Math.floor(Math.max(0, len - 1) / 2) };
        case '|':
          return { r, c: Math.min(n - 1, Math.max(0, len - 1)) };
        case 'G': {
          const nr = count ? Math.min(last, count - 1) : last;
          return { r: nr, c: this.fnb(nr), lw: true, jump: true };
        }
        case 'gg': {
          const nr = count ? Math.min(last, count - 1) : 0;
          return { r: nr, c: this.fnb(nr), lw: true, jump: true };
        }
        case 'go': {
          const text = this.lines.join('\n');
          const off = Math.min(text.length, Math.max(0, n - 1));
          const p = this._toPos(off);
          return { r: p.r, c: p.c, jump: true };
        }
        case 'w':
        case 'W':
        case '<S-Right>': {
          const big = mo.k === 'W';
          let q = this.cur;
          let p = null;
          for (let i = 0; i < n; i++) {
            p = this._w(q, big);
            if (!p) break;
            q = p;
          }
          if (!p) {
            if (op) return { r: last, c: L[last].length, noAdj: true };
            const end = { r: last, c: Math.max(0, L[last].length - 1) };
            if (end.r === r && end.c === c) return null;
            return end;
          }
          if (op && q.r > r) {
            // «dw» на последнем слове строки не захватывает перевод строки (:help word)
            let b = this._prev(q);
            while (b && this._cls(b, big) === 0 && (b.r > r || b.c > c)) b = this._prev(b);
            if (b && b.r < q.r) return { r: b.r, c: Math.max(b.c + 1, b.r === r ? c : 0), noAdj: true, endLine: true };
          }
          return q;
        }
        case 'e':
        case 'E': {
          const big = mo.k === 'E';
          let q = this.cur;
          for (let i = 0; i < n; i++) {
            if (mo.cw && i === 0 && this._isWordEnd(q, big)) continue;
            const p = this._e(q, big);
            if (!p) return i || (mo.cw && i === 0) ? Object.assign({}, q, { incl: true }) : null;
            q = p;
          }
          return Object.assign({}, q, { incl: true });
        }
        case 'b':
        case 'B':
        case '<S-Left>': {
          let q = this.cur;
          for (let i = 0; i < n; i++) {
            const p = this._b(q, mo.k === 'B');
            if (!p) return i ? q : null;
            q = p;
          }
          return q;
        }
        case 'ge':
        case 'gE': {
          let q = this.cur;
          for (let i = 0; i < n; i++) {
            const p = this._ge(q, mo.k === 'gE');
            if (!p) return i ? Object.assign({}, q, { incl: true }) : { r: 0, c: 0, incl: true };
            q = p;
          }
          if (q.c >= L[q.r].length && L[q.r].length) q = { r: q.r, c: L[q.r].length - 1 };
          return Object.assign({}, q, { incl: true });
        }
        case 'f':
        case 'F':
        case 't':
        case 'T':
          this.lastFind = { k: mo.k, ch: mo.arg };
          return this._find(mo.k, mo.arg, n, false);
        case ';':
        case ',': {
          const lf = this.lastFind;
          if (!lf) return null;
          const k = mo.k === ';' ? lf.k : { f: 'F', F: 'f', t: 'T', T: 't' }[lf.k];
          return this._find(k, lf.ch, n, true);
        }
        case '%': {
          if (count) {
            if (count > 100) return null;
            const nr = Math.floor((count * L.length + 99) / 100) - 1;
            return { r: nr, c: this.fnb(nr), lw: true, jump: true };
          }
          const p = this._pct();
          return p ? { r: p.r, c: p.c, incl: true, jump: true } : null;
        }
        case '[(':
        case '[{':
        case '])':
        case ']}': {
          const open = mo.k[1] === '(' || mo.k[1] === ')' ? '(' : '{';
          const close = open === '(' ? ')' : '}';
          let q = this.cur;
          for (let i = 0; i < n; i++) {
            const p = this._bracket(q, open, close, mo.k[0] === '[' ? -1 : 1);
            if (!p) return i ? q : null;
            q = p;
          }
          return Object.assign({}, q, { incl: mo.k[0] === ']', jump: true });
        }
        case '[[':
        case '[]':
          return { r: 0, c: 0, jump: true };
        case ']]':
        case '][':
          return { r: last, c: 0, jump: true };
        case '}':
        case '{': {
          let nr = r;
          for (let i = 0; i < n; i++) {
            if (mo.k === '}') {
              if (nr >= last) {
                if (i) break;
                if (c >= Math.max(0, len - 1) && r === last) return null;
                break;
              }
              while (nr < last && L[nr] === '') nr++;
              while (nr < last && L[nr] !== '') nr++;
            } else {
              if (nr <= 0) {
                if (!i && c === 0) return null;
                break;
              }
              while (nr > 0 && L[nr] === '') nr--;
              while (nr > 0 && L[nr] !== '') nr--;
            }
          }
          if (mo.k === '}' && nr === last && L[nr] !== '') return op ? { r: nr, c: L[nr].length, jump: true, noAdj: true } : { r: nr, c: Math.max(0, L[nr].length - 1), jump: true };
          return { r: nr, c: 0, jump: true };
        }
        case '(':
        case ')': {
          const st = this._sentStarts();
          let q = this.cur;
          for (let i = 0; i < n; i++) {
            let p = null;
            if (mo.k === ')') p = st.find((x) => x.r > q.r || (x.r === q.r && x.c > q.c));
            else for (const x of st) if (x.r < q.r || (x.r === q.r && x.c < q.c)) p = x;
            if (!p) {
              if (mo.k === ')') p = { r: last, c: Math.max(0, L[last].length - (op ? 0 : 1)) };
              else p = { r: 0, c: 0 };
              if (p.r === q.r && p.c === q.c) return i ? q : null;
            }
            q = p;
          }
          return Object.assign({}, q, { jump: true });
        }
        case 'H':
        case 'L':
        case 'M': {
          const bot = this._botLine();
          const so = this.top > 0 || bot < last ? Math.min(this.opts.scrolloff, Math.floor((this.rows - 1) / 2)) : 0;
          let nr;
          if (mo.k === 'H') nr = Math.min(bot, this.top + n - 1, last);
          else if (mo.k === 'L') nr = Math.max(this.top, bot - n + 1);
          else nr = this.top + Math.floor((Math.min(bot, last) - this.top) / 2);
          if (mo.k === 'H' && this.top > 0) nr = Math.max(nr, Math.min(bot, this.top + so));
          if (mo.k === 'L' && bot < last) nr = Math.min(nr, Math.max(this.top, bot - so));
          return { r: nr, c: this.fnb(nr), lw: true, jump: true };
        }
        case "'":
        case '`': {
          const p = this._markPos(mo.arg);
          if (!p) throw err('E20: Mark not set');
          const nr = Math.min(last, p.r);
          if (mo.k === "'") return { r: nr, c: this.fnb(nr), lw: true, jump: true };
          return { r: nr, c: Math.min(p.c, Math.max(0, L[nr].length - (op ? 0 : 1))), jump: true };
        }
        case 'n':
        case 'N': {
          if (!this.lastSearch) throw err('E35: No previous regular expression');
          const dir = mo.k === 'n' ? this.searchDir : -this.searchDir;
          return this._searchTarget(this.lastSearch.pat, dir, n, this.lastSearch.off, true);
        }
        case '*':
        case '#':
        case 'g*':
        case 'g#': {
          const w = this._wordUnder();
          if (!w) throw err('E348: No string under cursor');
          const exact = mo.k.length === 1;
          const esc = w.text.replace(/[\\/.*$^~[\]]/g, '\\$&');
          const pat = (exact && WORD_RE.test(w.text[0]) ? '\\<' : '') + esc + (exact && WORD_RE.test(w.text[w.text.length - 1]) ? '\\>' : '');
          const dir = mo.k.endsWith('*') ? 1 : -1;
          this.lastSearch = { pat, off: '' };
          this.searchDir = dir;
          this.nohl = false;
          this._hist('/', pat);
          const save = this.cur;
          if (dir < 0) this.cur = { r: w.r, c: w.c };
          try {
            return this._searchTarget(pat, dir, n, '', true, true);
          } finally {
            this.cur = save;
          }
        }
      }
      return null;
    }
    _find(kind, ch, n, rep) {
      const s = this.lines[this.cur.r];
      let c = this.cur.c;
      for (let i = 0; i < n; i++) {
        if (kind === 'f' || kind === 't') {
          const from = c + 1 + (kind === 't' && rep && i === 0 ? 1 : 0);
          const j = s.indexOf(ch, from);
          if (j < 0) return null;
          c = j;
        } else {
          const from = c - 1 - (kind === 'T' && rep && i === 0 ? 1 : 0);
          const j = from < 0 ? -1 : s.lastIndexOf(ch, from);
          if (j < 0) return null;
          c = j;
        }
      }
      if (kind === 't') c -= 1;
      if (kind === 'T') c += 1;
      return { r: this.cur.r, c, incl: kind === 'f' || kind === 't' };
    }
    _wordUnder() {
      const s = this.lines[this.cur.r];
      let c = this.cur.c;
      while (c < s.length && !WORD_RE.test(s[c])) c++;
      let test = (ch) => WORD_RE.test(ch);
      if (c >= s.length) {
        c = this.cur.c;
        while (c < s.length && isBlank(s[c])) c++;
        if (c >= s.length) return null;
        test = (ch) => !isBlank(ch);
      }
      let a = c;
      while (a > 0 && test(s[a - 1])) a--;
      let b = c;
      while (b < s.length && test(s[b])) b++;
      return { r: this.cur.r, c: a, text: s.slice(a, b) };
    }
    _markPos(m) {
      if (m === '`' || m === "'") return this.marks["'"] || { r: 0, c: 0 };
      if (/^[A-Z]$/.test(m)) m = m.toLowerCase();
      const p = this.marks[m];
      return p ? { r: Math.min(p.r, this.lines.length - 1), c: p.c } : null;
    }
    _pushJump() {
      const here = Object.assign({}, this.cur);
      this.marks["'"] = here;
      this.jumps = this.jumps.filter((j) => j.r !== here.r);
      this.jumps.push(here);
      if (this.jumps.length > 100) this.jumps.shift();
      this.jumpIdx = this.jumps.length;
    }
    _doMotion(cmd) {
      const t = this._target(cmd.motion, cmd.count, false);
      if (!t) {
        this.bell();
        return;
      }
      if (t.jump) this._pushJump();
      this.cur.r = t.r;
      if (t.c === null || t.c === undefined) this.cur.c = this._colWant(t.r);
      else this.cur.c = t.c;
      this._clamp();
      if (t.want !== undefined) this.want = t.want;
      else if (t.c !== null && t.c !== undefined) this._setWant();
      if (this.mode === 'visual') this.vEol = t.want === Infinity;
    }
    _gotoLine(n) {
      const r = Math.max(0, Math.min(this.lines.length - 1, n - 1));
      this.cur = { r, c: this.fnb(r) };
      this._setWant();
    }

    /* ------------------------------ поиск ------------------------------ */
    _ft() {
      if (this._ftTick !== this.tick) {
        this._ftText = this.lines.join('\n');
        const st = [0];
        for (let i = 0; i < this.lines.length - 1; i++) st.push(st[i] + this.lines[i].length + 1);
        this._ftStarts = st;
        this._ftTick = this.tick;
      }
      return this._ftText;
    }
    _toOff(p) {
      this._ft();
      return this._ftStarts[p.r] + p.c;
    }
    _toPos(off) {
      this._ft();
      const st = this._ftStarts;
      let lo = 0;
      let hi = st.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (st[mid] <= off) lo = mid;
        else hi = mid - 1;
      }
      return { r: lo, c: off - st[lo] };
    }
    _re(pat, o) {
      o = o || {};
      const ic = o.ic !== undefined ? o.ic : this.opts.ignorecase;
      const scs = o.noScs ? false : this.opts.smartcase;
      const key = pat + '\u0001' + ic + scs + this.opts.magic + (this.lastRep || '');
      this._reCache = this._reCache || new Map();
      let r = this._reCache.get(key);
      if (!r) {
        r = compilePattern(pat, { ic, scs, magic: this.opts.magic, lastRep: this.lastRep });
        if (this._reCache.size > 50) this._reCache.clear();
        this._reCache.set(key, r);
      }
      r.re.lastIndex = 0;
      return r;
    }
    _matchAt(re, text, i) {
      re.lastIndex = i;
      for (;;) {
        const m = re.exec(text);
        if (!m) return null;
        return m;
      }
    }
    _findMatch(re, dir, p) {
      const text = this._ft();
      const from = this._toOff(p);
      if (dir > 0) {
        let m = from + 1 <= text.length ? this._matchAt(re, text, from + 1) : null;
        if (m) return { m, wrapped: false };
        if (!this.opts.wrapscan) return null;
        m = this._matchAt(re, text, 0);
        return m && m.index <= from + 0 ? { m, wrapped: true } : m && m.index > from ? { m, wrapped: false } : m ? { m, wrapped: true } : null;
      }
      let best = null;
      let lastAll = null;
      re.lastIndex = 0;
      for (let m; (m = re.exec(text));) {
        if (m.index < from) best = m;
        lastAll = m;
        if (m[0] === '') re.lastIndex++;
        if (re.lastIndex > text.length) break;
      }
      if (best) return { m: best, wrapped: false };
      if (!this.opts.wrapscan || !lastAll) return null;
      return { m: lastAll, wrapped: true };
    }
    _searchTarget(pat, dir, count, off, move, star) {
      const { re } = this._re(pat, star ? { noScs: true } : undefined);
      let p = Object.assign({}, this.cur);
      let m = null;
      let wrapped = false;
      for (let i = 0; i < count; i++) {
        const r = this._findMatch(re, dir, p);
        if (!r) {
          if (!this.opts.wrapscan) throw err((dir > 0 ? 'E385: Search hit BOTTOM without match for: ' : 'E384: Search hit TOP without match for: ') + pat);
          throw err('E486: Pattern not found: ' + pat);
        }
        if (r.wrapped) wrapped = true;
        m = r.m;
        p = this._toPos(m.index);
      }
      let t = { r: p.r, c: p.c, jump: true };
      const mo = /^([esb]?)([+-]?\d*)$/.exec(off || '');
      if (mo && (mo[1] || mo[2])) {
        const num = mo[2] === '+' || mo[2] === '-' ? Number(mo[2] + '1') : Number(mo[2] || 0);
        if (!mo[1]) {
          const nr = Math.max(0, Math.min(this.lines.length - 1, p.r + num));
          t = { r: nr, c: this.fnb(nr), lw: true, jump: true };
        } else {
          const endOff = mo[1] === 'e' ? m.index + Math.max(0, m[0].length - 1) : m.index;
          const q = this._toPos(Math.max(0, Math.min(this._ft().length, endOff + num)));
          t = { r: q.r, c: q.c, jump: true, incl: mo[1] === 'e' };
        }
      }
      if (t.c >= this.lines[t.r].length && this.lines[t.r].length && !t.incl) {
        const nx = t.r < this.lines.length - 1 ? { r: t.r + 1, c: 0 } : { r: t.r, c: this.lines[t.r].length - 1 };
        t.r = nx.r;
        t.c = nx.c;
      }
      if (move) {
        if (wrapped) this.say(dir > 0 ? 'search hit BOTTOM, continuing at TOP' : 'search hit TOP, continuing at BOTTOM', 'warn');
        else this.say((dir > 0 ? '/' : '?') + pat + (off ? (dir > 0 ? '/' : '?') + off : ''), '');
      }
      return t;
    }
    _hist(type, s) {
      const h = this.hist[type];
      const i = h.indexOf(s);
      if (i >= 0) h.splice(i, 1);
      h.push(s);
      if (h.length > this.opts.history) h.shift();
    }

    /* ------------------------------ операторы ------------------------------ */
    _rangeFrom(a, t, mo) {
      let s = { r: a.r, c: a.c };
      let e = { r: t.r, c: t.c === null || t.c === undefined ? this._colWant(t.r) : t.c };
      if (t.lw) return { sr: Math.min(s.r, e.r), er: Math.max(s.r, e.r), lw: true };
      if (e.r < s.r || (e.r === s.r && e.c < s.c)) [s, e] = [e, s];
      const incl = !!t.incl;
      if (!incl && e.c === 0 && e.r > s.r && !t.noAdj) {
        // :help exclusive-linewise
        e = { r: e.r - 1, c: this.lines[e.r - 1].length };
        if (s.c <= lead(this.lines[s.r]).length) return { sr: s.r, er: e.r, lw: true };
        return { sr: s.r, sc: s.c, er: e.r, ec: e.c };
      }
      const ec = incl ? Math.min(e.c + 1, this.lines[e.r].length) : e.c;
      void mo;
      return { sr: s.r, sc: s.c, er: e.r, ec };
    }
    _execOp(cmd) {
      const op = cmd.op;
      const n = cmd.count;
      let rg;
      if (cmd.line) {
        const r1 = this.cur.r;
        const want = r1 + (n || 1) - 1;
        if (want > this.lines.length - 1 && (n || 1) > 1 && op !== 'd' && op !== 'y' && op !== 'c') return this.bell();
        rg = { sr: r1, er: Math.min(this.lines.length - 1, want), lw: true };
      } else if (cmd.obj) {
        rg = this._textObj(cmd.obj, n || 1);
        if (!rg) return this.bell();
      } else if (cmd.search) {
        this._startCmd(cmd.search === '/' ? '/' : '?', '', { op: cmd });
        return;
      } else {
        let mo = cmd.motion;
        if (op === 'c' && (mo.k === 'w' || mo.k === 'W') && this._cls(this.cur, mo.k === 'W') > 0) mo = { k: mo.k === 'w' ? 'e' : 'E', cw: true };
        const t = this._target(mo, n, true);
        if (!t) return this.bell();
        rg = this._rangeFrom(this.cur, t, mo);
        if (cmd.force === 'V') rg = { sr: rg.sr, er: rg.er, lw: true };
        else if (cmd.force === 'v' && rg.lw) rg = { sr: rg.sr, sc: this.cur.c, er: rg.er, ec: Math.min(this.lines[rg.er].length, t.c + 1) };
        cmd.mk = mo.k;
      }
      this._applyOp(op, rg, cmd);
    }
    _applyOp(op, rg, cmd) {
      const reg = cmd.reg;
      this.marks['['] = { r: rg.sr, c: rg.sc || 0 };
      this.marks[']'] = { r: rg.er, c: Math.max(0, (rg.ec || 1) - 1) };
      switch (op) {
        case 'y':
          return this._yank(rg, reg, true);
        case 'd':
          this._delete(rg, reg, cmd.mk);
          return this._setDot(cmd);
        case 'c':
          return this._change(rg, reg, cmd);
        case '>':
        case '<':
          this._shift(rg, op === '>' ? 1 : -1, 1);
          return this._setDot(cmd);
        case 'g~':
        case 'gu':
        case 'gU':
        case 'g?':
          this._caseOp(rg, op);
          return this._setDot(cmd);
        case '=':
          this._reindent(rg);
          return this._setDot(cmd);
        case 'gq':
          this._format(rg);
          return this._setDot(cmd);
        case '!': {
          const a = rg.sr === this.cur.r ? '.' : rg.sr + 1;
          const b = rg.er === rg.sr ? '' : rg.er === this.cur.r ? ',.' : ',.+' + (rg.er - this.cur.r);
          this.cur.r = rg.sr;
          return this._startCmd(':', (a === '.' && !b ? '.' : rg.sr === this.cur.r ? '.' + b : a + b) + '!');
        }
      }
    }
    _setDot(cmd, extra) {
      if (this.replaying) return;
      this.dot = { keys: cmd.keys.concat(extra || []), reg: cmd.reg, count: cmd.count };
    }
    _extract(rg) {
      const L = this.lines;
      if (rg.lw) return { text: L.slice(rg.sr, rg.er + 1), type: 'l' };
      if (rg.block) {
        const t = [];
        for (let r = rg.sr; r <= rg.er; r++) t.push(L[r].slice(rg.sc, rg.eol ? undefined : rg.ec));
        return { text: t, type: 'b' };
      }
      if (rg.sr === rg.er) return { text: [L[rg.sr].slice(rg.sc, rg.ec)], type: 'c' };
      const t = [L[rg.sr].slice(rg.sc)];
      for (let r = rg.sr + 1; r < rg.er; r++) t.push(L[r]);
      t.push(L[rg.er].slice(0, rg.ec));
      return { text: t, type: 'c' };
    }
    _removeChars(rg) {
      const L = this.lines;
      this._splice(rg.sr, rg.er - rg.sr + 1, [L[rg.sr].slice(0, rg.sc) + L[rg.er].slice(rg.ec)]);
    }
    _storeDel(reg, ex, mk) {
      if (reg === '_') return;
      const v = { text: ex.text, type: ex.type };
      if (reg && reg !== '"') {
        this._setReg(reg, v);
        return;
      }
      const big = ex.type === 'l' || ex.text.length > 1;
      if (big || (mk && BIG_DEL.includes(mk))) {
        for (let i = 9; i > 1; i--) if (this.regs[String(i - 1)]) this.regs[String(i)] = this.regs[String(i - 1)];
        this.regs['1'] = v;
      }
      if (!big) this.regs['-'] = v;
      this.regs['"'] = v;
    }
    _setReg(name, v) {
      if (name === '_') return;
      if (/^[A-Z]$/.test(name)) {
        const lo = name.toLowerCase();
        const old = this.regs[lo];
        if (old) {
          if (old.type === 'l' || v.type === 'l') v = { text: old.text.concat(v.text), type: 'l' };
          else v = { text: old.text.slice(0, -1).concat([old.text[old.text.length - 1] + v.text[0]], v.text.slice(1)), type: 'c' };
        }
        name = lo;
      }
      if ((name === '+' || name === '*') && this.io.clipboard) {
        try {
          this.io.clipboard(regText(v));
        } catch (e) {
          /* буфер обмена недоступен */
        }
      }
      if (name === '*') name = '+';
      this.regs[name] = v;
      this.regs['"'] = v;
    }
    _getReg(name) {
      if (!name || name === '"') return this.regs['"'] || null;
      if (/^[A-Z]$/.test(name)) name = name.toLowerCase();
      if (name === '*') name = '+';
      if (name === '.') return this.lastInserted ? { text: this.lastInserted.split('\n'), type: 'c' } : null;
      if (name === ':') return this.lastEx ? { text: [this.lastEx], type: 'c' } : null;
      if (name === '/') return this.lastSearch ? { text: [this.lastSearch.pat], type: 'c' } : null;
      if (name === '%') return this.path ? { text: [this.path], type: 'c' } : null;
      if (name === '#') return this.alt ? { text: [this.alt], type: 'c' } : null;
      return this.regs[name] || null;
    }
    _yank(rg, reg, move) {
      const ex = this._extract(rg);
      const v = { text: ex.text, type: ex.type };
      if (reg !== '_') {
        if (reg && reg !== '"') this._setReg(reg, v);
        else {
          this.regs['0'] = v;
          this.regs['"'] = v;
        }
      }
      const n = rg.er - rg.sr + 1;
      if (n > this.opts.report) this.say((rg.block ? 'block of ' : '') + n + ' lines yanked');
      if (move) {
        if (rg.lw) this.cur = { r: rg.sr, c: rg.sr === this.cur.r ? this.cur.c : Math.min(this.cur.c, Math.max(0, this.lines[rg.sr].length - 1)) };
        else this.cur = { r: rg.sr, c: rg.sc };
        this._clamp();
        this._setWant();
      }
    }
    _delete(rg, reg, mk) {
      const ex = this._extract(rg);
      this._storeDel(reg, ex, mk);
      if (rg.lw) {
        const n = rg.er - rg.sr + 1;
        const all = n >= this.lines.length;
        this._splice(rg.sr, n, []);
        const r = Math.min(rg.sr, this.lines.length - 1);
        this.cur = { r, c: this.fnb(r) };
        if (all) this.say('--No lines in buffer--');
        else if (n > this.opts.report) this.say(n + ' fewer lines');
      } else if (rg.block) {
        for (let r = rg.sr; r <= rg.er; r++) {
          const s = this.lines[r];
          if (s.length > rg.sc) this.setLine(r, s.slice(0, rg.sc) + (rg.eol ? '' : s.slice(rg.ec)));
        }
        this.cur = { r: rg.sr, c: rg.sc };
      } else {
        this._removeChars(rg);
        this.cur = { r: rg.sr, c: rg.sc };
        if (rg.er - rg.sr > this.opts.report) this.say(rg.er - rg.sr + ' fewer lines');
      }
      this._clamp();
      this._setWant();
    }
    _change(rg, reg, cmd) {
      if (rg.lw) {
        const ex = this._extract(rg);
        this._storeDel(reg, ex, cmd.mk);
        const ind = this._aiOn() ? lead(this.lines[rg.sr]) : '';
        this._splice(rg.sr, rg.er - rg.sr + 1, [ind]);
        this.cur = { r: rg.sr, c: ind.length };
        this._startInsert({ kind: 'c', keys: cmd.keys, reg: cmd.reg, count: 1, dot: true });
        if (ind) this.aiLine = rg.sr;
        return;
      }
      if (rg.block) {
        const ex = this._extract(rg);
        this._storeDel(reg, ex, cmd.mk);
        this._delete(Object.assign({}, rg), '_', null);
        this.cur = { r: rg.sr, c: rg.sc };
        this._startInsert({ kind: 'c', keys: cmd.keys, reg: cmd.reg, count: 1, dot: true, block: { sr: rg.sr, er: rg.er, col: rg.sc, how: 'I', pad: false } });
        return;
      }
      const ex = this._extract(rg);
      this._storeDel(reg, ex, cmd.mk);
      this._removeChars(rg);
      this.cur = { r: rg.sr, c: rg.sc };
      this._startInsert({ kind: 'c', keys: cmd.keys, reg: cmd.reg, count: 1, dot: true });
    }
    _shiftLine(r, dir, times) {
      const s = this.lines[r];
      if (!s.length && dir > 0) return;
      const sw = this._sw();
      const ind = lead(s);
      const w = this._vcol(r, ind.length);
      let nw = Math.max(0, w + dir * sw * times);
      if (this.opts.shiftround) nw = Math.max(0, (dir > 0 ? Math.floor(w / sw) + times : Math.ceil(w / sw) - times) * sw);
      this.setLine(r, this._indentStr(nw) + s.slice(ind.length));
    }
    _indentStr(w) {
      if (this.opts.expandtab) return ' '.repeat(w);
      const ts = this.opts.tabstop;
      return '\t'.repeat(Math.floor(w / ts)) + ' '.repeat(w % ts);
    }
    _shift(rg, dir, times) {
      for (let r = rg.sr; r <= rg.er; r++) this._shiftLine(r, dir, times);
      this.cur = { r: rg.sr, c: this.fnb(rg.sr) };
      this._setWant();
      const n = rg.er - rg.sr + 1;
      if (n > this.opts.report) this.say(n + ' lines ' + (dir > 0 ? '>' : '<') + 'ed ' + times + ' time' + (times > 1 ? 's' : ''));
    }
    _caseOp(rg, op) {
      const fn = op === 'gu' || op === 'u' ? (s) => s.toLowerCase() : op === 'gU' || op === 'U' ? (s) => s.toUpperCase() : op === 'g?' ? rot13 : swapCase;
      const L = this.lines;
      for (let r = rg.sr; r <= rg.er; r++) {
        const s = L[r];
        let a = 0;
        let b = s.length;
        if (rg.block) {
          a = rg.sc;
          b = rg.eol ? s.length : rg.ec;
        } else if (!rg.lw) {
          if (r === rg.sr) a = rg.sc;
          if (r === rg.er) b = rg.ec;
        }
        this.setLine(r, s.slice(0, a) + fn(s.slice(a, b)) + s.slice(b));
      }
      this.cur = { r: rg.sr, c: rg.lw ? this.cur.c : rg.sc };
      this._clamp();
      const n = rg.er - rg.sr + 1;
      if (n > this.opts.report) this.say(n + ' lines changed');
    }
    _reindent(rg) {
      const ft = this.opts.filetype;
      const sw = this._sw();
      for (let r = rg.sr; r <= rg.er; r++) {
        const s = this.lines[r];
        if (!s.trim()) {
          this.setLine(r, '');
          continue;
        }
        let p = r - 1;
        while (p >= 0 && !this.lines[p].trim()) p--;
        let w;
        if (ft === 'json' || ft === 'sh') {
          if (p < 0) w = 0;
          else {
            const prev = this.lines[p].replace(/\s+#.*$/, '').trimEnd();
            w = this._vcol(p, lead(this.lines[p]).length);
            if (/[{[(]$/.test(prev) || (ft === 'sh' && /\b(then|do|else)$/.test(prev))) w += sw;
          }
          if (/^\s*[}\])]/.test(s) || (ft === 'sh' && /^\s*(fi|done|esac|else|elif)\b/.test(s))) w = Math.max(0, w - sw);
        } else w = this._vcol(r, lead(s).length);
        this.setLine(r, this._indentStr(w) + s.replace(/^[ \t]+/, ''));
      }
      this.cur = { r: rg.sr, c: this.fnb(rg.sr) };
      const n = rg.er - rg.sr + 1;
      if (n > this.opts.report) this.say(n + ' lines indented ');
    }
    _format(rg) {
      const tw = this.opts.textwidth || 79;
      const L = this.lines;
      const out = [];
      let para = [];
      const flush = () => {
        if (!para.length) return;
        const ind = lead(para[0]);
        const words = para.join(' ').trim().split(/\s+/);
        let line = ind;
        for (const w of words) {
          if (line.trim() && (line + ' ' + w).length > tw) {
            out.push(line);
            line = ind + w;
          } else line = line.trim() ? line + ' ' + w : ind + w;
        }
        out.push(line);
        para = [];
      };
      for (let r = rg.sr; r <= rg.er; r++) {
        if (!L[r].trim()) {
          flush();
          out.push('');
        } else para.push(L[r]);
      }
      flush();
      this._splice(rg.sr, rg.er - rg.sr + 1, out);
      this.cur = { r: Math.min(this.lines.length - 1, rg.sr + out.length - 1), c: 0 };
      this.cur.c = this.fnb(this.cur.r);
    }
    _sw() {
      return this.opts.shiftwidth || this.opts.tabstop;
    }
    _smart() {
      return !this.opts.paste && ['yaml', 'json', 'sh'].includes(this.opts.filetype);
    }
    _aiOn() {
      return !this.opts.paste && (this.opts.autoindent || this._smart());
    }

    /* ------------------------------ текстовые объекты ------------------------------ */
    _textObj(obj, n) {
      const t = obj[1];
      const inner = obj[0] === 'i';
      if (t === 'w' || t === 'W') return this._objWord(inner, t === 'W', n);
      if (t === 'p') return this._objPara(inner, n);
      if (t === 's') return this._objSent(inner);
      if (t === '"' || t === "'" || t === '`') return this._objQuote(inner, t);
      if (t === '(' || t === ')' || t === 'b') return this._objBlock(inner, '(', ')', n);
      if (t === '{' || t === '}' || t === 'B') return this._objBlock(inner, '{', '}', n);
      if (t === '[' || t === ']') return this._objBlock(inner, '[', ']', n);
      if (t === '<' || t === '>') return this._objBlock(inner, '<', '>', n);
      if (t === 't') return this._objTag(inner);
      return null;
    }
    _objWord(inner, big, n) {
      const r = this.cur.r;
      const s = this.lines[r];
      if (!s.length) return { sr: r, sc: 0, er: r, ec: 0 };
      const cls = (i) => clsOf(s[i], big);
      const c = Math.min(this.cur.c, s.length - 1);
      const k = cls(c);
      let st = c;
      let en = c;
      while (st > 0 && cls(st - 1) === k) st--;
      while (en < s.length - 1 && cls(en + 1) === k) en++;
      const runNext = () => {
        if (en >= s.length - 1) return false;
        const k2 = cls(en + 1);
        en++;
        while (en < s.length - 1 && cls(en + 1) === k2) en++;
        return true;
      };
      if (inner) {
        for (let i = 1; i < n; i++) if (!runNext()) break;
        return { sr: r, sc: st, er: r, ec: en + 1 };
      }
      if (k === 0) runNext();
      else if (en < s.length - 1 && cls(en + 1) === 0) runNext();
      else while (st > 0 && cls(st - 1) === 0) st--;
      for (let i = 1; i < n; i++) {
        if (!runNext()) break;
        if (en < s.length - 1 && cls(en + 1) === 0) runNext();
      }
      return { sr: r, sc: st, er: r, ec: en + 1 };
    }
    _objPara(inner, n) {
      const L = this.lines;
      const last = L.length - 1;
      const blank = (i) => !L[i].trim();
      const r = this.cur.r;
      const kind = blank(r);
      let sr = r;
      let er = r;
      while (sr > 0 && blank(sr - 1) === kind) sr--;
      while (er < last && blank(er + 1) === kind) er++;
      const more = () => {
        if (er >= last) return false;
        const k2 = blank(er + 1);
        er++;
        while (er < last && blank(er + 1) === k2) er++;
        return true;
      };
      if (inner) {
        for (let i = 1; i < n; i++) if (!more()) break;
      } else {
        if (!more() && !kind) while (sr > 0 && blank(sr - 1)) sr--;
        for (let i = 1; i < n; i++) {
          if (!more()) break;
          more();
        }
      }
      return { sr, er, lw: true };
    }
    _objSent(inner) {
      const st = this._sentStarts();
      const cur = this.cur;
      let a = { r: 0, c: 0 };
      let b = null;
      for (const x of st) {
        if (x.r < cur.r || (x.r === cur.r && x.c <= cur.c)) a = x;
        else if (!b) b = x;
      }
      const last = this.lines.length - 1;
      let end = b ? this._prev(b) : { r: last, c: this.lines[last].length };
      if (inner && end) while (end && end.c > 0 && isBlank(this.lines[end.r][end.c - 1] || '')) end = { r: end.r, c: end.c - 1 };
      if (!end) return null;
      if (end.c >= this.lines[end.r].length && end.r > a.r && !inner) end = { r: end.r, c: this.lines[end.r].length };
      return { sr: a.r, sc: a.c, er: end.r, ec: Math.min(end.c + (b && end.r === b.r ? 0 : 0), this.lines[end.r].length) };
    }
    _objQuote(inner, q) {
      const r = this.cur.r;
      const s = this.lines[r];
      const c = this.cur.c;
      const idx = [];
      for (let i = 0; i < s.length; i++) if (s[i] === q && s[i - 1] !== '\\') idx.push(i);
      let a = -1;
      let b = -1;
      for (let i = 0; i + 1 < idx.length; i += 2) {
        if (c >= idx[i] && c <= idx[i + 1]) {
          a = idx[i];
          b = idx[i + 1];
          break;
        }
      }
      if (a < 0) {
        for (let i = 0; i + 1 < idx.length; i += 2) {
          if (idx[i] > c) {
            a = idx[i];
            b = idx[i + 1];
            break;
          }
        }
      }
      if (a < 0) return null;
      if (inner) return { sr: r, sc: a + 1, er: r, ec: b };
      let st = a;
      let en = b + 1;
      if (isBlank(s[en] || '')) while (isBlank(s[en] || '')) en++;
      else while (st > 0 && isBlank(s[st - 1])) st--;
      return { sr: r, sc: st, er: r, ec: en };
    }
    _objBlock(inner, open, close, n) {
      const at = (q) => this.lines[q.r][q.c];
      let q = Object.assign({}, this.cur);
      let start = null;
      for (let level = 0; level < n; level++) {
        let depth = 0;
        let p = level === 0 ? q : this._prev(q);
        let first = level === 0;
        start = null;
        while (p) {
          const ch = at(p);
          if (ch === close && !first) depth++;
          else if (ch === open) {
            if (!depth) {
              start = p;
              break;
            }
            depth--;
          }
          first = false;
          p = this._prev(p);
        }
        if (!start) return null;
        q = start;
      }
      const end = this._bracket(start, open, close, 1);
      if (!end) return null;
      if (!inner) return { sr: start.r, sc: start.c, er: end.r, ec: end.c + 1 };
      const L = this.lines;
      if (start.c === L[start.r].replace(/\s+$/, '').length - 1 && end.c <= lead(L[end.r]).length && end.r > start.r) {
        if (end.r - start.r < 2) return { sr: start.r + 1, sc: 0, er: start.r + 1, ec: 0, empty: true };
        return { sr: start.r + 1, er: end.r - 1, lw: true };
      }
      const a = this._next(start);
      if (a.r === end.r && a.c >= end.c) return { sr: end.r, sc: end.c, er: end.r, ec: end.c };
      if (a.c >= L[a.r].length && a.r < end.r) return { sr: a.r + 1, sc: 0, er: end.r, ec: end.c };
      return { sr: a.r, sc: a.c, er: end.r, ec: end.c };
    }
    _objTag(inner) {
      const text = this._ft();
      const off = this._toOff(this.cur);
      const re = /<(\/?)([\w:-]+)[^>]*?(\/?)>/g;
      const stack = [];
      let best = null;
      for (let m; (m = re.exec(text));) {
        if (m[3]) continue;
        if (!m[1]) stack.push(m);
        else {
          for (let i = stack.length - 1; i >= 0; i--) {
            if (stack[i][2] === m[2]) {
              const o = stack[i];
              stack.length = i;
              const a = o.index;
              const b = m.index + m[0].length;
              if (a <= off && off < b && (!best || a > best.a)) best = { a, b, ia: a + o[0].length, ib: m.index };
              break;
            }
          }
        }
      }
      if (!best) return null;
      const s = this._toPos(inner ? best.ia : best.a);
      const e = this._toPos(inner ? best.ib : best.b);
      return { sr: s.r, sc: s.c, er: e.r, ec: e.c };
    }

    /* ------------------------------ действия обычного режима ------------------------------ */
    _execAct(cmd) {
      const n = cmd.count || 1;
      const k = cmd.act;
      const L = this.lines;
      const { r, c } = this.cur;
      const asOp = (op, motion, line) => this._execOp(Object.assign({}, cmd, { op, motion: motion ? { k: motion } : null, line: !!line, n1: cmd.count, n2: 0, count: cmd.count }));
      switch (k) {
        case 'x':
        case '<Del>':
          if (!L[r].length) return this.bell();
          return asOp('d', 'l');
        case 'X':
          return asOp('d', 'h');
        case 'D':
          return asOp('d', '$');
        case 'C':
          if (!L[r].length) {
            this._startInsert({ kind: 'c', keys: cmd.keys, count: 1, dot: true });
            return;
          }
          return asOp('c', '$');
        case 's':
          if (!L[r].length) {
            this._startInsert({ kind: 'c', keys: cmd.keys, count: 1, dot: true });
            return;
          }
          return asOp('c', 'l');
        case 'S':
          return asOp('c', null, true);
        case 'Y':
          return asOp('y', null, true);
        case 'p':
        case 'P':
        case 'gp':
        case 'gP':
          this._put(cmd.reg, n, k === 'P' || k === 'gP', k.length === 2);
          return this._setDot(cmd);
        case 'J':
        case 'gJ':
          if (!this._join(r, cmd.count, k === 'J')) return this.bell();
          return this._setDot(cmd);
        case 'r': {
          const a = cmd.arg;
          if (a === '<Esc>' || a === '<C-c>') return;
          const s = L[r];
          if (c + n > s.length) return this.bell();
          if (a === '<CR>' || a === '<NL>') {
            const right = s.slice(c + n);
            const ind = this._aiOn() ? lead(s) : '';
            this._splice(r, 1, [s.slice(0, c), ind + right.replace(/^[ \t]+/, '')]);
            this.cur = { r: r + 1, c: ind.length };
            this._setWant();
            return this._setDot(cmd);
          }
          const ch = a === '<Tab>' ? '\t' : a.length === 1 ? a : null;
          if (!ch) return this.bell();
          this.setLine(r, s.slice(0, c) + ch.repeat(n) + s.slice(c + n));
          this.cur.c = c + n - 1;
          this._setWant();
          return this._setDot(cmd);
        }
        case 'R':
          this._startInsert({ kind: 'R', keys: cmd.keys, count: n, dot: true, replace: true });
          return;
        case '~': {
          const s = L[r];
          if (!s.length) return this.bell();
          const e = Math.min(s.length, c + n);
          this.setLine(r, s.slice(0, c) + swapCase(s.slice(c, e)) + s.slice(e));
          this.cur.c = Math.min(s.length - 1, e);
          this._setWant();
          return this._setDot(cmd);
        }
        case 'u':
          return this._undo(n);
        case '<C-r>':
          return this._redo(n);
        case 'U':
          return this.bell();
        case '.':
          return this._repeat(cmd.count);
        case 'i':
        case '<Insert>':
          return this._startInsert({ kind: 'i', keys: cmd.keys, count: n, dot: true });
        case 'a':
          if (L[r].length) this.cur.c = c + 1;
          return this._startInsert({ kind: 'a', keys: cmd.keys, count: n, dot: true });
        case 'I':
          this.cur.c = lead(L[r]).length;
          return this._startInsert({ kind: 'I', keys: cmd.keys, count: n, dot: true });
        case 'gI':
          this.cur.c = 0;
          return this._startInsert({ kind: 'I', keys: cmd.keys, count: n, dot: true });
        case 'A':
          this.cur.c = L[r].length;
          return this._startInsert({ kind: 'A', keys: cmd.keys, count: n, dot: true });
        case 'gi': {
          const p = this.marks['^'];
          if (p) this.cur = { r: Math.min(p.r, L.length - 1), c: Math.min(p.c, L[Math.min(p.r, L.length - 1)].length) };
          return this._startInsert({ kind: 'i', keys: cmd.keys, count: n, dot: true });
        }
        case 'o':
        case 'O':
          this._openLine(k === 'o');
          return this._startInsert({ kind: k, keys: cmd.keys, count: n, dot: true });
        case 'v':
        case 'V':
        case '<C-v>':
          this.mode = 'visual';
          this.vkind = k === '<C-v>' ? 'b' : k;
          this.vstart = Object.assign({}, this.cur);
          this.vEol = false;
          this.msg = null;
          return;
        case 'gv': {
          const v = this.lastVisual;
          if (!v) return this.bell();
          this.mode = 'visual';
          this.vkind = v.kind;
          this.vstart = { r: Math.min(v.start.r, L.length - 1), c: v.start.c };
          this.cur = { r: Math.min(v.end.r, L.length - 1), c: v.end.c };
          this.vEol = v.eol;
          this._clamp();
          return;
        }
        case ':':
          return this._startCmd(':', cmd.count ? (cmd.count === 1 ? '.' : '.,.+' + (cmd.count - 1)) : '');
        case 'q':
          if (this.recording) {
            this.recKeys.pop();
            const name = this.recording;
            const v = { text: [keysToText(this.recKeys)], type: 'c' };
            if (/[A-Z]/.test(name)) {
              const lo = name.toLowerCase();
              const old = this.regs[lo];
              this.regs[lo] = old ? { text: [regText(old).replace(/\n$/, '') + v.text[0]], type: 'c' } : v;
            } else this.regs[name === '"' ? '"' : name] = v;
            this.recording = null;
            this.recKeys = [];
            return;
          }
          if (!/^[a-zA-Z0-9"]$/.test(cmd.arg)) return this.bell();
          this.recording = cmd.arg;
          this.recKeys = [];
          return;
        case '@': {
          let name = cmd.arg;
          if (name === '@') name = this.lastMacro;
          if (!name) throw err('E748: No previously used register');
          if (name === ':') {
            if (!this.lastEx) throw err('E30: No previous command line');
            this.lastMacro = ':';
            for (let i = 0; i < n; i++) this._ex(this.lastEx);
            return;
          }
          const v = this._getReg(name);
          if (!v) return this.bell();
          this.lastMacro = name;
          const keys = textToKeys(regText(v));
          this.macroDepth = (this.macroDepth || 0) + 1;
          if (this.macroDepth === 1) this.abort = false;
          try {
            if (this.macroDepth > 100) throw err('E132: Function call depth is higher than \'maxfuncdepth\'');
            for (let i = 0; i < n && !this.abort && !this.closed; i++) this._runKeys(keys, true);
          } finally {
            this.macroDepth--;
            if (!this.macroDepth) this.abort = false;
          }
          return;
        }
        case 'm':
          if (/^[a-zA-Z'`[\]<>]$/.test(cmd.arg)) {
            const nm = cmd.arg === '`' ? "'" : /[A-Z]/.test(cmd.arg) ? cmd.arg.toLowerCase() : cmd.arg;
            this.marks[nm] = Object.assign({}, this.cur);
            return;
          }
          return this.bell();
        case 'ZZ':
          return this._ex('x');
        case 'ZQ':
          return this._ex('q!');
        case 'zz':
        case 'z.':
        case 'zt':
        case 'z<CR>':
        case 'zb':
        case 'z-':
          if (cmd.count) {
            this.cur.r = Math.min(L.length - 1, cmd.count - 1);
            this._clamp();
          }
          if (k.length === 3 || k === 'z.' || k === 'z-') this.cur.c = this.fnb(this.cur.r);
          if (k === 'zt' || k === 'z<CR>') this.top = this.cur.r;
          else if (k === 'zb' || k === 'z-') this.top = Math.max(0, this.cur.r - this.rows + 1);
          else this.top = Math.max(0, this.cur.r - Math.floor(this.rows / 2));
          this.pinTop = true;
          return;
        case 'zo':
        case 'zc':
        case 'za':
        case 'zO':
        case 'zC':
        case 'zA':
          throw err('E490: No fold found');
        case 'zR':
        case 'zM':
        case 'zE':
        case 'zn':
        case 'zN':
          return;
        case '<C-e>':
        case '<C-y>':
          return this._scrollBy(k === '<C-e>' ? n : -n, false);
        case '<C-d>':
        case '<C-u>': {
          if (cmd.count) this.opts.scroll = cmd.count;
          const amt = this.opts.scroll || Math.max(1, Math.floor(this.rows / 2));
          if ((k === '<C-d>' && r >= L.length - 1) || (k === '<C-u>' && r === 0)) return this.bell();
          const d = k === '<C-d>' ? amt : -amt;
          this.top = Math.max(0, Math.min(Math.max(0, L.length - 1), this.top + d));
          this.cur.r = Math.max(0, Math.min(L.length - 1, r + d));
          this.cur.c = this._colWant(this.cur.r);
          this._clamp();
          this.pinTop = true;
          return;
        }
        case '<C-f>':
        case '<PageDown>':
        case '<C-b>':
        case '<PageUp>': {
          const fwd = k === '<C-f>' || k === '<PageDown>';
          const pg = Math.max(1, this.rows - 2) * n;
          if ((fwd && this.top >= L.length - 1) || (!fwd && this.top === 0)) return this.bell();
          this.top = Math.max(0, Math.min(L.length - 1, this.top + (fwd ? pg : -pg)));
          const so = Math.min(this.opts.scrolloff, Math.floor((this.rows - 1) / 2));
          this.cur.r = fwd ? Math.min(L.length - 1, this.top + so) : Math.max(0, Math.min(L.length - 1, this.top + this.rows - 1 - so));
          this.cur.c = this._colWant(this.cur.r);
          this._clamp();
          this.pinTop = true;
          return;
        }
        case '<C-g>':
          return this.say(this._fileInfo());
        case 'g<C-g>': {
          const words = this.lines.join('\n').split(/\s+/).filter(Boolean).length;
          return this.say('Col ' + (c + 1) + ' of ' + L[r].length + '; Line ' + (r + 1) + ' of ' + L.length + '; Word ' + words + ' of ' + words + '; Byte ' + (utf8(this.lines.slice(0, r).join('\n')) + (r ? 1 : 0) + utf8(L[r].slice(0, c)) + 1) + ' of ' + utf8(this.fileText()));
        }
        case '&':
          return this._ex('s');
        case 'g&':
          return this._ex('%s//~/&');
        case '<C-o>':
        case '<Tab>': {
          if (k === '<C-o>') {
            if (this.jumpIdx === this.jumps.length) {
              this._pushJump();
              this.jumpIdx = this.jumps.length - 1;
            }
            if (this.jumpIdx - n < 0) return this.bell();
            this.jumpIdx -= n;
          } else {
            if (this.jumpIdx + n >= this.jumps.length) return this.bell();
            this.jumpIdx += n;
          }
          const j = this.jumps[this.jumpIdx];
          this.cur = { r: Math.min(j.r, L.length - 1), c: j.c };
          this._clamp();
          return;
        }
        case '<C-a>':
        case '<C-x>':
          if (!this._incr(k === '<C-a>' ? n : -n, r, c)) return this.bell();
          return this._setDot(cmd);
        case 'ga': {
          const ch = L[r][c];
          if (ch === undefined) return this.say('NUL');
          const code = ch.codePointAt(0);
          return this.say('<' + visChar(ch) + '> ' + code + ', Hex ' + code.toString(16).padStart(code > 255 ? 4 : 2, '0') + ', Oct ' + code.toString(8) + (code > 127 ? '' : ', Digr ' + ch));
        }
        case 'g8': {
          const ch = L[r][c];
          if (ch === undefined) return this.say('NUL');
          const b = [];
          return this.say(Array.from(new TextEncoder().encode(ch)).map((x) => x.toString(16).padStart(2, '0')).join(' '));
        }
        case 'gf': {
          const s = L[r];
          let a = c;
          let b = c;
          const fch = /[\p{L}\p{N}_/.\-+,#$%~=]/u;
          while (a > 0 && fch.test(s[a - 1])) a--;
          while (b < s.length && fch.test(s[b])) b++;
          const name = s.slice(a, b);
          if (!name) throw err('E446: No file name under cursor');
          if (this.io.read && this.io.read(this._abs(name)) === null) throw err('E447: Can\'t find file "' + name + '" in path');
          return this._ex('e ' + name);
        }
        case 'K': {
          const w = this._wordUnder();
          if (!w) throw err('E349: No identifier under cursor');
          return this._ex('!man ' + w.text);
        }
        case '<C-l>':
        case '<Esc>':
          if (k === '<Esc>') this.bell();
          return;
        case '<C-c>':
          return this.say('Type  :qa!  and press <Enter> to abandon all changes and exit Vim');
        case '<C-]>':
          throw err('E433: No tags file');
        case '<C-^>':
          if (!this.alt) throw err('E23: No alternate file');
          return this._ex('e #');
        case '<F1>':
          return this._ex('help');
        case '<C-s>':
          return this._ex('w');
        case '<C-q>':
        case '<C-w>':
          return;
      }
      this.bell();
    }
    _openLine(below) {
      const r = this.cur.r;
      const s = this.lines[r];
      if (below) {
        const ind = this._indentFor(s);
        this._splice(r + 1, 0, [ind]);
        this.cur = { r: r + 1, c: ind.length };
      } else {
        const ind = this._aiOn() ? lead(s) : '';
        this._splice(r, 0, [ind]);
        this.cur = { r, c: ind.length };
      }
      this.aiLine = this.lines[this.cur.r] ? this.cur.r : -1;
    }
    _put(regName, n, before, gmode) {
      const v = this._getReg(regName);
      if (!v) throw err('E353: Nothing in register ' + (regName || '"'));
      const L = this.lines;
      const { r, c } = this.cur;
      if (v.type === 'l') {
        const add = [];
        for (let i = 0; i < n; i++) add.push(...v.text);
        const at = before ? r : r + 1;
        this._splice(at, 0, add);
        this.marks['['] = { r: at, c: 0 };
        this.marks[']'] = { r: at + add.length - 1, c: 0 };
        if (gmode) this.cur = { r: Math.min(at + add.length, L.length - 1), c: 0 };
        else this.cur = { r: at, c: this.fnb(at) };
        if (add.length > this.opts.report) this.say(add.length + ' more lines');
      } else if (v.type === 'b') {
        const col = before || !L[r].length ? c : c + 1;
        const w = Math.max(...v.text.map((t) => t.length));
        for (let i = 0; i < v.text.length; i++) {
          const rr = r + i;
          if (rr >= this.lines.length) this._splice(this.lines.length, 0, ['']);
          let s = this.lines[rr];
          if (s.length < col) s += ' '.repeat(col - s.length);
          let piece = '';
          for (let j = 0; j < n; j++) piece += v.text[i] + (j < n - 1 || col < s.length ? ' '.repeat(w - v.text[i].length) : '');
          this.setLine(rr, s.slice(0, col) + piece + s.slice(col));
        }
        this.cur = { r, c: col };
      } else {
        let text = v.text;
        for (let i = 1; i < n; i++) text = text.slice(0, -1).concat([text[text.length - 1] + v.text[0]], v.text.slice(1));
        const s = L[r];
        const col = before || !s.length ? c : c + 1;
        const left = s.slice(0, col);
        const right = s.slice(col);
        if (text.length === 1) {
          this.setLine(r, left + text[0] + right);
          this.cur = { r, c: col + text[0].length - (gmode ? 0 : 1) };
          if (gmode && this.cur.c >= this.lines[r].length && r < L.length - 1 && !right) this.cur = { r: r + 1, c: 0 };
        } else {
          const add = [left + text[0], ...text.slice(1, -1), text[text.length - 1] + right];
          this._splice(r, 1, add);
          this.cur = gmode ? { r: r + add.length - 1, c: text[text.length - 1].length } : { r, c: col };
          if (add.length - 1 > this.opts.report) this.say(add.length - 1 + ' more lines');
        }
        this.marks['['] = { r, c: col };
      }
      this._clamp();
      this._setWant();
    }
    _join(r, count, spaces, quiet) {
      const L = this.lines;
      const n = Math.max(2, count || 0);
      if (r + 1 >= L.length) return false;
      const end = Math.min(L.length - 1, r + n - 1);
      let s = L[r];
      let col = 0;
      for (let i = r + 1; i <= end; i++) {
        let t = L[i];
        if (spaces) {
          t = t.replace(/^[ \t]+/, '');
          if (t.length && s.length && !isBlank(s[s.length - 1]) && t[0] !== ')') {
            col = s.length;
            s += ' ';
          } else {
            if (!t.length) s = s.replace(/[ \t]+$/, (m) => m);
            col = s.length;
          }
        } else col = s.length;
        s += t;
      }
      this._splice(r, end - r + 1, [s]);
      this.cur = { r, c: Math.min(col, Math.max(0, s.length - 1)) };
      this._setWant();
      if (!quiet && end - r + 1 > this.opts.report) this.say(end - r + ' fewer lines');
      return true;
    }
    _incr(delta, r, c) {
      const s = this.lines[r];
      const re = /0[xX][0-9a-fA-F]+|0[bB][01]+|\d+/g;
      let m;
      while ((m = re.exec(s))) if (m.index + m[0].length > c) break;
      if (!m) return false;
      let start = m.index;
      const txt = m[0];
      let nt;
      if (/^0[xX]/.test(txt)) {
        const v = Math.max(0, parseInt(txt.slice(2), 16) + delta);
        let h = v.toString(16).padStart(txt.length - 2, '0');
        if (/[A-F]/.test(txt)) h = h.toUpperCase();
        nt = txt.slice(0, 2) + h;
      } else if (/^0[bB]/.test(txt)) {
        nt = txt.slice(0, 2) + Math.max(0, parseInt(txt.slice(2), 2) + delta).toString(2).padStart(txt.length - 2, '0');
      } else {
        const neg = start > 0 && s[start - 1] === '-';
        if (neg) start--;
        const v = (neg ? -1 : 1) * Number(txt) + delta;
        nt = String(v);
        if (/^0\d/.test(txt) && v >= 0) nt = nt.padStart(txt.length, '0');
      }
      const end = m.index + txt.length;
      this.setLine(r, s.slice(0, start) + nt + s.slice(end));
      this.cur.c = start + nt.length - 1;
      this._setWant();
      return true;
    }
    _fileInfo() {
      const L = this.lines;
      const name = this.path || '[No Name]';
      const empty = this.mlEmpty && L.length === 1 && !L[0];
      return '"' + name + '"' + (this.modified ? ' [Modified]' : '') + (this.opts.readonly ? ' [readonly]' : '') + (empty ? ' --No lines in buffer--' : ' ' + plural(L.length, 'line', 'lines') + ' --' + Math.floor(((this.cur.r + 1) * 100) / L.length) + '%--');
    }
    _undoMsg(from, to, word, e) {
      const dl = to.length - from.length;
      let what;
      if (dl > 0) what = plural(dl, 'more line', 'more lines');
      else if (dl < 0) what = dl === -1 ? '1 line less' : -dl + ' fewer lines';
      else {
        let ch = 0;
        for (let i = 0; i < to.length; i++) if (to[i] !== from[i]) ch++;
        what = plural(Math.max(1, ch), 'change', 'changes');
      }
      const s = Math.max(0, Math.round((this.now() - e.time) / 1000));
      const when = s < 100 ? plural(s, 'second', 'seconds') + ' ago' : new Date(e.time).toTimeString().slice(0, 8);
      return what + '; ' + word + ' #' + e.seq + '  ' + when;
    }
    _firstDiff(a, b) {
      let i = 0;
      while (i < a.length && i < b.length && a[i] === b[i]) i++;
      return Math.min(i, b.length - 1);
    }
    _undo(n) {
      this._closeUndo();
      for (let i = 0; i < n; i++) {
        const e = this.undo.pop();
        if (!e) {
          if (!i) this.say('Already at oldest change');
          return;
        }
        this.redo.push(e);
        const from = this.lines;
        this._restore(e.before);
        const r = this._firstDiff(from, this.lines);
        this.cur = { r, c: e.curBefore.r === r ? e.curBefore.c : this.fnb(r) };
        this._clamp();
        this._setWant();
        this.say(this._undoMsg(from, this.lines, 'before', e));
      }
    }
    _redo(n) {
      this._closeUndo();
      for (let i = 0; i < n; i++) {
        const e = this.redo.pop();
        if (!e) {
          if (!i) this.say('Already at newest change');
          return;
        }
        this.undo.push(e);
        const from = this.lines;
        this._restore(e.after);
        const r = this._firstDiff(from, this.lines);
        this.cur = { r, c: this.fnb(r) };
        this._clamp();
        this._setWant();
        this.say(this._undoMsg(from, this.lines, 'after', e));
      }
    }
    _repeat(count) {
      const d = this.dot;
      if (!d) return;
      if (d.reg && /^[1-8]$/.test(d.reg)) d.reg = String(Number(d.reg) + 1);
      if (count) d.count = count;
      const keys = [].concat(d.reg ? ['"', d.reg] : [], d.count && !d.visual ? String(d.count).split('') : [], d.keys);
      this.replaying = true;
      try {
        if (d.visual) {
          const v = d.visual;
          this.mode = 'visual';
          this.vkind = v.kind;
          this.vstart = Object.assign({}, this.cur);
          const er = Math.min(this.lines.length - 1, this.cur.r + v.lines - 1);
          this.cur = { r: er, c: v.lines > 1 ? v.endc : this.cur.c + v.cols - 1 };
          if (v.kind === 'b') this.cur.c = this.vstart.c + v.cols - 1;
          this.vEol = v.eol;
          this._clamp();
        }
        for (const k of keys) {
          if (this.closed) break;
          this._dispatch(k);
        }
      } finally {
        this.replaying = false;
      }
    }

    /* ------------------------------ выделение ------------------------------ */
    _vrange() {
      const a = this.vstart;
      const b = this.cur;
      const L = this.lines;
      if (this.vkind === 'V') return { sr: Math.min(a.r, b.r), er: Math.max(a.r, b.r), lw: true };
      if (this.vkind === 'b') {
        const va = this._vcol(a.r, a.c);
        const vb = this._vcol(b.r, b.c);
        const sc = va <= vb ? a.c : b.c;
        const ecI = va <= vb ? b.c : a.c;
        return { sr: Math.min(a.r, b.r), er: Math.max(a.r, b.r), sc: Math.min(sc, ecI === sc ? sc : sc), ec: Math.max(sc, ecI) + 1, block: true, eol: !!this.vEol };
      }
      let s = a;
      let e = b;
      let eol = this.vEol;
      if (e.r < s.r || (e.r === s.r && e.c < s.c)) {
        [s, e] = [e, s];
        eol = false;
      }
      const elen = L[e.r].length;
      if (elen === 0 || e.c >= elen || eol) {
        if (e.r < L.length - 1) return { sr: s.r, sc: s.c, er: e.r + 1, ec: 0 };
        return { sr: s.r, sc: s.c, er: e.r, ec: elen };
      }
      return { sr: s.r, sc: s.c, er: e.r, ec: e.c + 1 };
    }
    _exitVisual() {
      const rg = this._vrange();
      this.lastVisual = { kind: this.vkind, start: Object.assign({}, this.vstart), end: Object.assign({}, this.cur), eol: this.vEol };
      const s = this.vstart;
      const e = this.cur;
      const first = s.r < e.r || (s.r === e.r && s.c <= e.c) ? s : e;
      const last = first === s ? e : s;
      this.marks['<'] = this.vkind === 'V' ? { r: rg.sr, c: 0 } : Object.assign({}, first);
      this.marks['>'] = this.vkind === 'V' ? { r: rg.er, c: Math.max(0, this.lines[rg.er].length - 1) } : Object.assign({}, last);
      this.mode = 'normal';
      return rg;
    }
    _execVisual(cmd) {
      const n = cmd.count;
      if (cmd.motion) {
        this._doMotion(cmd);
        return;
      }
      if (cmd.obj) {
        const r = this._textObj(cmd.obj, n || 1);
        if (!r) return this.bell();
        const same = this.vstart.r === this.cur.r && this.vstart.c === this.cur.c;
        if (r.lw) {
          if (this.vkind === 'v') this.vkind = 'V';
          this.vstart = same ? { r: r.sr, c: 0 } : this.vstart;
          this.cur = { r: r.er, c: 0 };
        } else {
          if (same) this.vstart = { r: r.sr, c: r.sc };
          const e = r.ec > 0 ? { r: r.er, c: r.ec - 1 } : this._prev({ r: r.er, c: 0 }) || { r: 0, c: 0 };
          this.cur = { r: e.r, c: Math.min(e.c, Math.max(0, this.lines[e.r].length - 1)) };
          if (r.ec === 0 && r.er > r.sr) this.vEol = true;
        }
        return;
      }
      const k = cmd.vop || cmd.act;
      const vdot = () => {
        const rg = this._vrange();
        return { kind: this.vkind, lines: rg.er - rg.sr + 1, cols: rg.block ? rg.ec - rg.sc : this.cur.c - this.vstart.c + 1, endc: this.cur.c, eol: this.vEol };
      };
      const setVDot = (dv, keys) => {
        if (!this.replaying) this.dot = { visual: dv, keys, reg: cmd.reg, count: n };
      };
      switch (k) {
        case '<Esc>':
        case '<C-c>':
          this._exitVisual();
          return;
        case 'v':
        case 'V':
        case '<C-v>': {
          const kind = k === '<C-v>' ? 'b' : k;
          if (this.vkind === kind) this._exitVisual();
          else this.vkind = kind;
          return;
        }
        case 'o': {
          const t = this.vstart;
          this.vstart = this.cur;
          this.cur = t;
          return;
        }
        case 'O':
          if (this.vkind === 'b') {
            const c = this.vstart.c;
            this.vstart = { r: this.vstart.r, c: this.cur.c };
            this.cur = { r: this.cur.r, c };
          } else {
            const t = this.vstart;
            this.vstart = this.cur;
            this.cur = t;
          }
          return;
        case 'gv': {
          const prev = this.lastVisual;
          const nowV = { kind: this.vkind, start: Object.assign({}, this.vstart), end: Object.assign({}, this.cur), eol: this.vEol };
          if (!prev) return this.bell();
          this.vkind = prev.kind;
          this.vstart = prev.start;
          this.cur = prev.end;
          this.vEol = prev.eol;
          this.lastVisual = nowV;
          this._clamp();
          return;
        }
        case ':': {
          this._exitVisual();
          this._startCmd(':', "'<,'>");
          return;
        }
        case '!': {
          this._exitVisual();
          this._startCmd(':', "'<,'>!");
          return;
        }
      }
      const dv = vdot();
      let rg = this._exitVisual();
      const keys = cmd.keys;
      switch (k) {
        case 'd':
        case 'x':
        case '<Del>':
          this._delete(rg, cmd.reg, null);
          return setVDot(dv, keys);
        case 'X':
        case 'D':
          if (rg.block) rg.eol = true;
          else rg = { sr: rg.sr, er: rg.er, lw: true };
          this._delete(rg, cmd.reg, null);
          return setVDot(dv, keys);
        case 'y':
          this._yank(rg, cmd.reg, true);
          return;
        case 'Y':
          this._yank(rg.block ? Object.assign(rg, { eol: true }) : { sr: rg.sr, er: rg.er, lw: true }, cmd.reg, true);
          return;
        case 'c':
        case 's':
          this._change(rg, cmd.reg, cmd);
          if (!this.replaying) this.dotVisual = dv;
          return;
        case 'C':
        case 'S':
        case 'R':
          if (rg.block && k === 'C') rg.eol = true;
          else rg = { sr: rg.sr, er: rg.er, lw: true };
          this._change(rg, cmd.reg, cmd);
          if (!this.replaying) this.dotVisual = dv;
          return;
        case 'r': {
          const a = cmd.arg;
          const ch = a === '<Tab>' ? '\t' : a.length === 1 ? a : null;
          if (!ch) return;
          for (let r = rg.sr; r <= rg.er; r++) {
            const s = this.lines[r];
            let a1 = 0;
            let b1 = s.length;
            if (rg.block) {
              a1 = rg.sc;
              b1 = rg.eol ? s.length : Math.min(s.length, rg.ec);
            } else if (!rg.lw) {
              if (r === rg.sr) a1 = rg.sc;
              if (r === rg.er) b1 = rg.ec;
            }
            if (b1 > a1) this.setLine(r, s.slice(0, a1) + ch.repeat(b1 - a1) + s.slice(b1));
          }
          this.cur = { r: rg.sr, c: rg.lw ? 0 : rg.sc };
          this._clamp();
          return setVDot(dv, keys);
        }
        case '~':
        case 'u':
        case 'U':
        case 'g~':
        case 'gu':
        case 'gU':
        case 'g?':
          this._caseOp(rg, k.length === 1 ? (k === '~' ? 'g~' : k) : k);
          this.cur = { r: rg.sr, c: rg.lw ? 0 : rg.sc };
          this._clamp();
          return setVDot(dv, keys);
        case 'J':
        case 'gJ':
          if (!this._join(rg.sr, Math.max(2, rg.er - rg.sr + 1), k === 'J')) return this.bell();
          return setVDot(dv, keys);
        case '>':
        case '<':
          this._shift({ sr: rg.sr, er: rg.er }, k === '>' ? 1 : -1, n || 1);
          return setVDot(dv, keys);
        case '=':
          this._reindent({ sr: rg.sr, er: rg.er });
          return setVDot(dv, keys);
        case 'gq':
          this._format({ sr: rg.sr, er: rg.er });
          return;
        case 'p':
        case 'P': {
          const v = this._getReg(cmd.reg);
          if (!v) throw err('E353: Nothing in register ' + (cmd.reg || '"'));
          const keep = { text: v.text.slice(), type: v.type };
          const ex = this._extract(rg);
          if (rg.lw) {
            this._splice(rg.sr, rg.er - rg.sr + 1, []);
            const at = rg.sr;
            if (keep.type === 'l') {
              this._splice(at, 0, keep.text);
              this.cur = { r: at, c: this.fnb(at) };
            } else {
              this._splice(at, 0, keep.text);
              this.cur = { r: at, c: 0 };
            }
          } else {
            this._removeChars(rg.block ? { sr: rg.sr, sc: rg.sc, er: rg.sr, ec: rg.ec } : rg);
            this.cur = { r: rg.sr, c: rg.sc };
            if (keep.type === 'l') {
              const s = this.lines[rg.sr];
              this._splice(rg.sr, 1, [s.slice(0, rg.sc), ...keep.text, s.slice(rg.sc)]);
              this.cur = { r: rg.sr + 1, c: 0 };
            } else {
              const s = this.lines[rg.sr];
              if (s.length > rg.sc) this.cur.c = rg.sc;
              const tmp = this.regs['"'];
              this.regs['\u0000'] = keep;
              this._put('\u0000', n || 1, true, false);
              this.regs['"'] = tmp;
              delete this.regs['\u0000'];
            }
          }
          if (k === 'p') this._storeDel(cmd.reg && cmd.reg !== '"' ? '"' : null, ex, null);
          this._clamp();
          return;
        }
        case 'I':
        case 'A': {
          if (rg.block) {
            const col = k === 'I' ? rg.sc : rg.eol ? this.lines[rg.sr].length : rg.ec;
            if (this.lines[rg.sr].length < col) this.setLine(rg.sr, this.lines[rg.sr] + ' '.repeat(col - this.lines[rg.sr].length));
            this.cur = { r: rg.sr, c: col };
            this._startInsert({ kind: k, keys, count: 1, dot: true, block: { sr: rg.sr, er: rg.er, col: k === 'I' ? rg.sc : rg.ec, how: k, eol: rg.eol, pad: k === 'A' } });
            if (!this.replaying) this.dotVisual = dv;
            return;
          }
          if (k === 'I') this.cur = rg.lw ? { r: rg.sr, c: lead(this.lines[rg.sr]).length } : { r: rg.sr, c: rg.sc };
          else this.cur = rg.lw ? { r: rg.er, c: this.lines[rg.er].length } : { r: rg.er, c: rg.ec };
          this._startInsert({ kind: 'i', keys: [], count: 1, dot: false });
          return;
        }
        case '<C-a>':
        case '<C-x>':
          for (let r = rg.sr; r <= rg.er; r++) this._incr((k === '<C-a>' ? 1 : -1) * (n || 1), r, rg.lw ? 0 : r === rg.sr || rg.block ? rg.sc : 0);
          this.cur = { r: rg.sr, c: rg.lw ? 0 : rg.sc };
          this._clamp();
          return;
      }
      this.bell();
    }

    /* ------------------------------ вставка ------------------------------ */
    _startInsert(o) {
      this.mode = o.replace ? 'replace' : 'insert';
      this.ins = { start: Object.assign({}, this.cur), keys: [], count: o.count || 1, kind: o.kind, cmdKeys: o.keys || [], dot: o.dot, reg: o.reg, block: o.block || null, replaced: [], line0: this.cur.r };
      this.msg = null;
      this.compl = null;
      this._clamp();
    }
    _insRaw(text) {
      const { r, c } = this.cur;
      const s = this.lines[r];
      if (this.mode === 'replace') {
        let out = s.slice(0, c);
        let i = c;
        for (const ch of text) {
          this.ins.replaced.push(i < s.length ? s[i] : null);
          out += ch;
          i++;
        }
        this.setLine(r, out + s.slice(i));
      } else this.setLine(r, s.slice(0, c) + text + s.slice(c));
      this.cur.c = c + text.length;
      if (this.aiLine === r && text.trim()) this.aiLine = -1;
    }
    _typeChar(ch) {
      this._insRaw(ch);
      const r = this.cur.r;
      const s = this.lines[r];
      // json: «}» и «]» первыми в строке сдвигают её влево (indentkeys)
      if ((ch === '}' || ch === ']') && this.opts.filetype === 'json' && !this.opts.paste && s.trim() === ch) {
        const w = Math.max(0, this._vcol(r, lead(s).length) - this._sw());
        this.setLine(r, this._indentStr(w) + ch);
        this.cur.c = this.lines[r].length;
      }
      if (this.opts.filetype === 'sh' && !this.opts.paste && /^\s*(fi|done|esac|else|elif)$/.test(s) && /[a-z]/.test(ch)) {
        const p = this._prevNonBlank(r - 1);
        if (p >= 0 && lead(s).length >= lead(this.lines[p]).length && !/\b(then|do|else|in)$/.test(this.lines[p].trimEnd())) {
          const w = Math.max(0, this._vcol(r, lead(s).length) - this._sw());
          this.setLine(r, this._indentStr(w) + s.trim());
          this.cur.c = this.lines[r].length;
        }
      }
    }
    _prevNonBlank(r) {
      while (r >= 0 && !this.lines[r].trim()) r--;
      return r;
    }
    _indentFor(prev) {
      if (this.opts.paste) return '';
      const smart = this._smart();
      if (!smart && !this.opts.autoindent) return '';
      const ind = lead(prev);
      if (!smart) return ind;
      const ft = this.opts.filetype;
      const t = prev.replace(/(^|\s)#.*$/, '').trimEnd();
      const sw = this._sw();
      const base = this._vcolStr(ind);
      if (ft === 'yaml') {
        const m = /^(\s*)((?:- +)+)/.exec(prev);
        if (/:$/.test(t) || /:\s+[|>][-+0-9]*$/.test(t)) return this._indentStr(base + sw);
        if (m) return this._indentStr(m[1].length + m[2].length);
        return ind;
      }
      if (ft === 'json') return /[{[]$/.test(t) ? this._indentStr(base + sw) : ind;
      if (ft === 'sh') return /(\b(then|do|else)|[{(]|\bin)$/.test(t) ? this._indentStr(base + sw) : ind;
      return ind;
    }
    _vcolStr(s) {
      const ts = this.opts.tabstop;
      let v = 0;
      for (const ch of s) v += ch === '\t' ? ts - (v % ts) : 1;
      return v;
    }
    _newline() {
      const r = this.cur.r;
      const c = this.cur.c;
      const s = this.lines[r];
      let left = s.slice(0, c);
      let right = s.slice(c);
      if (this.mode === 'replace') right = '';
      if (this.aiLine === r && /^[ \t]*$/.test(left)) left = '';
      const ind = this._indentFor(left.trim() ? left : s.slice(0, c));
      if (this._aiOn()) right = right.replace(/^[ \t]+/, '');
      if (this.mode === 'replace') {
        this._splice(r, 1, [left, s.slice(c)]);
        this.cur = { r: r + 1, c: 0 };
        return;
      }
      this._splice(r, 1, [left, ind + right]);
      this.cur = { r: r + 1, c: ind.length };
      this.aiLine = ind.length ? r + 1 : -1;
    }
    _sts() {
      const v = this.opts.softtabstop;
      return v < 0 ? this._sw() : v;
    }
    _bs() {
      const { r, c } = this.cur;
      const s = this.lines[r];
      if (this.mode === 'replace') {
        if (r !== this.ins.start.r || c <= this.ins.start.c) {
          if (c > 0) this.cur.c = c - 1;
          return;
        }
        const orig = this.ins.replaced.pop();
        this.setLine(r, s.slice(0, c - 1) + (orig === null || orig === undefined ? '' : orig) + s.slice(c));
        this.cur.c = c - 1;
        return;
      }
      if (c === 0) {
        if (r === 0) return this.bell();
        const p = this.lines[r - 1];
        this._splice(r - 1, 2, [p + s]);
        this.cur = { r: r - 1, c: p.length };
        if (this.ins.start.r >= r) this.ins.start = Object.assign({}, this.cur);
        return;
      }
      const sts = this._sts();
      const before = s.slice(0, c);
      if (sts && / $/.test(before)) {
        const col = this._vcol(r, c);
        const target = Math.floor((col - 1) / sts) * sts;
        let i = c;
        while (i > 0 && s[i - 1] === ' ' && this._vcol(r, i - 1) >= target) i--;
        this.setLine(r, s.slice(0, i) + s.slice(c));
        this.cur.c = i;
      } else {
        const n = c >= 2 && /[\uDC00-\uDFFF]/.test(s[c - 1]) ? 2 : 1;
        this.setLine(r, s.slice(0, c - n) + s.slice(c));
        this.cur.c = c - n;
      }
      if (this.cur.r === this.ins.start.r && this.cur.c < this.ins.start.c) this.ins.start.c = this.cur.c;
    }
    _tab() {
      if (!this.opts.expandtab && !this._sts()) return this._typeChar('\t');
      const step = this._sts() || this.opts.tabstop;
      const col = this._vcol(this.cur.r, this.cur.c);
      if (!this.opts.expandtab) return this._typeChar('\t');
      this._insRaw(' '.repeat(step - (col % step)));
    }
    _insKey(k) {
      const ins = this.ins;
      if (this.compl && k !== '<C-n>' && k !== '<C-p>') this.compl = null;
      if (ins.ctrlV) {
        ins.ctrlV = false;
        const ch = k === '<Tab>' ? '\t' : k === '<CR>' ? '\r' : k === '<Esc>' ? '\x1b' : k === '<NL>' ? '\0' : k.length === 1 ? k : null;
        if (!ins.norec) ins.keys.push(k);
        if (ch) this._insRaw(ch);
        return;
      }
      if (ins.ctrlR) {
        ins.ctrlR = false;
        if (!ins.norec) ins.keys.push(k);
        const v = k.length === 1 ? this._getReg(k) : null;
        if (!v) return this.bell();
        const t = regText(v);
        for (const ch of t) {
          if (ch === '\n') this._newline();
          else this._insRaw(ch);
        }
        return;
      }
      if (!ins.norec) ins.keys.push(k);
      switch (k) {
        case '<Esc>':
        case '<C-c>':
          return this._insEsc(k === '<C-c>');
        case '<CR>':
        case '<NL>':
          return this._newline();
        case '<BS>':
          return this._bs();
        case '<Del>': {
          const { r, c } = this.cur;
          const s = this.lines[r];
          if (c < s.length) this.setLine(r, s.slice(0, c) + s.slice(c + 1));
          else if (r < this.lines.length - 1) this._splice(r, 2, [s + this.lines[r + 1]]);
          return;
        }
        case '<Tab>':
          return this._tab();
        case '<C-w>': {
          const { r, c } = this.cur;
          if (c === 0) return this._bs();
          const s = this.lines[r];
          let i = c;
          while (i > 0 && isBlank(s[i - 1])) i--;
          if (i > 0) {
            const k0 = clsOf(s[i - 1]);
            while (i > 0 && clsOf(s[i - 1]) === k0) i--;
          }
          if (r === ins.start.r && c > ins.start.c && i < ins.start.c) i = ins.start.c;
          this.setLine(r, s.slice(0, i) + s.slice(c));
          this.cur.c = i;
          if (this.cur.r === ins.start.r && i < ins.start.c) ins.start.c = i;
          return;
        }
        case '<C-u>': {
          const { r, c } = this.cur;
          const s = this.lines[r];
          let i = r === ins.start.r && c > ins.start.c ? ins.start.c : lead(s).length < c ? lead(s).length : 0;
          if (c === 0) return this._bs();
          this.setLine(r, s.slice(0, i) + s.slice(c));
          this.cur.c = i;
          if (this.cur.r === ins.start.r && i < ins.start.c) ins.start.c = i;
          return;
        }
        case '<C-t>':
        case '<C-d>': {
          const r = this.cur.r;
          const before = this.lines[r].length;
          this._shiftLine(r, k === '<C-t>' ? 1 : -1, 1);
          this.cur.c = Math.max(lead(this.lines[r]).length && this.cur.c < lead(this.lines[r]).length ? lead(this.lines[r]).length : 0, this.cur.c + this.lines[r].length - before);
          this.aiLine = -1;
          return;
        }
        case '<C-r>':
          ins.ctrlR = true;
          ins.keys.pop();
          ins.keys.push('<C-r>');
          return;
        case '<C-v>':
        case '<C-q>':
          ins.ctrlV = true;
          return;
        case '<C-o>':
          this.oneShot = true;
          this.mode = 'normal';
          this.pend = [];
          return;
        case '<C-n>':
        case '<C-p>':
          return this._complete(k === '<C-n>' ? 1 : -1);
        case '<C-a>':
          for (const ch of this.lastInserted) {
            if (ch === '\n') this._newline();
            else this._insRaw(ch);
          }
          return;
        case '<C-e>':
        case '<C-y>': {
          const rr = this.cur.r + (k === '<C-e>' ? 1 : -1);
          if (rr < 0 || rr >= this.lines.length) return this.bell();
          const ch = this.lines[rr][this._colAtV(rr, this._vcol(this.cur.r, this.cur.c))];
          if (ch === undefined) return this.bell();
          return this._insRaw(ch);
        }
        case '<Left>':
        case '<S-Left>':
        case '<Right>':
        case '<S-Right>':
        case '<Up>':
        case '<Down>':
        case '<Home>':
        case '<End>': {
          const { r, c } = this.cur;
          const s = this.lines[r];
          if (k === '<Left>') {
            if (c > 0) this.cur.c = c - 1;
          } else if (k === '<Right>') {
            if (c < s.length) this.cur.c = c + 1;
          } else if (k === '<Home>') this.cur.c = 0;
          else if (k === '<End>') this.cur.c = s.length;
          else if (k === '<S-Left>') this.cur = this._b(this.cur, false) || { r: 0, c: 0 };
          else if (k === '<S-Right>') this.cur = this._w(this.cur, false) || { r, c: s.length };
          else {
            const nr = r + (k === '<Up>' ? -1 : 1);
            if (nr < 0 || nr >= this.lines.length) return this.bell();
            const v = this._vcol(r, c);
            this.cur = { r: nr, c: Math.min(this._colAtV(nr, v), this.lines[nr].length) };
          }
          this._closeUndo();
          ins.start = Object.assign({}, this.cur);
          ins.keys = [];
          ins.dot = false;
          return;
        }
        case '<Insert>':
          this.mode = this.mode === 'insert' ? 'replace' : 'insert';
          return;
        default:
          if (k.length === 1) return this._typeChar(k);
      }
    }
    _colAtV(r, v) {
      const s = this.lines[r];
      const ts = this.opts.tabstop;
      let x = 0;
      for (let i = 0; i < s.length; i++) {
        const w = s[i] === '\t' ? ts - (x % ts) : 1;
        if (x + w > v) return i;
        x += w;
      }
      return s.length;
    }
    _complete(dir) {
      if (!this.compl) {
        const s = this.lines[this.cur.r];
        let st = this.cur.c;
        while (st > 0 && WORD_RE.test(s[st - 1])) st--;
        const pre = s.slice(st, this.cur.c);
        const words = [];
        const seen = new Set([pre]);
        const L = this.lines;
        const order = [];
        for (let i = 0; i < L.length; i++) order.push((this.cur.r + i) % L.length);
        for (const r of order) {
          const re = /[\p{L}\p{N}_]+/gu;
          for (let m; (m = re.exec(L[r]));) {
            if (r === this.cur.r && m.index === st) continue;
            if (m[0].startsWith(pre) && !seen.has(m[0])) {
              seen.add(m[0]);
              words.push(m[0]);
            }
          }
        }
        if (!words.length) {
          this.complMsg = { text: '-- Keyword completion (^N^P) Pattern not found', kind: 'err' };
          this.bell();
          return;
        }
        this.compl = { st, pre, words, i: -1 };
      }
      const cp = this.compl;
      const size = cp.words.length + 1;
      cp.i = ((cp.i + 1 + dir + size) % size) - 1;
      const w = cp.i < 0 ? cp.pre : cp.words[cp.i];
      const s = this.lines[this.cur.r];
      this.setLine(this.cur.r, s.slice(0, cp.st) + w + s.slice(this.cur.c));
      this.cur.c = cp.st + w.length;
      this.complMsg = cp.i < 0 ? { text: '-- Keyword completion (^N^P) Back at original', kind: 'mode' } : { text: '-- Keyword completion (^N^P) match ' + (cp.i + 1) + ' of ' + cp.words.length, kind: 'mode' };
      if (cp.words.length === 1 && cp.i === 0) this.complMsg = { text: '-- Keyword completion (^N^P) The only match', kind: 'mode' };
    }
    _insEsc(ctrlc) {
      const ins = this.ins;
      this.complMsg = null;
      if (this.aiLine === this.cur.r && /^[ \t]+$/.test(this.lines[this.cur.r])) {
        this.setLine(this.cur.r, '');
        this.cur.c = 0;
      }
      this.aiLine = -1;
      const typed = ins.keys.slice(0, -1);
      if (ins.count > 1 && !ctrlc) {
        ins.norec = true;
        for (let i = 1; i < ins.count; i++) {
          if (ins.kind === 'o' || ins.kind === 'O') this._openLine(true);
          for (const k of typed) this._insKey(k);
        }
        ins.norec = false;
      }
      if (ins.block && !ctrlc) {
        const b = ins.block;
        const r0 = b.sr;
        const line = this.lines[r0];
        if (this.cur.r === r0) {
          const startCol = b.how === 'A' && b.eol ? ins.start.c : b.col;
          const txt = line.slice(startCol, this.cur.c);
          if (txt && !txt.includes('\n')) {
            for (let r = b.sr + 1; r <= b.er && r < this.lines.length; r++) {
              let s = this.lines[r];
              const col = b.how === 'A' && b.eol ? s.length : b.col;
              if (s.length < col) {
                if (!b.pad) continue;
                s += ' '.repeat(col - s.length);
              }
              this.setLine(r, s.slice(0, col) + txt + s.slice(col));
            }
          }
        }
        this.cur = { r: r0, c: b.how === 'A' && b.eol ? this.cur.c : b.col };
      }
      this.lastInserted = keysText(typed);
      this.regs['.'] = { text: this.lastInserted.split('\n'), type: 'c' };
      if (ins.dot && !this.replaying) {
        this.dot = { keys: ins.cmdKeys.concat(ins.keys), reg: ins.reg, count: ins.count > 1 ? ins.count : 0 };
        if (this.dotVisual) {
          this.dot = { visual: this.dotVisual, keys: ins.cmdKeys.concat(ins.keys), reg: ins.reg, count: 0 };
          this.dotVisual = null;
        }
      }
      this.marks['^'] = Object.assign({}, this.cur);
      this.mode = 'normal';
      this.ins = null;
      this.oneShot = false;
      if (this.cur.c > 0 && !(ins.block && ins.block.how === 'I')) this.cur.c--;
      this._clamp();
      this._setWant();
    }

    /* ------------------------------ командная строка ------------------------------ */
    _startCmd(type, init, extra) {
      const from = this.mode === 'visual' ? 'visual' : this.oneShot ? 'insert' : this.mode;
      this.cmdline = Object.assign({ type, text: init || '', pos: (init || '').length, from, hi: -1, prefix: null }, extra || {});
      this.mode = 'cmdline';
      this.msg = null;
      this.wild = null;
      this.inc = null;
      if (type !== ':') this.incStart = { cur: Object.assign({}, this.cur), top: this.top };
    }
    _cmdKey(k) {
      const cl = this.cmdline;
      if (cl.ctrlR) {
        cl.ctrlR = false;
        let t = '';
        if (k === '<C-w>') t = (this._wordUnder() || { text: '' }).text;
        else if (k.length === 1) {
          const v = this._getReg(k);
          t = v ? v.text.join('\r') : '';
        }
        cl.text = cl.text.slice(0, cl.pos) + t + cl.text.slice(cl.pos);
        cl.pos += t.length;
        return this._incUpdate();
      }
      if (cl.ctrlV) {
        cl.ctrlV = false;
        const ch = k === '<Tab>' ? '\t' : k === '<CR>' ? '\r' : k === '<Esc>' ? '\x1b' : k.length === 1 ? k : '';
        cl.text = cl.text.slice(0, cl.pos) + ch + cl.text.slice(cl.pos);
        cl.pos += ch.length;
        return this._incUpdate();
      }
      if (k !== '<Tab>' && k !== '<S-Tab>') this.wild = null;
      if (k !== '<Up>' && k !== '<Down>') {
        cl.hi = -1;
        cl.prefix = null;
      }
      switch (k) {
        case '<Esc>':
        case '<C-c>':
          return this._cmdEnd(false);
        case '<CR>':
        case '<NL>':
          return this._cmdEnd(true);
        case '<BS>':
          if (!cl.text.length) return this._cmdEnd(false);
          if (cl.pos > 0) {
            cl.text = cl.text.slice(0, cl.pos - 1) + cl.text.slice(cl.pos);
            cl.pos--;
          }
          break;
        case '<Del>':
          if (cl.pos < cl.text.length) cl.text = cl.text.slice(0, cl.pos) + cl.text.slice(cl.pos + 1);
          else if (cl.pos > 0) {
            cl.text = cl.text.slice(0, -1);
            cl.pos--;
          }
          break;
        case '<C-w>': {
          let i = cl.pos;
          while (i > 0 && isBlank(cl.text[i - 1])) i--;
          if (i > 0) {
            const k0 = clsOf(cl.text[i - 1]);
            while (i > 0 && clsOf(cl.text[i - 1]) === k0) i--;
          }
          cl.text = cl.text.slice(0, i) + cl.text.slice(cl.pos);
          cl.pos = i;
          break;
        }
        case '<C-u>':
          cl.text = cl.text.slice(cl.pos);
          cl.pos = 0;
          break;
        case '<Left>':
          cl.pos = Math.max(0, cl.pos - 1);
          break;
        case '<Right>':
          cl.pos = Math.min(cl.text.length, cl.pos + 1);
          break;
        case '<S-Left>': {
          let i = cl.pos;
          while (i > 0 && cl.text[i - 1] === ' ') i--;
          while (i > 0 && cl.text[i - 1] !== ' ') i--;
          cl.pos = i;
          break;
        }
        case '<S-Right>': {
          let i = cl.pos;
          while (i < cl.text.length && cl.text[i] !== ' ') i++;
          while (i < cl.text.length && cl.text[i] === ' ') i++;
          cl.pos = i;
          break;
        }
        case '<Home>':
        case '<C-b>':
          cl.pos = 0;
          break;
        case '<End>':
        case '<C-e>':
          cl.pos = cl.text.length;
          break;
        case '<Up>':
        case '<Down>': {
          const h = this.hist[cl.type === ':' ? ':' : '/'];
          if (cl.prefix === null) cl.prefix = cl.text;
          let i = cl.hi < 0 ? h.length : cl.hi;
          for (;;) {
            i += k === '<Up>' ? -1 : 1;
            if (i < 0) return this.bell();
            if (i >= h.length) {
              cl.hi = -1;
              cl.text = cl.prefix;
              cl.pos = cl.text.length;
              return this._incUpdate();
            }
            if (h[i].startsWith(cl.prefix)) break;
          }
          cl.hi = i;
          cl.text = h[i];
          cl.pos = cl.text.length;
          break;
        }
        case '<Tab>':
        case '<S-Tab>':
          if (cl.type === ':') this._wildComplete(k === '<Tab>' ? 1 : -1);
          else this._cmdIns('\t');
          return;
        case '<C-r>':
          cl.ctrlR = true;
          return;
        case '<C-v>':
        case '<C-q>':
          cl.ctrlV = true;
          return;
        default:
          if (k.length === 1) this._cmdIns(k);
          else return;
      }
      this._incUpdate();
    }
    _cmdIns(t) {
      const cl = this.cmdline;
      cl.text = cl.text.slice(0, cl.pos) + t + cl.text.slice(cl.pos);
      cl.pos += t.length;
      this._incUpdate();
    }
    _incUpdate() {
      const cl = this.cmdline;
      if (!cl || cl.type === ':' || !this.opts.incsearch) return;
      this.inc = null;
      this.cur = Object.assign({}, this.incStart.cur);
      this.top = this.incStart.top;
      const { pat } = this._splitSearch(cl.text, cl.type);
      if (!pat) return;
      try {
        const { re } = this._re(pat);
        const r = this._findMatch(re, cl.type === '/' ? 1 : -1, this.cur);
        if (!r) return;
        const p = this._toPos(r.m.index);
        this.inc = { off: r.m.index, len: r.m[0].length };
        const save = this.cur;
        this.cur = p;
        this._scroll();
        this.cur = save;
      } catch (e) {
        if (!(e instanceof VimErr)) throw e;
      }
    }
    _splitSearch(raw, type) {
      let i = 0;
      while (i < raw.length) {
        if (raw[i] === '\\') {
          i += 2;
          continue;
        }
        if (raw[i] === type) return { pat: raw.slice(0, i), off: raw.slice(i + 1) };
        i++;
      }
      return { pat: raw, off: '' };
    }
    _cmdEnd(exec) {
      const cl = this.cmdline;
      this.cmdline = null;
      this.inc = null;
      this.wild = null;
      if (cl.type !== ':' && this.incStart) {
        this.cur = this.incStart.cur;
        this.top = this.incStart.top;
        this.incStart = null;
      }
      this.mode = cl.from === 'visual' && (!exec || cl.type !== ':') ? 'visual' : 'normal';
      if (cl.from === 'insert') this.oneShot = true;
      if (!exec) {
        this.msg = null;
        return;
      }
      if (cl.type === ':') {
        const text = cl.text;
        if (text.trim()) {
          this._hist(':', text);
          this.lastEx = text;
        }
        this.exEcho = ':' + text;
        try {
          this._ex(text);
        } finally {
          this.exEcho = null;
        }
        return;
      }
      const dir = cl.type === '/' ? 1 : -1;
      let { pat, off } = this._splitSearch(cl.text, cl.type);
      if (cl.text) this._hist('/', cl.text);
      if (pat === '') {
        if (!this.lastSearch) throw err('E35: No previous regular expression');
        pat = this.lastSearch.pat;
        if (!cl.text.includes(cl.type)) off = this.lastSearch.off;
      }
      this.lastSearch = { pat, off };
      this.searchDir = dir;
      this.nohl = false;
      if (cl.op) {
        const cmd = cl.op;
        const t = this._searchTarget(pat, dir, cmd.count || 1, off, true);
        const rg = this._rangeFrom(this.cur, t, { k: '/' });
        cmd.keys = cmd.keys.concat(textToKeys(cl.text), ['<CR>']);
        cmd.mk = '/';
        this._applyOp(cmd.op, rg, cmd);
        return;
      }
      const t = this._searchTarget(pat, dir, cl.count || 1, off, true);
      this._pushJump();
      this.cur = { r: t.r, c: t.c };
      this._clamp();
      this._setWant();
    }
    _wildComplete(dir) {
      const cl = this.cmdline;
      if (!this.wild) {
        const text = cl.text.slice(0, cl.pos);
        let m;
        let base;
        let items = [];
        if ((m = /^(\s*[^a-zA-Z\s]*)([a-zA-Z]*)$/.exec(text))) {
          base = m[1];
          items = EX_NAMES.filter((x) => x.startsWith(m[2]) && x.length > 1);
        } else if ((m = /^(\s*(?:se|set|setl|setlocal|setg|setglobal)\s+(?:.*\s)?(?:no|inv)?)([a-z]*)$/.exec(text))) {
          base = m[1];
          items = OPTS.map((o) => o[0]).filter((x) => x.startsWith(m[2]));
        } else if ((m = /^(\s*\S*\s+(?:.*\s)?)(\S*)$/.exec(text)) && /^\s*[^a-zA-Z\s]*(e|edit|w|write|r|read|sav|saveas|so|source|wq|x|tabe|sp|vs)!?\s/.test(text)) {
          base = m[1];
          items = this.io.list ? this.io.list(m[2]) : [];
        } else if ((m = /^(\s*(?:filet|filetype|sy|syntax)\s+)(\w*)$/.exec(text))) {
          base = m[1];
          items = ['on', 'off', 'enable', 'plugin', 'indent', 'detect'].filter((x) => x.startsWith(m[2]));
        }
        if (!items.length) return this.bell();
        this.wild = { base, items, i: -1, rest: cl.text.slice(cl.pos) };
      }
      const w = this.wild;
      if (w.i < 0) w.i = dir > 0 ? 0 : w.items.length - 1;
      else w.i = (w.i + dir + w.items.length) % w.items.length;
      cl.text = w.base + w.items[w.i] + w.rest;
      cl.pos = (w.base + w.items[w.i]).length;
      if (w.items.length === 1) this.wild = null;
    }

    /* ------------------------------ экран вывода ------------------------------ */
    _showMore(lines, kind) {
      const out = [];
      if (this.exEcho && !this.inGlobal) out.push({ s: this.exEcho, k: '' });
      for (const l of lines) out.push(typeof l === 'string' ? { s: l, k: kind || '' } : l);
      if (this.gOut) {
        this.gOut.push(...out.slice(this.exEcho && !this.inGlobal ? 1 : 0));
        return;
      }
      this.more = { lines: out, at: 0 };
      if (this.mode !== 'more') this.moreFrom = this.mode;
      this.mode = 'more';
      this.msg = null;
    }
    _closeMore() {
      this.more = null;
      this.mode = this.moreFrom === 'insert' || this.moreFrom === 'replace' ? this.moreFrom : 'normal';
      this.moreFrom = null;
    }
    _moreKey(k) {
      const m = this.more;
      const page = this.rows;
      if (m.lines.length - m.at > page) {
        if (k === ' ' || k === 'f' || k === '<PageDown>') m.at = Math.min(m.lines.length - page, m.at + page);
        else if (k === '<CR>' || k === 'j' || k === '<Down>' || k === '<NL>') m.at++;
        else if (k === 'd') m.at = Math.min(m.lines.length - page, m.at + Math.floor(page / 2));
        else if (k === 'b' || k === '<PageUp>') m.at = Math.max(0, m.at - page);
        else if (k === 'k' || k === '<Up>') m.at = Math.max(0, m.at - 1);
        else if (k === 'G') m.at = m.lines.length - page;
        else if (k === 'q' || k === '<Esc>' || k === '<C-c>') this._closeMore();
        else if (k === ':') {
          this._closeMore();
          this._startCmd(':', '');
        }
        return;
      }
      this._closeMore();
      if (k === ':') this._startCmd(':', '');
      else if (!['<CR>', ' ', '<Esc>', '<NL>', '<C-c>'].includes(k)) this._dispatch(k);
    }

    /* ------------------------------ :s///c ------------------------------ */
    _confirmNext() {
      const cf = this.confirm;
      while (cf.r <= cf.end) {
        const s = this.lines[cf.r];
        cf.re.lastIndex = cf.col;
        const m = cf.col <= s.length ? cf.re.exec(s) : null;
        if (m && (cf.g || !cf.done.has(this.ids[cf.r]))) {
          cf.m = m;
          this.cur = { r: cf.r, c: Math.min(m.index, Math.max(0, s.length - 1)) };
          this.mode = 'confirm';
          const rep = expandRep(cf.rep, m, this.opts.magic).replace(/\n/g, '^M');
          this.msg = { text: 'replace with ' + rep + ' (y/n/a/q/l/^E/^Y)?', kind: 'q' };
          return true;
        }
        cf.r++;
        cf.col = 0;
      }
      this._confirmEnd();
      return false;
    }
    _confirmDo() {
      const cf = this.confirm;
      const m = cf.m;
      const s = this.lines[cf.r];
      const rep = expandRep(cf.rep, m, this.opts.magic);
      const out = s.slice(0, m.index) + rep + s.slice(m.index + m[0].length);
      const parts = out.split('\n');
      this._splice(cf.r, 1, parts);
      cf.subs++;
      cf.lines.add(cf.r);
      cf.last = cf.r + parts.length - 1;
      cf.end += parts.length - 1;
      if (parts.length > 1) {
        cf.r += parts.length - 1;
        cf.col = parts[parts.length - 1].length - (s.length - m.index - m[0].length);
      } else cf.col = m.index + rep.length + (m[0] === '' ? 1 : 0);
      cf.done.add(this.ids[cf.r]);
    }
    _confirmKey(k) {
      const cf = this.confirm;
      const skip = () => {
        cf.done.add(this.ids[cf.r]);
        cf.col = cf.m.index + Math.max(1, cf.m[0].length);
      };
      if (k === 'y') {
        this._confirmDo();
        this._confirmNext();
      } else if (k === 'l') {
        this._confirmDo();
        this._confirmEnd();
      } else if (k === 'n') {
        skip();
        this._confirmNext();
      } else if (k === 'a') {
        do this._confirmDo();
        while (this._confirmNextQuiet());
        this._confirmEnd();
      } else if (k === 'q' || k === '<Esc>' || k === '<C-c>') this._confirmEnd();
      else if (k === '<C-e>') this._scrollBy(1, true);
      else if (k === '<C-y>') this._scrollBy(-1, true);
    }
    _confirmNextQuiet() {
      const cf = this.confirm;
      while (cf.r <= cf.end) {
        const s = this.lines[cf.r];
        cf.re.lastIndex = cf.col;
        const m = cf.col <= s.length ? cf.re.exec(s) : null;
        if (m && (cf.g || !cf.done.has(this.ids[cf.r]))) {
          cf.m = m;
          return true;
        }
        cf.r++;
        cf.col = 0;
      }
      return false;
    }
    _confirmEnd() {
      const cf = this.confirm;
      this.confirm = null;
      this.mode = 'normal';
      this.msg = null;
      if (cf.last >= 0) {
        this.cur = { r: cf.last, c: this.fnb(cf.last) };
        this._setWant();
      }
      if (cf.subs > this.opts.report) this.say(plural(cf.subs, 'substitution', 'substitutions') + ' on ' + plural(cf.lines.size, 'line', 'lines'));
      this._closeUndo();
    }

    /* ------------------------------ прокрутка ------------------------------ */
    _nuw() {
      if (!this.opts.number && !this.opts.relativenumber) return 0;
      return Math.max(this.opts.numberwidth, String(this.lines.length).length + 1);
    }
    _lineCells(r) {
      const s = this.lines[r];
      const ts = this.opts.tabstop;
      let v = 0;
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '\t') v += this.opts.list ? 2 : ts - (v % ts);
        else if (ch < ' ' || ch === '\x7f') v += 2;
        else v += 1;
      }
      return v + (this.opts.list ? 1 : 0);
    }
    _lineRows(r, tw) {
      return Math.max(1, Math.ceil(this._lineCells(r) / tw));
    }
    _scrollBy(n, keepCur) {
      const L = this.lines;
      const nt = Math.max(0, Math.min(L.length - 1, this.top + n));
      if (nt === this.top) return this.bell();
      this.top = nt;
      const so = Math.min(this.opts.scrolloff, Math.floor((this.rows - 1) / 2));
      if (this.cur.r < this.top + so && this.top > 0) this.cur.r = Math.min(L.length - 1, this.top + so);
      const bot = this._botLine();
      if (this.cur.r > bot - so && bot < L.length - 1) this.cur.r = Math.max(this.top, bot - so);
      if (!keepCur) {
        this.cur.c = this._colWant(this.cur.r);
        this._clamp();
      }
      this.pinTop = true;
    }
    _scroll() {
      const L = this.lines;
      if (this.top > L.length - 1) this.top = Math.max(0, L.length - 1);
      const r = this.mode === 'confirm' || this.inc ? (this.inc ? this._toPos(this.inc.off).r : this.cur.r) : this.cur.r;
      const so = Math.min(this.opts.scrolloff, Math.floor((this.rows - 1) / 2));
      const tw = Math.max(1, this.cols - this._nuw());
      if (this.pinTop) {
        this.pinTop = false;
        if (r >= this.top && r <= this._botLine()) return;
      }
      if (r < this.top + so) this.top = Math.max(0, r - so);
      const need = Math.min(L.length - 1, r + so);
      const rowsOf = (i) => (this.opts.wrap ? this._lineRows(i, tw) : 1);
      for (;;) {
        let used = 0;
        for (let i = this.top; i <= need; i++) used += rowsOf(i);
        if (used <= this.rows || this.top >= r) break;
        this.top++;
      }
      if (!this.opts.wrap) {
        const v = this._vcol(this.cur.r, this.cur.c);
        if (v < this.leftcol || v >= this.leftcol + tw) this.leftcol = Math.max(0, v - Math.floor(tw / 2));
      } else this.leftcol = 0;
    }
    setSize(rows, cols) {
      this.rows = Math.max(3, rows | 0);
      this.cols = Math.max(20, cols | 0);
      this._scroll();
    }
    /** Щелчок мышью по позиции текста (строка, символ). */
    click(r, c, drag) {
      if (this.closed || this.mode === 'more' || this.mode === 'confirm') return;
      if (this.mode === 'cmdline') this._cmdEnd(false);
      r = Math.max(0, Math.min(this.lines.length - 1, r));
      if (drag && this.mode !== 'visual' && this.mode !== 'insert' && this.mode !== 'replace') {
        this.mode = 'visual';
        this.vkind = 'v';
        this.vstart = Object.assign({}, this.cur);
        this.vEol = false;
      } else if (!drag && this.mode === 'visual') this._exitVisual();
      this.pend = [];
      this.cur = { r, c };
      this._clamp();
      this._setWant();
      this.intro = false;
      this._scroll();
    }
    wheel(n) {
      if (this.closed || this.mode === 'more') return;
      const nt = Math.max(0, Math.min(this.lines.length - 1, this.top + n));
      this.top = nt;
      const bot = this._botLine();
      if (this.cur.r < this.top) this.cur.r = this.top;
      if (this.cur.r > bot) this.cur.r = bot;
      this._clamp();
      this.pinTop = true;
      this._scroll();
    }

    /* ------------------------------ Ex ------------------------------ */
    _parseAddr(s, i, curLine) {
      const L = this.lines.length;
      let base = null;
      while (s[i] === ' ') i++;
      const ch = s[i];
      if (ch === '.') {
        base = curLine;
        i++;
      } else if (ch === '$') {
        base = L;
        i++;
      } else if (ch !== undefined && /\d/.test(ch)) {
        const m = /^\d+/.exec(s.slice(i));
        base = Number(m[0]);
        i += m[0].length;
      } else if (ch === "'") {
        const p = this._markPos(s[i + 1]);
        if (!p || s[i + 1] === undefined) throw err('E20: Mark not set');
        base = p.r + 1;
        i += 2;
      } else if (ch === '/' || ch === '?') {
        let j = i + 1;
        while (j < s.length && s[j] !== ch) j += s[j] === '\\' ? 2 : 1;
        let pat = s.slice(i + 1, j);
        i = Math.min(s.length, j + 1);
        if (!pat) {
          if (!this.lastSearch) throw err('E35: No previous regular expression');
          pat = this.lastSearch.pat;
        }
        this.lastSearch = { pat, off: '' };
        const { re } = this._re(pat);
        const n = this.lines.length;
        let found = -1;
        for (let k = 1; k <= n; k++) {
          const idx = ch === '/' ? (curLine - 1 + k) % n : (curLine - 1 - k + n * 2) % n;
          re.lastIndex = 0;
          if (re.test(this.lines[idx])) {
            found = idx;
            break;
          }
        }
        if (found < 0) throw err('E486: Pattern not found: ' + pat);
        base = found + 1;
      } else if (ch === '\\' && '/?&'.includes(s[i + 1])) {
        const pat = this.lastSearch && this.lastSearch.pat;
        if (!pat) throw err('E35: No previous regular expression');
        const { re } = this._re(pat);
        const n = this.lines.length;
        base = null;
        for (let k = 1; k <= n; k++) {
          const idx = s[i + 1] !== '?' ? (curLine - 1 + k) % n : (curLine - 1 - k + n * 2) % n;
          re.lastIndex = 0;
          if (re.test(this.lines[idx])) {
            base = idx + 1;
            break;
          }
        }
        if (base === null) throw err('E486: Pattern not found: ' + pat);
        i += 2;
      }
      for (;;) {
        const o = /^\s*([+-])(\d*)/.exec(s.slice(i));
        if (o) {
          if (base === null) base = curLine;
          base += (o[1] === '+' ? 1 : -1) * (o[2] === '' ? 1 : Number(o[2]));
          i += o[0].length;
          continue;
        }
        if (base !== null && /^\d/.test(s.slice(i)) && /[.$']/.test(ch || '')) {
          const d = /^\d+/.exec(s.slice(i));
          base += Number(d[0]);
          i += d[0].length;
          continue;
        }
        break;
      }
      return { a: base, i };
    }
    _parseRange(s) {
      const addrs = [];
      let i = 0;
      let curLine = this.cur.r + 1;
      while (s[i] === ' ' || s[i] === ':') i++;
      if (s[i] === '%') {
        addrs.push(1, this.lines.length);
        i++;
      } else if (s[i] === '*') {
        const a = this._markPos('<');
        const b = this._markPos('>');
        if (!a || !b) throw err('E20: Mark not set');
        addrs.push(a.r + 1, b.r + 1);
        i++;
      } else {
        for (;;) {
          const { a, i: j } = this._parseAddr(s, i, curLine);
          i = j;
          if (a === null) {
            if (s[i] === ',' || s[i] === ';') addrs.push(curLine);
            else if (addrs.length && (s[i - 1] === ',' || s[i - 1] === ';')) addrs.push(curLine);
            else break;
          } else addrs.push(a);
          if (s[i] === ',') {
            i++;
            continue;
          }
          if (s[i] === ';') {
            curLine = addrs[addrs.length - 1];
            this.cur.r = Math.max(0, Math.min(this.lines.length - 1, curLine - 1));
            i++;
            continue;
          }
          break;
        }
      }
      return { addrs, rest: s.slice(i) };
    }
    /** Выполнить строку команды Ex (без двоеточия). */
    ex(line) {
      try {
        this._ex(line);
      } catch (e) {
        if (!(e instanceof VimErr)) throw e;
        this.fail(e.message);
      }
      if (!this.holdUndo && this.mode !== 'confirm') this._closeUndo();
      this._scroll();
    }
    _ex(line) {
      let s = String(line).replace(/^[\s:]+/, '');
      if (!s || s[0] === '"') return;
      this.intro = false;
      const rg = this._parseRange(s);
      s = rg.rest.replace(/^\s+/, '');
      let name = '';
      let mm;
      if ((mm = /^[A-Za-z]+/.exec(s))) {
        name = mm[0];
        if (!exLookup(name) && /^k[a-zA-Z]$/.test(name)) name = 'k';
        else if (!exLookup(name) && /^(s|g|v)[a-zA-Z]/.test(name) === false && /^[dy][a-zA-Z"]$/.test(name) === false) {
          /* имя как есть */
        }
        if (!exLookup(name)) {
          // «:dA» — удалить в регистр A, «:sno…» и прочее — неизвестная команда
          const m2 = /^(d|y|delete|yank)([a-zA-Z])$/.exec(name);
          if (m2) name = m2[1];
        }
        s = s.slice(name.length);
      } else if ((mm = /^[!&~<>=#@*]/.exec(s))) {
        name = mm[0];
        s = s.slice(1);
      } else if (s.trim()) throw err('E492: Not an editor command: ' + String(line).replace(/^[\s:]+/, ''));
      const full = name ? (/^[!&~<>=#@*]$/.test(name) ? name : exLookup(name)) : '';
      if (name && !full) throw err('E492: Not an editor command: ' + String(line).replace(/^[\s:]+/, ''));
      let bang = false;
      if (s[0] === '!' && full !== '!' && !['global', 'vglobal'].includes(full) ? true : s[0] === '!' && full === 'global') {
        bang = true;
        s = s.slice(1);
      }
      // «|» разделяет команды (кроме тех, что берут его в аргумент)
      const takesBar = ['global', 'vglobal', 'normal', '!', 'read', 'write', 'map', 'noremap', 'nmap', 'nnoremap', 'imap', 'inoremap', 'vmap', 'vnoremap', 'xmap', 'xnoremap', 'omap', 'onoremap', 'cmap', 'cnoremap'];
      let rest = null;
      if (!takesBar.includes(full) || (full === 'write' && !/^\s*!/.test(s)) || (full === 'read' && !/^\s*!/.test(s))) {
        let j = 0;
        while (j < s.length) {
          if (s[j] === '\\' && s[j + 1] === '|') {
            s = s.slice(0, j) + s.slice(j + 1);
            j++;
            continue;
          }
          if (s[j] === '|' && !(full === 'substitute' || full === '&')) {
            rest = s.slice(j + 1);
            s = s.slice(0, j);
            break;
          }
          j++;
        }
      }
      const arg = s.replace(/^\s+/, '').replace(/\s+$/, full === 'normal' ? '' : '');
      const argRaw = s.replace(/^\s/, '');
      const L = this.lines;
      const has = rg.addrs.length > 0;
      const cur = this.cur.r + 1;
      let l1 = cur;
      let l2 = cur;
      const setRange = (whole, zeroOk) => {
        if (!has) {
          if (whole) {
            l1 = 1;
            l2 = L.length;
          } else l1 = l2 = cur;
        } else if (rg.addrs.length === 1) l1 = l2 = rg.addrs[0];
        else {
          l1 = rg.addrs[rg.addrs.length - 2];
          l2 = rg.addrs[rg.addrs.length - 1];
        }
        if (l1 > l2) [l1, l2] = [l2, l1];
        if (l2 > L.length || l1 < (zeroOk ? 0 : 1) || (l1 === 0 && !zeroOk)) {
          if (!(zeroOk && l1 === 0 && l2 <= L.length)) throw err('E16: Invalid range');
        }
      };
      const countArg = (a) => {
        const m = /^(\d+)\s*$/.exec(a);
        if (m) {
          l1 = l2;
          l2 = Math.min(L.length, l1 + Number(m[1]) - 1);
          return '';
        }
        return a;
      };
      const noArg = () => {
        if (arg) throw err('E488: Trailing characters: ' + arg);
      };
      switch (full) {
        case '': {
          if (!has) return;
          setRange(false, true);
          this._pushJump();
          this._gotoLine(Math.max(1, l2));
          break;
        }
        case 'write':
        case 'wq':
        case 'xit':
        case 'exit':
        case 'update': {
          setRange(true);
          if (full === 'write' && /^!/.test(arg) && !bang) {
            const cmd = this._expandCmd(arg.slice(1));
            const input = L.slice(l1 - 1, l2).join('\n') + '\n';
            const r = this._shell(cmd, input);
            const out = [];
            out.push(...r.out.replace(/\n$/, '').split('\n').filter((x, i, a) => a.length > 1 || x));
            if (r.code) out.push('', 'shell returned ' + r.code);
            out.push('');
            this._showMore(out);
            break;
          }
          let append = false;
          let file = arg;
          if (/^>>/.test(file)) {
            append = true;
            file = file.slice(2).trim();
          }
          file = this._expandName(file);
          const needWrite = full === 'write' || full === 'wq' || this.modified || (file && this._abs(file) !== this._abs(this.path));
          if (needWrite) this._write(file, { bang, append, l1, l2, whole: !has });
          if (full === 'wq' || full === 'xit' || full === 'exit') this._close(0);
          break;
        }
        case 'saveas': {
          if (!arg) throw err('E471: Argument required');
          const file = this._expandName(arg);
          this._write(file, { bang, whole: true, saveas: true });
          this.alt = this.path;
          this.path = file;
          this.saved = this.text();
          this._applyFt(detectFt(file, this.text()));
          break;
        }
        case 'wall':
          if (this.modified) this._write('', { bang, whole: true });
          break;
        case 'wqall':
        case 'xall':
          if (this.modified || full === 'wqall') this._write('', { bang, whole: true });
          this._close(0);
          break;
        case 'quit':
        case 'qall':
        case 'quitall':
          if (!bang && this.modified) throw err(full === 'quit' ? 'E37: No write since last change (add ! to override)' : 'E162: No write since last change for buffer "' + (this.path || '[No Name]') + '"');
          this._close(0);
          break;
        case 'cquit':
          this._close(1);
          break;
        case 'edit': {
          if (!arg) {
            if (!bang && this.modified) throw err('E37: No write since last change (add ! to override)');
            if (!this.path) {
              if (bang) this._load('', '', false);
              break;
            }
            const keep = this.cur.r;
            const t = this.io.read ? this.io.read(this._abs(this.path)) : this.saved + '\n';
            const r = this.redo;
            void r;
            this._load(this.path, t === null ? '' : t, t === null);
            this._gotoLine(keep + 1);
            break;
          }
          const file = this._expandName(arg);
          if (!bang && this.modified && this._abs(file) !== this._abs(this.path)) throw err('E37: No write since last change (add ! to override)');
          const abs = this._abs(file);
          if (this.io.isDir && this.io.isDir(abs)) {
            this.say('"' + file + '" is a directory');
            break;
          }
          const t = this.io.read ? this.io.read(abs) : null;
          this.alt = this.path;
          this._load(file, t === null ? '' : t, t === null);
          break;
        }
        case 'enew':
          if (!bang && this.modified) throw err('E37: No write since last change (add ! to override)');
          this.alt = this.path;
          this._load('', '', false);
          break;
        case 'read': {
          setRange(false, true);
          const at = has ? l2 : cur;
          let add;
          if (/^!/.test(arg)) {
            const r = this._shell(this._expandCmd(arg.slice(1)));
            add = r.out === '' ? [] : r.out.replace(/\n$/, '').split('\n');
          } else {
            const f = this._expandName(arg) || this.path;
            if (!f) throw err('E32: No file name');
            const t = this.io.read ? this.io.read(this._abs(f)) : null;
            if (t === null) throw err("E484: Can't open file " + f);
            add = t === '' ? [] : t.replace(/\n$/, '').split('\n');
            this.say('"' + f + '" ' + add.length + 'L, ' + utf8(t) + 'B');
          }
          if (!add.length) break;
          const empty = L.length === 1 && L[0] === '' && !this.modified;
          this._splice(at, 0, add);
          if (empty && at === 0) this._splice(add.length, 1, []);
          this.cur = { r: Math.min(this.lines.length - 1, at), c: 0 };
          this.cur.c = this.fnb(this.cur.r);
          this._setWant();
          break;
        }
        case '!': {
          let cmd = this._expandCmd(argRaw.replace(/^\s+/, ''));
          if (cmd.includes('!') && this.lastBang !== null) cmd = cmd.replace(/(^|[^\\])!/g, (m, p) => p + this.lastBang);
          this.lastBang = cmd;
          if (has) {
            setRange(false);
            const input = L.slice(l1 - 1, l2).join('\n') + '\n';
            const r = this._shell(cmd, input);
            const out = r.out === '' ? [] : r.out.replace(/\n$/, '').split('\n');
            this._splice(l1 - 1, l2 - l1 + 1, out);
            this.cur = { r: Math.min(this.lines.length - 1, l1 - 1), c: 0 };
            this.cur.c = this.fnb(this.cur.r);
            const n = l2 - l1 + 1;
            if (n > this.opts.report) this.say(n + ' lines filtered');
            break;
          }
          const lines = [];
          if (this.modified) lines.push('[No write since last change]');
          const r = this._shell(cmd);
          const o = r.out.replace(/\n$/, '');
          if (o) lines.push(...o.split('\n'));
          if (r.code) lines.push('', 'shell returned ' + r.code);
          lines.push('');
          this.exEcho = ':!' + cmd;
          this._showMore(lines);
          break;
        }
        case 'substitute':
        case '&':
        case '~':
          setRange(false);
          this._subst(full, arg, l1, l2, bang);
          break;
        case 'global':
        case 'vglobal':
          setRange(true);
          this._global(arg, l1, l2, full === 'vglobal' || bang);
          break;
        case 'delete':
        case 'yank': {
          setRange(false);
          let a = arg;
          let reg = null;
          const m = /^([a-zA-Z"\-_+*])(?:\s+|$|(?=\d))/.exec(a);
          if (m) {
            reg = m[1];
            a = a.slice(m[0].length);
          }
          a = countArg(a.trim());
          if (a) throw err('E488: Trailing characters: ' + a);
          const r = { sr: l1 - 1, er: l2 - 1, lw: true };
          if (full === 'delete') this._delete(r, reg, null);
          else this._yank(r, reg, false);
          break;
        }
        case 'put': {
          setRange(false, true);
          const reg = arg ? arg[0] : null;
          const v = this._getReg(reg);
          if (!v) throw err('E353: Nothing in register ' + (reg || '"'));
          const at = bang ? Math.max(0, l2 - 1) : l2;
          const add = v.type === 'l' ? v.text.slice() : v.text.slice();
          this._splice(at, 0, add);
          this.cur = { r: at + add.length - 1, c: 0 };
          this.cur.c = this.fnb(this.cur.r);
          if (add.length > this.opts.report) this.say(add.length + ' more lines');
          break;
        }
        case 'move':
        case 'copy':
        case 't': {
          setRange(false);
          const { addrs } = this._parseRange(arg || '');
          if (!addrs.length) throw err('E14: Invalid address');
          const to = addrs[addrs.length - 1];
          if (to < 0 || to > L.length) throw err('E16: Invalid range');
          const block = L.slice(l1 - 1, l2);
          if (full === 'move') {
            if (to >= l1 && to < l2) throw err('E134: Cannot move a range of lines into itself');
            if (to === l2 || to === l1 - 1) {
              this.cur = { r: to >= l2 ? l2 - 1 : l2 - 1, c: 0 };
              break;
            }
            this._splice(l1 - 1, block.length, []);
            const idx = to >= l2 ? to - block.length : to;
            this._splice(idx, 0, block);
            this.cur = { r: idx + block.length - 1, c: 0 };
            if (block.length > this.opts.report) this.say(block.length + ' lines moved');
          } else {
            this._splice(to, 0, block);
            this.cur = { r: to + block.length - 1, c: 0 };
            if (block.length > this.opts.report) this.say(block.length + ' more lines');
          }
          this.cur.c = this.fnb(this.cur.r);
          this._setWant();
          break;
        }
        case 'join': {
          setRange(false);
          const a = countArg(arg);
          if (a) throw err('E488: Trailing characters: ' + a);
          if (rg.addrs.length < 2 && !/\d/.test(arg)) l2 = l1 + 1;
          if (l2 > L.length) {
            if (l1 === l2 - 1) return this.bell();
            l2 = L.length;
          }
          this._join(l1 - 1, l2 - l1 + 1, !bang, false);
          break;
        }
        case '>':
        case '<': {
          setRange(false);
          let a = arg;
          let times = 1;
          while (a[0] === full) {
            times++;
            a = a.slice(1).trim();
          }
          a = countArg(a.trim());
          if (a) throw err('E488: Trailing characters: ' + a);
          this._shift({ sr: l1 - 1, er: l2 - 1 }, full === '>' ? 1 : -1, times);
          this.cur = { r: l2 - 1, c: this.fnb(l2 - 1) };
          break;
        }
        case 'normal': {
          setRange(false);
          if (!arg) throw err('E471: Argument required');
          const keys = [...argRaw.replace(/^\s+/, '')];
          const ids = has ? this.ids.slice(l1 - 1, l2) : [this.ids[this.cur.r]];
          const hold = this.holdUndo;
          this.holdUndo = true;
          try {
            for (const id of ids) {
              const r = this.ids.indexOf(id);
              if (r < 0) continue;
              if (has) this.cur = { r, c: 0 };
              this._runKeys(keys, !bang);
              this._finishPending();
              if (this.closed) break;
            }
          } finally {
            this.holdUndo = hold;
          }
          break;
        }
        case 'undo':
          this._undo(1);
          break;
        case 'redo':
          this._redo(1);
          break;
        case 'nohlsearch':
          this.nohl = true;
          break;
        case 'sort':
          setRange(true);
          this._sort(arg, l1, l2, bang);
          break;
        case 'retab': {
          setRange(true);
          const nts = /^\d+$/.test(arg) ? Number(arg) : this.opts.tabstop;
          const ts = this.opts.tabstop;
          for (let r = l1 - 1; r <= l2 - 1; r++) {
            const s0 = L[r];
            let v = 0;
            let out = '';
            for (const ch of s0) {
              if (ch === '\t') {
                const w = ts - (v % ts);
                out += ' '.repeat(w);
                v += w;
              } else {
                out += ch;
                v++;
              }
            }
            if (!this.opts.expandtab && bang) out = out.replace(/^ +/, (m) => '\t'.repeat(Math.floor(m.length / nts)) + ' '.repeat(m.length % nts));
            else if (!this.opts.expandtab && /\t/.test(s0)) out = out.replace(/^ +/, (m) => '\t'.repeat(Math.floor(m.length / nts)) + ' '.repeat(m.length % nts));
            this.setLine(r, out);
          }
          this.opts.tabstop = nts;
          break;
        }
        case 'set':
        case 'setlocal':
        case 'setglobal':
          this._set(arg);
          break;
        case 'syntax':
          if (/^(on|enable)$/.test(arg)) this.syntaxOn = true;
          else if (/^(off|clear)$/.test(arg)) this.syntaxOn = false;
          else if (!arg) this.say(this.syntaxOn && this.opts.syntax ? RU('эмулятор: подсветка включена для типа ') + this.opts.syntax : 'No Syntax items defined for this buffer');
          break;
        case 'filetype':
          if (!arg) this.say('filetype detection:ON  plugin:ON  indent:ON');
          else if (arg === 'detect') this._applyFt(detectFt(this.path, this.text()));
          break;
        case 'registers':
        case 'display':
          this._showRegs(arg);
          break;
        case 'marks':
          this._showMarks(arg);
          break;
        case 'jumps': {
          const out = [' jump line  col file/text'];
          this.jumps.forEach((j, i) => out.push((i === this.jumpIdx ? '>' : ' ') + String(Math.abs(this.jumpIdx - i)).padStart(4) + String(j.r + 1).padStart(6) + String(j.c).padStart(5) + ' ' + (L[j.r] || '').trim()));
          if (this.jumpIdx === this.jumps.length) out.push('>');
          this._showMore(out);
          break;
        }
        case 'file':
          if (arg) {
            this.alt = this.path;
            this.path = this._expandName(arg);
            this.isNewFile = true;
          }
          this.say(this._fileInfo());
          break;
        case 'buffers':
        case 'files':
        case 'ls':
          this._showMore(['  1 %a' + (this.modified ? ' + ' : '   ') + ('"' + (this.path || '[No Name]') + '"').padEnd(30) + ' line ' + (this.cur.r + 1)]);
          break;
        case 'pwd':
          this.say(this.cwd);
          break;
        case 'echo':
          this._echo(arg);
          break;
        case 'version':
          this._showMore(['VIM - Vi IMproved 9.1 (2024 Jan 02, compiled Apr 01 2024 20:12:25)', 'Included patches: 1-16', 'Huge version without GUI.', RU('Это эмулятор vim сайта «DevOps по косточкам»: режимы, движения, операторы, регистры, поиск, :s, :g, :set и :!команда — как в настоящем vim.'), RU('Нет окон, вкладок, свёрток, скриптов Vim9 и плагинов.')]);
          break;
        case 'help':
          this._showMore(HELP().split('\n'));
          break;
        case 'messages':
          this._showMore(this.msgs.length ? this.msgs.slice(-50) : ['']);
          break;
        case 'history': {
          const out = ['      #  cmd history'];
          this.hist[':'].forEach((h, i) => out.push((i === this.hist[':'].length - 1 ? '>' : ' ') + String(i + 1).padStart(6) + '  ' + h));
          this._showMore(out);
          break;
        }
        case 'k':
        case 'mark': {
          setRange(false);
          const m = arg || s.trim();
          if (!/^[a-zA-Z'`[\]<>]$/.test(m)) throw err(m ? 'E191: Argument must be a letter or forward/backward quote' : 'E471: Argument required');
          this.marks[/[A-Z]/.test(m) ? m.toLowerCase() : m === '`' ? "'" : m] = { r: l2 - 1, c: 0 };
          break;
        }
        case 'print':
        case 'number':
        case '#':
        case 'list':
        case 'p': {
          setRange(false);
          countArg(arg);
          const num = full !== 'print' && full !== 'list';
          const out = [];
          for (let r = l1 - 1; r <= l2 - 1; r++) {
            let t = L[r];
            if (full === 'list' || this.opts.list) t = t.replace(/\t/g, '^I') + '$';
            out.push((num || this.opts.number ? String(r + 1).padStart(3) + ' ' : '') + t);
          }
          this.cur = { r: l2 - 1, c: this.fnb(l2 - 1) };
          if (this.gOut) this.gOut.push(...out.map((x) => ({ s: x, k: '' })));
          else if (out.length === 1) this.say(out[0]);
          else this._showMore(out);
          break;
        }
        case '=':
          setRange(false);
          this.say(String(has ? l2 : L.length));
          break;
        case 'let': {
          const m = /^(?:g:)?mapleader\s*=\s*(["'])(.*)\1$/.exec(arg);
          if (m) {
            this.leader = m[2].replace(/\\\\/g, '\\');
            break;
          }
          throw err(RU('эмулятор: :let понимает только mapleader, например :let mapleader = ","'));
        }
        case 'source': {
          const f = this._expandName(arg) || this.home + '/.vimrc';
          const t = this.io.read ? this.io.read(this._abs(f)) : null;
          if (t === null) throw err("E484: Can't open file " + f);
          const errs = [];
          this._source(t, f, errs);
          if (errs.length) this._showMore(errs, 'err');
          break;
        }
        case 'colorscheme':
          if (!arg) this.say('default');
          break;
        case 'highlight':
          break;
        case 'startinsert':
          if (bang) this.cur.c = L[this.cur.r].length;
          this._startInsert({ kind: 'i', keys: [], count: 1, dot: false });
          break;
        case 'stopinsert':
          if (this.mode === 'insert' || this.mode === 'replace') this._insEsc(false);
          break;
        case 'left':
        case 'right':
        case 'center': {
          setRange(false);
          const width = /^\d+$/.test(arg) ? Number(arg) : full === 'left' ? 0 : this.opts.textwidth || 80;
          for (let r = l1 - 1; r <= l2 - 1; r++) {
            const t = L[r].trim();
            if (full === 'left') this.setLine(r, ' '.repeat(width) + t);
            else if (full === 'right') this.setLine(r, ' '.repeat(Math.max(0, width - t.length)) + t);
            else this.setLine(r, t ? ' '.repeat(Math.max(0, Math.floor((width - t.length) / 2))) + t : '');
          }
          break;
        }
        case 'mapclear':
          for (const m of bang ? ['i', 'c'] : ['n', 'v', 'o']) this.maps[m] = {};
          break;
        default:
          if (MAP_CMDS[full]) {
            this._map(MAP_CMDS[full][0], MAP_CMDS[full][1], argRaw.replace(/^\s+/, ''), bang);
            break;
          }
          if (UNMAP_CMDS[full]) {
            this._unmap(bang ? 'ic' : UNMAP_CMDS[full], arg);
            break;
          }
          if (UNSUPPORTED_EX.includes(full)) throw err(RU('эмулятор: окна, вкладки, буферы и встроенный терминал не поддерживаются — работайте с одним файлом, другой открывайте через :e файл, а команды запускайте через :!команда'));
          throw err('E492: Not an editor command: ' + String(line).replace(/^[\s:]+/, ''));
      }
      if (rest !== null && !this.closed) this._ex(rest);
    }
    _finishPending() {
      if (this.mode === 'insert' || this.mode === 'replace') this._insEsc(false);
      else if (this.mode === 'visual') this._exitVisual();
      else if (this.mode === 'cmdline') this._cmdEnd(false);
      this.pend = [];
    }
    _expandName(f) {
      return String(f || '').replace(/(^|[^\\])%/g, (m, p) => p + this.path).replace(/(^|[^\\])#/g, (m, p) => p + this.alt).replace(/\\([%#])/g, '$1');
    }
    _expandCmd(c) {
      if (!this.path && /(^|[^\\])%/.test(c)) throw err('E499: Empty file name for \'%\' or \'#\', only works with ":p:h"');
      return this._expandName(c);
    }
    _shell(cmd, stdin) {
      if (!this.io.shell) throw err(RU('эмулятор: команды оболочки здесь недоступны'));
      const r = this.io.shell(cmd, stdin) || { out: '', code: 0 };
      return { out: String(r.out || ''), code: r.code || 0 };
    }
    _write(file, o) {
      const target = file || this.path;
      if (!target) throw err('E32: No file name');
      if (!file && this.opts.readonly && !o.bang) throw err("E45: 'readonly' option is set (add ! to override)");
      const abs = this._abs(target);
      const other = !!file && abs !== this._abs(this.path || '');
      if (this.io.isDir && this.io.isDir(abs)) throw err('E502: "' + target + '" is a directory');
      const exists = this.io.exists ? this.io.exists(abs) : this.io.read ? this.io.read(abs) !== null : false;
      if (other && !o.bang && !o.append && exists && this.path) throw err('E13: File exists (add ! to override)');
      const part = !o.whole;
      const nlw = this.opts.fileformat === 'dos' ? '\r\n' : '\n';
      let text = part ? this.lines.slice(o.l1 - 1, o.l2).join(nlw) + nlw : this.fileText();
      if (o.append) text = (this.io.read ? this.io.read(abs) || '' : '') + text;
      const e = this.io.write ? this.io.write(abs, text) : RU('эмулятор: запись недоступна');
      if (e) throw err('"' + target + '" ' + (typeof e === 'string' ? e : "E212: Can't open file for writing"));
      this.writes++;
      if (!this.path && file) {
        this.path = file;
        this._applyFt(detectFt(file, this.text()));
      }
      if (!part && (!other || o.saveas || !this.path || this._abs(this.path) === abs)) {
        this.saved = this.text();
        this.forceMod = false;
        this.isNewFile = false;
        this.ffLoaded = this.opts.fileformat;
      }
      const shown = o.append ? text.slice(text.length - (part ? this.lines.slice(o.l1 - 1, o.l2).join(nlw).length + nlw.length : this.fileText().length)) : text;
      const nl = shown === '' ? 0 : shown.split('\n').length - 1;
      this.say('"' + target + '" ' + (!exists ? '[New] ' : '') + (nlw === '\r\n' ? '[dos] ' : '') + nl + 'L, ' + utf8(shown) + 'B ' + (o.append ? 'appended' : 'written'));
      this.lastWrite = { path: abs, text };
      return true;
    }
    _close(code) {
      if (this.mode === 'insert' || this.mode === 'replace') {
        this.mode = 'normal';
        this.ins = null;
      }
      this._closeUndo();
      this.closed = { code };
      this.mode = 'closed';
    }
    _subst(full, arg, l1, l2, bang) {
      let pat;
      let rep;
      let flags = '';
      let rest = arg;
      const delim = full === 'substitute' && arg && !/^[a-zA-Z0-9\\"|\s&]/.test(arg[0]) ? arg[0] : null;
      if (delim) {
        let i = 1;
        let p = '';
        while (i < arg.length && arg[i] !== delim) {
          if (arg[i] === '\\' && i + 1 < arg.length) {
            p += arg[i + 1] === delim ? delim : arg[i] + arg[i + 1];
            i += 2;
            continue;
          }
          p += arg[i++];
        }
        pat = p;
        let r = '';
        if (i < arg.length) {
          i++;
          while (i < arg.length && arg[i] !== delim) {
            if (arg[i] === '\\' && i + 1 < arg.length) {
              r += arg[i + 1] === delim ? delim : arg[i] + arg[i + 1];
              i += 2;
              continue;
            }
            r += arg[i++];
          }
          if (i < arg.length) i++;
          rep = r;
          rest = arg.slice(i);
        } else {
          rep = '';
          rest = '';
        }
        if (pat === '') {
          if (!this.lastSearch) throw err('E35: No previous regular expression');
          pat = this.lastSearch.pat;
        }
        if (this.opts.magic) rep = rep.replace(/(^|[^\\])~/g, (m, p0) => p0 + (this.lastRep || ''));
        this.lastRep = rep;
      } else {
        if (!this.lastSub) throw err('E35: No previous regular expression');
        pat = full === '~' && this.lastSearch ? this.lastSearch.pat : this.lastSub.pat;
        rep = this.lastSub.rep;
        if (/^&/.test(rest)) {
          flags = this.lastSub.flags;
          rest = rest.slice(1);
        }
      }
      const fm = /^([&cegiInp#lr]*)\s*(\d*)\s*$/.exec(rest);
      if (!fm) throw err('E488: Trailing characters: ' + rest);
      flags += fm[1].replace(/^&/, '');
      if (fm[2]) {
        l1 = l2;
        l2 = Math.min(this.lines.length, l1 + Number(fm[2]) - 1);
      }
      this.lastSub = { pat, rep, flags };
      this.lastSearch = { pat, off: '' };
      this.nohl = false;
      void bang;
      const g = flags.includes('g');
      const ic = flags.includes('i') ? true : flags.includes('I') ? false : undefined;
      const { re, hasNL } = this._re(pat, ic === undefined ? undefined : { ic });
      if (flags.includes('c')) {
        if (hasNL) throw err(RU('эмулятор: :s с подтверждением не поддерживает переводы строк в шаблоне'));
        this.confirm = { re, rep, g, r: l1 - 1, end: l2 - 1, col: 0, subs: 0, lines: new Set(), last: -1, pat, done: new Set() };
        if (!this._confirmNext() && !this.confirm && !flags.includes('e')) {
          /* ничего не нашлось — сообщение ниже */
        }
        if (this.mode !== 'confirm' && !flags.includes('e') && !this.msg) throw err('E486: Pattern not found: ' + pat);
        return;
      }
      let subs = 0;
      let nLines = 0;
      let lastLine = -1;
      const countOnly = flags.includes('n');
      if (hasNL) {
        const seg = this.lines.slice(l1 - 1, l2).join('\n') + '\n';
        let out = '';
        let idx = 0;
        re.lastIndex = 0;
        const touched = new Set();
        for (let m; (m = re.exec(seg));) {
          out += seg.slice(idx, m.index) + expandRep(rep, m, this.opts.magic);
          idx = m.index + m[0].length;
          subs++;
          touched.add(seg.slice(0, m.index).split('\n').length);
          if (m[0] === '') {
            if (re.lastIndex >= seg.length) break;
            out += seg[re.lastIndex];
            idx = re.lastIndex + 1;
            re.lastIndex++;
          }
          if (!g) {
            // без g — по одной замене в строке: пропустить до конца строки совпадения
            const nl = seg.indexOf('\n', Math.max(idx, m.index + 1) - (m[0].endsWith('\n') ? 1 : 0));
            if (nl < 0 || nl + 1 >= seg.length) break;
            if (nl + 1 > idx) {
              out += seg.slice(idx, nl + 1);
              idx = nl + 1;
            }
            re.lastIndex = idx;
          }
        }
        nLines = touched.size;
        if (subs && !countOnly) {
          out += seg.slice(idx);
          let joinNext = false;
          if (out.endsWith('\n')) out = out.slice(0, -1);
          else joinNext = true;
          const parts = out.split('\n');
          if (joinNext && l2 < this.lines.length) {
            const nextLine = this.lines[l2];
            parts[parts.length - 1] += nextLine;
            this._splice(l1 - 1, l2 - l1 + 2, parts);
          } else this._splice(l1 - 1, l2 - l1 + 1, parts);
          lastLine = Math.min(this.lines.length - 1, l1 - 1 + parts.length - 1);
        }
      } else {
        for (let r = l1 - 1; r <= l2 - 1; r++) {
          const s = this.lines[r];
          re.lastIndex = 0;
          let out = '';
          let idx = 0;
          let n = 0;
          for (let m; (m = re.exec(s));) {
            out += s.slice(idx, m.index) + expandRep(rep, m, this.opts.magic);
            idx = m.index + m[0].length;
            n++;
            if (!g) break;
            if (m[0] === '') {
              if (re.lastIndex >= s.length) break;
              out += s[re.lastIndex];
              idx = re.lastIndex + 1;
              re.lastIndex++;
            }
          }
          if (!n) continue;
          subs += n;
          nLines++;
          if (countOnly) continue;
          out += s.slice(idx);
          const parts = out.split('\n');
          if (parts.length === 1) this.setLine(r, out);
          else this._splice(r, 1, parts);
          lastLine = r + parts.length - 1;
          r += parts.length - 1;
          l2 += parts.length - 1;
        }
      }
      if (!subs) {
        if (flags.includes('e')) return;
        throw err('E486: Pattern not found: ' + pat);
      }
      if (countOnly) {
        this.say(plural(subs, 'match', 'matches') + ' on ' + plural(nLines, 'line', 'lines'));
        return;
      }
      if (!this.inGlobal) this._pushJump();
      this.cur = { r: lastLine, c: this.fnb(lastLine) };
      this._setWant();
      if (flags.includes('p') || flags.includes('#') || flags.includes('l')) this.say((flags.includes('#') ? String(lastLine + 1).padStart(3) + ' ' : '') + this.lines[lastLine]);
      else if (subs > this.opts.report && !this.inGlobal) this.say(plural(subs, 'substitution', 'substitutions') + ' on ' + plural(nLines, 'line', 'lines'));
      if (this.inGlobal) this.gSubs = (this.gSubs || 0) + subs;
    }
    _global(arg, l1, l2, invert) {
      if (this.inGlobal) throw err('E147: Cannot do :global recursive with a range');
      const d = arg[0];
      if (!d || /[a-zA-Z0-9\\"|\s]/.test(d)) throw err('E146: Regular expressions can\'t be delimited by letters');
      let i = 1;
      let pat = '';
      while (i < arg.length && arg[i] !== d) {
        if (arg[i] === '\\' && arg[i + 1] === d) {
          pat += d;
          i += 2;
          continue;
        }
        if (arg[i] === '\\' && i + 1 < arg.length) {
          pat += arg[i] + arg[i + 1];
          i += 2;
          continue;
        }
        pat += arg[i++];
      }
      const cmd = i < arg.length ? arg.slice(i + 1) : '';
      if (!pat) {
        if (!this.lastSearch) throw err('E35: No previous regular expression');
        pat = this.lastSearch.pat;
      }
      this.lastSearch = { pat, off: '' };
      this.nohl = false;
      const { re } = this._re(pat);
      const ids = [];
      for (let r = l1 - 1; r <= l2 - 1; r++) {
        re.lastIndex = 0;
        if (re.test(this.lines[r]) !== invert) ids.push(this.ids[r]);
      }
      if (!ids.length) {
        if (invert) this.say('Pattern found in every line: ' + pat);
        else this.say('Pattern not found: ' + pat, 'err');
        return;
      }
      const before = this.lines.length;
      this.inGlobal = true;
      this.gSubs = 0;
      const out = [];
      this.gOut = out;
      const hold = this.holdUndo;
      this.holdUndo = true;
      try {
        for (const id of ids) {
          const r = this.ids.indexOf(id);
          if (r < 0) continue;
          this.cur = { r, c: 0 };
          this._ex(cmd.trim() ? cmd : 'p');
          if (this.closed) break;
        }
      } finally {
        this.inGlobal = false;
        this.gOut = null;
        this.holdUndo = hold;
      }
      this._clamp();
      if (out.length) {
        if (out.length === 1 && out[0].s.length < this.cols) this.say(out[0].s);
        else this._showMore(out);
        return;
      }
      const dl = this.lines.length - before;
      if (dl < -this.opts.report) this.say(-dl + ' fewer lines');
      else if (dl > this.opts.report) this.say(dl + ' more lines');
      else if (this.gSubs > this.opts.report) this.say(plural(this.gSubs, 'substitution', 'substitutions') + ' on ' + plural(ids.length, 'line', 'lines'));
    }
    _sort(arg, l1, l2, rev) {
      let a = arg;
      let pat = null;
      const pm = /\/((?:\\.|[^/])*)\//.exec(a);
      if (pm) {
        pat = pm[1] || (this.lastSearch && this.lastSearch.pat);
        a = a.replace(pm[0], '');
      }
      const f = a.replace(/\s+/g, '');
      if (/[^nuirxob]/.test(f)) throw err('E474: Invalid argument');
      const num = f.includes('n') ? 'n' : f.includes('x') ? 'x' : f.includes('b') ? 'b' : null;
      const icase = f.includes('i');
      const rflag = f.includes('r');
      const re = pat ? this._re(pat).re : null;
      const rows = this.lines.slice(l1 - 1, l2).map((line, idx) => {
        let key = line;
        if (re) {
          re.lastIndex = 0;
          const m = re.exec(line);
          key = m ? (rflag ? m[0] : line.slice(m.index + m[0].length)) : rflag ? '' : line;
        }
        let nk = null;
        if (num === 'n') {
          const m = /-?\d+/.exec(key);
          nk = m ? Number(m[0]) : -Infinity;
        } else if (num === 'x') {
          const m = /(0[xX])?[0-9a-fA-F]+/.exec(key);
          nk = m ? parseInt(m[0].replace(/^0[xX]/, ''), 16) : -Infinity;
        } else if (num === 'b') {
          const m = /[01]+/.exec(key);
          nk = m ? parseInt(m[0], 2) : -Infinity;
        }
        return { line, key: icase ? key.toLowerCase() : key, nk, idx };
      });
      const cmp = (x, y) => (num ? (x.nk === y.nk ? 0 : x.nk < y.nk ? -1 : 1) : x.key < y.key ? -1 : x.key > y.key ? 1 : 0);
      rows.sort((x, y) => cmp(x, y) || x.idx - y.idx);
      if (rev) rows.reverse();
      let out = rows;
      if (f.includes('u')) out = rows.filter((x, i) => i === 0 || cmp(rows[i - 1], x) !== 0);
      this._splice(l1 - 1, l2 - l1 + 1, out.map((x) => x.line));
      const removed = l2 - l1 + 1 - out.length;
      if (removed > this.opts.report) this.say(removed + ' fewer lines');
    }
    _set(arg) {
      if (!arg.trim()) {
        const out = ['--- Options ---'];
        for (const [name, , type, def] of OPTS) {
          const v = this.opts[name];
          if (v !== def && name !== 'syntax') out.push('  ' + (type === 'b' ? (v ? '' : 'no') + name : name + '=' + v));
        }
        this._showMore(out);
        return;
      }
      if (arg.trim() === 'all') {
        const out = ['--- Options ---'];
        for (const [name, , type] of OPTS) {
          const v = this.opts[name];
          out.push('  ' + (type === 'b' ? (v ? '' : 'no') + name : name + '=' + v));
        }
        this._showMore(out);
        return;
      }
      const shows = [];
      const toks = arg.match(/(?:\\.|[^\s])+/g) || [];
      for (const t0 of toks) {
        const t = t0.replace(/\\(.)/g, '$1');
        const m = /^(no|inv)?([a-z]+)(\?|!|&(?:vim|vi)?|([+^-]?=|:)([\s\S]*))?$/.exec(t);
        if (!m) throw err('E518: Unknown option: ' + t0);
        let pre = m[1];
        let o = OPT_BY[m[2]];
        if (!o && pre) {
          o = OPT_BY[pre + m[2]];
          if (o) pre = '';
        } else if (o && pre && o.type !== 'b') {
          const o2 = OPT_BY[pre + m[2]];
          if (o2) {
            o = o2;
            pre = '';
          }
        }
        if (!o) throw err('E518: Unknown option: ' + t0.replace(/[=:?!&].*$/, ''));
        const name = o.name;
        const suf = m[3] || '';
        const op = m[4];
        const val = m[5];
        if (suf === '?' || (!suf && !pre && o.type !== 'b')) {
          const v = this.opts[name];
          shows.push(o.type === 'b' ? (v ? '  ' : 'no') + name : '  ' + name + '=' + v);
          continue;
        }
        if (suf.startsWith('&')) {
          this.opts[name] = o.def;
          continue;
        }
        if (o.type === 'b') {
          if (op) throw err('E474: Invalid argument: ' + t0);
          this.opts[name] = pre === 'no' ? false : pre === 'inv' || suf === '!' ? !this.opts[name] : true;
        } else {
          if (pre || suf === '!') throw err('E474: Invalid argument: ' + t0);
          if (o.type === 'n') {
            if (!/^-?\d+$/.test(val)) throw err('E521: Number required after =: ' + t0);
            let v = Number(val);
            const curV = this.opts[name];
            if (op === '+=') v = curV + v;
            else if (op === '-=') v = curV - v;
            else if (op === '^=') v = curV * v;
            if ((name === 'tabstop' || name === 'timeoutlen') && v <= 0) throw err('E487: Argument must be positive: ' + t0);
            if (v < 0 && name !== 'softtabstop' && name !== 'scrolloff') throw err('E487: Argument must be positive: ' + t0);
            this.opts[name] = v;
          } else {
            const curV = String(this.opts[name]);
            let v = val;
            if (op === '+=') v = curV ? curV + ',' + val : val;
            else if (op === '-=') v = curV.split(',').filter((x) => x !== val).join(',');
            else if (op === '^=') v = curV ? val + ',' + curV : val;
            this.opts[name] = v;
          }
        }
        if (name === 'filetype') this._applyFt(this.opts.filetype);
        if (name === 'syntax') this.syntaxOn = this.opts.syntax !== 'off';
        if (name === 'modified') this.forceMod = this.opts.modified;
      }
      if (shows.length) this.say(shows.join(' '));
    }
    _echo(arg) {
      const parts = [];
      let s = arg.trim();
      let glue = ' ';
      let first = true;
      const re = /^("((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|&([a-z]+)|(-?\d+)|([A-Za-z_][\w:]*))\s*/;
      while (s) {
        const m = re.exec(s);
        if (!m) throw err('E15: Invalid expression: "' + s + '"');
        let v;
        if (m[2] !== undefined) v = m[2].replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\(.)/g, '$1');
        else if (m[3] !== undefined) v = m[3].replace(/''/g, "'");
        else if (m[4]) {
          const o = OPT_BY[m[4]];
          if (!o) throw err('E113: Unknown option: ' + m[4]);
          const x = this.opts[o.name];
          v = typeof x === 'boolean' ? (x ? 1 : 0) : x;
        } else if (m[5]) v = m[5];
        else if (m[6] === 'mapleader' || m[6] === 'g:mapleader') v = this.leader;
        else throw err('E121: Undefined variable: ' + m[6]);
        if (first) parts.push(String(v));
        else if (glue === '') parts[parts.length - 1] += String(v);
        else parts.push(String(v));
        first = false;
        s = s.slice(m[0].length);
        const dm = /^\.\.?\s*/.exec(s);
        if (dm) {
          glue = '';
          s = s.slice(dm[0].length);
        } else glue = ' ';
      }
      this.say(parts.join(' '));
    }
    _map(modes, noremap, arg, bang) {
      if (bang) modes = 'ic';
      let a = arg;
      for (;;) {
        const m = /^<(silent|buffer|nowait|unique|special|script)>\s*/i.exec(a);
        if (!m) break;
        a = a.slice(m[0].length);
      }
      if (/^<expr>/i.test(a)) throw err(RU('эмулятор: <expr> в отображениях не поддерживается'));
      const m = /^((?:\\.|[^\s\\]|\\)+)\s*([\s\S]*)$/.exec(a);
      const show = (pre) => {
        const out = [];
        for (const md of modes) {
          for (const [lhs, v] of Object.entries(this.maps[md])) {
            const l = lhs.split('\u0001').join('');
            if (pre && !l.startsWith(pre)) continue;
            out.push((md === 'n' ? 'n' : md === 'v' ? 'x' : md === 'i' ? 'i' : md === 'c' ? 'c' : 'o') + '  ' + v.lhsText.padEnd(12) + ' ' + (v.noremap ? '* ' : '  ') + v.rhsText);
          }
        }
        if (!out.length) this.say('No mapping found');
        else this._showMore(out);
      };
      if (!m) return show('');
      const lhsText = m[1];
      const rhsText = m[2];
      if (!rhsText) return show(parseKeys(lhsText.replace(/<leader>/gi, this.leader)).join(''));
      const lhs = parseKeys(lhsText.replace(/<leader>/gi, this.leader === '\\' ? '<Bslash>' : this.leader));
      const rhs = parseKeys(rhsText.replace(/<leader>/gi, this.leader === '\\' ? '<Bslash>' : this.leader));
      for (const md of modes) this.maps[md][lhs.join('\u0001')] = { rhs, noremap: !!noremap, lhsText, rhsText };
    }
    _unmap(modes, arg) {
      const lhs = parseKeys(arg.replace(/<leader>/gi, this.leader)).join('\u0001');
      let found = false;
      for (const md of modes) {
        if (this.maps[md][lhs]) {
          delete this.maps[md][lhs];
          found = true;
        }
      }
      if (!found) throw err('E31: No such mapping');
    }
    _source(text, name, errs) {
      const lines = String(text).split('\n');
      let shown = false;
      lines.forEach((l, i) => {
        const t = l.trim();
        if (!t || t.startsWith('"')) return;
        try {
          if (/^(filetype|syntax|colorscheme|highlight|hi|autocmd|au|augroup|if|endif|else|let|call|source|so|set\s+nocompatible|packadd|runtime|scriptencoding)\b/.test(t) && !/^(syntax|let|set)\b/.test(t)) return;
          if (/^let\s/.test(t) && !/mapleader/.test(t)) return;
          this.quiet = true;
          this._ex(t);
        } catch (e) {
          if (!(e instanceof VimErr)) throw e;
          if (!shown) {
            errs.push({ s: 'Error detected while processing ' + name + ':', k: 'err' });
            shown = true;
          }
          errs.push({ s: 'line ' + String(i + 1).padStart(4) + ':', k: 'q' }, { s: e.message, k: 'err' });
        } finally {
          this.quiet = false;
        }
      });
      this.msg = null;
    }
    _showRegs(arg) {
      const out = ['Type Name Content'];
      const names = ['"', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', '-', '.', ':', '%', '#', '/', '+'];
      for (const n of names) {
        if (arg && !arg.includes(n)) continue;
        const v = this._getReg(n);
        if (!v) continue;
        const t = v.text.join('\n') + (v.type === 'l' ? '\n' : '');
        const vis = [...t].map((ch) => (ch === '\n' ? '^J' : visChar(ch))).join('');
        out.push('  ' + v.type + '  "' + n + '   ' + vis.slice(0, Math.max(10, this.cols - 12)));
      }
      this._showMore(out);
    }
    _showMarks(arg) {
      const out = ['mark line  col file/text'];
      const names = ["'", 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't', 'u', 'v', 'w', 'x', 'y', 'z', '"', '[', ']', '^', '.', '<', '>'];
      for (const n of names) {
        if (arg && !arg.includes(n)) continue;
        const p = n === "'" ? this.marks["'"] || { r: 0, c: 0 } : this.marks[n];
        if (!p) continue;
        out.push(' ' + n + String(p.r + 1).padStart(8) + String(p.c).padStart(5) + ' ' + (this.lines[p.r] || '').trim());
      }
      if (out.length === 1 && arg) throw err('E283: No marks matching "' + arg + '"');
      this._showMore(out);
    }

    /* ------------------------------ экран ------------------------------ */
    _hl() {
      const ft = this.opts.syntax;
      if (this._hlTick === this.tick && this._hlFt === ft) return this._hlCache;
      this._hlTick = this.tick;
      this._hlFt = ft;
      this._hlCache = highlight(this.lines, ft);
      return this._hlCache;
    }
    _matchList(r0, r1) {
      const res = new Map();
      const add = (off, len, k) => {
        if (len <= 0) return;
        let p = this._toPos(off);
        let left = len;
        while (left > 0 && p.r <= r1) {
          const s = this.lines[p.r];
          const take = Math.min(left, s.length - p.c + 1);
          if (p.r >= r0) {
            if (!res.has(p.r)) res.set(p.r, []);
            res.get(p.r).push([p.c, p.c + Math.max(1, take - (p.c + take > s.length ? 1 : 0)), k]);
          }
          left -= take;
          p = { r: p.r + 1, c: 0 };
          if (p.r >= this.lines.length) break;
        }
      };
      let pat = null;
      if (this.mode === 'cmdline' && this.cmdline.type !== ':' && this.opts.incsearch) {
        pat = this._splitSearch(this.cmdline.text, this.cmdline.type).pat;
        if (!this.opts.hlsearch) pat = null;
      } else if (this.opts.hlsearch && !this.nohl && this.lastSearch) pat = this.lastSearch.pat;
      if (pat) {
        try {
          const { re } = this._re(pat);
          const text = this._ft();
          re.lastIndex = this._toOff({ r: r0, c: 0 });
          const end = this._toOff({ r: r1, c: this.lines[r1].length });
          for (let m; (m = re.exec(text));) {
            if (m.index > end) break;
            if (m[0] === '') {
              re.lastIndex++;
              continue;
            }
            add(m.index, m[0].length, 'srch');
          }
        } catch (e) {
          if (!(e instanceof VimErr)) throw e;
        }
      }
      if (this.inc) add(this.inc.off, this.inc.len, 'inc');
      if (this.mode === 'confirm' && this.confirm && this.confirm.m) {
        const m = this.confirm.m;
        const off = this._toOff({ r: this.confirm.r, c: m.index });
        add(off, Math.max(1, m[0].length), 'inc');
      }
      return res;
    }
    _matchParen() {
      if (this.mode !== 'normal' && this.mode !== 'insert') return null;
      const s = this.lines[this.cur.r];
      let c = this.cur.c;
      const pairs = '(){}[]';
      if (!pairs.includes(s[c] || ' ') && this.mode === 'insert' && c > 0 && pairs.includes(s[c - 1])) c--;
      const ch = s[c];
      if (!ch || !pairs.includes(ch)) return null;
      const idx = pairs.indexOf(ch);
      const open = idx % 2 === 0;
      const p = this._bracket({ r: this.cur.r, c }, pairs[open ? idx : idx - 1], pairs[open ? idx + 1 : idx], open ? 1 : -1);
      if (!p || Math.abs(p.r - this.cur.r) > this.rows) return null;
      return [{ r: this.cur.r, c }, p];
    }
    modeLabel() {
      if (this.complMsg && (this.mode === 'insert' || this.mode === 'replace')) return this.complMsg.text;
      let t = '';
      if (this.opts.showmode) {
        if (this.mode === 'insert') t = this.opts.paste ? '-- INSERT (paste) --' : '-- INSERT --';
        else if (this.mode === 'replace') t = '-- REPLACE --';
        else if (this.mode === 'visual') t = (this.oneShot ? '-- (insert) ' : '-- ') + (this.vkind === 'V' ? 'VISUAL LINE' : this.vkind === 'b' ? 'VISUAL BLOCK' : 'VISUAL') + ' --';
        else if (this.oneShot && this.mode === 'normal') t = '-- (insert) --';
      }
      if (this.recording) t += (t ? '' : '') + 'recording @' + this.recording;
      return t;
    }
    showcmd() {
      if (!this.opts.showcmd) return '';
      if (this.mode === 'visual') {
        const rg = this._vrange();
        const lines = rg.er - rg.sr + 1 - (rg.ec === 0 && !rg.lw && !rg.block && rg.er > rg.sr ? 1 : 0);
        if (this.vkind === 'V') return String(rg.er - rg.sr + 1);
        if (this.vkind === 'b') return lines + 'x' + (this._vcol(this.cur.r, this.cur.c) - this._vcol(this.vstart.r, Math.min(this.vstart.c, this.lines[this.vstart.r].length)) >= 0 ? Math.abs(this._vcol(this.cur.r, this.cur.c) - this._vcol(this.vstart.r, this.vstart.c)) + 1 : Math.abs(this._vcol(this.cur.r, this.cur.c) - this._vcol(this.vstart.r, this.vstart.c)) + 1);
        if (lines <= 1 && rg.er === rg.sr) return String(Math.max(1, rg.ec - rg.sc));
        return String(Math.max(1, lines));
      }
      if (this.ins && this.ins.ctrlR) return '"';
      const t = this.pend.map(keyShow).join('') + this.mapPending.map(keyShow).join('');
      return t.slice(-10);
    }
    ruler() {
      const L = this.lines;
      const r = this.cur.r;
      const s = L[r];
      let lc;
      if (L.length === 1 && !s) lc = '0,0-1';
      else if (!s.length) lc = r + 1 + ',0-1';
      else {
        const c = Math.min(this.cur.c, s.length);
        const b = utf8(s.slice(0, c)) + 1;
        let v = this._vcol(r, c) + 1;
        if (s[c] === '\t' && this.mode !== 'insert' && this.mode !== 'replace' && !this.opts.list) v = this._vcol(r, c + 1);
        lc = r + 1 + ',' + b + (b !== v ? '-' + v : '');
      }
      const bot = this._botLine();
      const above = this.top;
      const below = L.length - 1 - bot;
      const pos = above === 0 && below <= 0 ? 'All' : above === 0 ? 'Top' : below <= 0 ? 'Bot' : Math.floor((above * 100) / (above + below)) + '%';
      return lc.padEnd(14) + pos;
    }
    _cells(r, hl, sel, ml, mp, curOn) {
      const s = this.lines[r];
      const ts = this.opts.tabstop;
      const list = this.opts.list;
      const cells = [];
      const ins = this.mode === 'insert' || this.mode === 'replace';
      const inSel = (c) => {
        if (!sel || r < sel.sr || r > sel.er) return false;
        if (sel.lw) return true;
        if (sel.block) {
          const v = this._vcol(r, c);
          return v >= sel.va && (sel.eol || v <= sel.vb);
        }
        if (r === sel.sr && c < sel.sc) return false;
        if (r === sel.er && c >= sel.ec) return false;
        return true;
      };
      const marks = ml || [];
      const matchK = (c) => {
        let k = '';
        for (const [a, b, kind] of marks) if (c >= a && c < b) k = kind === 'inc' || !k ? kind : k;
        return k;
      };
      let v = 0;
      for (let c = 0; c <= s.length; c++) {
        const end = c === s.length;
        const ch = s[c];
        let txt;
        let base = '';
        if (end) {
          if (list) {
            txt = '$';
            base = 'nt';
          } else txt = '';
        } else if (ch === '\t') {
          if (list) {
            txt = '^I';
            base = 'sp';
          } else txt = ' '.repeat(ts - (v % ts));
        } else if (ch < ' ' || ch === '\x7f') {
          txt = visChar(ch);
          base = 'sp';
        } else txt = ch;
        let k = base || (hl && hl[c]) || '';
        if (inSel(c) && (!end || (sel && (sel.lw || (r < sel.er && !sel.block))))) {
          if (end && !txt) txt = ' ';
          k += ' vis';
        }
        const mk = matchK(c);
        if (mk) {
          if (end && !txt) txt = ' ';
          k += ' ' + mk;
        }
        if (mp && mp.some((p) => p.r === r && p.c === c) && !(curOn && this.cur.c === c)) k += ' mp';
        const isCur = curOn && c === this.cur.c && (!end || ins || s.length === 0);
        if (isCur && !txt) txt = ' ';
        if (!txt) continue;
        const chars = [...txt];
        chars.forEach((x, i) => {
          const curHere = isCur && (ch === '\t' && !list && !ins ? i === chars.length - 1 : i === 0);
          cells.push({ ch: x, k: k.trim(), cur: curHere, c });
        });
        if (!end) v += chars.length;
      }
      return cells;
    }
    /** Модель экрана: rows — строки [[текст, классы], …], последняя — строка состояния. */
    screen() {
      const rows = this.rows;
      const cols = this.cols;
      const out = [];
      const L = this.lines;
      const nuw = this._nuw();
      const tw = Math.max(1, cols - nuw);
      const hl = this.syntaxOn && this.opts.syntax ? this._hl() : null;
      let sel = null;
      if (this.mode === 'visual') {
        sel = this._vrange();
        if (sel.block) {
          const va = this._vcol(this.vstart.r, this.vstart.c);
          const vb = this._vcol(this.cur.r, this.cur.c);
          sel.va = Math.min(va, vb);
          sel.vb = Math.max(va, vb);
        }
      }
      const bot0 = Math.min(L.length - 1, this.top + rows);
      const ml = this._matchList(this.top, bot0);
      const mp = this._matchParen();
      const curOn = this.mode !== 'cmdline' && this.mode !== 'more' && this.mode !== 'closed';
      let cursor = null;
      const grouped = (cells, prefix) => {
        const row = prefix ? [prefix] : [];
        for (const x of cells) {
          const k = x.k + (x.cur ? ' cur' : '');
          const last = row[row.length - 1];
          if (last && last[1] === k && !x.cur && !last.cur) last[0] += x.ch;
          else {
            const seg = [x.ch, k];
            if (x.cur) seg.cur = true;
            row.push(seg);
          }
        }
        return row;
      };
      const numText = (r, first) => {
        if (!nuw) return null;
        if (!first) return [' '.repeat(nuw), 'nr'];
        const rel = Math.abs(r - this.cur.r);
        let t;
        if (this.opts.relativenumber) {
          if (r === this.cur.r) t = this.opts.number ? String(r + 1).padEnd(nuw - 1) : '0'.padStart(nuw - 1);
          else t = String(rel).padStart(nuw - 1);
        } else t = String(r + 1).padStart(nuw - 1);
        return [t + ' ', r === this.cur.r && (this.opts.cursorline || this.opts.relativenumber) ? 'nrc' : 'nr'];
      };
      const rowMap = [];
      this.rowMap = rowMap;
      this.nuwShown = nuw;
      let r = this.top;
      if (this.intro) {
        const intro = ['VIM - Vi IMproved', '', 'version ' + VERSION, 'by Bram Moolenaar et al.', 'Vim is open source and freely distributable', '', 'Help poor children in Uganda!', 'type  :help iccf<Enter>       for information', '', 'type  :q<Enter>               to exit', 'type  :help<Enter>  or  <F1>  for on-line help', 'type  :help version9<Enter>   for version info'];
        const start = Math.max(1, Math.floor((rows - intro.length) / 2));
        for (let i = 0; i < rows; i++) {
          if (i === 0) {
            out.push(grouped(this._cells(0, null, null, null, null, curOn), numText(0, true)));
            continue;
          }
          const t = intro[i - start];
          if (t !== undefined && cols > 46) out.push([['~', 'nt'], [' '.repeat(Math.max(0, Math.floor((cols - 1 - 46) / 2))) + t, 'intro']]);
          else out.push([['~', 'nt']]);
        }
        this.botLineShown = 0;
      } else {
        while (out.length < rows && r < L.length) {
          const cells = this._cells(r, hl && hl[r], sel, ml.get(r), mp, curOn && r === this.cur.r);
          const nRows = this.opts.wrap ? Math.max(1, Math.ceil(cells.length / tw)) : 1;
          if (this.opts.wrap && out.length + nRows > rows && r !== this.top) {
            while (out.length < rows) out.push([['@', 'nt']]);
            break;
          }
          for (let i = 0; i < nRows && out.length < rows; i++) {
            const seg = this.opts.wrap ? cells.slice(i * tw, (i + 1) * tw) : cells.slice(this.leftcol, this.leftcol + tw);
            const row = grouped(seg, numText(r, i === 0));
            rowMap[out.length] = { r, off: this.opts.wrap ? i * tw : this.leftcol };
            if (this.opts.cursorline && r === this.cur.r && curOn) row.cul = true;
            out.push(row);
          }
          r++;
        }
        this.botLineShown = r - 1;
        while (out.length < rows) out.push([['~', 'nt']]);
      }
      // строка состояния
      let status;
      if (this.mode === 'cmdline') {
        const cl = this.cmdline;
        const shown = (t) => [...t].map((ch) => visChar(ch)).join('');
        const before = cl.type + shown(cl.text.slice(0, cl.pos));
        const after = shown(cl.text.slice(cl.pos));
        status = [[before, ''], [after[0] || ' ', 'cur bar'], [after.slice(1), '']];
        if (this.wild && this.wild.items.length > 1) {
          const w = this.wild;
          const row = [];
          let len = 0;
          w.items.forEach((it, i) => {
            if (len + it.length + 2 > cols) return;
            row.push([it, i === w.i ? 'wsel' : 'wild'], ['  ', 'wild']);
            len += it.length + 2;
          });
          out[rows - 1] = row;
        }
      } else {
        let left = '';
        let lk = '';
        const label = this.modeLabel();
        if (this.msg && !(label && (this.mode === 'insert' || this.mode === 'replace' || this.mode === 'visual'))) {
          left = this.msg.text;
          lk = this.msg.kind === 'err' ? 'err' : this.msg.kind === 'warn' ? 'warn' : this.msg.kind === 'q' ? 'q' : '';
        } else if (label) {
          left = label;
          lk = this.complMsg && (this.mode === 'insert' || this.mode === 'replace') && this.complMsg.kind === 'err' ? 'err' : 'mode';
        }
        const ruler = this.opts.ruler ? this.ruler() : '';
        const sc = this.showcmd();
        const room = Math.max(0, cols - 18 - 11 - 1);
        if (left.length > room) status = [[left.slice(0, cols - 1), lk]];
        else status = [[left, lk], [' '.repeat(room - left.length + 1), ''], [(sc || '').padEnd(11), ''], [ruler.padEnd(18).slice(0, 18), '']];
      }
      out.push(status);
      // экран вывода (:ls, :reg, :!cmd…)
      if (this.mode === 'more' && this.more) {
        const m = this.more;
        const paging = m.lines.length - m.at > rows;
        const vis = paging ? m.lines.slice(m.at, m.at + rows) : m.lines.slice(m.at);
        const prompt = paging ? [['-- More --', 'q']] : [['Press ENTER or type command to continue', 'q']];
        const keep = out.slice(0, rows + 1).slice(vis.length + 1);
        const rowsOut = keep.concat(vis.map((x) => [[x.s.slice(0, cols * 4) || ' ', x.k]]), [prompt]);
        return { rows: rowsOut.slice(-(rows + 1)), cursorRow: rows, mode: this.mode, cols, title: this.title() };
      }
      if (this.mode === 'confirm') out[rows] = [[this.msg ? this.msg.text : '', 'q'], [' ', 'cur']];
      for (let i = 0; i < out.length; i++) if (out[i].some((s) => s.cur)) cursor = i;
      return { rows: out, cursorRow: cursor, mode: this.mode, shape: this.mode === 'insert' || (this.mode === 'cmdline') ? 'bar' : this.mode === 'replace' || (this.pend.length && this.mode === 'normal' && this.pend.some((k) => 'dcy<>=!'.includes(k))) ? 'und' : 'block', cols, title: this.title() };
    }
    /** Позиция в тексте под ячейкой экрана (строка экрана, столбец) — для щелчка мышью; null — не текст. */
    posAt(row, col) {
      const m = this.rowMap && this.rowMap[row];
      if (!m) return null;
      const s = this.lines[m.r] || '';
      const want = Math.max(0, col - (this.nuwShown || 0));
      const v0 = this._vcol(m.r, m.off);
      let c = m.off;
      while (c < s.length && this._vcol(m.r, c + 1) - v0 <= want) c++;
      return { r: m.r, c };
    }
    title() {
      return (this.path || '[No Name]') + (this.modified ? ' [+]' : '');
    }
    /** Краткая сводка для ИИ-наставника. */
    summary() {
      return { path: this.path, mode: this.mode === 'visual' ? 'visual-' + this.vkind : this.mode, line: this.cur.r + 1, col: this.cur.c + 1, modified: this.modified, lines: this.lines.length, ft: this.opts.filetype };
    }
  }
  function regText(v) {
    return v.text.join('\n') + (v.type === 'l' ? '\n' : '');
  }
  function keysText(keys) {
    let s = '';
    for (const k of keys) {
      if (k.length === 1) s += k;
      else if (k === '<CR>' || k === '<NL>') s += '\n';
      else if (k === '<Tab>') s += '\t';
      else if (k === '<BS>') s = s.slice(0, -1);
    }
    return s;
  }

  Vim.parseKeys = parseKeys;
  Vim.keysToText = keysToText;
  Vim.textToKeys = textToKeys;
  Vim.convertPattern = convertPattern;
  Vim.highlight = highlight;
  Vim.detectFt = detectFt;
  Vim.OPTIONS = OPTS.map((o) => o[0]);
  Vim.VERSION = VERSION;
  K.Vim = Vim;
})(typeof window !== 'undefined' ? window : globalThis);
