/* Эмулятор Kubernetes: vi из BusyBox (K.BusyVi) — тот vi, что есть в образах busybox и alpine.
 *
 * Это перенос editors/vi.c из BusyBox 1.36.1 (сборка по умолчанию, как в образе busybox:1.36) строка за строкой:
 * буфер — одна строка байтов с «\n» в конце, курсор — индекс (dot), экран — 24×80 по умолчанию и строка статуса
 * «- файл 1/3 33%», команды, сообщения, отмена с очередью, повтор «.», регистры, метки и даже известные странности
 * (Esc в строке «:» выполняет команду, Enter в командном режиме — к первому непробельному символу).
 * Поиск и :s ищут текст буквально, как в сборке по умолчанию и в alpine: FEATURE_VI_REGEX_SEARCH нужна GNU regex,
 * которой нет в musl. Сборку с ней (BRE) можно включить флагом regex.
 *
 * Ввод — коды клавиш, как их отдаёт read_key(): байты 0–255 и KEYCODE_* (стрелки и т. п. — отрицательные числа).
 * Вывод — виртуальный терминал VT100 (raw-режим: без перевода «\n» в «\r\n»), его и рисует страница.
 * Программа написана сопрограммой (генераторами): где vi.c ждёт клавишу, генератор останавливается.
 *
 * API — как у K.Vim (lab.js пользуется одним экраном для обоих): key(k), feed('…'), paste(text), ex(cmd),
 * setSize(rows, cols), screen(), closed, writes, lastWrite, modified, lines, path, summary(), title(), modeLabel().
 */
(function (root) {
  'use strict';
  const DV = (root.DV = root.DV || {});
  const K = (DV.k8s = DV.k8s || {});
  const RU = (s, v) => (K.RU ? K.RU(s, v) : s);

  /* include/libbb.h */
  const KEY = { UP: -2, DOWN: -3, RIGHT: -4, LEFT: -5, HOME: -6, END: -7, INSERT: -8, DELETE: -9, PAGEUP: -10, PAGEDOWN: -11, BACKSPACE: -12 };
  KEY.CTRL_RIGHT = KEY.RIGHT & ~0x40;
  KEY.CTRL_LEFT = KEY.LEFT & ~0x40;
  KEY.ALT_RIGHT = KEY.RIGHT & ~0x20;
  KEY.ALT_LEFT = KEY.LEFT & ~0x20;

  const MAX_TABSTOP = 32;
  const MAX_INPUT_LEN = 128;
  const STATUS_BUFFER_LEN = 200;
  const UNDO_QUEUE_MAX = 256;
  const ESC_BOLD = '\x1b[7m';
  const ESC_NORM = '\x1b[m';
  const modifying_cmds = 'aAcCdDiIJoOpPrRsxX<>~';
  const YANKONLY = false;
  const YANKDEL = true;
  const FORWARD = 1;
  const BACK = -1;
  const LIMITED = 0;
  const FULL = 1;
  const PARTIAL = 0;
  const WHOLE = 1;
  const MULTI = 2;
  const S_BEFORE_WS = 1;
  const S_TO_WS = 2;
  const S_OVER_WS = 3;
  const S_END_PUNCT = 4;
  const S_END_ALNUM = 5;
  const C_END = -1;
  const UNDO_INS = 0;
  const UNDO_DEL = 1;
  const UNDO_INS_CHAIN = 2;
  const UNDO_DEL_CHAIN = 3;
  const UNDO_INS_QUEUED = 4;
  const UNDO_DEL_QUEUED = 5;
  const UNDO_USE_SPOS = 32;
  const UNDO_EMPTY = 64;
  const NO_UNDO = 0;
  const ALLOW_UNDO = 1;
  const ALLOW_UNDO_CHAIN = 2;
  const ALLOW_UNDO_QUEUED = 3;
  const Ureg = 27;
  const OPTS = ['ai', 'autoindent', 'et', 'expandtab', 'fl', 'flash', 'ic', 'ignorecase', 'sm', 'showmatch', 'ts', 'tabstop'];
  const VI_AUTOINDENT = 1;
  const VI_EXPANDTAB = 2;
  const VI_ERR_METHOD = 4;
  const VI_IGNORECASE = 8;
  const VI_SHOWMATCH = 16;
  const VI_TABSTOP = 32;
  const SIGINT = { sig: 2 };

  /* ctype в локали C: байты ≥ 0x80 — ни буквы, ни пробелы */
  const isspace = (c) => c === 32 || (c >= 9 && c <= 13);
  const isblank = (c) => c === 32 || c === 9;
  const isdigit = (c) => c >= 48 && c <= 57;
  const isalpha = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
  const isalnum = (c) => isalpha(c) || isdigit(c);
  const islower = (c) => c >= 97 && c <= 122;
  const isupper = (c) => c >= 65 && c <= 90;
  const ispunct = (c) => c > 32 && c < 127 && !isalnum(c);
  const Isprint = (c) => (c & 0xff) >= 32 && (c & 0xff) < 0x7f;
  const isbackspace = (c) => c === 8 || c === 127;
  /** strchr(s, c): символ c (как char) есть в строке; NUL находится всегда — у строки C он в конце. */
  const strchr = (s, c) => (c & 0xff) === 0 || s.indexOf(String.fromCharCode(c & 0xff)) >= 0;
  const chr = (c) => String.fromCharCode(c & 0xff);

  /* UTF-8 ⇄ байты: vi.c работает с байтами, файлы контейнера — строки */
  function toBytes(s) {
    if (s == null) return '';
    try {
      return unescape(encodeURIComponent(String(s)));
    } catch (e) {
      return String(s).replace(/[^\x00-\xff]/g, '?');
    }
  }
  function fromBytes(b) {
    try {
      return decodeURIComponent(escape(b));
    } catch (e) {
      return b;
    }
  }

  /* =================================================================================
   * Виртуальный терминал (то, что видит человек): VT100 с обратным видом ESC[7m
   * ================================================================================= */
  class VT {
    constructor(rows, cols) {
      this.onlcr = true;
      this.resize(rows, cols);
    }
    resize(rows, cols) {
      this.rows = rows;
      this.cols = cols;
      this.grid = [];
      for (let r = 0; r < rows; r++) this.grid.push(this.blank());
      this.r = 0;
      this.c = 0;
      this.wrap = false;
      this.rev = false;
      this.u8 = null;
      this.esc = null;
    }
    blank() {
      const row = [];
      for (let i = 0; i < this.cols; i++) row.push({ ch: ' ', rev: false });
      return row;
    }
    lf() {
      if (this.r < this.rows - 1) this.r++;
      else {
        this.grid.shift();
        this.grid.push(this.blank());
      }
    }
    put(ch) {
      if (this.wrap) {
        this.wrap = false;
        this.c = 0;
        this.lf();
      }
      this.grid[this.r][this.c] = { ch, rev: this.rev };
      if (this.c < this.cols - 1) this.c++;
      else this.wrap = true;
    }
    clearEol() {
      for (let i = this.c; i < this.cols; i++) this.grid[this.r][i] = { ch: ' ', rev: false };
      this.wrap = false;
    }
    write(s) {
      for (let i = 0; i < s.length; i++) {
        const b = s.charCodeAt(i) & 0xff;
        if (this.esc !== null) {
          this.esc += String.fromCharCode(b);
          const m = /^\[([?\d;]*)([A-Za-z])$/.exec(this.esc);
          if (m) {
            this.csi(m[1], m[2]);
            this.esc = null;
          } else if (this.esc.length > 16 || (this.esc.length === 1 && this.esc !== '[')) this.esc = null;
          continue;
        }
        if (this.u8) {
          if ((b & 0xc0) === 0x80) {
            this.u8.cp = (this.u8.cp << 6) | (b & 0x3f);
            if (--this.u8.need === 0) {
              this.put(String.fromCodePoint(this.u8.cp));
              this.u8 = null;
            }
            continue;
          }
          this.put('�');
          this.u8 = null;
        }
        if (b === 27) this.esc = '';
        else if (b === 13) {
          this.c = 0;
          this.wrap = false;
        } else if (b === 10) {
          if (this.onlcr) this.c = 0;
          this.wrap = false;
          this.lf();
        } else if (b === 8) {
          if (this.c > 0) this.c--;
          this.wrap = false;
        } else if (b === 9) {
          this.c = Math.min(this.cols - 1, (Math.floor(this.c / 8) + 1) * 8);
        } else if (b === 7) this.bell = (this.bell || 0) + 1;
        else if (b < 32 || b === 127) continue;
        else if (b >= 0xc0 && b < 0xf8) this.u8 = { need: b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : 1, cp: b & (b >= 0xf0 ? 7 : b >= 0xe0 ? 15 : 31) };
        else if (b >= 0x80) this.put('�');
        else this.put(String.fromCharCode(b));
      }
    }
    csi(arg, f) {
      if (f === 'm') this.rev = arg === '7';
      else if (f === 'K') this.clearEol();
      else if (f === 'J') {
        this.clearEol();
        for (let r = this.r + 1; r < this.rows; r++) this.grid[r] = this.blank();
      } else if (f === 'H') {
        const [a, b] = arg.split(';');
        this.r = Math.min(this.rows - 1, Math.max(0, (Number(a) || 1) - 1));
        this.c = Math.min(this.cols - 1, Math.max(0, (Number(b) || 1) - 1));
        this.wrap = false;
      }
    }
  }

  /* =================================================================================
   * POSIX BRE (GNU regex) → RegExp: для сборок с FEATURE_VI_REGEX_SEARCH (флаг regex)
   * ================================================================================= */
  const CLASSES = { alpha: 'A-Za-z', digit: '0-9', alnum: '0-9A-Za-z', upper: 'A-Z', lower: 'a-z', space: ' \\t\\n\\r\\f\\v', blank: ' \\t', punct: '!-\\/:-@\\[-`{-~', print: ' -~', graph: '!-~', cntrl: '\\x00-\\x1f\\x7f', xdigit: '0-9A-Fa-f' };
  function breToRe(pat, icase, sticky) {
    let out = '';
    let groups = 0;
    let open = 0;
    let atStart = true;
    for (let i = 0; i < pat.length; i++) {
      const c = pat[i];
      if (c === '\\') {
        const n = pat[++i];
        if (n === undefined) throw new Error('Trailing backslash');
        if (n === '(') {
          out += '(';
          groups++;
          open++;
          atStart = true;
          continue;
        }
        if (n === ')') {
          if (!open) throw new Error('Unmatched ) or \\)');
          open--;
          out += ')';
        } else if (n === '{') {
          const j = pat.indexOf('\\}', i);
          if (j < 0) throw new Error('Unmatched \\{');
          const body = pat.slice(i + 1, j);
          if (!/^\d*(,\d*)?$/.test(body) || body === '' || body === ',') throw new Error('Invalid content of \\{\\}');
          out += '{' + (body[0] === ',' ? '0' + body : body) + '}';
          i = j + 1;
        } else if (n === '|') {
          out += '|';
          atStart = true;
          continue;
        } else if (n === '+' || n === '?') out += n;
        else if (n === '<') out += '\\b(?=\\w)';
        else if (n === '>') out += '\\b(?<=\\w)';
        else if (/[wWsSbB]/.test(n)) out += '\\' + n;
        else if (/[1-9]/.test(n)) {
          if (Number(n) > groups) throw new Error('Invalid back reference');
          out += '\\' + n;
        } else if (n === '`') out += '^';
        else if (n === "'") out += '$';
        else out += /[a-zA-Z0-9]/.test(n) ? n : '\\' + n;
        atStart = false;
        continue;
      }
      if (c === '[') {
        let j = i + 1;
        let cls = '[';
        if (pat[j] === '^') {
          cls += '^';
          j++;
        }
        let first = true;
        let closed = false;
        for (; j < pat.length; j++) {
          const d = pat[j];
          if (d === ']' && !first) {
            closed = true;
            break;
          }
          first = false;
          if (d === '[' && pat[j + 1] === ':') {
            const k = pat.indexOf(':]', j + 2);
            const name = k > 0 ? pat.slice(j + 2, k) : '';
            if (!CLASSES[name]) throw new Error('Invalid character class name');
            cls += CLASSES[name];
            j = k + 1;
            continue;
          }
          cls += /[\\\]\[^-]/.test(d) && !(d === '-' && pat[j + 1] !== ']' && cls.length > 1) ? '\\' + d : d;
        }
        if (!closed) throw new Error('Unmatched [, [^, [:, [., or [=');
        out += cls + ']';
        i = j;
        atStart = false;
        continue;
      }
      if (c === '*') {
        out += atStart ? '\\*' : '*';
        atStart = false;
        continue;
      }
      if (c === '^') {
        out += atStart ? '^' : '\\^';
        continue;
      }
      if (c === '$') {
        const last = i === pat.length - 1 || pat.slice(i + 1, i + 3) === '\\)' || pat.slice(i + 1, i + 3) === '\\|';
        out += last ? '$' : '\\$';
        atStart = false;
        continue;
      }
      out += /[(){}|+?.]/.test(c) ? (c === '.' ? '.' : '\\' + c) : /[\][/]/.test(c) ? '\\' + c : c;
      atStart = false;
    }
    if (open) throw new Error('Unmatched ( or \\(');
    return new RegExp(out, 'm' + (icase ? 'i' : '') + (sticky ? 'y' : 'g'));
  }

  /* =================================================================================
   * BusyBox vi
   * ================================================================================= */
  class BusyVi {
    /**
     * o: {files: [имена], io, rows (строк текста), cols, readonly, cmds: ['-c' команды], regex, version}
     * io: {cwd, home, read(p) → строка|null, isDir(p), exists(p), canWrite(p) → null|ошибка,
     *      write(p, text) → null|ошибка (strerror), shell(cmd) → {out, code}, env}
     */
    constructor(o = {}) {
      this.kind = 'busybox';
      this.io = o.io || {};
      this.regex = !!o.regex;
      this.version = o.version || '1.36.1';
      this.v137 = !/^1\.(3[0-6]|[12]\d)\./.test(this.version);
      this.files = (o.files || []).slice();
      this.opts = { timeoutlen: 1000 };
      this.waitingMap = false;
      this.writes = 0;
      this.lastWrite = null;
      this.closed = null;
      this.inq = [];
      this.bells = 0;
      this.cheatOn = null;
      // INIT_G
      this.t = '';
      this.dot = 0;
      this.screenbegin = 0;
      this.vi_setops = 0;
      this.readonly_mode = o.readonly ? 2 : 0;
      this.editing = 0;
      this.cmd_mode = 0;
      this.modified_count = 0;
      this.last_modified_count = -1;
      this.cmdline_filecnt = this.files.length;
      this.optind = 0;
      this.cmdcnt = 0;
      this.rstart = 0;
      this.rows = Math.max(3, (o.rows || 23) + 1);
      this.columns = Math.max(10, o.cols || 80);
      this.crow = 0;
      this.ccol = 0;
      this.offset = 0;
      this.have_status_msg = 0;
      this.last_status_cksum = 0;
      this.current_filename = null;
      this.alt_filename = null;
      this.tabstop = 8;
      this.last_search_char = 0;
      this.last_search_cmd = 0;
      this.undo_queue_state = UNDO_EMPTY;
      this.undo_q = 0;
      this.undo_queue = [];
      this.undo_queue_spos = 0;
      this.undo_stack = [];
      this.adding2q = 0;
      this.lmc = [];
      this.ioq = null;
      this.ioqPos = 0;
      this.dotcnt = 0;
      this.last_search_pattern = '';
      this.indentcol = 0;
      this.newindent = -1;
      this.cmd_error = false;
      this.cur_line = null;
      this.old_offset = 0;
      this.tot = 0;
      this.YDreg = 0;
      this.reg = new Array(28).fill(null);
      this.regtype = new Array(28).fill(0);
      this.mark = new Array(28).fill(null);
      this.cindex = 0;
      this.keep_index = false;
      this.initial_cmds = (o.cmds || []).slice();
      this.status_buffer = '';
      this.inInput = false;
      this.inHit = false;
      this.waitTop = false;
      this.vt = new VT(this.rows, this.columns);
      this.g = this.vi_main();
      this._pump();
    }

    /* ------------------------------ ввод ------------------------------ */
    _pump() {
      if (this.closed) return;
      const r = this.g.next();
      if (r.done) this._finish();
    }
    _finish() {
      this.closed = { code: 0 };
      this.inInput = this.inHit = false;
    }
    /** Ctrl+C — SIGINT: vi.c прыгает (siglongjmp) к началу цикла команд. */
    _sigint() {
      if (this.closed || !this.editing) return;
      const r = this.g.throw(SIGINT);
      if (r.done) this._finish();
    }
    *readit() {
      while (!this.inq.length) yield;
      return this.inq.shift();
    }
    *get_one_char() {
      let c;
      if (!this.adding2q) {
        if (this.ioq) {
          c = this.ioq[this.ioqPos++];
          if (c) return c;
          this.ioq = null;
        }
        return yield* this.readit();
      }
      c = yield* this.readit();
      if (this.lmc.length >= MAX_INPUT_LEN - 2) {
        this.adding2q = 0;
        this.lmc = [];
      } else this.lmc.push(c & 0xff);
      return c;
    }
    *get_motion_char() {
      let c = yield* this.get_one_char();
      if (isdigit(c)) {
        if (c !== 48) {
          let cnt = 0;
          for (; isdigit(c); c = yield* this.get_one_char()) cnt = cnt * 10 + (c - 48);
          this.cmdcnt = (this.cmdcnt || 1) * cnt;
        } else this.cmdcnt = 0;
      }
      return c;
    }
    /** Клавиша в нотации vim (как у K.Vim): 'a', '<Esc>', '<CR>', '<C-v>', '<Left>'… */
    key(k) {
      if (this.closed) return;
      if (this.cheatOn) {
        this.cheatOn = null;
        return;
      }
      const codes = keyCodes(k);
      for (const c of codes) {
        if (this.closed) return;
        if (c === 3) {
          this._sigint();
          continue;
        }
        if (c === 26 || c === 28) continue; // ^Z и ^\ — сигналы, не символы (SIGTSTP/SIGQUIT в эмуляторе не моделируются)
        this.inq.push(c);
        this._pump();
      }
    }
    feed(s) {
      for (const k of parseKeys(s)) this.key(k);
    }
    /** Вставка из буфера обмена: без bracketed paste терминал шлёт символы как есть, перевод строки — CR. */
    paste(text) {
      if (this.closed) return;
      this.cheatOn = null;
      const b = toBytes(String(text).replace(/\r\n?/g, '\n'));
      for (const ch of b) this.key(ch === '\n' ? '<CR>' : ch.charCodeAt(0) >= 0x80 ? { byte: ch.charCodeAt(0) } : ch);
    }
    /** Команда с кнопки (:w, :wq, :q!): выйти из строки ввода или вставки и набрать «:команда Enter». */
    ex(cmd) {
      for (let i = 0; i < 160 && !this.closed; i++) {
        if (this.cheatOn) this.cheatOn = null;
        else if (this.inHit) this.key('<CR>');
        else if (this.inInput) this.key('<BS>');
        else if (!this.waitTop || this.cmd_mode) this.key('<Esc>');
        else break;
      }
      if (this.closed) return;
      this.feed(':' + cmd.replace(/</g, '<lt>') + '<CR>');
    }
    timeout() {}
    click() {}
    posAt() {
      return null;
    }
    /** Колесо мыши: в альтернативном экране терминал шлёт стрелки. */
    wheel(n) {
      const k = n > 0 ? '<Down>' : '<Up>';
      for (let i = 0; i < Math.abs(n); i++) this.key(k);
    }
    setSize(rows, cols) {
      rows = Math.max(3, rows + 1);
      cols = Math.max(10, cols);
      if (rows === this.rows && cols === this.columns) return;
      // SIGWINCH: winch_handler() — новый экран и полная перерисовка
      this.rows = rows;
      this.columns = cols;
      this.vt.resize(rows, cols);
      if (this.closed || !this.editing) return;
      this.redraw(true);
      if (this.inInput) {
        this.go_bottom_and_clear_to_eol();
        this.write1(this.inputBuf);
      } else if (this.inHit) {
        this.go_bottom_and_clear_to_eol();
        this.write1(ESC_BOLD + '[Hit return to continue]' + ESC_NORM);
      }
    }
    /** Шпаргалка эмулятора поверх экрана (любая клавиша закрывает). */
    cheat() {
      this.cheatOn = [
        RU('эмулятор: шпаргалка BusyBox vi — это не vim: нет визуального режима, :help, подсветки и окон'),
        '',
        RU('i a A o O    вставка; Esc — обратно в командный режим'),
        RU('h j k l      влево, вниз, вверх, вправо; w b e — по словам; 0 $ — начало и конец строки'),
        RU('gg G 5G      первая, последняя, пятая строка; Ctrl+F, Ctrl+B — страница'),
        RU('x dd dw D    удалить символ, строку, слово, до конца строки; 3dd — три строки'),
        RU('yy p P       копировать строку, вставить ниже и выше; "ayy — в регистр a'),
        RU('u U .        отменить, вернуть строку как было, повторить изменение'),
        RU('/текст n N   поиск вперёд, следующее и предыдущее совпадение; ?текст — назад'),
        RU(':w :wq :x    записать; записать и выйти; :q — выйти, :q! — без записи'),
        RU(':%s/a/b/g    заменить во всём файле (текст ищется буквально, без регулярных выражений)'),
        RU(':set ai et ts=2   автоотступ, пробелы вместо Tab, ширина Tab; :set — показать'),
        RU('Строка внизу: «- файл 3/10 30%» — режим (- команды, I вставка, R замена), строка, доля'),
        '',
        RU('Нажмите любую клавишу'),
      ];
    }

    /* ------------------------------ терминал ------------------------------ */
    write1(s) {
      this.vt.write(s);
    }
    place_cursor(row, col) {
      if (row < 0) row = 0;
      if (row >= this.rows) row = this.rows - 1;
      if (col < 0) col = 0;
      if (col >= this.columns) col = this.columns - 1;
      this.write1('\x1b[' + (row + 1) + ';' + (col + 1) + 'H');
    }
    clear_to_eol() {
      this.write1('\x1b[K');
    }
    go_bottom_and_clear_to_eol() {
      this.place_cursor(this.rows - 1, 0);
      this.clear_to_eol();
    }
    standout_start() {
      this.write1(ESC_BOLD);
    }
    standout_end() {
      this.write1(ESC_NORM);
    }
    cookmode() {
      this.vt.onlcr = true;
    }
    rawmode() {
      this.vt.onlcr = false;
    }

    /* ------------------------------ текст ------------------------------ */
    get end() {
      return this.t.length;
    }
    cc(i) {
      return i >= 0 && i < this.t.length ? this.t.charCodeAt(i) : 0;
    }
    setc(i, c) {
      if (i >= 0 && i < this.t.length) this.t = this.t.slice(0, i) + chr(c) + this.t.slice(i + 1);
    }
    begin_line(p) {
      if (p > 0) {
        const i = this.t.lastIndexOf('\n', p - 1);
        return i < 0 ? 0 : i + 1;
      }
      return p;
    }
    end_line(p) {
      const end = this.end;
      if (p < end - 1) {
        const i = this.t.indexOf('\n', Math.max(0, p));
        return i < 0 || i > end - 2 ? end - 1 : i;
      }
      return p;
    }
    dollar_line(p) {
      p = this.end_line(p);
      if (this.cc(p) === 10 && p - this.begin_line(p) > 0) p--;
      return p;
    }
    prev_line(p) {
      p = this.begin_line(p);
      if (p > 0 && this.cc(p - 1) === 10) p--;
      return this.begin_line(p);
    }
    next_line(p) {
      p = this.end_line(p);
      if (p < this.end - 1 && this.cc(p) === 10) p++;
      return p;
    }
    end_screen() {
      let q = this.screenbegin;
      for (let cnt = 0; cnt < this.rows - 2; cnt++) q = this.next_line(q);
      return this.end_line(q);
    }
    count_lines(start, stop) {
      if (stop < start) [start, stop] = [stop, start];
      let cnt = 0;
      stop = this.end_line(stop);
      while (start <= stop && start <= this.end - 1) {
        start = this.end_line(start);
        if (this.cc(start) === 10) cnt++;
        start++;
      }
      return cnt;
    }
    find_line(li) {
      let q = 0;
      for (; li > 1; li--) q = this.next_line(q);
      return q;
    }
    next_tabstop(col) {
      return col + (this.tabstop - 1 - (col % this.tabstop));
    }
    prev_tabstop(col) {
      return col - (col % this.tabstop || this.tabstop);
    }
    next_column(c, co) {
      if (c === 9) co = this.next_tabstop(co);
      else if ((c & 0xff) < 32 || c === 0x7f) co++;
      return co + 1;
    }
    get_column(p) {
      let co = 0;
      for (let r = this.begin_line(p); r < p; r++) co = this.next_column(this.cc(r), co);
      return co;
    }

    /* ------------------------------ экран ------------------------------ */
    sync_cursor(d) {
      const rows = this.rows;
      const beg_cur = this.begin_line(d);
      let cnt;
      let jump = false;
      if (beg_cur < this.screenbegin) {
        cnt = this.count_lines(beg_cur, this.screenbegin);
        jump = true;
      } else {
        let end_scr = this.end_screen();
        if (beg_cur > end_scr) {
          cnt = this.count_lines(end_scr, beg_cur);
          if (cnt > (rows - 1) / 2) jump = true;
          else {
            for (let ro = 0; ro < cnt - 1; ro++) {
              this.screenbegin = this.next_line(this.screenbegin);
              end_scr = this.next_line(end_scr);
              end_scr = this.end_line(end_scr);
            }
          }
        }
      }
      if (jump) {
        this.screenbegin = beg_cur;
        if (cnt > (rows - 1) / 2) {
          for (cnt = 0; cnt < Math.floor((rows - 1) / 2); cnt++) this.screenbegin = this.prev_line(this.screenbegin);
        }
      }
      let tp = this.screenbegin;
      let ro;
      for (ro = 0; ro < rows - 1; ro++) {
        if (tp === beg_cur) break;
        tp = this.next_line(tp);
      }
      let co = 0;
      for (;;) {
        if (this.cc(tp) === 10) break;
        co = this.next_column(this.cc(tp), co) - 1;
        if (this.cmd_mode && tp === d - 1 && this.cc(d) === 9) {
          co++;
          break;
        }
        const old = tp;
        tp++;
        if (!(old < d)) break;
        ++co;
      }
      if (co < 0 + this.offset) this.offset = co;
      if (co >= this.columns + this.offset) this.offset = co - this.columns + 1;
      if (d === beg_cur && this.cc(d) === 9) this.offset = 0;
      co -= this.offset;
      this.crow = ro;
      this.ccol = co;
    }
    format_line(src) {
      const end = this.end;
      const ts = this.tabstop;
      let ofs = this.offset;
      let dest = [];
      let c = 126;
      let co = 0;
      while (co < this.columns + ts) {
        if (src < end) {
          c = this.cc(src++);
          if (c === 10) break;
          if (c & 0x80 && !Isprint(c)) c = 46;
          if (c < 32 || c === 0x7f) {
            if (c === 9) {
              c = 32;
              while (co % ts !== ts - 1) dest[co++] = 32;
            } else {
              dest[co++] = 94;
              c = c === 0x7f ? 63 : c + 64;
            }
          }
        }
        dest[co++] = c;
        if (ofs >= ts && co >= ts) {
          dest = dest.slice(ts);
          co -= ts;
          ofs -= ts;
        }
        if (src >= end) break;
      }
      if (co < ofs) ofs = co;
      co -= ofs;
      dest = dest.slice(ofs, ofs + co);
      let s = '';
      for (let i = 0; i < this.columns; i++) s += i < co ? String.fromCharCode(dest[i]) : ' ';
      return s;
    }
    refresh() {
      this.sync_cursor(this.dot);
      let tp = this.screenbegin;
      const end = this.end;
      for (let li = 0; li < this.rows - 1; li++) {
        const out = this.format_line(tp);
        if (tp < end) {
          let t = this.t.indexOf('\n', tp);
          if (t < 0) t = end - 1;
          tp = t + 1;
        }
        this.place_cursor(li, 0);
        this.write1(out);
      }
      this.place_cursor(this.crow, this.ccol);
      if (!this.keep_index) this.cindex = this.ccol + this.offset;
      this.old_offset = this.offset;
    }
    /** redraw() без ожидания Enter — для SIGWINCH. */
    redraw(full) {
      this.write1('\x1b[H\x1b[J');
      this.last_status_cksum = 0;
      this.refresh(full);
      this.show_status_now();
    }
    *redrawG(full) {
      this.write1('\x1b[H\x1b[J');
      this.last_status_cksum = 0;
      this.refresh(full);
      yield* this.show_status_line();
    }
    indicate_error() {
      this.cmd_error = true;
      this.bells++;
      if (!(this.vi_setops & VI_ERR_METHOD)) this.write1('\x07');
      // flash(): standout + redraw + пауза + redraw — экран мигает; страница показывает это сама (bells)
    }

    /* ------------------------------ строка статуса ------------------------------ */
    format_edit_status() {
      let cur = this.count_lines(0, this.dot);
      if (this.modified_count !== this.last_modified_count) {
        this.tot = cur + this.count_lines(this.dot, this.end - 1) - 1;
        this.last_modified_count = this.modified_count;
      }
      let percent;
      if (this.tot > 0) percent = Math.trunc((100 * cur) / this.tot);
      else {
        cur = this.tot = 0;
        percent = 100;
      }
      const trunc_at = this.columns < STATUS_BUFFER_LEN - 1 ? this.columns : STATUS_BUFFER_LEN - 1;
      const s = '-IR-'[this.cmd_mode & 3] + ' ' + (this.current_filename != null ? this.current_filename : 'No file') + (this.readonly_mode ? ' [Readonly]' : '') + (this.modified_count ? ' [Modified]' : '') + ' ' + cur + '/' + this.tot + ' ' + percent + '%';
      this.status_buffer = s.slice(0, trunc_at);
      return this.status_buffer.length;
    }
    *show_status_line() {
      let cnt = 0;
      let cksum = 0;
      if (!this.have_status_msg) {
        cnt = this.format_edit_status();
        for (let i = 0; i < cnt; i++) cksum += this.status_buffer.charCodeAt(i) & 0xff;
      }
      if (this.have_status_msg || (cnt > 0 && this.last_status_cksum !== cksum)) {
        this.last_status_cksum = cksum;
        this.go_bottom_and_clear_to_eol();
        this.write1(this.status_buffer);
        if (this.have_status_msg) {
          if (this.status_buffer.length - (this.have_status_msg - 1) > this.columns - 1) {
            this.have_status_msg = 0;
            yield* this.Hit_Return();
          }
          this.have_status_msg = 0;
        }
        this.place_cursor(this.crow, this.ccol);
      }
    }
    /** Та же строка статуса без ожидания Enter — для перерисовки при смене размера. */
    show_status_now() {
      let cnt = 0;
      let cksum = 0;
      if (!this.have_status_msg) {
        cnt = this.format_edit_status();
        for (let i = 0; i < cnt; i++) cksum += this.status_buffer.charCodeAt(i) & 0xff;
      }
      if (this.have_status_msg || (cnt > 0 && this.last_status_cksum !== cksum)) {
        this.last_status_cksum = cksum;
        this.go_bottom_and_clear_to_eol();
        this.write1(this.status_buffer);
        this.have_status_msg = 0;
        this.place_cursor(this.crow, this.ccol);
      }
    }
    status_line(s) {
      this.status_buffer = toBytes(s).slice(0, STATUS_BUFFER_LEN - 1);
      this.have_status_msg = 1;
    }
    status_line_bold(s) {
      this.status_buffer = ESC_BOLD + toBytes(s).slice(0, STATUS_BUFFER_LEN - ESC_BOLD.length - ESC_NORM.length - 2) + ESC_NORM;
      this.have_status_msg = 1 + ESC_BOLD.length + ESC_NORM.length;
    }
    /** Имена файлов уже в байтах (UTF-8) — status_line их перекодировал бы второй раз. */
    msg(s, bold) {
      const b = String(s).slice(0, bold ? STATUS_BUFFER_LEN - 9 : STATUS_BUFFER_LEN - 1);
      if (bold) {
        this.status_buffer = ESC_BOLD + b + ESC_NORM;
        this.have_status_msg = 1 + ESC_BOLD.length + ESC_NORM.length;
      } else {
        this.status_buffer = b;
        this.have_status_msg = 1;
      }
    }
    print_literal(s) {
      if (!s.length) s = '(NULL)';
      let d = '';
      for (let i = 0; i < s.length; i++) {
        let c = s.charCodeAt(i) & 0xff;
        if (c & 0x80 && !Isprint(c)) c = 63;
        if (c < 32 || c === 0x7f) {
          d += '^';
          c |= 64;
          if (c === 0x7f) c = 63;
        }
        d += String.fromCharCode(c);
        if (d.length > MAX_INPUT_LEN - 10) break;
      }
      return d;
    }
    not_implemented(s) {
      this.msg("'" + this.print_literal(s) + "' is not implemented", true);
    }
    *Hit_Return() {
      this.inHit = true;
      this.standout_start();
      this.write1('[Hit return to continue]');
      this.standout_end();
      for (;;) {
        const c = yield* this.get_one_char();
        if (c === 10 || c === 13) break;
      }
      this.inHit = false;
      yield* this.redrawG(true);
    }
    *get_input_line(prompt) {
      let buf = prompt;
      this.last_status_cksum = 0;
      this.go_bottom_and_clear_to_eol();
      this.write1(buf);
      this.inInput = true;
      this.inputBuf = buf;
      let i = buf.length;
      while (i < MAX_INPUT_LEN - 1) {
        const c = yield* this.get_one_char();
        if (c === 10 || c === 13 || c === 27) break;
        if (isbackspace(c)) {
          buf = buf.slice(0, --i);
          this.inputBuf = buf;
          this.go_bottom_and_clear_to_eol();
          if (i <= 0) break;
          this.write1(buf);
        } else if (c > 0 && c < 256) {
          buf += chr(c);
          i++;
          this.inputBuf = buf;
          this.write1(chr(c));
        }
      }
      this.inInput = false;
      this.refresh(false);
      return buf;
    }

    /* ------------------------------ регистры, метки ------------------------------ */
    text_yank(p, q, dest, buftype) {
      let cnt = q - p;
      if (cnt < 0) {
        p = q;
        cnt = -cnt;
      }
      this.reg[dest] = this.t.substr(Math.max(0, p), cnt + 1).split('\0')[0];
      this.yankSeq = (this.yankSeq || 0) + 1;
      this.regtype[dest] = buftype;
      return p;
    }
    what_reg() {
      let c = 'D';
      if (this.YDreg <= 25) c = String.fromCharCode(97 + this.YDreg);
      if (this.YDreg === 26) c = 'D';
      if (this.YDreg === 27) c = 'U';
      return c;
    }
    check_context(cmd) {
      if (strchr(":%{}'GHLMz/?Nn", cmd)) {
        this.mark[27] = this.mark[26];
        this.mark[26] = this.dot;
      }
    }
    swap_context(p) {
      const m = this.mark[27];
      if (m !== null && m >= 0 && m <= this.end - 1) {
        this.mark[27] = p;
        this.mark[26] = p = m;
      }
      return p;
    }
    yank_status(op, p, cnt) {
      let lines = 0;
      let chars = 0;
      for (let i = 0; i < p.length; i++) {
        ++chars;
        if (p.charCodeAt(i) === 10) ++lines;
      }
      this.status_line(op + ' ' + lines * cnt + ' lines (' + chars * cnt + ' chars) from [' + this.what_reg() + ']');
    }

    /* ------------------------------ правка текста и отмена ------------------------------ */
    text_hole_make(p, size) {
      if (size <= 0) return 0;
      this.t = this.t.slice(0, p) + ' '.repeat(size) + this.t.slice(p);
      return 0;
    }
    text_hole_delete(p, q, undo) {
      let src = q + 1;
      let dest = p;
      if (q < p) {
        src = p + 1;
        dest = q;
      }
      const hole_size = q - p + 1;
      switch (undo) {
        case ALLOW_UNDO:
          this.undo_push(p, hole_size, UNDO_DEL);
          break;
        case ALLOW_UNDO_CHAIN:
          this.undo_push(p, hole_size, UNDO_DEL_CHAIN);
          break;
        case ALLOW_UNDO_QUEUED:
          this.undo_push(p, hole_size, UNDO_DEL_QUEUED);
          break;
      }
      this.modified_count--;
      const end = this.end;
      if (src < 0 || src > end) return dest;
      if (dest < 0 || dest >= end) return dest;
      this.modified_count++;
      const newEnd = end - hole_size;
      if (src >= end) this.t = this.t.slice(0, Math.max(0, newEnd));
      else this.t = (this.t.slice(0, dest) + this.t.slice(src)).slice(0, Math.max(0, newEnd));
      if (dest >= this.end) dest = this.end - 1;
      if (this.end <= 0) dest = 0;
      return dest;
    }
    undo_queue_commit() {
      if (this.undo_q > 0) {
        const data = this.undo_queue.slice(UNDO_QUEUE_MAX - this.undo_q).join('');
        this.undo_push({ data }, this.undo_q, this.undo_queue_state | UNDO_USE_SPOS);
        this.undo_queue_state = UNDO_EMPTY;
        this.undo_q = 0;
      }
    }
    flush_undo_data() {
      this.undo_stack = [];
    }
    undo_push(src, length, u_type) {
      const use_spos = u_type & UNDO_USE_SPOS;
      switch (u_type) {
        case UNDO_EMPTY:
          return;
        case UNDO_DEL_QUEUED:
          if (length !== 1) return;
          switch (this.undo_queue_state) {
            case UNDO_EMPTY:
              this.undo_queue_state = UNDO_DEL;
            // fall through
            case UNDO_DEL:
              this.undo_queue_spos = src;
              this.undo_q++;
              this.undo_queue[UNDO_QUEUE_MAX - this.undo_q] = this.t[src];
              if (this.undo_q === UNDO_QUEUE_MAX) this.undo_queue_commit();
              return;
            case UNDO_INS:
              this.undo_queue_commit();
              this.undo_push(src, length, UNDO_DEL_QUEUED);
              return;
          }
          break;
        case UNDO_INS_QUEUED:
          if (length < 1) return;
          switch (this.undo_queue_state) {
            case UNDO_EMPTY:
              this.undo_queue_state = UNDO_INS;
              this.undo_queue_spos = src;
            // fall through
            case UNDO_INS:
              while (length--) {
                this.undo_q++;
                if (this.undo_q === UNDO_QUEUE_MAX) this.undo_queue_commit();
              }
              return;
            case UNDO_DEL:
              this.undo_queue_commit();
              this.undo_push(src, length, UNDO_INS_QUEUED);
              return;
          }
          break;
      }
      u_type &= ~UNDO_USE_SPOS;
      const e = { start: 0, length, u_type, text: '' };
      if (u_type === UNDO_DEL || u_type === UNDO_DEL_CHAIN) {
        if (length === this.end) length--;
        e.length = length;
        e.text = typeof src === 'object' ? src.data.slice(0, Math.max(0, length)) : this.t.substr(src, Math.max(0, length));
      }
      e.start = use_spos ? this.undo_queue_spos : typeof src === 'object' ? 0 : src;
      this.undo_stack.push(e);
      this.modified_count++;
    }
    undo_push_insert(p, len, undo) {
      switch (undo) {
        case ALLOW_UNDO:
          this.undo_push(p, len, UNDO_INS);
          break;
        case ALLOW_UNDO_CHAIN:
          this.undo_push(p, len, UNDO_INS_CHAIN);
          break;
        case ALLOW_UNDO_QUEUED:
          this.undo_push(p, len, UNDO_INS_QUEUED);
          break;
      }
    }
    undo_pop() {
      for (;;) {
        this.undo_queue_commit();
        const e = this.undo_stack[this.undo_stack.length - 1];
        if (!e) {
          this.status_line('Already at oldest change');
          return;
        }
        switch (e.u_type) {
          case UNDO_DEL:
          case UNDO_DEL_CHAIN:
            this.text_hole_make(e.start, e.length);
            this.t = this.t.slice(0, e.start) + e.text + this.t.slice(e.start + e.length);
            this.status_line('Undo [' + this.modified_count + '] restored ' + e.length + ' chars at position ' + e.start);
            break;
          case UNDO_INS:
          case UNDO_INS_CHAIN:
            this.text_hole_delete(e.start, e.start - 1 + e.length, NO_UNDO);
            this.status_line('Undo [' + this.modified_count + '] deleted ' + e.length + ' chars at position ' + e.start);
            break;
        }
        let repeat = false;
        if (e.u_type === UNDO_DEL || e.u_type === UNDO_INS) {
          this.dot = e.start;
          this.refresh(false);
        } else repeat = true;
        this.undo_stack.pop();
        this.modified_count--;
        if (!repeat) return;
      }
    }

    /* ------------------------------ движение ------------------------------ */
    dot_left() {
      this.undo_queue_commit();
      if (this.dot > 0 && this.cc(this.dot - 1) !== 10) this.dot--;
    }
    dot_right() {
      this.undo_queue_commit();
      if (this.dot < this.end - 1 && this.cc(this.dot) !== 10) this.dot++;
    }
    dot_begin() {
      this.undo_queue_commit();
      this.dot = this.begin_line(this.dot);
    }
    dot_end() {
      this.undo_queue_commit();
      this.dot = this.end_line(this.dot);
    }
    move_to_col(p, l) {
      p = this.begin_line(p);
      let co = 0;
      for (;;) {
        if (this.cc(p) === 10) break;
        co = this.next_column(this.cc(p), co);
        if (!(co <= l)) break;
        const old = p;
        p++;
        if (!(old < this.end)) break;
      }
      return p;
    }
    dot_next() {
      this.undo_queue_commit();
      this.dot = this.next_line(this.dot);
    }
    dot_prev() {
      this.undo_queue_commit();
      this.dot = this.prev_line(this.dot);
    }
    dot_skip_over_ws() {
      while (isspace(this.cc(this.dot)) && this.cc(this.dot) !== 10 && this.dot < this.end - 1) this.dot++;
    }
    dot_to_char(cmd) {
      let q = this.dot;
      const dir = islower(cmd) ? FORWARD : BACK;
      if (this.last_search_char === 0) return;
      do {
        do {
          q += dir;
          if ((dir === FORWARD ? q > this.end - 1 : q < 0) || this.cc(q) === 10) {
            this.indicate_error();
            return;
          }
        } while (this.cc(q) !== (this.last_search_char & 0xff));
      } while (--this.cmdcnt > 0);
      this.dot = q;
      if (cmd === 116) this.dot_left();
      else if (cmd === 84) this.dot_right();
    }
    dot_scroll(cnt, dir) {
      this.undo_queue_commit();
      for (; cnt > 0; cnt--) this.screenbegin = dir < 0 ? this.prev_line(this.screenbegin) : this.next_line(this.screenbegin);
      if (this.dot < this.screenbegin) this.dot = this.screenbegin;
      const q = this.end_screen();
      if (this.dot > q) this.dot = this.begin_line(q);
      this.dot_skip_over_ws();
    }
    bound_dot(p) {
      if (p >= this.end && this.end > 0) {
        p = this.end - 1;
        this.indicate_error();
      }
      if (p < 0) {
        p = 0;
        this.indicate_error();
      }
      return p;
    }
    start_new_cmd_q(c) {
      this.dotcnt = this.cmdcnt || 1;
      this.lmc = [c];
      this.adding2q = 1;
    }
    end_cmd_q() {
      this.YDreg = 26;
      this.adding2q = 0;
    }
    yank_delete(start, stop, buftype, yf, undo) {
      if (start > stop) [start, stop] = [stop, start];
      if (buftype === PARTIAL && this.cc(start) === 10) return start;
      let p = start;
      this.text_yank(start, stop, this.YDreg, buftype);
      if (yf === YANKDEL) p = this.text_hole_delete(start, stop, undo);
      return p;
    }
    /** Прочитать файл в буфер с позиции p; −1 — не прочитан. */
    file_insert(fn, p, initial) {
      let cnt = -1;
      if (p < 0) p = 0;
      if (p > this.end) p = this.end;
      const io = this.io;
      const name = fromBytes(fn);
      const text = io.read ? io.read(name) : null;
      const dir = io.isDir && io.isDir(name);
      if (text == null && !dir) {
        if (!initial) this.msg("'" + fn + "' No such file or directory", true);
        return cnt;
      }
      if (dir) this.msg("'" + fn + "' is not a regular file", true);
      else {
        const b = toBytes(text);
        this.text_hole_make(p, b.length);
        this.t = this.t.slice(0, p) + b + this.t.slice(p + b.length);
        cnt = b.length;
        this.undo_push_insert(p, b.length, ALLOW_UNDO);
      }
      if (initial && io.canWrite && io.canWrite(name)) this.readonly_mode |= 1;
      return cnt;
    }
    find_pair(p, c) {
      const braces = '()[]{}';
      let dir = braces.indexOf(chr(c));
      dir ^= 1;
      const match = braces.charCodeAt(dir);
      dir = ((dir & 1) << 1) - 1;
      let level = 1;
      for (;;) {
        p += dir;
        if (p < 0 || p >= this.end) return null;
        if (this.cc(p) === c) level++;
        if (this.cc(p) === match) {
          level--;
          if (level === 0) return p;
        }
      }
    }
    showmatching(p) {
      const q = this.find_pair(p, this.cc(p));
      if (q === null) this.indicate_error();
      else {
        // курсор на мгновение встаёт на парную скобку (mysleep(40)) и возвращается
        const save = this.dot;
        this.dot = q;
        this.refresh(false);
        this.dot = save;
        this.refresh(false);
      }
    }
    stupid_insert(p, c) {
      this.text_hole_make(p, 1);
      this.setc(p, c);
      return 0;
    }
    indent_len(p) {
      let r = p;
      while (r < this.end - 1 && isblank(this.cc(r))) r++;
      return r - p;
    }
    *char_insert(p, c, undo) {
      let bol = this.begin_line(p);
      const autoindent = this.vi_setops & VI_AUTOINDENT;
      const expandtab = this.vi_setops & VI_EXPANDTAB;
      let len;
      let col;
      if (c === 22) {
        p += this.stupid_insert(p, 94);
        this.refresh(false);
        c = yield* this.get_one_char();
        this.setc(p, c);
        this.undo_push_insert(p, 1, undo);
        p++;
      } else if (c === 27) {
        this.cmd_mode = 0;
        this.undo_queue_commit();
        this.cmdcnt = 0;
        this.end_cmd_q();
        this.last_status_cksum = 0;
        if (this.dot > 0 && this.cc(p - 1) !== 10) p--;
        if (autoindent) {
          len = this.indent_len(bol);
          col = this.get_column(bol + len);
          if (len && col === this.indentcol && this.cc(bol + len) === 10) {
            this.text_hole_delete(bol, bol + len - 1, undo);
            p = bol;
          }
        }
      } else if (c === 4) {
        let r = bol + this.indent_len(bol);
        const prev = this.prev_tabstop(this.get_column(r));
        while (r > bol && this.get_column(r) > prev) {
          if (p > bol) p--;
          r--;
          r = this.text_hole_delete(r, r, ALLOW_UNDO_QUEUED);
        }
        if (autoindent && this.indentcol && r === this.end_line(p)) {
          this.indentcol = this.get_column(p);
          return p;
        }
      } else if (c === 9 && expandtab) {
        col = this.get_column(p);
        col = this.next_tabstop(col) - col + 1;
        while (col--) {
          this.undo_push_insert(p, 1, undo);
          p += 1 + this.stupid_insert(p, 32);
        }
      } else if (isbackspace(c)) {
        if (this.cmd_mode === 2) {
          if (p > this.rstart) {
            p--;
            this.undo_pop();
          }
        } else if (p > 0) {
          p--;
          p = this.text_hole_delete(p, p, ALLOW_UNDO_QUEUED);
        }
      } else {
        if (c === 13) c = 10;
        if (c === 10) this.undo_queue_commit();
        this.undo_push_insert(p, 1, undo);
        p += 1 + this.stupid_insert(p, c);
        if (this.vi_setops & VI_SHOWMATCH && strchr(')]}', c) && (c & 0xff) !== 0) this.showmatching(p - 1);
        if (autoindent && c === 10) {
          if (this.newindent < 0) {
            bol = this.prev_line(p);
            len = this.indent_len(bol);
            col = this.get_column(bol + len);
            if (len && col === this.indentcol) {
              // предыдущая строка — только автоотступ: перенести его на новую строку
              this.t = this.t.slice(0, bol) + '\n' + this.t.slice(bol, bol + len) + this.t.slice(bol + len + 1);
              return p;
            }
          } else {
            if (p !== this.end - 1) p--;
            col = this.newindent;
          }
          if (col) {
            this.indentcol = this.cmd_mode !== 0 ? col : 0;
            let ntab;
            let nspc;
            if (expandtab) {
              ntab = 0;
              nspc = col;
            } else {
              ntab = Math.floor(col / this.tabstop);
              nspc = col % this.tabstop;
            }
            this.text_hole_make(p, ntab + nspc);
            this.undo_push_insert(p, ntab + nspc, undo);
            this.t = this.t.slice(0, p) + '\t'.repeat(ntab) + ' '.repeat(nspc) + this.t.slice(p + ntab + nspc);
            return p + ntab + nspc;
          }
        }
      }
      this.indentcol = 0;
      return p;
    }
    update_filename(fn) {
      if (fn == null) return;
      if (this.current_filename == null || fn !== this.current_filename) {
        this.alt_filename = this.current_filename;
        this.current_filename = fn;
      }
    }
    init_filename(fn) {
      if (this.current_filename == null) this.current_filename = fn;
      else this.alt_filename = fn;
    }
    *init_text_buffer(fn) {
      this.t = '';
      this.screenbegin = this.dot = 0;
      this.update_filename(fn);
      const rc = fn == null ? -1 : this.file_insert(fn, 0, 1);
      // 1.36.1: строка-заглушка только у нового файла; с 1.37 — и у пустого, и у файла без \n в конце
      if (this.v137 ? rc <= 0 || this.cc(this.end - 1) !== 10 : rc < 0) yield* this.char_insert(this.v137 ? this.end : 0, 10, NO_UNDO);
      this.flush_undo_data();
      this.modified_count = 0;
      this.last_modified_count = -1;
      this.mark = new Array(28).fill(null);
      return rc;
    }
    string_insert(p, s, undo) {
      this.undo_push_insert(p, s.length, undo);
      this.text_hole_make(p, s.length);
      this.t = this.t.slice(0, p) + s + this.t.slice(p + s.length);
      return 0;
    }
    /** Записать байты first..last в файл: число записанных байтов, −1 — ошибка (errno в lastErr), −2 — нет имени. */
    file_write(fn, first, last) {
      if (fn == null) {
        this.msg('No current filename', true);
        return -2;
      }
      const cnt = last - first + 1;
      const data = this.t.slice(first, first + Math.max(0, cnt));
      const err = this.io.write ? this.io.write(fromBytes(fn), fromBytes(data)) : 'Read-only file system';
      if (err) {
        this.errno = err;
        return -1;
      }
      this.writes++;
      this.lastWrite = { path: fromBytes(fn), text: fromBytes(data) };
      return data.length;
    }

    /* ------------------------------ поиск ------------------------------ */
    /** Поиск образца с p: dir_and_range = (направление << 1) | FULL/LIMITED. */
    char_search(p, pat, dir_and_range) {
      const ic = this.vi_setops & VI_IGNORECASE;
      const range = dir_and_range & 1;
      const end = this.end;
      if (this.regex) {
        let re;
        try {
          re = breToRe(pat, ic, true);
        } catch (e) {
          this.msg("bad search pattern '" + pat + "': " + e.message, true);
          return p;
        }
        let q = end - 1;
        if (range === LIMITED) q = this.next_line(p);
        if (dir_and_range < 0) {
          q = 0;
          if (range === LIMITED) q = this.prev_line(p);
        }
        const rng = q - p;
        let size;
        let start;
        if (rng < 0) {
          size = -rng;
          start = size;
        } else {
          size = rng;
          start = 0;
        }
        let base = p - start;
        if (base < 0) base = 0;
        const str = this.t.slice(base, base + size);
        const test = (pos) => {
          re.lastIndex = pos;
          const m = re.exec(str);
          return m && m.index === pos ? pos : -1;
        };
        if (rng >= 0) {
          for (let pos = start; pos <= Math.min(start + rng, str.length); pos++) if (test(pos) >= 0) return base + pos;
        } else {
          for (let pos = Math.min(start, str.length); pos >= 0; pos--) if (test(pos) >= 0) return base + pos;
        }
        return null;
      }
      const len = pat.length;
      const same = (i) => {
        for (let k = 0; k < len; k++) {
          let a = this.cc(i + k);
          let b = pat.charCodeAt(k);
          if (ic) {
            if (isupper(a)) a += 32;
            if (isupper(b)) b += 32;
          }
          if (a !== b) return false;
          if (a === 0) return true;
        }
        return true;
      };
      if (dir_and_range > 0) {
        let stop = end - 1;
        if (range === LIMITED) stop = this.next_line(p);
        for (let start = p; start < stop; start++) if (same(start)) return start;
      } else {
        let stop = 0;
        if (range === LIMITED) stop = this.prev_line(p);
        for (let start = p - len; start >= stop; start--) if (same(start)) return start;
      }
      return null;
    }

    /* ------------------------------ команды «:» ------------------------------ */
    get_one_address(s, i) {
      let num;
      let sign = 0;
      let addr = this.count_lines(0, this.dot);
      let got = false;
      const at = (k) => s.charCodeAt(k) || 0;
      for (;;) {
        const c = at(i);
        if (isblank(c)) {
          if (got) {
            addr += sign;
            sign = 0;
          }
          i++;
        } else if (!got && c === 46) {
          i++;
          got = true;
        } else if (!got && c === 36) {
          i++;
          addr = this.count_lines(0, this.end - 1);
          got = true;
        } else if (!got && c === 39) {
          i++;
          let m = at(i) | 0;
          if (isupper(m)) m += 32;
          i++;
          let q = null;
          if (m >= 97 && m <= 122) q = this.mark[m - 97];
          if (q === null) {
            this.msg('Mark not set', true);
            return null;
          }
          addr = this.count_lines(0, q);
          got = true;
        } else if (!got && (c === 47 || c === 63)) {
          let j = s.indexOf(chr(c), i + 1);
          if (j < 0) j = s.length;
          if (i + 1 !== j) this.last_search_pattern = s.slice(i, j);
          i = j;
          if (at(i) === c) i++;
          let q;
          let dir;
          if (c === 47) {
            q = this.next_line(this.dot);
            dir = (FORWARD << 1) | FULL;
          } else {
            q = this.begin_line(this.dot);
            dir = (BACK << 1) | FULL;
          }
          q = this.char_search(q, this.last_search_pattern.slice(1), dir);
          if (q === null) {
            q = this.char_search(dir > 0 ? 0 : this.end - 1, this.last_search_pattern.slice(1), dir);
            if (q === null) {
              this.msg('Pattern not found', true);
              return null;
            }
          }
          addr = this.count_lines(0, q);
          got = true;
        } else if (isdigit(c)) {
          num = 0;
          while (isdigit(at(i))) num = num * 10 + at(i++) - 48;
          if (!got) {
            addr = num;
            got = true;
          } else addr += sign >= 0 ? num : -num;
          sign = 0;
        } else if (c === 45 || c === 43) {
          if (!got) got = true;
          else addr += sign;
          sign = at(i++) === 45 ? -1 : 1;
        } else {
          addr += sign;
          break;
        }
      }
      return { i, addr, valid: got };
    }
    get_address(s, i, st) {
      let state = 0;
      const save_dot = this.dot;
      for (;;) {
        const c = s.charCodeAt(i) || 0;
        if (isblank(c)) i++;
        else if (state === 0 && c === 37) {
          i++;
          st.b = 1;
          st.e = this.count_lines(0, this.end - 1);
          st.got = 3;
          state = 1;
        } else if (state === 0) {
          const r = this.get_one_address(s, i);
          if (r === null) {
            i = null;
            break;
          }
          i = r.i;
          const n = s.charCodeAt(i) || 0;
          if (!(r.valid || n === 44 || n === 59 || st.got & 1)) break;
          st.b = st.e;
          st.e = r.addr;
          st.got = (st.got << 1) | 1;
          state = 1;
        } else if (state === 1 && (c === 44 || c === 59)) {
          if (c === 59) this.dot = this.find_line(st.e);
          i++;
          state = 0;
        } else break;
      }
      this.dot = save_dot;
      return i;
    }
    setops(args, flg_no) {
      const eq = args.indexOf('=');
      const name = (eq >= 0 ? args.slice(0, eq) : args).slice(flg_no);
      let index = OPTS.indexOf(name);
      if (index < 0) return this.msg('bad option: ' + args, true);
      index = 1 << (index >> 1);
      if (index & VI_TABSTOP) {
        if (eq < 0 || flg_no) return this.msg('bad option: ' + args, true);
        const t = /^\d+$/.test(args.slice(eq + 1)) ? Number(args.slice(eq + 1)) : -1;
        if (t <= 0 || t > MAX_TABSTOP) return this.msg('bad option: ' + args, true);
        this.tabstop = t;
        return;
      }
      if (eq >= 0) return this.msg('bad option: ' + args, true);
      if (flg_no) this.vi_setops &= ~index;
      else this.vi_setops |= index;
    }
    expand_args(args) {
      let out = '';
      for (let k = 0; k < args.length; k++) {
        const c = args[k];
        if (c === '%' || c === '#') {
          const rep = c === '%' ? this.current_filename : this.alt_filename;
          if (rep == null) {
            this.msg('No previous filename', true);
            return null;
          }
          out += rep;
        } else if (c === '\\' && k + 1 < args.length) out += args[++k];
        else out += c;
      }
      return out;
    }
    /** Подставить группы \0–\9 в замену (только сборка с регулярными выражениями; & — обычный символ). */
    regexRepl(m, R) {
      let r = '';
      for (let k = 0; k < R.length; k++) {
        let ch = R[k];
        if (ch === '\\') {
          ch = R[++k];
          if (ch === undefined) break;
          if (/[0-9]/.test(ch) && m[Number(ch)] !== undefined) {
            r += m[Number(ch)];
            continue;
          }
        }
        r += ch;
      }
      return r;
    }
    *colon(buf) {
      let i = 0;
      while (buf[i] === ':') i++;
      while (isblank(buf.charCodeAt(i))) i++;
      buf = buf.slice(i);
      const ret = () => {
        this.dot = this.bound_dot(this.dot);
      };
      if (!buf.length || buf[0] === '"') return ret();
      let li = this.count_lines(0, this.end - 1);
      let fn = this.current_filename;
      const st = { b: -1, e: -1, got: 0 };
      const at = this.get_address(buf, 0, st);
      if (at === null) return ret();
      buf = buf.slice(at);
      let b = st.b;
      let e = st.e;
      const got = st.got;
      const GOT_ADDRESS = got & 1;
      const GOT_RANGE = (got & 3) === 3;
      let cmd = buf;
      let k = 0;
      while (k < cmd.length && !isspace(cmd.charCodeAt(k))) k++;
      let a = k;
      while (isblank(cmd.charCodeAt(a))) a++;
      const args = cmd.slice(a);
      cmd = cmd.slice(0, k);
      let useforce = false;
      if (cmd.length && cmd[cmd.length - 1] === '!') {
        useforce = true;
        cmd = cmd.slice(0, -1);
      }
      let q;
      let r;
      if (!GOT_ADDRESS) {
        q = 0;
        r = this.end - 1;
      } else {
        if (e < 0 || e > li) {
          this.msg('Invalid range', true);
          return ret();
        }
        q = r = this.find_line(e);
        if (!GOT_RANGE) {
          r = this.end_line(q);
          li = 1;
        } else {
          if (b < 0 || b > li || b > e) {
            this.msg('Invalid range', true);
            return ret();
          }
          q = this.find_line(b);
          r = this.end_line(r);
          li = e - b + 1;
        }
      }
      const n = cmd.length;
      const is = (word) => n > 0 && word.startsWith(cmd);
      if (n === 0) {
        if (e >= 0) {
          this.dot = this.find_line(e);
          this.dot_skip_over_ws();
        }
      } else if (cmd[0] === '!') {
        const exp = this.expand_args(buf.slice(1));
        if (exp === null) return ret();
        this.go_bottom_and_clear_to_eol();
        this.cookmode();
        const res = this.io.shell ? this.io.shell(fromBytes(exp)) : { out: 'sh: can\'t run\n', code: 127 };
        this.write1(toBytes(res.out || ''));
        // system() возвращает статус wait(): код выхода, сдвинутый на 8 бит
        if (res.code) this.write1('\nshell returned ' + res.code * 256 + '\n\n');
        this.rawmode();
        yield* this.Hit_Return();
      } else if (cmd[0] === '=' && n === 1) {
        if (!GOT_ADDRESS) e = this.count_lines(0, this.dot);
        this.status_line(String(e));
      } else if (is('delete')) {
        if (!GOT_ADDRESS) {
          q = this.begin_line(this.dot);
          r = this.end_line(this.dot);
        }
        this.dot = this.yank_delete(q, r, WHOLE, YANKDEL, ALLOW_UNDO);
        this.dot_skip_over_ws();
      } else if (is('edit')) {
        if (this.modified_count && !useforce) {
          this.msg('No write since last change (:' + cmd + '! overrides)', true);
          return ret();
        }
        if (args.length) {
          fn = this.expand_args(args);
          if (fn === null) return ret();
        } else if (this.current_filename == null) {
          this.msg('No current filename', true);
          return ret();
        }
        const size = yield* this.init_text_buffer(fn);
        this.reg[Ureg] = null;
        this.reg[this.YDreg] = null;
        li = this.count_lines(0, this.end - 1);
        this.msg("'" + fn + "'" + (size < 0 ? ' [New file]' : '') + (this.readonly_mode ? ' [Readonly]' : '') + ' ' + li + 'L, ' + this.end + 'C');
      } else if (is('file')) {
        if (e >= 0) {
          this.msg('No address allowed on this command', true);
          return ret();
        }
        if (args.length) {
          const exp = this.expand_args(args);
          if (exp === null) return ret();
          this.update_filename(exp);
        } else this.last_status_cksum = 0;
      } else if (is('features')) {
        this.go_bottom_and_clear_to_eol();
        this.cookmode();
        this.write1('These features are available:\n\tPattern searches with / and ?\n\tLast command repeat with .\n\tLine marking with \'x\n\tNamed buffers with "x\n\tSome colon mode commands with :\n\tSettable options with ":set"\n\tSignal catching- ^C\n\tJob suspend and resume with ^Z\n\tAdapt to window re-sizes\n');
        this.rawmode();
        yield* this.Hit_Return();
      } else if (is('list')) {
        if (!GOT_ADDRESS) {
          q = this.begin_line(this.dot);
          r = this.end_line(this.dot);
        }
        this.go_bottom_and_clear_to_eol();
        this.write1('\r\n');
        for (; q <= r; q++) {
          let c = this.cc(q);
          const nop = c & 0x80 && !Isprint(c);
          if (nop) {
            c = 46;
            this.standout_start();
          }
          if (c === 10) this.write1('$\r');
          else if (c < 32 || c === 127) {
            this.write1('^');
            c = c === 127 ? 63 : c + 64;
          }
          this.write1(chr(c));
          if (nop) this.standout_end();
        }
        yield* this.Hit_Return();
      } else if (is('quit') || is('next') || is('prev')) {
        if (useforce) {
          if (cmd[0] === 'q') this.optind = this.cmdline_filecnt;
          this.editing = 0;
          return ret();
        }
        if (this.modified_count) {
          this.msg('No write since last change (:' + cmd + '! overrides)', true);
          return ret();
        }
        const left = this.cmdline_filecnt - this.optind - 1;
        if (cmd[0] === 'q' && left > 0) {
          this.msg(left + ' more file(s) to edit', true);
          return ret();
        }
        if (cmd[0] === 'n' && left <= 0) {
          this.msg('No more files to edit', true);
          return ret();
        }
        if (cmd[0] === 'p') {
          if (this.optind < 1) {
            this.msg('No previous files to edit', true);
            return ret();
          }
          this.optind -= 2;
        }
        this.editing = 0;
      } else if (is('read')) {
        if (args.length) {
          fn = this.expand_args(args);
          if (fn === null) return ret();
          this.init_filename(fn);
        } else if (this.current_filename == null) {
          this.msg('No current filename', true);
          return ret();
        }
        if (e === 0) q = 0;
        else {
          q = this.next_line(GOT_ADDRESS ? this.find_line(e) : this.dot);
          if (q === this.end - 1) ++q;
        }
        let num = this.count_lines(0, q);
        if (q === this.end) num++;
        const size = this.file_insert(fn, q, 0);
        if (size < 0) return ret();
        li = this.count_lines(q, q + size - 1);
        this.msg("'" + fn + "'" + (this.readonly_mode ? ' [Readonly]' : '') + ' ' + li + 'L, ' + size + 'C');
        this.dot = this.find_line(num);
      } else if (is('rewind')) {
        if (this.modified_count && !useforce) this.msg('No write since last change (:' + cmd + '! overrides)', true);
        else {
          this.optind = -1;
          this.editing = 0;
        }
      } else if (is('set')) {
        if (!args.length || args === 'all') {
          const o = this.vi_setops;
          this.msg((o & VI_AUTOINDENT ? '' : 'no') + 'autoindent ' + (o & VI_EXPANDTAB ? '' : 'no') + 'expandtab ' + (o & VI_ERR_METHOD ? '' : 'no') + 'flash ' + (o & VI_IGNORECASE ? '' : 'no') + 'ignorecase ' + (o & VI_SHOWMATCH ? '' : 'no') + 'showmatch tabstop=' + this.tabstop, true);
          return ret();
        }
        for (const w of args.split(/\s+/).filter(Boolean)) this.setops(w, w[0] === 'n' && w[1] === 'o' ? 2 : 0);
      } else if (cmd[0] === 's') {
        const d = buf[1];
        let F = buf.slice(2);
        const strchrB = (s, c) => {
          if (!this.regex) return s.indexOf(c);
          for (let x = 0; x < s.length; x++) {
            if (s[x] === c) return x;
            if (s[x] === '\\') {
              if (++x >= s.length) break;
            }
          }
          return -1;
        };
        if (d === undefined) {
          this.status_line(':s expression missing delimiters');
          return ret();
        }
        const ri = strchrB(F, d);
        if (ri < 0) {
          this.status_line(':s expression missing delimiters');
          return ret();
        }
        let R = F.slice(ri + 1);
        F = F.slice(0, ri);
        let gflag = 0;
        const fi = strchrB(R, d);
        if (fi >= 0) {
          gflag = R.charCodeAt(fi + 1) || 0;
          R = R.slice(0, fi);
        }
        if (F.length) this.last_search_pattern = '/' + F;
        else if (this.last_search_pattern.length < 2) {
          this.msg('No previous search', true);
          return ret();
        } else F = this.last_search_pattern.slice(1);
        if (!GOT_ADDRESS) {
          q = this.begin_line(this.dot);
          r = this.end_line(this.dot);
          b = e = this.count_lines(0, q);
        } else if (!GOT_RANGE) b = e;
        let subs = 0;
        let last_line = 0;
        let lines = 0;
        let re = null;
        let undo = 0;
        if (this.regex) {
          try {
            re = breToRe(F, this.vi_setops & VI_IGNORECASE, false);
            re = new RegExp(re.source, re.flags.replace('m', '').replace('g', ''));
          } catch (err) {
            this.status_line(':s bad search pattern');
            return ret();
          }
        }
        for (let ln = b; ln <= e; ln++) {
          let ls = q;
          let guard = 0;
          for (;;) {
            let found;
            let len_F;
            let rep;
            if (re) {
              const el = this.end_line(q);
              const m = re.exec(this.t.slice(q, el));
              if (!m) found = null;
              else {
                found = q + m.index;
                len_F = m[0].length;
                rep = this.regexRepl(m, R);
              }
            } else {
              found = this.char_search(q, F, (FORWARD << 1) | LIMITED);
              len_F = F.length;
              rep = R;
            }
            if (found === null || found === undefined) break;
            const len_R = rep.length;
            if (len_F) this.text_hole_delete(found, found + len_F - 1, (re ? undo++ : subs) ? ALLOW_UNDO_CHAIN : ALLOW_UNDO);
            if (len_R) this.string_insert(found, rep, (re ? undo++ : 1) ? ALLOW_UNDO_CHAIN : ALLOW_UNDO);
            if (len_F || len_R) {
              this.dot = ls;
              subs++;
              if (last_line !== ln) {
                last_line = ln;
                ++lines;
              }
            }
            // у настоящего vi пустое совпадение с /g зацикливается; эмулятор останавливается
            if (gflag === 103 && found + len_R < this.end_line(ls) && ++guard < 10000) {
              q = found + len_R;
              continue;
            }
            break;
          }
          q = this.next_line(ls);
        }
        if (subs === 0) this.msg('No match', true);
        else {
          this.dot_skip_over_ws();
          if (subs > 1) this.status_line(subs + ' substitutions on ' + lines + ' lines');
        }
      } else if (is('version')) {
        this.status_line(this.version);
      } else if (is('write') || cmd === 'wq' || cmd === 'wn' || cmd === 'x') {
        if (args.length) {
          const exp = this.expand_args(args);
          if (exp === null) return ret();
          if (!useforce && (fn == null || fn !== exp) && this.io.exists && this.io.exists(fromBytes(exp))) {
            this.msg('File exists (:w! overrides)', true);
            return ret();
          }
          fn = exp;
          this.init_filename(fn);
        } else if (this.readonly_mode && !useforce && fn != null) {
          this.msg("'" + fn + "' is read only", true);
          return ret();
        }
        let size;
        let l;
        if (this.modified_count !== 0 || cmd[0] !== 'x') {
          size = r - q + 1;
          l = this.file_write(fn, q, r);
        } else {
          size = 0;
          l = 0;
        }
        if (l < 0) {
          if (l === -1) this.msg("'" + fn + "' " + this.errno, true);
        } else {
          li = this.count_lines(q, q + l - 1);
          this.msg("'" + fn + "' " + li + 'L, ' + l + 'C');
          if (l === size) {
            if (q === 0 && q + l === this.end) {
              this.modified_count = 0;
              this.last_modified_count = -1;
            }
            if (cmd[1] === 'n') this.editing = 0;
            else if (cmd[0] === 'x' || cmd[1] === 'q') {
              const left = this.cmdline_filecnt - this.optind - 1;
              if (left > 0) {
                if (useforce) this.optind = this.cmdline_filecnt;
                else {
                  this.msg(left + ' more file(s) to edit', true);
                  return ret();
                }
              }
              this.editing = 0;
            }
          }
        }
      } else if (is('yank')) {
        if (!GOT_ADDRESS) {
          q = this.begin_line(this.dot);
          r = this.end_line(this.dot);
        }
        this.text_yank(q, r, this.YDreg, WHOLE);
        li = this.count_lines(q, r);
        this.status_line('Yank ' + li + ' lines (' + this.reg[this.YDreg].length + ' chars) into [' + this.what_reg() + ']');
      } else this.not_implemented(cmd);
      return ret();
    }

    /* ------------------------------ команды ------------------------------ */
    st_test(p, type, dir) {
      const c0 = this.cc(p);
      const ci = this.cc(p + dir);
      let c = c0;
      let test = false;
      if (type === S_BEFORE_WS) {
        c = ci;
        test = !isspace(c) || c === 10;
      }
      if (type === S_TO_WS) {
        c = c0;
        test = !isspace(c) || c === 10;
      }
      if (type === S_OVER_WS) {
        c = c0;
        test = isspace(c);
      }
      if (type === S_END_PUNCT) {
        c = ci;
        test = ispunct(c);
      }
      if (type === S_END_ALNUM) {
        c = ci;
        test = isalnum(c) || c === 95;
      }
      return [test, c];
    }
    skip_thing(p, linecnt, dir, type) {
      for (;;) {
        const [test, c] = this.st_test(p, type, dir);
        if (!test) break;
        if (c === 10 && --linecnt < 1) break;
        if (dir >= 0 && p >= this.end - 1) break;
        if (dir < 0 && p <= 0) break;
        p += dir;
      }
      return p;
    }
    at_eof(s) {
      return (s === this.end - 2 && this.cc(s + 1) === 10) || s === this.end - 1;
    }
    *find_range(cmd) {
      let p = this.dot;
      let q;
      let t;
      let buftype = -1;
      let c;
      if (cmd === 89) c = 121;
      else c = yield* this.get_motion_char();
      if ((cmd === 89 || cmd === c) && strchr('cdy><', c)) {
        buftype = WHOLE;
        if (--this.cmdcnt > 0) {
          yield* this.do_cmd(106);
          if (this.cmd_error) buftype = -1;
        }
      } else if (strchr('^%$0bBeEfFtThnN/?|{}\b\x7f', c)) {
        buftype = strchr('nN/?', c) ? MULTI : PARTIAL;
        yield* this.do_cmd(c);
        if (p === this.dot) buftype = -1;
      } else if (strchr('wW', c)) {
        buftype = MULTI;
        yield* this.do_cmd(c);
        if (this.dot > p && (!this.at_eof(this.dot) || (c === 119 && ispunct(this.cc(this.dot))))) this.dot--;
        t = this.dot;
        while (this.dot > p && isspace(this.cc(this.dot))) {
          if (this.cc(this.dot--) === 10) t = this.dot;
        }
        if (cmd !== 99 && this.dot !== t && this.cc(this.dot) !== 10) this.dot = t;
      } else if (strchr("GHL+-gjk'\r\n", c)) {
        buftype = WHOLE;
        yield* this.do_cmd(c);
        if (this.cmd_error) buftype = -1;
      } else if (c === 32 || c === 108) {
        const tmpcnt = this.cmdcnt || 1;
        buftype = PARTIAL;
        yield* this.do_cmd(c);
        if (tmpcnt === this.dot - p) this.dot--;
      }
      if (buftype === -1) {
        if (c !== 27) this.indicate_error();
        return { buftype };
      }
      q = this.dot;
      if (q < p) [p, q] = [q, p];
      if (q > p) {
        if (strchr('^0bBFThnN/?|\b\x7f', c)) q--;
        else if (strchr('{}', c)) {
          buftype = p === this.begin_line(p) && (this.cc(q) === 10 || this.at_eof(q)) ? WHOLE : MULTI;
          if (!this.at_eof(q)) {
            q--;
            if (q > p && p !== this.begin_line(p)) q--;
          }
        }
      }
      return { buftype, p, q };
    }
    *do_cmd(c) {
      const orig = { dot: this.dot };
      this.keep_index = false;
      this.cmd_error = false;
      yield* this.show_status_line();
      let label = null;
      if (![KEY.UP, KEY.DOWN, KEY.LEFT, KEY.RIGHT, KEY.HOME, KEY.END, KEY.PAGEUP, KEY.PAGEDOWN, KEY.DELETE].includes(c)) {
        if (this.cmd_mode === 2) {
          if (c === KEY.INSERT) label = 'i';
          else if (this.cc(this.dot) === 10) {
            this.cmd_mode = 1;
            this.undo_queue_commit();
          } else {
            if (1 <= c || Isprint(c)) {
              if (c !== 27 && !isbackspace(c)) this.dot = this.yank_delete(this.dot, this.dot, PARTIAL, YANKDEL, ALLOW_UNDO);
              this.dot = yield* this.char_insert(this.dot, c, ALLOW_UNDO_CHAIN);
            }
            return this.dc1(c, orig);
          }
        }
        if (!label && this.cmd_mode === 1) {
          if (c === KEY.INSERT) label = 'R';
          else {
            if (1 <= c || Isprint(c)) this.dot = yield* this.char_insert(this.dot, c, ALLOW_UNDO_QUEUED);
            return this.dc1(c, orig);
          }
        }
      }
      yield* this.sw(c, label, orig);
      return this.dc1(c, orig);
    }
    dc1(c, orig) {
      if (this.end === 0) {
        this.t = '\n';
        this.dot = 0;
      }
      if (this.dot !== this.end) this.dot = this.bound_dot(this.dot);
      if (this.dot !== orig.dot) this.check_context(c);
      if (!isdigit(c)) this.cmdcnt = 0;
      const cnt = this.dot - this.begin_line(this.dot);
      if (this.cc(this.dot) === 10 && cnt > 0 && this.cmd_mode === 0) this.dot--;
    }
    /** Большой switch из do_cmd(); label — переход goto dc_i / dc5 из режимов вставки и замены. */
    *sw(c, label, orig) {
      let p;
      let q;
      let cnt;
      let i;
      let j;
      let c1;
      let dir;
      let allow_undo = ALLOW_UNDO;
      let undo_del = UNDO_DEL;
      const dc_i = () => {
        this.newindent = -1;
        this.cmd_mode = 1;
        this.undo_queue_commit();
      };
      const dc5 = () => {
        this.cmd_mode = 2;
        this.undo_queue_commit();
        this.rstart = this.dot;
      };
      if (label === 'i') return dc_i();
      if (label === 'R') return dc5();
      const ch = c >= 0 ? String.fromCharCode(c) : null;
      // числа и стрелки
      switch (c) {
        case 0:
          return;
        case 2:
        case KEY.PAGEUP:
          return this.dot_scroll(this.rows - 2, -1);
        case 4:
          return this.dot_scroll(Math.floor((this.rows - 2) / 2), 1);
        case 5:
          return this.dot_scroll(1, 1);
        case 6:
        case KEY.PAGEDOWN:
          return this.dot_scroll(this.rows - 2, 1);
        case 7:
          this.last_status_cksum = 0;
          return;
        case 104:
        case KEY.LEFT:
        case 8:
        case 0x7f:
          do this.dot_left();
          while (--this.cmdcnt > 0);
          return;
        case 10:
        case 106:
        case KEY.DOWN:
        case 13:
        case 43: {
          q = this.dot;
          do {
            p = this.next_line(q);
            if (p === this.end_line(q)) {
              this.indicate_error();
              return;
            }
            q = p;
          } while (--this.cmdcnt > 0);
          this.dot = q;
          if (c === 13 || c === 43) this.dot_skip_over_ws();
          else {
            this.dot = this.cindex === C_END ? this.end_line(this.dot) : this.move_to_col(this.dot, this.cindex);
            this.keep_index = true;
          }
          return;
        }
        case 12:
        case 18:
          return yield* this.redrawG(true);
        case 21:
          return this.dot_scroll(Math.floor((this.rows - 2) / 2), -1);
        case 25:
          return this.dot_scroll(1, -1);
        case 27:
          if (this.cmd_mode === 0) this.indicate_error();
          this.cmd_mode = 0;
          this.undo_queue_commit();
          this.end_cmd_q();
          this.last_status_cksum = 0;
          return;
        case 32:
        case 108:
        case KEY.RIGHT:
          do this.dot_right();
          while (--this.cmdcnt > 0);
          return;
        case 34: // "
          c1 = (yield* this.get_one_char()) | 0x20;
          c1 = (c1 & 0xff) - 97;
          if (c1 >= 0 && c1 <= 25) this.YDreg = c1;
          else this.indicate_error();
          return;
        case 39: // '
          c1 = ((yield* this.get_one_char()) | 0x20) & 0xff;
          if (c1 - 97 >= 0 && c1 - 97 <= 25) {
            q = this.mark[c1 - 97];
            if (q !== null && q >= 0 && q < this.end) {
              this.dot = q;
              this.dot_begin();
              this.dot_skip_over_ws();
            } else this.indicate_error();
          } else if (c1 === 39) {
            this.dot = this.swap_context(this.dot);
            this.dot_begin();
            this.dot_skip_over_ws();
            orig.dot = this.dot;
          } else this.indicate_error();
          return;
        case 109: // m
          c1 = ((((yield* this.get_one_char()) | 0x20) & 0xff) - 97);
          if (c1 >= 0 && c1 <= 25) this.mark[c1] = this.dot;
          else this.indicate_error();
          return;
        case 80:
        case 112: {
          // P p
          p = this.reg[this.YDreg];
          if (p === null) {
            this.msg('Nothing in register ' + this.what_reg(), true);
            return;
          }
          cnt = 0;
          i = this.cmdcnt || 1;
          if (this.regtype[this.YDreg] === WHOLE) {
            if (c === 80) this.dot_begin();
            else if (this.end_line(this.dot) === this.end - 1) this.dot = this.end;
            else this.dot_next();
          } else {
            if (c === 112) this.dot_right();
            if (p.indexOf('\n') < 0) cnt = i * p.length - 1;
          }
          do {
            this.string_insert(this.dot, p, allow_undo);
            allow_undo = ALLOW_UNDO_CHAIN;
          } while (--this.cmdcnt > 0);
          this.dot += cnt;
          this.dot_skip_over_ws();
          this.yank_status('Put', p, i);
          this.end_cmd_q();
          return;
        }
        case 85: // U
          if (this.reg[Ureg] !== null) {
            p = this.begin_line(this.dot);
            q = this.end_line(this.dot);
            p = this.text_hole_delete(p, q, ALLOW_UNDO);
            p += this.string_insert(p, this.reg[Ureg], ALLOW_UNDO_CHAIN);
            this.dot = p;
            this.dot_skip_over_ws();
            this.yank_status('Undo', this.reg[Ureg], 1);
          }
          return;
        case 117: // u
          return this.undo_pop();
        case 36:
        case KEY.END:
          for (;;) {
            this.dot = this.end_line(this.dot);
            if (--this.cmdcnt <= 0) break;
            this.dot_next();
          }
          this.cindex = C_END;
          this.keep_index = true;
          return;
        case 37: // %
          for (q = this.dot; q < this.end && this.cc(q) !== 10; q++) {
            if ('()[]{}'.indexOf(chr(this.cc(q))) >= 0 && this.cc(q)) {
              p = this.find_pair(q, this.cc(q));
              if (p === null) this.indicate_error();
              else this.dot = p;
              break;
            }
          }
          if (this.cc(q) === 10) this.indicate_error();
          return;
        case 102:
        case 70:
        case 116:
        case 84:
          this.last_search_char = yield* this.get_one_char();
          this.last_search_cmd = c;
        // fall through
        case 59:
        case 44:
          return this.dot_to_char(c !== 44 ? this.last_search_cmd : this.last_search_cmd ^ 0x20);
        case 46: // .
          if (this.lmc.length !== 0) {
            if (this.cmdcnt) this.dotcnt = this.cmdcnt;
            const lmc = [];
            for (const x of this.lmc) {
              if (!x) break;
              lmc.push(x);
            }
            this.ioq = [...String(this.dotcnt)].map((d) => d.charCodeAt(0)).concat(lmc);
            this.ioqPos = 0;
          }
          return;
        case 78: // N
          dir = this.last_search_pattern[0] === '/' ? BACK : FORWARD;
          return this.dc4(dir);
        case 63:
        case 47: {
          // ? /
          q = yield* this.get_input_line(chr(c));
          if (!q.length) return;
          if (q.length === 1) {
            if (this.last_search_pattern.length) this.last_search_pattern = chr(c) + this.last_search_pattern.slice(1);
          } else this.last_search_pattern = q;
          dir = this.last_search_pattern[0] === '/' ? FORWARD : BACK;
          return this.dc4(dir);
        }
        case 110: // n
          dir = this.last_search_pattern[0] === '/' ? FORWARD : BACK;
          return this.dc4(dir);
        case 123:
        case 125: {
          // { }
          dir = c === 125 ? FORWARD : BACK;
          do {
            let skip = true;
            let found = false;
            while (dir === FORWARD ? this.dot < this.end - 1 : this.dot > 0) {
              if (this.cc(this.dot) === 10 && this.cc(this.dot + dir) === 10) {
                if (!skip) {
                  if (dir === FORWARD) ++this.dot;
                  found = true;
                  break;
                }
              } else skip = false;
              this.dot += dir;
            }
            if (!found) return this.end_cmd_q();
          } while (--this.cmdcnt > 0);
          return;
        }
        case 48:
        case 49:
        case 50:
        case 51:
        case 52:
        case 53:
        case 54:
        case 55:
        case 56:
        case 57:
          if (c === 48 && this.cmdcnt < 1) this.dot_begin();
          else this.cmdcnt = this.cmdcnt * 10 + (c - 48);
          return;
        case 58: {
          // :
          p = yield* this.get_input_line(':');
          return yield* this.colon(p);
        }
        case 60:
        case 62: {
          // < >
          cnt = this.count_lines(0, this.dot);
          const fr = yield* this.find_range(c);
          if (fr.buftype === -1) return this.end_cmd_q();
          i = this.count_lines(fr.p, fr.q);
          for (p = this.begin_line(fr.p); i > 0; i--, p = this.next_line(p)) {
            if (c === 60) {
              if (this.cc(p) === 9) this.text_hole_delete(p, p, allow_undo);
              else if (this.cc(p) === 32) {
                for (j = 0; this.cc(p) === 32 && j < this.tabstop; j++) {
                  this.text_hole_delete(p, p, allow_undo);
                  allow_undo = ALLOW_UNDO_CHAIN;
                }
              }
            } else if (p !== this.end_line(p)) {
              const g = this.char_insert(p, 9, allow_undo);
              g.next();
            }
            allow_undo = ALLOW_UNDO_CHAIN;
          }
          this.dot = this.find_line(cnt);
          this.dot_skip_over_ws();
          return this.end_cmd_q();
        }
        case 65: // A
          this.dot_end();
        // fall through
        case 97: // a
          if (this.cc(this.dot) !== 10) this.dot++;
          return dc_i();
        case 66:
        case 69:
        case 87: {
          // B E W
          dir = c === 66 ? BACK : FORWARD;
          do {
            if (c === 87 || isspace(this.cc(this.dot + dir))) {
              this.dot = this.skip_thing(this.dot, 1, dir, S_TO_WS);
              this.dot = this.skip_thing(this.dot, 2, dir, S_OVER_WS);
            }
            if (c !== 87) this.dot = this.skip_thing(this.dot, 1, dir, S_BEFORE_WS);
          } while (--this.cmdcnt > 0);
          return;
        }
        case 67:
        case 68: {
          // C D
          const save_dot = this.dot;
          this.dot = this.dollar_line(this.dot);
          this.dot = this.yank_delete(save_dot, this.dot, PARTIAL, YANKDEL, ALLOW_UNDO);
          if (c === 67) return dc_i();
          return this.end_cmd_q();
        }
        case 103: // g
          c1 = yield* this.get_one_char();
          if (c1 !== 103) {
            this.not_implemented('g' + (c1 >= 0 ? chr(c1) : '*'));
            this.cmd_error = true;
            return;
          }
          if (this.cmdcnt === 0) this.cmdcnt = 1;
        // fall through
        case 71: // G
          this.dot = this.end - 1;
          if (this.cmdcnt > 0) this.dot = this.find_line(this.cmdcnt);
          this.dot_begin();
          this.dot_skip_over_ws();
          return;
        case 72: // H
          this.dot = this.screenbegin;
          if (this.cmdcnt > this.rows - 1) this.cmdcnt = this.rows - 1;
          while (--this.cmdcnt > 0) this.dot_next();
          this.dot_begin();
          this.dot_skip_over_ws();
          return;
        case 73: // I
          this.dot_begin();
          this.dot_skip_over_ws();
        // fall through
        case 105:
        case KEY.INSERT:
          return dc_i();
        case 74: // J
          do {
            this.dot_end();
            if (this.dot < this.end - 1) {
              this.undo_push(this.dot, 1, UNDO_DEL);
              this.setc(this.dot++, 32);
              this.undo_push(this.dot - 1, 1, UNDO_INS_CHAIN);
              while (isblank(this.cc(this.dot))) this.text_hole_delete(this.dot, this.dot, ALLOW_UNDO_CHAIN);
            }
          } while (--this.cmdcnt > 0);
          return this.end_cmd_q();
        case 76: // L
          this.dot = this.end_screen();
          if (this.cmdcnt > this.rows - 1) this.cmdcnt = this.rows - 1;
          while (--this.cmdcnt > 0) this.dot_prev();
          this.dot_begin();
          this.dot_skip_over_ws();
          return;
        case 77: // M
          this.dot = this.screenbegin;
          for (cnt = 0; cnt < Math.floor((this.rows - 1) / 2); cnt++) this.dot = this.next_line(this.dot);
          this.dot_skip_over_ws();
          return;
        case 79: // O
        case 111: {
          // o
          if (c === 79) {
            this.dot_begin();
            this.newindent = this.get_column(this.dot + this.indent_len(this.dot));
          } else this.dot_end();
          this.cmd_mode = 1;
          this.dot = yield* this.char_insert(this.dot, 10, ALLOW_UNDO);
          if (c === 79 && !(this.vi_setops & VI_AUTOINDENT)) this.dot_prev();
          return dc_i();
        }
        case 82: // R
          return dc5();
        case KEY.DELETE:
          if (this.dot < this.end - 1) this.dot = this.yank_delete(this.dot, this.dot, PARTIAL, YANKDEL, ALLOW_UNDO);
          return;
        case 88:
        case 120:
        case 115: {
          // X x s
          dir = c === 88 ? -1 : 0;
          do {
            if (this.cc(this.dot + dir) !== 10) {
              if (c === 88) this.dot--;
              this.dot = this.yank_delete(this.dot, this.dot, PARTIAL, YANKDEL, allow_undo);
              allow_undo = ALLOW_UNDO_CHAIN;
            }
          } while (--this.cmdcnt > 0);
          this.end_cmd_q();
          if (c === 115) return dc_i();
          return;
        }
        case 90: {
          // Z
          c1 = yield* this.get_one_char();
          if (c1 === 81) {
            this.editing = 0;
            this.optind = this.cmdline_filecnt;
            return;
          }
          if (c1 !== 90) return this.indicate_error();
          if (this.modified_count) {
            if (this.readonly_mode && this.current_filename != null) {
              this.msg("'" + this.current_filename + "' is read only", true);
              return;
            }
            cnt = this.file_write(this.current_filename, 0, this.end - 1);
            if (cnt < 0) {
              if (cnt === -1) this.msg('Write error: ' + this.errno, true);
            } else if (cnt === this.end - 1 - 0 + 1) this.editing = 0;
          } else this.editing = 0;
          j = this.cmdline_filecnt - this.optind - 1;
          if (this.editing === 0 && j > 0) {
            this.editing = 1;
            this.modified_count = 0;
            this.last_modified_count = -1;
            this.msg(j + ' more file(s) to edit', true);
          }
          return;
        }
        case 94: // ^
          this.dot_begin();
          this.dot_skip_over_ws();
          return;
        case 98:
        case 101: {
          // b e
          dir = c === 98 ? BACK : FORWARD;
          do {
            if (this.dot + dir < 0 || this.dot + dir > this.end - 1) break;
            this.dot += dir;
            if (isspace(this.cc(this.dot))) this.dot = this.skip_thing(this.dot, c === 101 ? 2 : 1, dir, S_OVER_WS);
            if (isalnum(this.cc(this.dot)) || this.cc(this.dot) === 95) this.dot = this.skip_thing(this.dot, 1, dir, S_END_ALNUM);
            else if (ispunct(this.cc(this.dot))) this.dot = this.skip_thing(this.dot, 1, dir, S_END_PUNCT);
          } while (--this.cmdcnt > 0);
          return;
        }
        case 99:
        case 100:
        case 121:
        case 89: {
          // c d y Y
          let yf = YANKDEL;
          if (c === 121 || c === 89) yf = YANKONLY;
          const fr = yield* this.find_range(c);
          if (fr.buftype === -1) return this.end_cmd_q();
          let save_dot = 0;
          p = fr.p;
          q = fr.q;
          if (fr.buftype === WHOLE) {
            save_dot = p;
            p = this.begin_line(p);
            if (c === 99) this.newindent = this.get_column(p + this.indent_len(p));
            q = this.end_line(q);
          }
          const seq = this.yankSeq;
          this.dot = this.yank_delete(p, q, fr.buftype, yf, ALLOW_UNDO);
          const yanked = this.yankSeq !== seq; // в vi.c: reg[YDreg] != savereg — регистр выделен заново
          if (fr.buftype === WHOLE) {
            if (c === 99) {
              this.cmd_mode = 1;
              this.dot = yield* this.char_insert(this.dot, 10, ALLOW_UNDO_CHAIN);
              if (this.dot !== this.end - 1 && !(this.vi_setops & VI_AUTOINDENT)) this.dot_prev();
            } else if (c === 100) {
              this.dot_begin();
              this.dot_skip_over_ws();
            } else this.dot = save_dot;
          }
          if (c === 99) return dc_i();
          if (yanked) this.yank_status(c === 100 ? 'Delete' : 'Yank', this.reg[this.YDreg], 1);
          return this.end_cmd_q();
        }
        case 107:
        case KEY.UP:
        case 45: {
          // k -
          q = this.dot;
          do {
            p = this.prev_line(q);
            if (p === this.begin_line(q)) {
              this.indicate_error();
              return;
            }
            q = p;
          } while (--this.cmdcnt > 0);
          this.dot = q;
          if (c === 45) this.dot_skip_over_ws();
          else {
            this.dot = this.cindex === C_END ? this.end_line(this.dot) : this.move_to_col(this.dot, this.cindex);
            this.keep_index = true;
          }
          return;
        }
        case 114: {
          // r
          c1 = yield* this.get_one_char();
          if (c1 !== 27) {
            if (this.end_line(this.dot) - this.dot < (this.cmdcnt || 1)) {
              this.indicate_error();
              return this.end_cmd_q();
            }
            do {
              this.dot = this.text_hole_delete(this.dot, this.dot, allow_undo);
              allow_undo = ALLOW_UNDO_CHAIN;
              this.dot = yield* this.char_insert(this.dot, c1, allow_undo);
            } while (--this.cmdcnt > 0);
            this.dot_left();
          }
          return this.end_cmd_q();
        }
        case 119: // w
          do {
            if (isalnum(this.cc(this.dot)) || this.cc(this.dot) === 95) this.dot = this.skip_thing(this.dot, 1, FORWARD, S_END_ALNUM);
            else if (ispunct(this.cc(this.dot))) this.dot = this.skip_thing(this.dot, 1, FORWARD, S_END_PUNCT);
            if (this.dot < this.end - 1) this.dot++;
            if (isspace(this.cc(this.dot))) this.dot = this.skip_thing(this.dot, 2, FORWARD, S_OVER_WS);
          } while (--this.cmdcnt > 0);
          return;
        case 122: {
          // z
          c1 = yield* this.get_one_char();
          cnt = 0;
          if (c1 === 46) cnt = Math.floor((this.rows - 2) / 2);
          if (c1 === 45) cnt = this.rows - 2;
          this.screenbegin = this.begin_line(this.dot);
          return this.dot_scroll(cnt, -1);
        }
        case 124: // |
          this.dot = this.move_to_col(this.dot, this.cmdcnt - 1);
          return;
        case 126: // ~
          do {
            const x = this.cc(this.dot);
            if (isalpha(x)) {
              this.undo_push(this.dot, 1, undo_del);
              this.setc(this.dot, islower(x) ? x - 32 : x + 32);
              this.undo_push(this.dot, 1, UNDO_INS_CHAIN);
              undo_del = UNDO_DEL_CHAIN;
            }
            this.dot_right();
          } while (--this.cmdcnt > 0);
          return this.end_cmd_q();
        case KEY.HOME:
          return this.dot_begin();
        default:
          this.not_implemented(c >= 0 ? ch : chr(c));
          return this.end_cmd_q();
      }
    }
    dc4(dir) {
      if (this.last_search_pattern.length < 2) {
        this.msg('No previous search', true);
        return;
      }
      const pat = this.last_search_pattern.slice(1);
      do {
        let q = this.char_search(this.dot + dir, pat, (dir << 1) | FULL);
        if (q !== null) this.dot = q;
        else {
          let msg;
          q = this.char_search(dir === FORWARD ? 0 : this.end - 1, pat, (dir << 1) | FULL);
          if (q !== null) {
            this.dot = q;
            msg = dir === FORWARD ? 'search hit BOTTOM, continuing at TOP' : 'search hit TOP, continuing at BOTTOM';
          } else {
            this.cmdcnt = 0;
            msg = 'Pattern not found';
          }
          this.msg(msg, true);
        }
      } while (--this.cmdcnt > 0);
    }

    /* ------------------------------ программа ------------------------------ */
    *run_cmds(p) {
      for (const q of String(p).split('\n')) if (q.length && q.length < MAX_INPUT_LEN) yield* this.colon(toBytes(q));
    }
    *edit_file(fn) {
      this.editing = 1;
      this.rawmode();
      this.vt.resize(this.rows, this.columns);
      yield* this.init_text_buffer(fn);
      this.YDreg = 26;
      this.mark[26] = this.mark[27] = 0;
      this.crow = 0;
      this.ccol = 0;
      let sig = false;
      for (;;) {
        try {
          if (sig) this.screenbegin = this.dot = 0;
          this.cmd_mode = 0;
          this.cmdcnt = 0;
          this.offset = 0;
          this.ioq = null;
          this.adding2q = 0;
          this.inInput = this.inHit = false;
          while (this.initial_cmds.length) yield* this.run_cmds(this.initial_cmds.shift());
          yield* this.redrawG(false);
          while (this.editing > 0) {
            this.waitTop = true;
            const c = yield* this.get_one_char();
            this.waitTop = false;
            if (this.begin_line(this.dot) !== this.cur_line) {
              this.cur_line = this.begin_line(this.dot);
              this.text_yank(this.begin_line(this.dot), this.end_line(this.dot), Ureg, PARTIAL);
            }
            if (!this.adding2q && this.ioq === null && this.cmd_mode === 0 && c > 0 && c < 0x7f && strchr(modifying_cmds, c)) this.start_new_cmd_q(c);
            yield* this.do_cmd(c);
            if (!this.inq.length) {
              this.refresh(false);
              yield* this.show_status_line();
            }
          }
          break;
        } catch (e) {
          if (e !== SIGINT) throw e;
          this.waitTop = false;
          sig = true;
        }
      }
      this.go_bottom_and_clear_to_eol();
      this.cookmode();
    }
    *vi_main() {
      // $EXINIT, иначе ~/.exrc
      const env = this.io.env || {};
      let cmds = env.EXINIT != null ? env.EXINIT : null;
      if (cmds == null && this.io.read) {
        const home = this.io.home || env.HOME || '/root';
        const t = this.io.read(home.replace(/\/$/, '') + '/.exrc');
        if (t != null) cmds = t;
      }
      if (cmds != null) {
        yield* this.init_text_buffer(null);
        yield* this.run_cmds(cmds);
      }
      this.write1('\x1b[?1049h');
      this.optind = 0;
      for (;;) {
        const f = this.files[this.optind];
        yield* this.edit_file(f == null ? null : toBytes(f));
        this.optind++;
        if (this.optind >= this.cmdline_filecnt) break;
      }
      this.write1('\x1b[?1049l');
    }

    /* ------------------------------ для страницы ------------------------------ */
    get mode() {
      if (this.closed) return 'closed';
      if (this.inHit) return 'more';
      if (this.inInput) return 'cmdline';
      return this.cmd_mode === 1 ? 'insert' : this.cmd_mode === 2 ? 'replace' : 'normal';
    }
    get modified() {
      return this.modified_count !== 0;
    }
    get path() {
      return this.current_filename == null ? '' : fromBytes(this.current_filename);
    }
    /** Строки буфера (для наставника). */
    get lines() {
      const s = fromBytes(this.t);
      const a = s.split('\n');
      if (a.length > 1 && a[a.length - 1] === '') a.pop();
      return a;
    }
    title() {
      return this.current_filename == null ? 'No file' : fromBytes(this.current_filename);
    }
    modeLabel() {
      return this.cmd_mode === 1 && !this.inInput && !this.inHit ? '-- INSERT --' : this.cmd_mode === 2 && !this.inInput && !this.inHit ? '-- REPLACE --' : '';
    }
    say(text) {
      this.status_line(text);
      this.show_status_now();
    }
    summary() {
      return { path: this.path, mode: this.mode, line: this.count_lines(0, this.dot) || 1, col: this.dot - this.begin_line(this.dot) + 1, modified: this.modified, lines: this.lines.length, ft: null, kind: 'busybox' };
    }
    /** Экран терминала: строки из отрезков [текст, классы] (rev — обратный вид, cur — курсор). */
    screen() {
      const vt = this.vt;
      const rows = [];
      if (this.cheatOn) {
        const w = this.columns;
        const lines = [];
        for (const l of this.cheatOn) {
          let s = l;
          if (!s) lines.push('');
          while (s.length) {
            let cut = s.length <= w ? s.length : s.lastIndexOf(' ', w);
            if (cut <= 0) cut = Math.min(w, s.length);
            lines.push(s.slice(0, cut));
            s = s.slice(cut).replace(/^ /, s.length > cut && lines.length ? '  ' : '');
            if (s.trim() === '') s = '';
          }
        }
        for (let r = 0; r < this.rows; r++) {
          const t = lines[r] || '';
          rows.push(r === this.rows - 1 ? [[lines.length > this.rows - 1 ? '…' : '', ''], ['', 'cur']] : [[t, r === 0 ? 'rev' : '']]);
        }
        return { rows, cursorRow: this.rows - 1, mode: 'more', shape: 'block', cols: this.columns, title: this.title() };
      }
      const curOn = !this.closed;
      for (let r = 0; r < vt.rows; r++) {
        const row = [];
        for (let c = 0; c < vt.cols; c++) {
          const cell = vt.grid[r][c];
          const isCur = curOn && r === vt.r && c === vt.c;
          const k = (cell.rev ? 'rev' : '') + (isCur ? (cell.rev ? ' cur' : 'cur') : '');
          const last = row[row.length - 1];
          if (last && last[1] === k && !isCur && !last.cur) last[0] += cell.ch;
          else {
            const seg = [cell.ch, k];
            if (isCur) seg.cur = true;
            row.push(seg);
          }
        }
        // хвостовые пробелы без оформления не нужны
        const last = row[row.length - 1];
        if (last && !last[1]) last[0] = last[0].replace(/ +$/, '');
        rows.push(row);
      }
      return { rows, cursorRow: vt.r, mode: this.mode, shape: 'block', cols: this.columns, title: this.title() };
    }
    /** Экран текстом (для тестов). */
    text() {
      return this.vt.grid.map((r) => r.map((c) => c.ch).join('').replace(/ +$/, '')).join('\n');
    }
    get status() {
      return this.vt.grid[this.vt.rows - 1].map((c) => c.ch).join('').replace(/ +$/, '');
    }
  }

  /* ------------------------------ клавиши ------------------------------ */
  const NAMED = {
    Esc: [27], CR: [13], Enter: [13], Return: [13], NL: [10], BS: [127], Tab: [9], 'S-Tab': [9], Space: [32], lt: [60], Bar: [124], Bslash: [92],
    Del: [KEY.DELETE], Up: [KEY.UP], Down: [KEY.DOWN], Left: [KEY.LEFT], Right: [KEY.RIGHT], Home: [KEY.HOME], End: [KEY.END],
    PageUp: [KEY.PAGEUP], PageDown: [KEY.PAGEDOWN], Insert: [KEY.INSERT], 'C-Left': [KEY.CTRL_LEFT], 'C-Right': [KEY.CTRL_RIGHT],
    'S-Up': [KEY.UP], 'S-Down': [KEY.DOWN], 'S-Left': [KEY.LEFT], 'S-Right': [KEY.RIGHT], 'C-Home': [KEY.HOME], 'C-End': [KEY.END],
    'C-[': [27], 'C-]': [29], 'C-^': [30], 'C-\\': [28], 'C-@': [0], 'C-_': [31], 'C-Space': [0],
  };
  function keyCodes(k) {
    if (k && typeof k === 'object' && k.byte !== undefined) return [k.byte];
    k = String(k);
    if (k.length > 2 && k[0] === '<' && k[k.length - 1] === '>') {
      const name = k.slice(1, -1);
      if (NAMED[name]) return NAMED[name];
      const m = /^C-(.)$/i.exec(name);
      if (m) {
        const ch = m[1].toLowerCase();
        if (ch >= 'a' && ch <= 'z') return [ch.charCodeAt(0) - 96];
        if (ch === '?') return [127];
      }
      return [];
    }
    const b = toBytes(k);
    const out = [];
    for (let i = 0; i < b.length; i++) out.push(b.charCodeAt(i));
    return out;
  }
  function parseKeys(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '<') {
        const j = s.indexOf('>', i + 2);
        if (j > 0 && /^<[A-Za-z][\w\-[\]^@\\?]*>$|^<C-.>$/.test(s.slice(i, j + 1))) {
          out.push(s.slice(i, j + 1));
          i = j;
          continue;
        }
      }
      const cp = s.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      out.push(ch);
      i += ch.length - 1;
    }
    return out;
  }

  BusyVi.KEY = KEY;
  BusyVi.breToRe = breToRe;
  BusyVi.parseKeys = parseKeys;
  BusyVi.keyCodes = keyCodes;
  BusyVi.toBytes = toBytes;
  BusyVi.fromBytes = fromBytes;
  BusyVi.VT = VT;
  BusyVi.usage = (ver) =>
    'BusyBox v' + (ver || '1.36.1') + ' (2023-05-18 22:34:17 UTC) multi-call binary.\n\nUsage: vi [-c CMD] [-R] [-H] [FILE]...\n\nEdit FILE\n\n\t-c CMD\tInitial command to run ($EXINIT and ~/.exrc also available)\n\t-R\tRead-only\n\t-H\tList available features\n';
  BusyVi.features = 'These features are available:\n\tPattern searches with / and ?\n\tLast command repeat with .\n\tLine marking with \'x\n\tNamed buffers with "x\n\tSome colon mode commands with :\n\tSettable options with ":set"\n\tSignal catching- ^C\n\tJob suspend and resume with ^Z\n\tAdapt to window re-sizes\n';
  K.BusyVi = BusyVi;
})(typeof window !== 'undefined' ? window : globalThis);
