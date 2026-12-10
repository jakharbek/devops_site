/* Эмулятор vim (lab/engine/vim.js): поведение сверено с Vim 9.1 — те же правки, сообщения и коды ошибок. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT } = require('../helpers.cjs');

delete globalThis.DV;
for (const f of ['i18n', 'util', 'vim']) require(path.join(ROOT, 'lab/engine', f + '.js'));
const K = globalThis.DV.k8s;

/** Содержимое регистра как getreg(): построчный — с переводом строки в конце. */
function reg(v, n = '"') {
  const r = v.regs[n];
  return r ? r.text.join('\n') + (r.type === 'l' ? '\n' : '') : '';
}

/** Редактор над памятью: files — «диск», shell — простые фильтры sort/tr/echo. */
function vim(text, o = {}) {
  const files = Object.assign({}, o.files || {});
  const io = {
    read: (p) => files[p],
    write: (p, t) => { if (o.ro) return 'E212: Can\'t open file for writing'; files[p] = t; return null; },
    exists: (p) => p in files,
    isDir: (p) => p === '/root/dir',
    list: (pre) => Object.keys(files).filter((f) => f.startsWith(pre)),
    shell: (cmd, stdin) => {
      if (cmd === 'sort') return { out: stdin.split('\n').filter(Boolean).sort().join('\n') + '\n', code: 0 };
      if (cmd === 'tr a-z A-Z') return { out: stdin.toUpperCase(), code: 0 };
      if (/^echo /.test(cmd)) return { out: cmd.slice(5) + '\n', code: 0 };
      return { out: 'sh: 1: ' + cmd.split(' ')[0] + ': not found\n', code: 127 };
    },
    cwd: '/root', home: '/root', clipboard() {},
  };
  if (text != null && o.path !== null) files['/root/' + (o.path || 'f.txt')] = text;
  const v = new K.Vim(Object.assign({ path: o.path === null ? '' : (o.path || 'f.txt'), text: text == null ? '' : text,
    isNew: text == null, io, rows: o.rows || 20, cols: o.cols || 60, now: () => 1e12 }, o.opts || {}));
  const t = () => v.lines.join('\n');
  const msg = () => (v.msg ? v.msg.text : '');
  return { v, files, t, msg, k: (s) => { v.feed(s); return v; } };
}

test('dd, u, p, P и счётчики', () => {
  const e = vim('one\ntwo\nthree\nfour\n');
  e.k('dd');
  assert.equal(e.t(), 'two\nthree\nfour');
  e.k('p');
  assert.equal(e.t(), 'two\none\nthree\nfour');
  e.k('u');
  assert.equal(e.t(), 'two\nthree\nfour');
  e.k('u');
  assert.equal(e.t(), 'one\ntwo\nthree\nfour');
  assert.match(e.msg(), /1 more line; before #1/);
  e.k('u');
  assert.equal(e.msg(), 'Already at oldest change');
  e.k('<C-r>');
  assert.equal(e.t(), 'two\nthree\nfour');
  e.k('gg2ddP');
  assert.equal(e.t(), 'two\nthree\nfour');
  const f = vim('a\nb\nc\nd\ne\n');
  f.k('3dd');
  assert.equal(f.t(), 'd\ne');
  assert.equal(f.msg(), '3 fewer lines');
  f.k('5dd');
  assert.equal(f.t(), '');
  assert.equal(f.msg(), '--No lines in buffer--');
});

test('слова: dw, cw, de, d$, D, x, X, ~', () => {
  const e = vim('foo bar baz\n');
  e.k('dw');
  assert.equal(e.t(), 'bar baz');
  e.k('cwqux<Esc>');
  assert.equal(e.t(), 'qux baz');
  e.k('w');
  assert.equal(e.v.cur.c, 4);
  e.k('dw');
  assert.equal(e.t(), 'qux ', 'dw в конце строки не цепляет перевод строки');
  const f = vim('hello world\n');
  f.k('wD');
  assert.equal(f.t(), 'hello ');
  f.k('0xX');
  assert.equal(f.t(), 'ello ');
  f.k('0~~');
  assert.equal(f.t(), 'ELlo ');
  const g = vim('a.b c-d\n');
  g.k('dW');
  assert.equal(g.t(), 'c-d');
  const h = vim('one two\nthree\n');
  h.k('wdw');
  assert.equal(h.t(), 'one \nthree');
});

test('текстовые объекты: ciw, di", da(, ci{, dit, yap', () => {
  const e = vim('name: "nginx:1.27"\n');
  e.k('fnci"web<Esc>');
  assert.equal(e.t(), 'name: "web"');
  const f = vim('call(a, (b), c)\n');
  f.k('fbda(');
  assert.equal(f.t(), 'call(a, , c)');
  f.k('0f,di(');
  assert.equal(f.t(), 'call()');
  const g = vim('x {\n  a\n  b\n}\n');
  g.k('jci{z<Esc>');
  assert.equal(g.t(), 'x {\nz\n}');
  const h = vim('<p><b>hi</b></p>\n');
  h.k('fhdit');
  assert.equal(h.t(), '<p><b></b></p>');
  h.k('0dat');
  assert.equal(h.t(), '');
  const p = vim('a\nb\n\nc\n');
  p.k('yapGp');
  assert.equal(p.t(), 'a\nb\n\nc\na\nb\n');
  const w = vim('foo  bar\n');
  w.k('daw');
  assert.equal(w.t(), 'bar');
});

test('движения: f t ; , % { } gg G H L w e b 0 ^ $', () => {
  const e = vim('  if (a[1] == b) { x }\n\npara\n');
  e.k('^');
  assert.equal(e.v.cur.c, 2);
  e.k('f(');
  assert.equal(e.v.cur.c, 5);
  e.k('%');
  assert.equal(e.v.cur.c, 15);
  e.k('%');
  assert.equal(e.v.cur.c, 5);
  e.k('0t=');
  assert.equal(e.v.cur.c, 10);
  e.k(';');
  assert.equal(e.v.cur.c, 11, 't; не стоит на месте у того же символа');
  e.k('$');
  assert.equal(e.v.cur.c, 21);
  e.k('}');
  assert.equal(e.v.cur.r, 1);
  e.k('G');
  assert.equal(e.v.cur.r, 2);
  e.k('gg');
  assert.equal(e.v.cur.r, 0);
  e.k('3G');
  assert.equal(e.v.cur.r, 2);
  const w = vim('one two.three\n');
  w.k('e');
  assert.equal(w.v.cur.c, 2);
  w.k('ww');
  assert.equal(w.v.cur.c, 7);
  w.k('b');
  assert.equal(w.v.cur.c, 4);
  w.k('W');
  assert.equal(w.v.cur.c, 12);
});

test('d} и d{ — построчно и посимвольно, как в vim', () => {
  const e = vim('a\nb\n\nc\n');
  e.k('d}');
  assert.equal(e.t(), '\nc');
  const f = vim('a\nb\n\nc\n');
  f.k('jd{');
  assert.equal(f.t(), 'b\n\nc', 'исключающее движение с первого столбца становится построчным');
});

test('режим вставки: i a A I o O, автоотступ, Backspace, Ctrl+W, Ctrl+U', () => {
  const e = vim('b\n');
  e.k('iA<Esc>');
  assert.equal(e.t(), 'Ab');
  assert.equal(e.v.cur.c, 0);
  e.k('aX<Esc>');
  assert.equal(e.t(), 'AXb');
  e.k('A!<Esc>Ii<Esc>');
  assert.equal(e.t(), 'iAXb!');
  e.k('onext<Esc>Oprev<Esc>');
  assert.equal(e.t(), 'iAXb!\nprev\nnext');
  const f = vim('');
  f.k('ihello world<C-w>there<BS><BS>e<Esc>');
  assert.equal(f.t(), 'hello thee');
  f.k('A more<C-u>x<Esc>');
  assert.equal(f.t(), 'hello theex');
  const g = vim('    a\n');
  g.k('ob<Esc>');
  assert.equal(g.t(), '    a\nb', 'в .txt без :set ai отступа нет, как в vim');
  g.k('u:set ai<CR>ob<Esc>');
  assert.equal(g.t(), '    a\n    b', 'autoindent');
  g.k('o<Esc>');
  assert.equal(g.t(), '    a\n    b\n', 'пустая строка без хвостового отступа');
  const c = vim('x\n');
  c.k('3ia<Esc>');
  assert.equal(c.t(), 'aaax');
});

test('YAML: отступ после «:» и «- », Tab — два пробела', () => {
  const e = vim(null, { path: 'pod.yaml' });
  e.k('iapiVersion: v1<CR>kind: Pod<CR>metadata:<CR>name: web<CR><BS>spec:<CR>containers:<CR>- name: app<CR>image: nginx:1.27<Esc>');
  assert.equal(e.t(), 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: web\nspec:\n  containers:\n    - name: app\n      image: nginx:1.27');
  const f = vim(null, { path: 'a.yml' });
  f.k('ia:<CR><Tab>b<Esc>');
  assert.equal(f.t(), 'a:\n    b');
  assert.equal(f.v.opts.expandtab, true);
});

test('визуальный режим: v, V, Ctrl+V, gv, o, >, <, u, U, J, p', () => {
  const e = vim('alpha beta\ngamma\n');
  e.k('vey');
  assert.equal(reg(e.v), 'alpha');
  e.k('wviwU');
  assert.equal(e.t(), 'alpha BETA\ngamma');
  e.k('Vj>');
  assert.equal(e.t(), '\talpha BETA\n\tgamma', 'sw=8 без expandtab — табуляция');
  e.k('gv<');
  assert.equal(e.t(), 'alpha BETA\ngamma');
  e.k('ggVJ');
  assert.equal(e.t(), 'alpha BETA gamma');
  const b = vim('ab\ncd\nef\n');
  b.k('<C-v>jjI# <Esc>');
  assert.equal(b.t(), '# ab\n# cd\n# ef');
  b.k('gg$<C-v>GA;<Esc>');
  assert.equal(b.t(), '# ab;\n# cd;\n# ef;');
  b.k('gg0l<C-v>jd');
  assert.equal(b.t(), '#ab;\n#cd;\n# ef;');
  const p = vim('one two\n');
  p.k('yiwwviwp');
  assert.equal(p.t(), 'one one');
  assert.equal(reg(p.v), 'two');
});

test('поиск: /, ?, n, N, *, перенос и E486', () => {
  const e = vim('port: 80\nname: web\nport: 8080\n');
  e.k('/port<CR>');
  assert.equal(e.v.cur.r, 2);
  e.k('n');
  assert.equal(e.v.cur.r, 0);
  assert.equal(e.msg(), 'search hit BOTTOM, continuing at TOP');
  e.k('N');
  assert.equal(e.v.cur.r, 2);
  e.k('/nope<CR>');
  assert.equal(e.msg(), 'E486: Pattern not found: nope');
  e.k('gg*');
  assert.equal(e.v.cur.r, 2);
  e.k('?name<CR>');
  assert.equal(e.v.cur.r, 1);
  e.k('gg/\\d\\+$<CR>');
  assert.equal(e.v.cur.r, 0);
  assert.equal(e.v.cur.c, 6);
  e.k('d/web<CR>');
  assert.equal(e.t(), 'port: web\nport: 8080');
});

test(':s и :g — флаги, диапазоны, & и группы', () => {
  const e = vim('image: nginx:1.25\nimage: nginx:1.25\nother: nginx\n');
  e.k(':%s/1\\.25/1.27/<CR>');
  assert.equal(e.t(), 'image: nginx:1.27\nimage: nginx:1.27\nother: nginx');
  assert.equal(e.msg(), '', 'не больше report=2 строк — vim молчит');
  e.k(':%s/nginx/httpd/g<CR>');
  assert.equal(e.msg(), '3 substitutions on 3 lines');
  e.k('u');
  e.k(':2,3s/\\(\\w\\+\\): \\(.*\\)/\\2 = \\1/<CR>');
  assert.equal(e.t(), 'image: nginx:1.27\nnginx:1.27 = image\nnginx = other');
  e.k(':%s/zzz//<CR>');
  assert.equal(e.msg(), 'E486: Pattern not found: zzz');
  const g = vim('keep 1\ndrop\nkeep 2\ndrop\n');
  g.k(':g/drop/d<CR>');
  assert.equal(g.t(), 'keep 1\nkeep 2');
  g.k('u:v/keep/d<CR>');
  assert.equal(g.t(), 'keep 1\nkeep 2');
  g.k('u:g!/drop/s/keep/K/<CR>');
  assert.equal(g.t(), 'K 1\ndrop\nK 2\ndrop');
  const n = vim('a,b\n');
  n.k(':s/,/\\r/<CR>');
  assert.equal(n.t(), 'a\nb');
  const c = vim('x x x\n');
  c.k(':s/x/y/gn<CR>');
  assert.equal(c.msg(), '3 matches on 1 line');
  assert.equal(c.t(), 'x x x');
});

test(':s///c — подтверждение y/n/a/q', () => {
  const e = vim('a a a\n');
  e.k(':s/a/b/gc<CR>');
  assert.equal(e.v.mode, 'confirm');
  e.k('yn');
  e.k('y');
  assert.equal(e.t(), 'b a b');
  assert.equal(e.v.mode, 'normal');
  const f = vim('a a a\n');
  f.k(':s/a/b/gc<CR>a');
  assert.equal(f.t(), 'b b b');
  const q = vim('a a\n');
  q.k(':s/a/b/gc<CR>q');
  assert.equal(q.t(), 'a a');
});

test(':w, :q, :wq, :x, ZZ, ZQ, E37 и сообщения записи', () => {
  const e = vim('a\n');
  e.k('ddix<Esc>:q<CR>');
  assert.equal(e.msg(), 'E37: No write since last change (add ! to override)');
  assert.equal(e.v.closed, null);
  e.k(':w<CR>');
  assert.equal(e.files['/root/f.txt'], 'x\n');
  assert.equal(e.msg(), '"f.txt" 1L, 2B written');
  e.k(':q<CR>');
  assert.deepEqual(e.v.closed, { code: 0 });
  const n = vim(null, { path: 'new.yaml' });
  n.k('ia: 1<Esc>:wq<CR>');
  assert.equal(n.files['/root/new.yaml'], 'a: 1\n');
  assert.equal(n.v.lastWrite.text, 'a: 1\n');
  assert.deepEqual(n.v.closed, { code: 0 });
  const q = vim('a\n');
  q.k('xZQ');
  assert.deepEqual(q.v.closed, { code: 0 });
  assert.equal(q.files['/root/f.txt'], 'a\n');
  const z = vim('a\n');
  z.k('xZZ');
  assert.equal(z.files['/root/f.txt'], '\n');
  const nn = vim(null, { path: null });
  nn.k('ihi<Esc>:w<CR>');
  assert.equal(nn.msg(), 'E32: No file name');
  nn.k(':w out.txt<CR>');
  assert.equal(nn.files['/root/out.txt'], 'hi\n');
  assert.equal(nn.msg(), '"out.txt" [New] 1L, 3B written');
  nn.k(':cq<CR>');
  assert.deepEqual(nn.v.closed, { code: 1 });
  const r = vim('a\n', { ro: true });
  r.k('x:w<CR>');
  assert.match(r.msg(), /E212/);
  const s = vim('a\nb\nc\n');
  s.k(':2,3w part.txt<CR>');
  assert.equal(s.files['/root/part.txt'], 'b\nc\n');
});

test('точка, макросы, регистры', () => {
  const e = vim('a\nb\nc\nd\n');
  e.k('A;<Esc>j.j.');
  assert.equal(e.t(), 'a;\nb;\nc;\nd');
  const m = vim('1\n2\n3\n4\n');
  m.k('qaI- <Esc>jq2@a');
  assert.equal(m.t(), '- 1\n- 2\n- 3\n4');
  m.k('@@');
  assert.equal(m.t(), '- 1\n- 2\n- 3\n- 4');
  const r = vim('one\ntwo\n');
  r.k('"ayyj"Ayy"ap');
  assert.equal(r.t(), 'one\ntwo\none\ntwo');
  r.k('gg"_dd');
  assert.equal(reg(r.v), 'one\ntwo\n');
  const d = vim('x\ny\nz\n');
  d.k('dddd"1p');
  assert.equal(d.t(), 'z\ny');
  d.k('u"1p.');
  assert.equal(d.t(), 'z\ny\nx', '"1p. берёт следующий нумерованный регистр');
  const c = vim('w1 w2 w3\n');
  c.k('cwX<Esc>w.w.');
  assert.equal(c.t(), 'X X X');
});

test('Ctrl+A, Ctrl+X, r, R, J, gJ, >>, <<, ==', () => {
  const e = vim('replicas: 3\n');
  e.k('5<C-a>');
  assert.equal(e.t(), 'replicas: 8');
  e.k('10<C-x>');
  assert.equal(e.t(), 'replicas: -2');
  e.k('0rR');
  assert.equal(e.t(), 'Replicas: -2');
  e.k('0Rxy<BS>z<Esc>');
  assert.equal(e.t(), 'xzplicas: -2');
  const j = vim('a\n  b\nc\n');
  j.k('J');
  assert.equal(j.t(), 'a b\nc');
  j.k('gJ');
  assert.equal(j.t(), 'a bc');
  const i = vim('a\n');
  i.k('>>');
  assert.equal(i.t(), '\ta');
  i.k(':set sw=2 et<CR>>>');
  assert.equal(i.t(), '          a', 'с expandtab отступ пересобирается пробелами');
  i.k(':set noet<CR>:retab!<CR>');
  assert.equal(i.t(), '\t  a');
});

test('Ex: :d :m :t :co :j :> :sort :norm :pu :r и диапазоны', () => {
  const e = vim('c\na\nb\n');
  e.k(':sort<CR>');
  assert.equal(e.t(), 'a\nb\nc');
  e.k(':1m$<CR>');
  assert.equal(e.t(), 'b\nc\na');
  e.k(':1t0<CR>');
  assert.equal(e.t(), 'b\nb\nc\na');
  e.k(':2,3d<CR>');
  assert.equal(e.t(), 'b\na');
  e.k(':%norm A!<CR>');
  assert.equal(e.t(), 'b!\na!');
  e.k(':%j<CR>');
  assert.equal(e.t(), 'b! a!');
  e.k(':r !echo hi<CR>');
  assert.equal(e.t(), 'b! a!\nhi');
  e.k(':%!sort<CR>');
  assert.equal(e.t(), 'b! a!\nhi');
  e.k(':2!tr a-z A-Z<CR>');
  assert.equal(e.t(), 'b! a!\nHI');
  e.k(':.,$sort!<CR>');
  e.k(':$pu =\'z\'<CR>');
  const r = vim('x\n', { files: { '/root/other.txt': 'from file\n' } });
  r.k(':r other.txt<CR>');
  assert.equal(r.t(), 'x\nfrom file');
  r.k(':0r other.txt<CR>');
  assert.equal(r.t(), 'from file\nx\nfrom file');
  const s = vim('a\nb\nc\nd\n');
  s.k('jma2jmb:\'a,\'bd<CR>');
  assert.equal(s.t(), 'a');
  const n = vim('1\n2\n3\n');
  n.k(':foo<CR>');
  assert.equal(n.msg(), 'E492: Not an editor command: foo');
  n.k(':5d<CR>');
  assert.equal(n.msg(), 'E16: Invalid range');
});

test('отображения, :set, ~/.vimrc и leader', () => {
  const e = vim('a\n', { files: { '/root/.vimrc': 'set number\ninoremap jk <Esc>\nlet mapleader = ","\nnnoremap <leader>w :w<CR>\n' } });
  assert.equal(e.v.opts.number, true);
  e.k('ixjk');
  assert.equal(e.v.mode, 'normal');
  assert.equal(e.t(), 'xa');
  e.k(',w');
  assert.equal(e.files['/root/f.txt'], 'xa\n');
  e.k(':set nonu<CR>');
  assert.equal(e.v.opts.number, false);
  e.k(':set ts?<CR>');
  assert.equal(e.msg(), '  tabstop=8');
  e.k(':set foo<CR>');
  assert.equal(e.msg(), 'E518: Unknown option: foo');
  e.k(':nnoremap Q dd<CR>Q');
  assert.equal(e.t(), '');
  e.k(':unmap Q<CR>');
  const w = vim('a\n');
  w.k('ij');
  assert.equal(w.v.mode, 'insert');
});

test('экран: строки, ~, статус, номера, подсветка YAML и поиск', () => {
  const e = vim('kind: Pod\n# note\n', { path: 'p.yaml', rows: 6, cols: 40 });
  const s = e.v.screen();
  assert.equal(s.rows.length, 7);
  const text = (row) => row.map((x) => x[0]).join('');
  assert.equal(text(s.rows[0]), 'kind: Pod');
  assert.equal(text(s.rows[2]), '~');
  assert.match(text(s.rows[6]), /"p\.yaml" 2L, 17B/);
  assert.ok(s.rows[0].some((x) => x[1] === 'hk'), 'ключ YAML подсвечен');
  assert.ok(s.rows[1].some((x) => x[1] === 'hc'), 'комментарий подсвечен');
  e.k(':set nu<CR>');
  assert.match(text(e.v.screen().rows[0]), /^ {2}1 kind/);
  e.k('/Pod<CR>');
  assert.ok(!e.v.screen().rows[0].some((x) => /srch/.test(x[1])), 'hlsearch по умолчанию выключен');
  e.k(':set hls<CR>');
  assert.ok(e.v.screen().rows[0].some((x) => /srch/.test(x[1])));
  e.k('i');
  assert.match(text(e.v.screen().rows[6]), /-- INSERT --/);
  e.k('<Esc>v');
  assert.match(text(e.v.screen().rows[6]), /-- VISUAL --/);
  const n = vim(null, { path: null, rows: 24, cols: 80 });
  assert.ok(n.v.screen().rows.some((r) => /VIM - Vi IMproved/.test(text(r))), 'заставка у [No Name]');
});

test('длинные строки переносятся, прокрутка держит курсор на экране', () => {
  const lines = Array.from({ length: 100 }, (_, i) => 'line ' + (i + 1)).join('\n') + '\n';
  const e = vim(lines, { rows: 10, cols: 30 });
  e.k('50G');
  const s = e.v.screen();
  const text = (row) => row.map((x) => x[0]).join('');
  assert.ok(s.rows.slice(0, 10).some((r) => text(r) === 'line 50'));
  assert.ok(s.cursorRow >= 0 && s.cursorRow < 10);
  e.k('<C-f>');
  assert.ok(e.v.cur.r > 50);
  const w = vim('x'.repeat(70) + '\n', { rows: 5, cols: 30 });
  const ws = w.v.screen();
  assert.equal(text(ws.rows[0]).length, 30);
  assert.equal(text(ws.rows[2]), 'x'.repeat(10));
});

test('командная строка: история, Tab, Ctrl+R и Esc', () => {
  const e = vim('abc\n');
  e.k(':set nu<CR>:set nonu<CR>:<Up><Up><CR>');
  assert.equal(e.v.opts.number, true);
  e.k(':nohl<Esc>');
  assert.equal(e.v.mode, 'normal');
  e.k('yiw:s/<C-r>"/X/<CR>');
  assert.equal(e.t(), 'X');
  const t = vim('a\n');
  t.k(':sor<Tab>');
  assert.equal(t.v.cmdline.text, 'sort');
  t.k('<Esc>');
});

test('Ctrl+O в режиме вставки, Ctrl+N дополнение, Ctrl+R регистр', () => {
  const e = vim('deployment\n');
  e.k('odep<C-n><Esc>');
  assert.equal(e.t(), 'deployment\ndeployment');
  const r = vim('word\n');
  r.k('yiwA <C-r>"<Esc>');
  assert.equal(r.t(), 'word word');
  const o = vim('abc\n');
  o.k('A<C-o>0X<Esc>');
  assert.equal(o.t(), 'Xabc');
});

test('вставка текста (paste) и нотация клавиш', () => {
  const e = vim('');
  e.k('i');
  e.v.paste('a:\n  b: 1\n');
  e.k('<Esc>');
  assert.equal(e.t(), 'a:\n  b: 1\n', 'вставка без автоотступа');
  assert.deepEqual(K.Vim.parseKeys('a<CR><C-w><lt>'), ['a', '<CR>', '<C-w>', '<']);
});

test('метки, прыжки, :marks и `` ', () => {
  const e = vim('a\nb\nc\nd\n');
  e.k('jjmaGy\'a');
  assert.equal(reg(e.v), 'c\nd\n');
  assert.equal(e.v.cur.r, 2, 'y\'a ставит курсор в начало');
  e.k('gg``');
  assert.equal(e.v.cur.r, 2);
  e.k('\'a');
  assert.equal(e.v.cur.r, 2);
  e.k('<C-o>');
  assert.equal(e.v.cur.r, 0);
});

test('режим «more» и :reg, :ls, :version', () => {
  const e = vim('a\n', { rows: 6 });
  e.k('yy:reg<CR>');
  assert.ok(e.v.mode === 'more' || e.v.mode === 'hit');
  e.k('<CR>');
  e.k(':version<CR>');
  e.k('<CR>');
  assert.equal(e.v.mode, 'normal');
  e.k(':split<CR>');
  const said = e.v.more ? e.v.more.lines.map((x) => x.s).join(' ') : e.msg();
  assert.match(said, /эмулятор/);
});
