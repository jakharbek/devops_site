/* BusyBox vi (lab/engine/busyvi.js): поведение сверено с editors/vi.c BusyBox 1.36.1 — команды, сообщения, экран. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { ROOT } = require('../helpers.cjs');

delete globalThis.DV;
for (const f of ['i18n', 'busyvi']) require(path.join(ROOT, 'lab/engine', f + '.js'));
const K = globalThis.DV.k8s;

/** Файлы в памяти (/root — рабочий каталог) и BusyBox vi на них. */
function vi(text, o = {}) {
  const files = Object.assign({}, o.files || {});
  const abs = (p) => (p[0] === '/' ? p : '/root/' + p);
  const name = o.name === undefined ? 'f.txt' : o.name;
  if (text !== null && name) files[abs(name)] = text;
  const io = {
    cwd: '/root',
    home: '/root',
    env: o.env || {},
    read: (p) => (files[abs(p)] === undefined ? null : files[abs(p)]),
    isDir: (p) => ['/root', '/tmp', '/etc'].includes(abs(p).replace(/\/$/, '')),
    exists: (p) => files[abs(p)] !== undefined,
    canWrite: (p) => (o.ro && abs(p).startsWith('/etc/') ? 'Read-only file system' : null),
    write: (p, t) => {
      if (o.ro && abs(p).startsWith('/etc/')) return 'Read-only file system';
      if (abs(p).startsWith('/nope/')) return 'No such file or directory';
      files[abs(p)] = t;
      return null;
    },
    shell: (cmd) => (cmd === 'false' ? { out: '', code: 1 } : { out: 'out: ' + cmd + '\n', code: 0 }),
  };
  const v = new K.BusyVi({ files: name ? [name] : [], io, rows: o.rows || 10, cols: o.cols || 60, readonly: o.readonly, cmds: o.cmds, version: o.version });
  return { v, files, f: () => files[abs(name)] };
}
const buf = (v) => v.t;

test('экран: текст, ~ после конца, строка статуса «- файл n/m p%», курсор', () => {
  const { v } = vi('first\n\tsecond\n', { rows: 5, cols: 40 });
  const s = v.text().split('\n');
  assert.equal(s[0], 'first');
  assert.equal(s[1], '        second', 'Tab — до столбца 8');
  assert.deepEqual(s.slice(2, 5), ['~', '~', '~']);
  assert.equal(v.status, '- f.txt 1/2 50%');
  assert.deepEqual([v.vt.r, v.vt.c], [0, 0]);
  v.feed('j');
  assert.deepEqual([v.vt.r, v.vt.c], [1, 7], 'на Tab в начале строки курсор — в последнем его столбце');
  assert.equal(v.status, '- f.txt 2/2 100%');
  v.feed('i');
  assert.equal(v.status, 'I f.txt 2/2 100%');
  assert.deepEqual([v.vt.r, v.vt.c], [1, 7], 'и во вставке тоже (так считает sync_cursor)');
  v.feed('x<Esc>');
  assert.equal(v.status, '- f.txt [Modified] 2/2 100%');
  // новый файл — без сообщения, одна пустая строка; без имени — No file
  assert.equal(vi(null, { name: 'new.txt' }).v.status, '- new.txt 1/1 100%');
  assert.equal(vi(null, { name: '' }).v.status, '- No file 1/1 100%');
  // байты не ASCII — точками (FEATURE_VI_8BIT выключена), в файле — как были
  const u = vi('привет\n');
  assert.equal(u.v.text().split('\n')[0], '.'.repeat(12));
  u.v.feed('A!<Esc>:wq<CR>');
  assert.equal(u.f(), 'привет!\n');
});

test('вставка, Esc, :w и :wq — сообщения как у BusyBox', () => {
  const { v, f } = vi('abc\n');
  v.feed('Ahello<CR>world<Esc>');
  assert.equal(buf(v), 'abchello\nworld\n');
  v.feed(':w<CR>');
  assert.equal(v.status, "'f.txt' 2L, 15C");
  assert.equal(f(), 'abchello\nworld\n');
  assert.equal(v.writes, 1);
  v.feed('x:q<CR>');
  assert.match(v.text(), /No write since last change \(:q! overrides\)/);
  assert.equal(v.closed, null);
  v.feed(':wq<CR>');
  assert.deepEqual(v.closed, { code: 0 });
  assert.equal(f(), 'abchello\nworl\n');
});

test(':x и ZZ не пишут неизменённый файл; ZQ и :q! выходят без записи', () => {
  let r = vi('a\n');
  r.v.feed(':x<CR>');
  assert.deepEqual(r.v.closed, { code: 0 });
  assert.equal(r.v.writes, 0);
  r = vi('a\n');
  r.v.feed('ZZ');
  assert.equal(r.v.writes, 0);
  assert.ok(r.v.closed);
  r = vi('a\n');
  r.v.feed('xZZ');
  assert.equal(r.f(), '\n');
  r = vi('a\n');
  r.v.feed('xZQ');
  assert.ok(r.v.closed);
  assert.equal(r.f(), 'a\n');
  r = vi('a\n');
  r.v.feed('x:q!<CR>');
  assert.ok(r.v.closed);
  assert.equal(r.f(), 'a\n');
});

test('удаление, копирование и вставка: dd, 2dd, dw, D, x, X, yy, p, P, регистры', () => {
  let { v } = vi('a\nb\nc\nd\n');
  v.feed('2dd');
  assert.equal(buf(v), 'c\nd\n');
  assert.equal(v.status, 'Delete 2 lines (4 chars) from [D]');
  v.feed('p');
  assert.equal(buf(v), 'c\na\nb\nd\n');
  assert.equal(v.status, 'Put 2 lines (4 chars) from [D]');
  ({ v } = vi('one two three\n'));
  v.feed('dw');
  assert.equal(buf(v), 'two three\n');
  v.feed('wD');
  assert.equal(buf(v), 'two \n');
  ({ v } = vi('abcd\n'));
  v.feed('lxX');
  assert.equal(buf(v), 'cd\n');
  ({ v } = vi('one\ntwo\n'));
  v.feed('"ayyj"ap');
  assert.equal(buf(v), 'one\ntwo\none\n');
  assert.equal(v.status, 'Put 1 lines (4 chars) from [a]');
  v.feed('"zp');
  assert.equal(v.status, 'Nothing in register z');
  ({ v } = vi('ab\n'));
  v.feed('ylP');
  assert.equal(buf(v), 'aab\n');
});

test('cw, cc, C, s, r, R, ~, J — как в vi.c', () => {
  let { v } = vi('one two\n');
  v.feed('cwX<Esc>');
  assert.equal(buf(v), 'X two\n', 'cw не трогает пробел после слова');
  ({ v } = vi('a\nb\n'));
  v.feed('ccnew<Esc>');
  assert.equal(buf(v), 'new\nb\n');
  ({ v } = vi('hello world\n'));
  v.feed('wCthere<Esc>');
  assert.equal(buf(v), 'hello there\n');
  ({ v } = vi('abc\n'));
  v.feed('sX<Esc>');
  assert.equal(buf(v), 'Xbc\n');
  ({ v } = vi('abc\n'));
  v.feed('3rx');
  assert.equal(buf(v), 'xxx\n');
  v.feed('4ry');
  assert.equal(buf(v), 'xxx\n', 'символов не хватает — ошибка, без изменений');
  assert.ok(v.bells > 0);
  ({ v } = vi('hello\n'));
  v.feed('Rab<BS><BS><BS>c<Esc>');
  assert.equal(buf(v), 'cello\n', 'Backspace в замене возвращает прежние буквы');
  ({ v } = vi('aBc\n'));
  v.feed('3~');
  assert.equal(buf(v), 'AbC\n');
  ({ v } = vi('a\n   b\nc\n'));
  v.feed('J');
  assert.equal(buf(v), 'a b\nc\n');
});

test('отмена: u многоуровневая, U возвращает строку, набор отменяется одним куском', () => {
  const { v } = vi('one\n');
  v.feed('Atwo three<Esc>');
  v.feed('u');
  assert.equal(buf(v), 'one\n');
  assert.equal(v.status, 'Undo [1] deleted 9 chars at position 3', 'весь набор — одна запись очереди отмены');
  v.feed('u');
  assert.equal(v.status, 'Already at oldest change');
  v.feed('xxx');
  assert.equal(buf(v), '\n');
  v.feed('U');
  assert.equal(buf(v), 'one\n');
  assert.equal(v.status, 'Undo 1 lines (4 chars) from [D]', 'what_reg() называет текущий регистр, а не U');
});

test('повтор «.»: с прежним и новым счётчиком', () => {
  let { v } = vi('one two three four\n');
  v.feed('dw.');
  assert.equal(buf(v), 'three four\n');
  ({ v } = vi('abcdefgh\n'));
  v.feed('2x.3.');
  assert.equal(buf(v), 'h\n');
  ({ v } = vi('a\nb\n'));
  v.feed('A!<Esc>j.');
  assert.equal(buf(v), 'a!\nb!\n');
});

test('движения: w b e W B E 0 ^ $ G gg H L M f t ; , % { } |', () => {
  const { v } = vi('  foo(bar) baz\nx\n\ny\n');
  const at = () => v.dot;
  v.feed('^');
  assert.equal(at(), 2);
  v.feed('w');
  assert.equal(at(), 5, 'w: «(» — отдельное слово из знаков');
  v.feed('e');
  assert.equal(at(), 8, 'e — конец следующего слова');
  v.feed('W');
  assert.equal(at(), 11);
  v.feed('B');
  assert.equal(at(), 2);
  v.feed('$');
  assert.equal(at(), 13);
  v.feed('0fb');
  assert.equal(at(), 6);
  v.feed(';');
  assert.equal(at(), 11);
  v.feed(',');
  assert.equal(at(), 6);
  v.feed('0tr');
  assert.equal(at(), 7);
  v.feed('0f(%');
  assert.equal(at(), 9);
  v.feed('G');
  assert.equal(at(), v.t.indexOf('y'));
  v.feed('gg');
  assert.equal(at(), 2);
  v.feed('}');
  assert.equal(at(), 17, '} — к пустой строке');
  v.feed('5|');
  assert.equal(at(), 17);
  v.feed('gx');
  assert.equal(v.status, "'gx' is not implemented");
});

test('j/k держат столбец, Enter и - — к первому непробельному, ошибка на краю — звонок', () => {
  const { v } = vi('abcdef\nxy\n  hello\n');
  v.feed('4l');
  v.feed('j');
  assert.equal(v.dot, 8, 'короткая строка — последний символ');
  v.feed('j');
  assert.equal(v.dot, v.t.indexOf('l', 12), 'столбец 4 восстановлен');
  const bells = v.bells;
  v.feed('j');
  assert.equal(v.bells, bells + 1);
  v.feed('gg<CR><CR>');
  assert.equal(v.dot, v.t.indexOf('h'), 'Enter (^M) — первый непробельный');
  v.feed('-');
  assert.equal(v.dot, 7);
});

test('поиск: / ? n N, сообщение о переходе через конец, без регулярных выражений', () => {
  const { v } = vi('foo bar\nbaz foo\nfoo\n');
  v.feed('/foo<CR>');
  assert.equal(v.dot, 12);
  v.feed('n');
  assert.equal(v.dot, 16);
  v.feed('n');
  assert.equal(v.dot, 0);
  assert.equal(v.status, 'search hit BOTTOM, continuing at TOP');
  v.feed('N');
  assert.equal(v.dot, 16);
  assert.equal(v.status, 'search hit TOP, continuing at BOTTOM');
  v.feed('/f.o<CR>');
  assert.equal(v.status, 'Pattern not found', 'точка — обычный символ');
  v.feed(':set ic<CR>/FOO<CR>');
  assert.equal(v.dot, 0);
  const r = vi('x\n');
  r.v.feed('n');
  assert.equal(r.v.status, 'No previous search');
});

test(':s — буквальная замена, g, диапазоны и сообщения', () => {
  let { v } = vi('a.b a.b\na.b\n');
  v.feed(':s/a.b/X/<CR>');
  assert.equal(buf(v), 'X a.b\na.b\n');
  v.feed(':%s/a.b/Y/g<CR>');
  assert.equal(buf(v), 'X Y\nY\n');
  assert.equal(v.status, '2 substitutions on 2 lines');
  v.feed(':s/zzz/q/<CR>');
  assert.equal(v.status, 'No match');
  v.feed(':s<CR>');
  assert.equal(v.mode, 'more', 'строка длиннее экрана — ждёт Enter');
  assert.match(v.text().replace(/\n/g, ''), /noautoindent noexpandtab noflash noignorecase noshowmatch tabstop=8/, ':s без аргументов — это :set');
  v.feed('<CR>');
  ({ v } = vi('aa\nbb\ncc\n'));
  v.feed(':2,3s/b/B/g<CR>');
  assert.equal(buf(v), 'aa\nBB\ncc\n');
  v.feed('u');
  assert.equal(buf(v), 'aa\nbb\ncc\n', 'вся замена отменяется одним u');
  v.feed(':s/x<CR>');
  assert.equal(v.status, ':s expression missing delimiters');
});

test('команды «:»: адреса, :d, :y, :=, :r, :e, :version, :set, ошибки', () => {
  const { v } = vi('1\n2\n3\n4\n5\n', { files: { '/root/more.txt': 'x\ny\n' } });
  v.feed(':2,3d<CR>');
  assert.equal(buf(v), '1\n4\n5\n');
  v.feed(':$<CR>:=<CR>');
  assert.equal(v.status, '3');
  v.feed(':1,2y<CR>');
  assert.equal(v.status, 'Yank 2 lines (4 chars) into [D]');
  v.feed(':1r more.txt<CR>');
  assert.equal(buf(v), '1\nx\ny\n4\n5\n');
  assert.equal(v.status, "'more.txt' 2L, 4C");
  v.feed(':r nothing<CR>');
  assert.equal(v.status, "'nothing' No such file or directory");
  v.feed(':9<CR>');
  assert.equal(v.status, 'Invalid range', 'строки 9 нет');
  v.feed(':3<CR>');
  assert.equal(v.dot, v.t.indexOf('y'));
  v.feed(':9d<CR>');
  assert.equal(v.status, 'Invalid range');
  v.feed(":'z<CR>");
  assert.equal(v.status, 'Mark not set');
  v.feed(':version<CR>');
  assert.equal(v.status, '1.36.1');
  v.feed(':help<CR>');
  assert.equal(v.status, "'help' is not implemented");
  v.feed(':e more.txt<CR>');
  assert.match(v.status, /No write since last change \(:e! overrides\)/);
  v.feed(':e! more.txt<CR>');
  assert.equal(buf(v), 'x\ny\n');
  assert.equal(v.status, "'more.txt' 2L, 4C");
  assert.equal(v.title(), 'more.txt');
  v.feed(':set ts=4 ai<CR>');
  assert.equal(v.tabstop, 4);
  v.feed(':set bogus<CR>');
  assert.equal(v.status, 'bad option: bogus');
});

test('метки и контекст: ma, \'a, \'\'', () => {
  const { v } = vi('a\nb\nc\nd\n');
  v.feed('jmaG');
  v.feed("'a");
  assert.equal(v.dot, 2);
  v.feed("''");
  assert.equal(v.dot, 6);
  v.feed("'b");
  assert.ok(v.bells > 0, 'метка не задана — звонок');
});

test('строка ввода: Esc выполняет набранное (как в vi.c), Backspace за «:» отменяет', () => {
  const { v, f } = vi('a\n');
  v.feed('x:w<Esc>');
  assert.equal(f(), '\n', ':w выполнилось по Esc');
  v.feed('ib<Esc>:wq<BS><BS><BS>');
  assert.equal(v.mode, 'normal');
  assert.equal(v.closed, null);
  v.feed('/');
  assert.equal(v.mode, 'cmdline');
  v.feed('<BS>');
  assert.equal(v.mode, 'normal');
});

test('длинное сообщение — [Hit return to continue]; :! и :features', () => {
  const { v } = vi('a\n', { rows: 6, cols: 40 });
  v.feed('x:q<CR>');
  assert.equal(v.mode, 'more');
  assert.match(v.text(), /\[Hit return to continue\]/);
  v.feed('<CR>');
  assert.equal(v.mode, 'normal');
  v.feed(':!false<CR>');
  assert.match(v.text(), /shell returned 256/);
  v.feed('<CR>:!ls<CR>');
  assert.match(v.text(), /out: ls/);
  v.feed('<CR>:features<CR>');
  assert.match(v.text(), /Adapt to window re-sizes\n\[Hit return to continue\]/);
  v.feed('<CR>');
  assert.equal(v.mode, 'normal');
});

test('только чтение: -R, файл на ФС только для чтения; запись в несуществующий каталог', () => {
  let r = vi('a\n', { readonly: true });
  assert.equal(r.v.status, '- f.txt [Readonly] 1/1 100%');
  r.v.feed('x:w<CR>');
  assert.equal(r.v.status, "'f.txt' is read only");
  r.v.feed(':w!<CR>');
  assert.equal(r.f(), '\n');
  r = vi('x\n', { name: '/etc/conf', ro: true });
  assert.match(r.v.status, /\[Readonly\]/);
  r.v.feed('x:w!<CR>');
  assert.equal(r.v.status, "'/etc/conf' Read-only file system");
  r.v.feed('ZZ');
  assert.equal(r.v.status, "'/etc/conf' is read only");
  r = vi('a\n');
  r.v.feed(':w /nope/x<CR>');
  assert.equal(r.v.status, "'/nope/x' No such file or directory");
  r.v.feed(':w f.txt<CR>');
  assert.equal(r.v.status, "'f.txt' 1L, 2C");
  r = vi('a\n', { files: { '/root/b.txt': 'b\n' } });
  r.v.feed(':w b.txt<CR>');
  assert.equal(r.v.status, 'File exists (:w! overrides)');
});

test('1.36.1 сохраняет файл без \\n в конце, 1.37 дописывает; пустой файл', () => {
  let r = vi('no newline');
  r.v.feed(':wq<CR>');
  assert.equal(r.f(), 'no newline');
  r = vi('no newline', { version: '1.37.0' });
  r.v.feed('x:wq<CR>');
  assert.equal(r.f(), 'o newline\n');
  r = vi('');
  assert.equal(r.v.status, '- f.txt 0/0 100%');
  r.v.feed('ihi<Esc>:wq<CR>');
  assert.equal(r.f(), 'hi\n');
});

test('autoindent, expandtab, сдвиги > и <', () => {
  let { v } = vi('    x\n', { cmds: ['set ai'] });
  v.feed('oy<CR>z<Esc>');
  assert.equal(buf(v), '    x\n    y\n    z\n');
  ({ v } = vi('a\n'));
  v.feed(':set et ts=4<CR>i<Tab>b<Esc>');
  assert.equal(buf(v), '    ba\n');
  ({ v } = vi('a\nb\n'));
  v.feed('>j');
  assert.equal(buf(v), '\ta\n\tb\n');
  v.feed('<<');
  assert.equal(buf(v), 'a\n\tb\n');
});

test('-c команды и ~/.exrc выполняются при запуске', () => {
  const { v } = vi('a\nb\nc\n', { cmds: ['3', 'set ts=2'], files: { '/root/.exrc': 'set ic\n' } });
  assert.equal(v.dot, 4);
  assert.equal(v.tabstop, 2);
  assert.ok(v.vi_setops & 8, 'ignorecase из .exrc');
});

test('Ctrl+C прерывает команду, Ctrl+V вставляет символ как есть, вставка из буфера', () => {
  let { v } = vi('abc\n');
  v.feed('d');
  v.key('<C-c>');
  v.feed('x');
  assert.equal(buf(v), 'bc\n', 'после ^C — снова командный режим');
  v.feed('i<C-v><Esc><Esc>');
  assert.equal(buf(v), '\x1bbc\n');
  assert.equal(v.text().split('\n')[0], '^[bc');
  ({ v } = vi('\n'));
  v.feed('i');
  v.paste('line1\nline2');
  v.feed('<Esc>');
  assert.equal(buf(v), 'line1\nline2\n');
});

test('нереализованные команды vim — честное сообщение BusyBox', () => {
  const { v } = vi('a\n');
  for (const [k, msg] of [['v', "'v' is not implemented"], ['V', "'V' is not implemented"], ['*', "'*' is not implemented"], ['q', "'q' is not implemented"], ['<C-s>', "'^S' is not implemented"]]) {
    v.feed(k);
    assert.equal(v.status, msg);
  }
  v.feed(':tabnew<CR>');
  assert.equal(v.status, "'tabnew' is not implemented");
  v.feed(':split<CR>');
  assert.equal(v.status, ':s expression missing delimiters', ':split начинается с s — это :s с разделителем «p»');
});

test('API для страницы: ex() с кнопки из любого режима, screen(), summary(), шпаргалка, смена размера', () => {
  const { v, f } = vi('a\n');
  v.feed('ixyz');
  v.ex('wq');
  assert.ok(v.closed);
  assert.equal(f(), 'xyza\n');
  const r = vi('a\nb\n', { rows: 4, cols: 30 });
  r.v.feed(':wq');
  r.v.ex('q!');
  assert.ok(r.v.closed, 'набранное в строке «:» стёрто, а не выполнено');
  assert.equal(r.f(), 'a\nb\n');
  const s = vi('a\nb\n', { rows: 4, cols: 30 }).v;
  const sc = s.screen();
  assert.equal(sc.rows.length, 5);
  assert.ok(sc.rows[0].some((x) => x.cur));
  s.feed('v');
  assert.ok(s.screen().rows[4].some((x) => /rev/.test(x[1])), 'ошибка — обратным видом');
  assert.deepEqual(s.summary(), { path: 'f.txt', mode: 'normal', line: 1, col: 1, modified: false, lines: 2, ft: null, kind: 'busybox' });
  s.cheat();
  assert.match(s.screen().rows[0][0][0], /BusyBox vi/);
  s.key('x');
  assert.equal(s.t, 'a\nb\n', 'клавиша закрыла шпаргалку и не дошла до vi');
  s.setSize(8, 50);
  assert.equal(s.screen().rows.length, 9);
  assert.equal(s.status, '- f.txt 1/2 50%');
});
