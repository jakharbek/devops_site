/* =====================================================================================
 * DV.app — эмулятор Kubernetes (lab/index.html).
 *
 * Слева — задачи и карта кластера, справа — терминал узла controlplane. Кластер, его
 * часы и всё, что в нём происходит, — движок DV.k8s (lab/engine/*.js); здесь только интерфейс:
 *   терминал (история, Tab, Ctrl+C, Ctrl+L, многострочный ввод и heredoc, цвета ANSI),
 *   настоящий vim (K.Vim, engine/vim.js) и nano для файлов и kubectl edit,
 *   задачи (условие, критерии, «Проверить», подсказки по одной, решение),
 *   карта кластера (то же, что видит kubectl: узлы и поды),
 *   часы кластера идут в реальном времени (tick раз в секунду, пока вкладка видна).
 * Состояние (кластер, терминал, экран, задача) хранится в localStorage: dv:lab:state;
 * решённые задачи — dv:lab:done. Ссылка на задачу: lab/#cka-dns.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV;
  const H = DV.h;
  const K = DV.k8s;
  const RU = (s, v) => (K.RU ? K.RU(s, v) : s); // перевод: lab/engine/i18n.js
  const doc = root.document;
  const TASKS = K.tasks.list;
  const byId = (id) => TASKS.find((t) => t.id === id) || (AI && AI.get(id)) || (D && /^kd:/.test(id || '') && D.task(id)) || (VD && /^vd:/.test(id || '') && VD.task(id)) || null;
  // тренажёры по командам kubectl (engine/drills.js) — только на русском, как справочник kubectl/
  const D = K.drills && K.i18n.lang === 'ru' ? K.drills : null;
  // тренажёр vim и vi (engine/vimdrills.js) — на трёх языках
  const VD = K.vimdrills || null;
  /** Семья тренажёра по цели: kubectl (get, rollout/undo) или vim и vi (vim/edit, vi/busybox). */
  const famOf = (id) => (VD && VD.BY[id] ? VD : D && D.BY[id] ? D : null);
  /** Название цели тренажёра: «kubectl rollout undo», «vim · Поиск и замена». */
  const dname = (id) => {
    const F = famOf(id);
    if (F && F === VD) return VD.BY[id].parent ? VD.label(id) : VD.title(id);
    return F ? 'kubectl ' + F.BY[id].path : id;
  };
  /** Подготовить кластер к задаче: у тренажёров журналы kubectl и редакторов начинаются с чистого листа. */
  const prep = (t, seed) => (t.drill && famOf(t.drill) ? famOf(t.drill).prepare(t, seed) : K.tasks.prepare(t, seed));

  const STATE_KEY = 'lab:state';
  const DONE_KEY = 'lab:done';
  const EXAM_KEY = 'lab:exam'; // идущий или только что завершённый пробный экзамен
  const EXAMS_KEY = 'lab:exams'; // история экзаменов (последние 10)
  const DRILLS_KEY = 'lab:drills'; // история тренажёров kubectl и vim (последние 200)
  const VERSION = 1;
  const MAX_SEGMENTS = 1500; // кусков текста на экране терминала
  const TRACK = { cka: 'CKA', cks: 'CKS', practice: RU('Практика'), devops: 'DevOps', drill: 'kubectl', vim: 'vim' };
  const TRACK_LONG = { cka: RU('CKA · администрирование'), cks: RU('CKS · безопасность'), practice: RU('Практика · эксплуатация'), devops: RU('DevOps · эксплуатация'), drill: 'Тренажёр по командам kubectl', vim: RU('Тренажёр vim и vi') };
  const LEVEL = ['', RU('базовая'), RU('средняя'), RU('сложная')];

  /* ------------------------------ состояние ------------------------------ */
  let c = null; // кластер
  let term = null; // терминал
  let cur = { task: null, started: 0, hints: 0, solution: false, results: null, solvedAt: 0 };
  let segments = []; // экран: [{t, k}] — текст и класс
  let pending = ''; // многострочный ввод (heredoc, незакрытые кавычки, «\»)
  let histPos = -1;
  let draft = '';
  let viewTask = null; // задача, открытая в панели (может быть не текущей)
  let side = 'task'; // вкладка слева: task | cluster
  let mview = 'side'; // узкий экран: side | term
  let showSystem = false;
  let editor = null; // открытый редактор
  let dirty = false;
  let exam = null; // пробный экзамен: {track, ids, minutes, pass, started, at, flags, visited, states, finished}
  let rsearch = null; // Ctrl+R: {q, pos, draft}

  const done = () => DV.storage.get(DONE_KEY, {}) || {};

  /* ------------------------------ элементы ------------------------------ */
  const E = {};

  /* =================================================================================
   * Терминал
   * ================================================================================= */
  /** Текст с последовательностями ANSI (цвет) → куски с классами. */
  function ansi(text, base) {
    const out = [];
    const re = /\x1b\[([\d;]*)m/g;
    let last = 0;
    let cls = base || '';
    let m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push({ t: text.slice(last, m.index), k: cls });
      const codes = m[1].split(';').map(Number);
      for (const code of codes) {
        if (code === 0) cls = base || '';
        else if (code === 31) cls = 'a-red';
        else if (code === 32) cls = 'a-green';
        else if (code === 33) cls = 'a-yellow';
        else if (code === 34 || code === 36) cls = 'a-blue';
        else if (code === 1) cls = (cls ? cls + ' ' : '') + 'a-bold';
      }
      last = re.lastIndex;
    }
    if (last < text.length) out.push({ t: text.slice(last), k: cls });
    return out;
  }

  function write(text, k) {
    if (!text) return;
    for (const s of ansi(String(text), k)) {
      segments.push(s);
      E.out.appendChild(s.k ? H('span', { class: s.k }, s.t) : doc.createTextNode(s.t));
    }
    if (segments.length > MAX_SEGMENTS) {
      const drop = segments.length - MAX_SEGMENTS;
      segments = segments.slice(drop);
      for (let i = 0; i < drop && E.out.firstChild; i++) E.out.removeChild(E.out.firstChild);
    }
    dirty = true;
  }
  // служебные строки восстановления: при следующей перезагрузке не повторяются (иначе копятся)
  const RESTORED = RU('\n— сеанс восстановлен —\n\n');
  const CONTINUES = RU('— экзамен продолжается —\n\n');
  function writeScreen(list) {
    for (const seg of list || []) if (seg.k !== 'dim' || (seg.t !== RESTORED && seg.t !== CONTINUES)) write(seg.t, seg.k);
  }
  function clearScreen() {
    segments = [];
    E.out.textContent = '';
    dirty = true;
  }
  function scrollDown() {
    E.screen.scrollTop = E.screen.scrollHeight;
  }
  function setPrompt() {
    E.ps.textContent = pending ? '> ' : term.prompt();
    const f = term.frame;
    E.where.textContent = f.kind === 'host' ? f.host : f.pod + RU(' (контейнер)');
    E.ns.textContent = 'namespace: ' + (term.session.ns || 'default');
    E.ns.hidden = f.kind !== 'host';
  }
  function fitInput() {
    E.input.style.height = 'auto';
    E.input.style.height = E.input.scrollHeight + 'px';
  }

  /** Выполнить одну полную команду (с учётом многострочного ввода). */
  function runLine(src) {
    const r = term.exec(src);
    if (r.clear) clearScreen();
    for (const ch of r.chunks) write(ch.s, ch.err ? 'e' : '');
    const req = r.interactive;
    if (req) {
      if (req.type === 'exec' || req.type === 'attach') {
        term.enterPod(req);
        if (req.note) write(req.note + '\n');
      } else if (req.type === 'edit' || req.type === 'file') {
        if (req.editor === 'nano') openEditor(req);
        else openVim(req);
      }
    }
  }

  /** Ввод из поля: может быть несколько строк (вставка) — идут по очереди, как в bash. */
  function submit(text) {
    const lines = String(text).replace(/\r+\n/g, '\n').split('\n');
    for (const line of lines) {
      write((pending ? '> ' : term.prompt()), 'ps');
      write(line + '\n', 'cmd');
      const full = pending + line;
      if (term.needsMore(full)) {
        pending = full + '\n';
        continue;
      }
      pending = '';
      if (full.trim()) runLine(full);
      if (editor) break; // редактор открыт — остальное после него не выполняется
    }
    histPos = -1;
    draft = '';
    setPrompt();
    afterCommand();
  }

  function afterCommand() {
    DV.bus.emit('appstate'); // ИИ-наставник обновляет «Наставник видит»
    scrollDown();
    renderCluster();
    if (cur.task && viewTask === cur.task) markStale();
    save();
  }

  function complete() {
    const line = E.input.value;
    if (line.includes('\n')) return;
    const r = term.complete(line);
    if (r.options && r.options.length > 1 && r.line === line) {
      write(term.prompt(), 'ps');
      write(line + '\n', 'cmd');
      write(columns(r.options) + '\n');
      scrollDown();
    }
    E.input.value = r.line;
    fitInput();
  }
  function columns(items) {
    const w = Math.max(...items.map((s) => s.length)) + 2;
    const per = Math.max(1, Math.floor(Math.min(110, approxCols()) / w));
    const rows = [];
    for (let i = 0; i < items.length; i += per) rows.push(items.slice(i, i + per).map((s) => s.padEnd(w)).join('').trimEnd());
    return rows.join('\n');
  }
  function approxCols() {
    const cw = 8.1; // ширина символа JetBrains Mono 13.5px
    return Math.floor((E.screen.clientWidth - 36) / cw) || 80;
  }

  function history(dir) {
    const h = term.hist;
    if (!h.length) return;
    if (histPos === -1) {
      if (dir > 0) return;
      draft = E.input.value;
      histPos = h.length;
    }
    histPos = Math.max(0, Math.min(h.length, histPos + dir));
    E.input.value = histPos === h.length ? draft : h[histPos];
    if (histPos === h.length) histPos = -1;
    fitInput();
    const end = E.input.value.length;
    E.input.setSelectionRange(end, end);
  }

  /* ---------------- Ctrl+R: обратный поиск по истории, как в bash ---------------- */
  function rFind(from) {
    const h = term.hist;
    const q = rsearch.q;
    for (let i = Math.min(from, h.length - 1); i >= 0; i--) if (!q || h[i].includes(q)) return i;
    return -1;
  }
  function rRender(fail) {
    E.ps.textContent = (fail ? '(failed reverse-i-search)`' : '(reverse-i-search)`') + rsearch.q + "': ";
    E.input.value = rsearch.pos >= 0 ? term.hist[rsearch.pos] : '';
    fitInput();
  }
  function rStep(next) {
    const at = rFind(next ? rsearch.pos - 1 : rsearch.pos < 0 ? term.hist.length - 1 : rsearch.pos);
    if (at >= 0) rsearch.pos = at;
    rRender(at < 0);
  }
  function rEnd(keep) {
    const line = keep ? E.input.value : rsearch.draft;
    rsearch = null;
    E.input.value = line;
    setPrompt();
    fitInput();
    E.input.setSelectionRange(line.length, line.length);
  }
  function rKey(e) {
    const k = e.key;
    if (e.ctrlKey && (k === 'r' || k === 'R')) return e.preventDefault(), rStep(true);
    if (e.ctrlKey && /^[cgCG]$/.test(k)) return e.preventDefault(), rEnd(false);
    if (k === 'Enter') {
      e.preventDefault();
      rEnd(true);
      const v = E.input.value;
      E.input.value = '';
      fitInput();
      return submit(v);
    }
    if (k === 'Backspace') {
      e.preventDefault();
      rsearch.q = rsearch.q.slice(0, -1);
      rsearch.pos = -1;
      return rStep(false);
    }
    if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      rsearch.q += k;
      return rStep(false);
    }
    if (k === 'Escape' || k.startsWith('Arrow') || k === 'Tab' || k === 'Home' || k === 'End') {
      if (k === 'Escape' || k === 'Tab') e.preventDefault();
      return rEnd(true);
    }
  }

  function onKey(e) {
    const el = E.input;
    if (rsearch) return rKey(e);
    if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === 'r' || e.key === 'R') && !pending) {
      e.preventDefault();
      rsearch = { q: '', pos: -1, draft: el.value };
      rRender(false);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const v = el.value;
      el.value = '';
      fitInput();
      submit(v);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      complete();
      return;
    }
    if (e.key === 'ArrowUp' && !el.value.slice(0, el.selectionStart).includes('\n')) {
      e.preventDefault();
      history(-1);
      return;
    }
    if (e.key === 'ArrowDown' && !el.value.slice(el.selectionEnd).includes('\n')) {
      e.preventDefault();
      history(1);
      return;
    }
    if (e.ctrlKey && !e.altKey && !e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'c' && el.selectionStart === el.selectionEnd) {
        e.preventDefault();
        interrupt();
      } else if (k === 'l') {
        e.preventDefault();
        clearScreen();
      } else if (k === 'u') {
        e.preventDefault();
        el.value = el.value.slice(el.selectionEnd);
        fitInput();
      } else if (k === 'd' && !el.value) {
        e.preventDefault();
        submit('exit');
      }
    }
  }
  function interrupt() {
    if (rsearch) rEnd(false);
    write((pending ? '> ' : term.prompt()), 'ps');
    write(E.input.value + '^C\n', 'cmd');
    E.input.value = '';
    pending = '';
    histPos = -1;
    fitInput();
    setPrompt();
    scrollDown();
  }

  /** Вставить команду в строку ввода (из решения или с клавиш на телефоне). */
  function typeIn(text, replace) {
    const el = E.input;
    if (replace) el.value = text;
    else {
      const a = el.selectionStart;
      el.value = el.value.slice(0, a) + text + el.value.slice(el.selectionEnd);
      el.setSelectionRange(a + text.length, a + text.length);
    }
    fitInput();
    showTerm();
    el.focus();
  }

  function welcome() {
    write('Ubuntu 24.04.3 LTS · Kubernetes ' + K.K8S_VERSION + RU(' · узлы: controlplane, node01, node02\n'), 'dim');
    write(RU('Это эмулятор: kubectl, ssh, systemctl, journalctl, crictl, etcdctl, kubeadm, vim/nano и привычные утилиты.\n'), 'dim');
    write(RU('Алиас k=kubectl, $do = --dry-run=client -o yaml, $now = --force --grace-period 0. Tab дополняет, ↑ ↓ и Ctrl+R — история.\n'), 'dim');
    write(RU('Ещё есть helm (репозиторий https://charts.lab.local), kubectl kustomize и diff, jq, yq.\n\n'), 'dim');
  }

  /* =================================================================================
   * Редактор (vim, nano, kubectl edit)
   * ================================================================================= */
  function openEditor(req) {
    const nano = req.editor === 'nano';
    editor = { req, nano, text: req.text, base: req.text, reopened: false, lastErr: '', askSave: false };
    E.edName.textContent = (req.type === 'edit' ? 'kubectl edit — ' : (nano ? 'nano ' : 'vim ')) + req.path + (req.isNew ? RU(' [новый файл]') : '');
    E.edHelp.textContent = nano ? RU('Ctrl+O — сохранить · Ctrl+X — выйти') : RU('Esc, затем :wq — сохранить и выйти · :q! — выйти без сохранения · :w — сохранить · Ctrl+S — сохранить и выйти');
    E.edWrite.hidden = req.type === 'edit';
    E.edText.value = req.text;
    E.edCmd.hidden = true;
    E.edCmd.value = '';
    edMsg(req.type === 'edit' ? RU('Измените объект и сохраните — kubectl применит изменения.') : '');
    E.ed.hidden = false;
    doc.documentElement.classList.add('lab-editing');
    E.edText.focus();
    E.edText.setSelectionRange(0, 0);
    E.edText.scrollTop = 0;
    edPos();
    DV.bus.emit('appstate');
  }
  function edMsg(t, err) {
    E.edMsg.textContent = t || '';
    E.edMsg.classList.toggle('err', !!err);
  }
  function edPos() {
    if (!editor) return;
    const v = E.edText.value.slice(0, E.edText.selectionStart);
    const line = v.split('\n').length;
    const col = v.length - v.lastIndexOf('\n');
    E.edPos.textContent = RU('стр. ') + line + RU(', кол. ') + col;
  }
  function closeEditor(message, isErr) {
    E.ed.hidden = true;
    E.vim.hidden = true;
    clearTimeout(vimMapTimer);
    doc.documentElement.classList.remove('lab-editing');
    editor = null;
    if (message) write(message, isErr ? 'e' : '');
    setPrompt();
    afterCommand();
    E.input.focus();
  }
  /** Сохранить; exit — закрыть после успешного сохранения. */
  function edSave(exit) {
    const ed = editor;
    const text = E.edText.value;
    const r = ed.req.save(text);
    if (r.reopen) {
      ed.reopened = true;
      ed.lastErr = r.lastErr || r.done || '';
      ed.base = r.reopen;
      E.edText.value = r.reopen;
      E.edText.setSelectionRange(0, 0);
      E.edText.scrollTop = 0;
      edMsg(RU('Объект не прошёл проверку — причина в комментариях вверху файла. Исправьте и сохраните ещё раз или выйдите без сохранения.'), true);
      return;
    }
    ed.base = text;
    if (ed.req.type === 'edit' || exit) {
      closeEditor(r.done, r.isErr);
      return;
    }
    if (r.done && r.isErr) {
      edMsg(r.done.trim(), true);
      return;
    }
    const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
    edMsg('"' + ed.req.path + '" ' + lines + 'L, ' + text.length + RU('B записано'));
  }
  function edQuit(force) {
    const ed = editor;
    const changed = E.edText.value !== ed.base;
    if (changed && !force) {
      edMsg(ed.nano ? RU('Есть несохранённые изменения. Сохранить? (Y — да, N — нет)') : 'E37: No write since last change (add ! to override)', true);
      if (ed.nano) ed.askSave = true;
      return;
    }
    if (ed.req.type === 'edit') closeEditor(ed.reopened ? ed.lastErr : 'Edit cancelled, no changes made.\n', ed.reopened);
    else closeEditor('');
  }
  function edCommand(cmd) {
    const c0 = cmd.replace(/^:/, '').trim();
    E.edCmd.hidden = true;
    E.edCmd.value = '';
    E.edText.focus();
    if (c0 === 'wq' || c0 === 'x' || c0 === 'wq!' || c0 === 'x!') return edSave(true);
    if (c0 === 'w' || c0 === 'w!') return editor.req.type === 'edit' ? edMsg(RU('kubectl edit: чтобы применить изменения, выполните :wq'), true) : edSave(false);
    if (c0 === 'q') return edQuit(false);
    if (c0 === 'q!' || c0 === 'qa!' || c0 === 'cq') return edQuit(true);
    if (/^\d+$/.test(c0)) {
      const n = Number(c0);
      const lines = E.edText.value.split('\n');
      const pos = lines.slice(0, Math.max(0, n - 1)).reduce((a, l) => a + l.length + 1, 0);
      E.edText.setSelectionRange(pos, pos);
      edPos();
      return;
    }
    if (c0.startsWith('set ')) return edMsg('');
    if (c0.startsWith('%s') || c0.startsWith('s/')) return edMsg(RU('Замена :s в эмуляторе не поддерживается — правьте текст прямо в поле.'), true);
    edMsg('E492: Not an editor command: ' + c0, true);
  }
  function edKey(e) {
    const ed = editor;
    if (!ed) return;
    if (ed.askSave) {
      const k = e.key.toLowerCase();
      if (k === 'y' || k === 'n' || k === 'escape') {
        e.preventDefault();
        ed.askSave = false;
        if (k === 'y') edSave(true);
        else if (k === 'n') edQuit(true);
        else edMsg('');
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const t = E.edText;
      const a = t.selectionStart;
      t.value = t.value.slice(0, a) + '  ' + t.value.slice(t.selectionEnd);
      t.setSelectionRange(a + 2, a + 2);
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      edSave(true);
      return;
    }
    if (ed.nano && mod && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      if (ed.req.type === 'edit') edSave(true);
      else edSave(false);
      return;
    }
    if (ed.nano && mod && e.key.toLowerCase() === 'x') {
      e.preventDefault();
      edQuit(false);
      return;
    }
    if (!ed.nano && e.key === 'Escape') {
      e.preventDefault();
      E.edCmd.hidden = false;
      E.edCmd.value = ':';
      E.edCmd.focus();
    }
  }

  /* =================================================================================
   * vim (K.Vim из engine/vim.js): движок считает экран целиком, здесь он только рисуется.
   * Клавиши ловит скрытое поле .vim-in (и IME, и экранная клавиатура телефона).
   * ================================================================================= */
  const VKEYS = { ArrowUp: '<Up>', ArrowDown: '<Down>', ArrowLeft: '<Left>', ArrowRight: '<Right>', Escape: '<Esc>', Enter: '<CR>', Backspace: '<BS>', Tab: '<Tab>', Delete: '<Del>', Home: '<Home>', End: '<End>', PageUp: '<PageUp>', PageDown: '<PageDown>', Insert: '<Insert>', F1: '<F1>' };
  let vimMapTimer = 0;
  let vimCtrl = false; // «Ctrl» на панели клавиш телефона: следующая буква — с Ctrl
  let vimCell = null; // размер ячейки экрана, px
  let vimRO = null;
  let vimEmit = 0;
  function vimMeasure() {
    const probe = H('span', { class: 'vim-probe', 'aria-hidden': 'true' }, 'MMMMMMMMMM');
    E.vimScreen.appendChild(probe);
    const r = probe.getBoundingClientRect();
    probe.remove();
    vimCell = { w: r.width / 10 || 8, h: r.height || 18 };
  }
  function vimFit(v) {
    if (!vimCell) vimMeasure();
    const box = E.vimScreen.getBoundingClientRect();
    const st = root.getComputedStyle(E.vimScreen);
    const w = box.width - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
    const h = box.height - parseFloat(st.paddingTop) - parseFloat(st.paddingBottom);
    const cols = Math.max(20, Math.floor(w / vimCell.w));
    const rows = Math.max(3, Math.floor(h / vimCell.h) - 1);
    if (v) v.setSize(rows, cols);
    return { rows, cols };
  }
  function openVim(req) {
    const edit = req.type === 'edit';
    // журнал чтений файлов и вывода :! — копия для пробы «Следующего шага» получает ровно то же, что видел редактор
    const vio = { reads: new Map(), shells: [] };
    const base = req.io || term.vimIo(edit ? req.path : undefined);
    const io = Object.assign({}, base, {
      read: (p) => {
        const t = base.read ? base.read(p) : null;
        if (!vio.reads.has(p)) vio.reads.set(p, []);
        vio.reads.get(p).push(t);
        return t;
      },
    });
    if (base.shell) {
      io.shell = (cmd, stdin) => {
        const r = base.shell(cmd, stdin);
        vio.shells.push(r && typeof r === 'object' ? JSON.parse(JSON.stringify(r)) : r);
        return r;
      };
    }
    if (edit && io.write) io.write(req.path, req.text); // kubectl edit кладёт объект во временный файл
    E.vim.hidden = false;
    doc.documentElement.classList.add('lab-editing');
    vimCell = null;
    const size = vimFit(null);
    // vi в контейнере busybox/alpine — BusyBox vi (свой движок, тот же экран); на узлах и в kubectl edit — vim
    const busy = req.editor === 'busybox' && K.BusyVi;
    const v = busy
      ? new K.BusyVi({ files: req.files, io, rows: size.rows, cols: size.cols, readonly: req.readonly, cmds: req.cmds, version: req.version })
      : new K.Vim({ path: edit ? req.path : req.name != null ? req.name : req.path, text: req.text, isNew: req.isNew, io, rows: size.rows, cols: size.cols, line: req.line, readonly: req.readonly, now: () => Date.now() });
    if (!busy) for (const c of req.cmds || []) v.ex(c);
    // «Следующий шаг» в редакторе пробует клавиши на копии: та же программа с теми же файлами,
    // в которую заново нажато всё, что ученик сделал в этом окне (журнал vlog), — затем клавиши шага
    const vmake = (io2) => {
      if (edit && io2.write) io2.write(req.path, req.text);
      const x = busy
        ? new K.BusyVi({ files: req.files, io: io2, rows: size.rows, cols: size.cols, readonly: req.readonly, cmds: req.cmds, version: req.version })
        : new K.Vim({ path: edit ? req.path : req.name != null ? req.name : req.path, text: req.text, isNew: req.isNew, io: io2, rows: size.rows, cols: size.cols, line: req.line, readonly: req.readonly, now: () => Date.now() });
      if (!busy) for (const c of req.cmds || []) x.ex(c);
      return x;
    };
    const vlog = vimRecord(v);
    if (!editor || !editor.vim) editor = { vim: true, req, io, v, base: req.text, reopened: false, lastErr: '', vmake, vlog, vreq: req, vio };
    else Object.assign(editor, { v, base: req.text, vmake, vlog, vreq: req, vio });
    E.vimName.textContent = vimPrefix(editor) + v.title();
    vimBells = v.bells || 0;
    if (!vimRO && root.ResizeObserver) {
      vimRO = new root.ResizeObserver(() => {
        if (editor && editor.vim && !E.vim.hidden) {
          vimFit(editor.v);
          vimDraw();
        }
      });
      vimRO.observe(E.vimScreen);
    }
    vimDraw();
    vimFocus();
    DV.bus.emit('appstate');
  }
  /**
   * Журнал действий в редакторе для пробы «Следующего шага»: клавиши, вставка, Ex, щелчки, колесо,
   * размер окна, тайм-аут сопоставлений. Пишутся только внешние вызовы (вложенные — часть внешнего).
   */
  function vimRecord(v) {
    const log = [];
    let depth = 0;
    for (const m of ['key', 'paste', 'ex', 'click', 'wheel', 'timeout', 'setSize', 'cheat']) {
      const f = v[m];
      if (typeof f !== 'function') continue;
      v[m] = function (...a) {
        if (!depth) log.push([m, a.slice()]);
        depth++;
        try {
          return f.apply(this, a);
        } finally {
          depth--;
        }
      };
    }
    return log;
  }
  /**
   * Ввод-вывод копии редактора: у ученика ничего не меняется. Чтения и вывод :! сначала берутся из журнала окна
   * (то, что редактор получил на самом деле), дальше — с копии кластера (vim на узле, kubectl edit) или из контейнера
   * только на чтение (BusyBox vi); запись — в память копии.
   */
  function vimSandboxIo(ed) {
    const req = ed.vreq || ed.req;
    const log = ed.vio || { reads: new Map(), shells: [] };
    const node = !req.io;
    const base = node ? new K.Term(c.clone(), term.toJSON()).vimIo(req.type === 'edit' ? req.path : undefined) : req.io;
    const mem = new Map();
    const seen = new Map();
    let sh = 0;
    return Object.assign({}, base, {
      read: (p) => {
        const i = seen.get(p) || 0;
        seen.set(p, i + 1);
        if (mem.has(p)) return mem.get(p);
        const arr = log.reads.get(p);
        if (arr && i < arr.length) return arr[i];
        return base.read ? base.read(p) : null;
      },
      exists: (p) => mem.has(p) || (base.exists ? base.exists(p) : false),
      write: (p, t) => {
        // vim на узле: запись на копию кластера (ошибки — как у настоящей); BusyBox vi: контейнер не трогаем
        const err = node && base.write ? base.write(p, t) : null;
        if (!err) mem.set(p, t);
        return err;
      },
      shell: (cmd, stdin) => (sh < log.shells.length ? log.shells[sh++] : node && base.shell ? base.shell(cmd, stdin) : { out: '', code: 0 }),
    });
  }
  /**
   * Пробный запуск клавиш шага на копии открытого редактора. target — {path, after} задания тренажёра vim и vi.
   * {ok, problems, before, after, path, mode, closed, wrote, match: true | 'почему нет' | null}
   */
  function vimDry(keys, target) {
    const ed = editor;
    const out = { ok: true, problems: [], before: '', after: '', path: '', mode: '', closed: false, wrote: false, match: null, exact: true };
    if (!ed || !ed.vim || !ed.vmake) return Object.assign(out, { ok: false, problems: [RU('редактор закрыт')] });
    let x;
    let io2;
    try {
      io2 = vimSandboxIo(ed);
      x = ed.vmake(io2);
      for (const [m, a] of ed.vlog) x[m](...a);
    } catch (e) {
      x = null;
    }
    // копия должна совпасть с окном ученика: буфер, режим, курсор. Нет — vim начинается заново с текущего буфера
    // и позиции курсора (без истории правок); у BusyBox vi так нельзя — честно сообщаем
    const same = (y) => y && !y.closed && y.lines.join('\n') === ed.v.lines.join('\n') && y.mode === ed.v.mode && (!y.cur || !ed.v.cur || (y.cur.r === ed.v.cur.r && y.cur.c === ed.v.cur.c));
    out.exact = same(x);
    if (!out.exact) {
      if (ed.v.kind === 'busybox') return Object.assign(out, { ok: false, problems: [RU('эмулятор не смог точно повторить сеанс редактора — клавиши не проверены')] });
      try {
        io2 = vimSandboxIo(ed);
        x = new K.Vim({ path: ed.v.path, text: ed.v.lines.join('\n'), io: io2, rows: ed.v.rows, cols: ed.v.cols, now: () => Date.now() });
        x.cur = { r: ed.v.cur.r, c: ed.v.cur.c };
        if (ed.v.opts) Object.assign(x.opts, JSON.parse(JSON.stringify(ed.v.opts)));
      } catch (e) {
        return Object.assign(out, { ok: false, problems: [RU('эмулятор не смог повторить сеанс редактора: ') + String(e.message || e)] });
      }
    }
    out.before = x.lines.join('\n');
    out.path = x.path || '';
    const bells = x.bells || 0;
    const msgs = (x.msgs || []).length;
    const writes = x.writes || 0;
    let list;
    try {
      list = K.Vim.parseKeys(keys);
    } catch (e) {
      return Object.assign(out, { ok: false, problems: [RU('клавиши не разобраны: ') + String(e.message || e)] });
    }
    try {
      for (const k of list) {
        if (x.closed) break;
        x.key(k);
      }
    } catch (e) {
      out.ok = false;
      out.problems.push(RU('ошибка при нажатии клавиш: ') + String(e.message || e));
    }
    out.closed = !!x.closed;
    out.after = x.lines.join('\n');
    out.mode = x.closed ? '' : x.modeLabel ? x.modeLabel() || x.mode : x.mode;
    out.wrote = (x.writes || 0) > writes;
    const errs = (x.msgs || []).slice(msgs).filter((m) => /^E\d+:/.test(String(m)));
    if (errs.length) {
      out.ok = false;
      out.problems.push(RU('редактор ответил ошибкой: ') + errs.slice(0, 3).join('; '));
    }
    if ((x.bells || 0) > bells && !errs.length) {
      out.ok = false;
      out.problems.push(RU('редактор подал звуковой сигнал — какая-то клавиша не подошла в этом режиме или позиции'));
    }
    if (target && VD && out.path && (target.path === out.path || target.path.endsWith('/' + out.path.replace(/^\.\//, '')))) {
      const file = out.wrote && io2.read ? io2.read(out.path) : null;
      if (file != null) out.match = VD.compare(file, target.after, target.path);
      else {
        // не записано: сравниваем буфер (в буфере [dos] нет CR — сравниваем без них)
        const want = target.after.replace(/\r(?=\n|$)/g, '');
        out.match = VD.compare(out.after + '\n', want, target.path);
      }
    }
    return out;
  }
  /** Заголовок окна: какая программа открыта. */
  function vimPrefix(ed) {
    return ed.req.type === 'edit' ? 'kubectl edit — ' : ed.v.kind === 'busybox' ? 'vi (BusyBox ' + ed.v.version + ') — ' : 'vim — ';
  }
  let vimBells = 0;
  function vimFocus() {
    E.vimIn.focus({ preventScroll: true });
  }
  /** Нарисовать экран: строки из отрезков [текст, классы]; курсор — отрезок с классом cur. */
  function vimDraw() {
    const ed = editor;
    if (!ed || !ed.vim) return;
    const v = ed.v;
    const s = v.screen();
    E.vimScreen.dataset.shape = s.shape || 'block';
    E.vimScreen.dataset.mode = s.mode;
    const rows = s.rows.map((row, i) => {
      const el = H('div', { class: 'vim-row' + (row.cul ? ' cul' : '') + (i === s.rows.length - 1 ? ' vim-cmd' : '') });
      for (const [t, k] of row) {
        if (!k) el.appendChild(doc.createTextNode(t));
        else el.appendChild(H('span', { class: k.split(' ').map((c) => 'v-' + c).join(' ') }, t));
      }
      return el;
    });
    E.vimScreen.replaceChildren(...rows);
    E.vimName.textContent = vimPrefix(ed) + v.title();
    if ((v.bells || 0) !== vimBells) {
      // звонок терминала (BEL): экран коротко мигает
      vimBells = v.bells;
      E.vimScreen.classList.remove('bell');
      void E.vimScreen.offsetWidth;
      E.vimScreen.classList.add('bell');
    }
    E.vimMode.textContent = v.modeLabel() || (s.mode === 'cmdline' ? RU('-- КОМАНДА --') : RU('-- ОБЫЧНЫЙ --'));
    // скрытое поле — у курсора: окно IME и экранная клавиатура появляются там, где пишут
    const cur = E.vimScreen.querySelector('.v-cur');
    if (cur) {
      const a = cur.getBoundingClientRect();
      const b = E.vimBox.getBoundingClientRect();
      E.vimIn.style.left = Math.max(0, a.left - b.left) + 'px';
      E.vimIn.style.top = Math.max(0, a.top - b.top) + 'px';
    }
  }
  /** Одна клавиша (в нотации vim) → движок → экран; закрылся — разбор выхода. */
  function vimKeys(keys, paste) {
    const ed = editor;
    if (!ed || !ed.vim) return;
    const v = ed.v;
    const writes = v.writes;
    if (paste != null) v.paste(paste);
    else for (const k of keys) v.key(k);
    if (cur.task && /^(vd:|vai-)/.test(cur.task)) {
      // тренажёр vim и vi: счётчик нажатий (вставка — по символу)
      cur.keys = (cur.keys || 0) + (paste != null ? [...paste].length : keys.length);
      if (E.keyCount && E.keyCount.isConnected) E.keyCount.textContent = String(cur.keys);
    }
    clearTimeout(vimMapTimer);
    if (v.waitingMap && !v.closed) {
      const ms = Number(v.opts.timeoutlen) || 1000;
      vimMapTimer = setTimeout(() => {
        if (editor && editor.v === v) {
          v.timeout();
          vimAfter(v, writes);
        }
      }, ms);
    }
    vimAfter(v, writes);
  }
  function vimAfter(v, writes) {
    if (v.closed) return vimClosed();
    vimDraw();
    if (v.writes !== writes && editor.req.type !== 'edit') {
      // файл записан на узел — карта кластера и проверки задачи видят новое
      renderCluster();
      if (cur.task && (viewTask === cur.task || (examOn() && exam.drill))) markStale();
      save();
    }
    clearTimeout(vimEmit);
    vimEmit = setTimeout(() => DV.bus.emit('appstate'), 400); // «Наставник видит» — без дрожи на каждой клавише
  }
  /** vim закрыт: файл уже на узле; kubectl edit — применить записанное (или открыть снова с ошибкой). */
  function vimClosed() {
    const ed = editor;
    clearTimeout(vimMapTimer);
    if (ed.req.type !== 'edit') return closeEditor('', false);
    const wrote = ed.v.writes > 0;
    if (ed.v.closed.code) return closeEditor('error: there was a problem with the editor "vi"\n', true);
    if (!wrote) return closeEditor(ed.reopened ? ed.lastErr || 'error: Edit cancelled, no valid changes were saved.\n' : 'Edit cancelled, no changes made.\n', ed.reopened);
    const text = ed.io.read(ed.req.path);
    const r = ed.req.save(text == null ? '' : text);
    if (r.reopen) {
      // как kubectl: тот же файл снова в редакторе, причина — в комментариях наверху
      ed.reopened = true;
      ed.lastErr = r.lastErr || r.done || 'error: Edit cancelled, no valid changes were saved.\n';
      openVim(Object.assign({}, ed.req, { text: r.reopen }));
      ed.v.say(RU('эмулятор: kubectl не принял объект — причина в комментариях вверху файла. Исправьте и :wq, или :q! — отказаться.'), 'err');
      vimDraw();
      return;
    }
    closeEditor(r.done, r.isErr);
  }
  /** Команда с кнопки (:wq, :q!…): из любого режима, как Esc и затем команда. */
  function vimEx(cmd) {
    const ed = editor;
    if (!ed || !ed.vim) return;
    const v = ed.v;
    const writes = v.writes;
    if (v.kind !== 'busybox') {
      for (let i = 0; i < 3 && v.mode !== 'normal' && !v.closed; i++) v.key('<Esc>');
      if (v.mode === 'more') v.key('<CR>');
    }
    v.ex(cmd); // BusyBox vi сам выходит из вставки и строки ввода: Esc там выполнил бы набранную команду
    vimAfter(v, writes);
    if (editor) vimFocus();
  }
  function vimKeydown(e) {
    if (!editor || !editor.vim || e.isComposing || e.keyCode === 229) return;
    if (e.altKey && !e.ctrlKey) return; // Alt+I — наставник, Alt+N — шаг
    if (e.metaKey) return; // Cmd+V/C/R — браузеру
    let k = null;
    const ctrl = e.ctrlKey || vimCtrl;
    if (VKEYS[e.key]) {
      k = VKEYS[e.key];
      if (e.shiftKey && (e.key === 'Tab' || /^Arrow/.test(e.key))) k = k.replace('<', '<S-');
      if (ctrl && /^Arrow|Home|End/.test(e.key)) k = k.replace('<', '<C-');
    } else if (e.ctrlKey && e.shiftKey && (e.key === 'V' || e.key === 'v' || e.key === 'C' || e.key === 'c')) return; // вставка и копирование терминала
    else if (ctrl && e.key.length === 1) {
      const ch = e.code && /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
      k = ch === '[' ? '<Esc>' : ch === ']' ? '<C-]>' : ch === '^' || ch === '6' ? '<C-^>' : /^[a-z\\]$/.test(ch) ? '<C-' + ch + '>' : ch === ' ' ? '<C-@>' : null;
      if (!k) return;
    } else if ([...e.key].length === 1) k = e.key;
    if (!k) return;
    e.preventDefault();
    vimCtrl = false;
    E.vimCtrl.classList.remove('on');
    vimKeys([k]);
  }
  function vimInput(e) {
    // телефон и IME: символы приходят событием input, а не keydown
    const t = E.vimIn.value.replace(/\r\n?/g, '\n'); // вставка из буфера Windows: CR LF — один Enter
    E.vimIn.value = '';
    if (!editor || !editor.vim) return;
    if (e.inputType === 'deleteContentBackward') return vimKeys(['<BS>']);
    if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') return vimKeys(['<CR>']);
    if (!t || e.isComposing) return;
    if (vimCtrl && [...t].length === 1) {
      vimCtrl = false;
      E.vimCtrl.classList.remove('on');
      return vimKeys(['<C-' + t.toLowerCase() + '>']);
    }
    vimKeys([...t].map((ch) => (ch === '\n' ? '<CR>' : ch)));
  }
  function vimMouse(e, drag) {
    const ed = editor;
    if (!ed || !ed.vim || !vimCell) return;
    const rows = E.vimScreen.querySelectorAll('.vim-row');
    const first = rows[0] && rows[0].getBoundingClientRect();
    if (!first) return;
    const row = Math.floor((e.clientY - first.top) / vimCell.h);
    const col = Math.floor((e.clientX - first.left) / vimCell.w);
    const p = ed.v.posAt(row, col);
    if (!p) return;
    ed.v.click(p.r, p.c, drag);
    vimDraw();
  }

  /* =================================================================================
   * Задачи
   * ================================================================================= */
  function chapterLink(t) {
    if ((t.track !== 'cka' && t.track !== 'cks') || !t.chapter) return null;
    // книги cka/ и cks/ пока только на русском — на en и uz так и подписываем
    return H('a', { href: DV.page.rootPath() + t.track + '/index.html#ch-' + t.chapter, class: 'lab-ch', title: K.i18n.lang === 'ru' ? null : RU('Книга пока только на русском'), hreflang: 'ru' }, TRACK[t.track] + RU(' · глава ') + t.chapter + (K.i18n.lang === 'ru' ? '' : RU(' (книга на русском)')));
  }
  function stars(n) {
    return H('span', { class: 'lab-stars', title: RU('Сложность: ') + LEVEL[n], 'aria-label': RU('Сложность: ') + LEVEL[n] }, '★'.repeat(n), H('span', { class: 'off' }, '★'.repeat(3 - n)));
  }
  function fmtDur(ms) {
    const s = Math.max(1, Math.round(ms / 1000));
    const m = Math.floor(s / 60);
    return m ? m + RU(' мин ') + (s % 60) + RU(' с') : s + RU(' с');
  }

  function renderSide() {
    const ex = examStrict();
    if (ex) side = 'task';
    E.tabCluster.hidden = ex;
    for (const b of E.mswitch.querySelectorAll('button')) if (b.dataset.v === 'cluster') b.hidden = ex;
    E.tabTask.setAttribute('aria-selected', String(side === 'task'));
    E.tabCluster.setAttribute('aria-selected', String(side === 'cluster'));
    E.panelTask.hidden = side !== 'task';
    E.panelCluster.hidden = side !== 'cluster';
    E.lab.dataset.mview = mview;
    for (const b of E.mswitch.querySelectorAll('button')) b.setAttribute('aria-selected', String(b.dataset.v === (mview === 'term' ? 'term' : side)));
    if (side === 'task') renderTask();
    else renderCluster(true);
    DV.bus.emit('appcontext'); // ИИ-наставник: задача или экзамен могли смениться — свой диалог у каждой
  }

  function renderTask() {
    const box = E.panelTask;
    box.textContent = '';
    if (examOn()) box.appendChild(examCard());
    else if (viewTask === '__exam') box.appendChild(exam && exam.finished ? examResult() : examSetup());
    else if (viewTask === '__order') box.appendChild(orderCard());
    else if (viewTask === '__free') box.appendChild(freeCard());
    else if (viewTask === '__drills' && D) box.appendChild(drillList());
    else if (viewTask === '__vims' && VD) box.appendChild(vimList());
    else if (/^__drill:/.test(viewTask || '') && famOf(viewTask.slice(8))) box.appendChild(drillCard(viewTask.slice(8)));
    else if (viewTask && byId(viewTask)) box.appendChild(taskCard(byId(viewTask)));
    else box.appendChild(taskList());
  }

  /* Список: источник (встроенные | заказанные у ИИ) и направление; выбор помнится между визитами. */
  const LIST_KEY = 'lab:list';
  const listPref = (() => {
    const v = DV.storage.get(LIST_KEY, {}) || {};
    return {
      source: v.source === 'ordered' ? 'ordered' : 'builtin',
      filter: ['all', 'cka', 'cks', 'practice'].includes(v.filter) ? v.filter : 'all',
    };
  })();
  function setList(patch) {
    Object.assign(listPref, patch);
    DV.storage.set(LIST_KEY, listPref);
    renderTask();
  }
  /** Направление задачи в списке: DevOps-задачи от ИИ — вместе с «Практикой». */
  const trackOf = (t) => (t.track === 'cka' || t.track === 'cks' ? t.track : 'practice');
  /** Задачи всех заказов (без повторов; встроенные из подборки — тоже). */
  function orderedTasks() {
    const seen = new Set();
    const list = [];
    for (const o of orders) for (const it of o.items) {
      const t = byId(it.id || it.ref);
      if (t && !seen.has(t.id)) { seen.add(t.id); list.push(t); }
    }
    return list;
  }
  /** Строка задачи — одна и та же в списке, в заказах и в итоге заказа. */
  function taskRow(t, d, note) {
    const st = cur.task === t.id ? 'cur' : d[t.id] ? 'ok' : '';
    const where = t.drill ? dname(t.drill) + (t.ai && t.topic ? ' · ' + clipText(t.topic, 40) : '') : t.ai ? (t.topic ? clipText(t.topic, 48) : RU('от ИИ')) : t.track === 'practice' ? RU('Практика') : TRACK[t.track] + RU(' · гл. ') + t.chapter;
    return H('li', null, H('button', { type: 'button', class: 'lab-task' + (st ? ' ' + st : ''), 'data-id': t.id, onclick: () => openTask(t.id) },
      H('span', { class: 'mark', 'aria-hidden': 'true' }, st === 'ok' ? DV.ui.icon('check') : null),
      H('span', { class: 'txt' }, H('b', null, t.title), H('small', null, where + ' · ~' + t.minutes + RU(' мин') + (st === 'cur' ? RU(' · идёт') : st === 'ok' ? RU(' · решена') : '') + (note ? ' · ' + note : ''))),
      stars(t.level)));
  }

  function taskList() {
    const d = done();
    const wrap = H('div', { class: 'lab-list' });
    wrap.appendChild(H('div', { class: 'lab-intro' },
      H('span', { class: 'kicker' }, RU('Эмулятор Kubernetes ') + K.K8S_VERSION),
      H('h1', null, RU('Почините кластер')),
      H('p', null, RU('Кластер из трёх узлов работает прямо в браузере. Выберите задачу — кластер сломается так, как в ней описано. Найдите причину в терминале, исправьте и нажмите «Проверить». Как на экзамене: никаких вариантов ответа, только командная строка.'))));
    const freeActive = cur.task === null;
    wrap.appendChild(H('button', { type: 'button', class: 'lab-free' + (freeActive ? ' on' : ''), onclick: () => openTask('__free') },
      DV.ui.icon('terminal'),
      H('span', null, H('b', null, RU('Свободный режим')), H('small', null, freeActive ? RU('Идёт сейчас: чистый кластер без задачи') : RU('Чистый кластер — пробуйте что угодно')))));
    wrap.appendChild(H('button', { type: 'button', class: 'lab-free lab-exbtn', onclick: () => openTask('__exam') },
      DV.ui.icon('clock'),
      H('span', null, H('b', null, RU('Пробный экзамен')), H('small', null, exam && exam.finished ? RU('Итог: ') + exam.finished.score + RU(' % — посмотреть разбор') : xai.busy ? RU('ИИ составляет экзамен: ') + xai.step : xready ? RU('Экзамен от ИИ готов: ') + TRACK[xready.track] + ', ' + xready.ids.length + RU(' вопросов — начать') : RU('CKA или CKS: из встроенных задач или новый от ИИ, таймер, итог в процентах')))));
    wrap.appendChild(H('button', { type: 'button', class: 'lab-free lab-exbtn', onclick: () => openTask('__order') },
      DV.ui.icon('order'),
      H('span', null, H('b', null, RU('Заказать задачи у ИИ')), H('small', null, ord.busy ? RU('Идёт заказ: ') + ord.step : RU('CKA, CKS или DevOps: темы, сложность, количество и ваши пожелания')))));
    if (D) wrap.appendChild(H('button', { type: 'button', class: 'lab-free lab-exbtn', onclick: () => openTask('__drills') },
      DV.ui.icon('terminal'),
      H('span', null, H('b', null, 'Тренажёры по командам kubectl'), H('small', null, D.TARGETS.length + ' тренажёров: каждая команда и подкоманда — как пробный экзамен, засчитывается только решение нужной командой'))));
    if (VD) wrap.appendChild(H('button', { type: 'button', class: 'lab-free lab-exbtn', onclick: () => openTask('__vims') },
      DV.ui.icon('file'),
      H('span', null, H('b', null, RU('Тренажёр vim и vi')), H('small', null, RU('Правка файлов в настоящем Vim 9.1 и BusyBox vi: движения, замена, регистры, макросы, блоки, YAML, kubectl edit · видов заданий: ') + VD.TARGETS.filter((x) => x.parent).reduce((s, x) => s + VD.pool(x.id).length, 0)))));

    const ordered = orderedTasks();
    const { source, filter } = listPref;
    const pool = source === 'ordered' ? ordered : TASKS;
    // источник: вкладки над направлениями
    const src = H('div', { class: 'lab-src', role: 'tablist', 'aria-label': RU('Источник задач') });
    for (const [k, label, n] of [['builtin', RU('Встроенные'), TASKS.length], ['ordered', RU('Заказанные у ИИ'), ordered.length]]) {
      const on = source === k;
      const solvedK = (k === 'ordered' ? ordered : TASKS).filter((t) => d[t.id]).length;
      src.appendChild(H('button', { type: 'button', role: 'tab', 'aria-selected': String(on), tabindex: on ? '0' : '-1', 'data-source': k,
        onclick: () => setList({ source: k }),
        onkeydown: (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setList({ source: k === 'builtin' ? 'ordered' : 'builtin' }); const b = document.querySelector('.lab-src [aria-selected="true"]'); if (b) b.focus(); } } },
        H('b', null, label), H('small', null, n ? solvedK + RU(' из ') + n + RU(' решено') : RU('пока нет')), H('span', { class: 'n' }, n)));
    }
    wrap.appendChild(src);
    // направления внутри источника
    const bar = H('div', { class: 'lab-filter', role: 'group', 'aria-label': RU('Направление') });
    for (const [k, label] of [['all', RU('Все')], ['cka', 'CKA'], ['cks', 'CKS'], ['practice', source === 'ordered' ? 'DevOps' : RU('Практика')]]) {
      const n = k === 'all' ? pool.length : pool.filter((t) => trackOf(t) === k).length;
      bar.appendChild(H('button', { type: 'button', 'aria-pressed': String(filter === k), disabled: k !== 'all' && !n && filter !== k, onclick: () => setList({ filter: k }) }, label, H('span', null, n)));
    }
    const shown = pool.filter((t) => filter === 'all' || trackOf(t) === filter);
    wrap.appendChild(H('div', { class: 'lab-listhead' }, bar, H('span', { class: 'lab-score' }, RU('Решено '), H('b', null, shown.filter((t) => d[t.id]).length), RU(' из '), shown.length)));

    if (source === 'ordered') {
      const os = ordersSection(d, filter);
      if (os) wrap.appendChild(os);
      else wrap.appendChild(H('div', { class: 'lab-empty' },
        H('b', null, orders.length ? RU('В этом направлении заказанных задач нет') : RU('Заказанных задач пока нет')),
        H('p', null, RU('ИИ составит задачи под выбранные темы, сложность и ваши пожелания, а эмулятор проверит каждую, прежде чем показать. Без ИИ можно подобрать задачи из встроенного набора.')),
        H('div', { class: 'lab-actions' }, DV.ui.button(RU('Заказать задачи у ИИ'), { kind: 'primary', small: true, onclick: () => openTask('__order') }),
          orders.length ? DV.ui.button(RU('Все направления'), { small: true, onclick: () => setList({ filter: 'all' }) }) : null)));
      return wrap;
    }
    for (const tr of ['cka', 'cks', 'practice']) {
      if (filter !== 'all' && filter !== tr) continue;
      const ul = H('ul', { class: 'lab-tasks' });
      for (const t of TASKS.filter((x) => x.track === tr)) ul.appendChild(taskRow(t, d));
      wrap.appendChild(H('section', { class: 'lab-group' }, H('h2', null, TRACK_LONG[tr]), ul));
    }
    return wrap;
  }

  function back() {
    return H('button', { type: 'button', class: 'lab-back', onclick: () => openTask(null) }, RU('← Все задачи'));
  }

  function freeCard() {
    const active = cur.task === null;
    return H('div', { class: 'lab-card' },
      back(),
      H('span', { class: 'kicker' }, RU('Без задачи')),
      H('h1', null, RU('Свободный режим')),
      H('div', { class: 'lab-story', html: RU('<p>Чистый кластер: <code>controlplane</code> и два рабочих узла <code>node01</code>, <code>node02</code>, CoreDNS, ingress-nginx (NodePort 30080), metrics-server и local-path для томов. Создавайте, ломайте и чините что угодно.</p><p>С чего начать:</p><ul><li><code>k get nodes -o wide</code>, <code>k get po -A</code></li><li><code>k create deploy web --image=nginx:1.27 --replicas=3</code>, затем <code>k expose deploy web --port=80</code></li><li><code>ssh node01</code>, <code>systemctl status kubelet</code>, <code>crictl ps</code></li><li><code>cat /etc/kubernetes/manifests/kube-apiserver.yaml</code></li></ul>') }),
      active
        ? H('div', { class: 'lab-actions' }, resetBtn(RU('Сбросить кластер')))
        : H('div', { class: 'lab-actions' }, DV.ui.button(RU('Перейти в свободный режим'), { kind: 'primary', onclick: () => start(null) }), H('p', { class: 'lab-note' }, RU('Текущая задача будет остановлена, кластер — пересоздан.'))));
  }

  function taskCard(t) {
    const active = cur.task === t.id;
    const d = done()[t.id];
    const card = H('div', { class: 'lab-card' });
    card.append(...[
      back(),
      H('div', { class: 'lab-meta' }, t.drill ? H('a', { class: 'kicker lab-ch', href: '#drill:' + t.drill }, RU('Тренажёр · ') + dname(t.drill) + (t.ai ? RU(' · задание от ИИ') : '')) : t.ai ? H('span', { class: 'kicker' }, RU('Задача от ИИ · ') + TRACK[t.track]) : chapterLink(t) || H('span', { class: 'kicker' }, RU('Практика')), H('span', null, '~' + t.minutes + RU(' мин')), stars(t.level)),
      t.ai && t.topic ? H('p', { class: 'lab-topic' }, t.topic) : null,
      H('h1', null, t.title),
      H('div', { class: 'lab-story', html: t.story })
    ].filter(Boolean)); // native append пишет null текстом
    if (d) card.appendChild(H('p', { class: 'lab-solved' }, DV.ui.icon('check'), RU('Решена') + (d.ms ? RU(' за ') + fmtDur(d.ms) : '') + (d.hints ? RU(', подсказок: ') + d.hints : '') + (d.solution ? RU(', с решением') : '')));
    if (!active) {
      card.appendChild(H('div', { class: 'lab-actions' },
        DV.ui.button(d ? RU('Решить ещё раз') : RU('Начать задачу'), { kind: 'primary', icon: 'terminal', onclick: () => start(t.id) }),
        H('p', { class: 'lab-note' }, cur.task || segments.length ? RU('Кластер будет пересоздан и сломан под эту задачу; текущие изменения пропадут.') : RU('Кластер будет создан и сломан под эту задачу.'))));
      card.appendChild(criteria(t, null));
      return card;
    }
    const checkBtn = DV.ui.button(cur.checking ? RU('ИИ проверяет…') : RU('Проверить'), { kind: 'primary', icon: 'check', onclick: () => check(t) });
    checkBtn.classList.add('lab-check');
    checkBtn.disabled = !!cur.checking;
    card.appendChild(H('div', { class: 'lab-actions' }, checkBtn, cur.checking ? H('button', { type: 'button', class: 'lab-mini', onclick: () => cur.checking && cur.checking.abort.abort() }, RU('Отменить проверку ИИ')) : resetBtn(RU('Начать заново'))));
    card.appendChild(modeSwitch());
    if (t.track === 'vim') card.appendChild(keysLine(t));
    if (cur.solvedAt) card.appendChild(solvedBanner(t));
    const res = cur.results;
    if (res && res.note) card.appendChild(H('p', { class: 'lab-note lab-fallback' }, res.note));
    if (res && res.ai) card.appendChild(aiBox(t, res));
    card.appendChild(criteria(t, res));
    if (res && res.ai && res.facts) card.appendChild(factsBox(t, res.facts));
    if (t.track === 'vim') card.appendChild(vimCheatBox(t));
    card.appendChild(hintsBox(t));
    card.appendChild(solutionBox(t));
    if (t.explain && (cur.solvedAt || cur.solution)) card.appendChild(H('section', { class: 'lab-sec' }, H('h2', null, RU('Разбор')), H('div', { class: 'lab-story', html: t.explain })));
    return card;
  }

  function criteria(t, results) {
    const ul = H('ul', { class: 'lab-crit' });
    t.checks.forEach((ch, i) => {
      const r = results && results[i];
      const st = !r ? 'idle' : r.ok ? 'ok' : 'bad';
      ul.appendChild(H('li', { class: st },
        H('span', { class: 'dot', 'aria-hidden': 'true' }, st === 'ok' ? DV.ui.icon('check') : st === 'bad' ? '×' : ''),
        H('span', null, ch.text, r && !r.ok && r.why ? H('small', null, r.why) : null),
        H('span', { class: 'sr' }, st === 'ok' ? RU(' — выполнено') : st === 'bad' ? RU(' — не выполнено') : '')));
    });
    return H('section', { class: 'lab-sec' + (results && results.stale ? ' stale' : '') }, H('h2', null, results && results.ai ? RU('Критерии — оценка ИИ') : RU('Что проверяется'), results && results.stale ? H('small', null, RU('кластер изменился — проверьте снова')) : null), ul);
  }
  function markStale() {
    if (cur.results && !cur.results.stale) {
      cur.results.stale = true;
      if (side === 'task') renderTask();
    }
  }

  /** Тренажёр vim и vi: шпаргалка темы задания под рукой (как «Статья о команде» у тренажёров kubectl). */
  function vimCheatBox(t) {
    const id = VD && VD.BY[t.drill] ? t.drill : null;
    if (!id) return null;
    return H('details', { class: 'lab-sec lab-vcheatd' },
      H('summary', null, RU('Шпаргалка темы «') + VD.title(id) + '»'),
      H('dl', { class: 'lab-vcheat' }, ...VD.cheat(id).flatMap(([k, d]) => [H('dt', null, H('kbd', null, k)), H('dd', null, d)])),
      H('p', { class: 'lab-note' }, RU('В редакторе: кнопка «Шпаргалка» над экраном, в vim — ещё :help; «Следующий шаг» (Alt+N) — одно действие клавишами от ИИ.'),
        ' ', H('a', { href: '#drill:' + id }, RU('К тренажёру темы'))));
  }
  function hintsBox(t) {
    const box = H('section', { class: 'lab-sec' }, H('h2', null, RU('Подсказки')));
    const ol = H('ol', { class: 'lab-hints' });
    for (let i = 0; i < Math.min(cur.hints, t.hints.length); i++) ol.appendChild(H('li', { html: t.hints[i] }));
    if (cur.hints) box.appendChild(ol);
    if (cur.hints < t.hints.length) {
      box.appendChild(DV.ui.button(cur.hints ? RU('Следующая подсказка (') + (cur.hints + 1) + RU(' из ') + t.hints.length + ')' : RU('Показать подсказку (1 из ') + t.hints.length + ')', { small: true, onclick: () => {
        cur.hints += 1;
        save();
        renderTask();
      } }));
    } else box.appendChild(H('p', { class: 'lab-note' }, RU('Это все подсказки.')));
    return box;
  }

  function solutionBox(t) {
    const box = H('section', { class: 'lab-sec' }, H('h2', null, RU('Решение')));
    if (!cur.solution) {
      box.appendChild(H('p', { class: 'lab-note' }, RU('Сначала попробуйте сами: на экзамене решения не будет. Задача, решённая с подсказкой из решения, отмечается.')));
      box.appendChild(DV.ui.button(RU('Показать решение'), { small: true, onclick: () => {
        cur.solution = true;
        save();
        renderTask();
      } }));
      return box;
    }
    const list = H('ol', { class: 'lab-sol' });
    let keysNote = false;
    for (const cmd of t.solution) {
      const vim = /^# vim: (.*?)(?: ## (.*))?$/.exec(cmd);
      if (vim) {
        const keys = vim[1];
        list.appendChild(H('li', { class: 'lab-sol-keys' },
          keysNote ? null : H('p', { class: 'lab-note' }, RU('В открывшемся редакторе нажмите клавиши (<CR> — Enter, <Esc> — Escape, <C-v> — Ctrl+V):')),
          H('pre', null, H('code', null, keys)),
          vim[2] ? H('p', { class: 'lab-sol-why' }, vim[2]) : null,
          H('div', { class: 'lab-sol-act' },
            H('button', { type: 'button', class: 'lab-mini', title: RU('Нажать эти клавиши в открытом редакторе'), onclick: () => {
              if (!editor || !editor.vim) return DV.ui.toast(RU('Сначала откройте файл в редакторе — первой командой решения'));
              vimKeys(K.Vim.parseKeys(keys));
              if (editor && editor.vim) vimFocus();
            } }, DV.ui.icon('terminal'), RU('Нажать в редакторе')))));
        keysNote = true;
        continue;
      }
      keysNote = false;
      list.appendChild(H('li', null,
        H('pre', null, H('code', null, cmd)),
        H('div', { class: 'lab-sol-act' },
          H('button', { type: 'button', class: 'lab-mini', onclick: () => typeIn(cmd, true), title: RU('Вставить в строку терминала') }, DV.ui.icon('terminal'), RU('В терминал')),
          H('button', { type: 'button', class: 'lab-mini', onclick: async () => DV.ui.toast((await DV.ui.copyText(cmd)) ? RU('Скопировано') : RU('Не удалось скопировать')) }, DV.ui.icon('copy'), RU('Копировать')))));
    }
    box.appendChild(list);
    box.appendChild(H('p', { class: 'lab-note' }, RU('Команда из решения встаёт в строку ввода — нажмите Enter в терминале, чтобы выполнить её.')));
    return box;
  }

  function solvedBanner(t) {
    if (t.drill) {
      const set = t.set && dsets.find((x) => x.id === t.set);
      const dd = done();
      const ids = set ? dsetIds(set) : [];
      const at = ids.indexOf(t.id);
      const nx = set ? ids.slice(at + 1).concat(ids.slice(0, at)).map(byId).find((x) => x && !dd[x.id]) : null;
      return H('div', { class: 'lab-win', role: 'status' },
        H('b', null, RU('Задача решена')),
        H('p', null, RU('Все критерии выполнены за ') + fmtDur(cur.solvedAt - cur.started) + (cur.hints ? RU(', подсказок: ') + cur.hints : '') + (cur.solution ? RU(', с решением') : '') + (t.track === 'vim' ? RU(', нажатий: ') + (cur.keys || 0) + RU(' (эталон — ') + t.golf + ')' : '') + '.'),
        H('div', { class: 'lab-actions' },
          nx ? DV.ui.button(RU('Следующее из набора ИИ: ') + nx.title, { small: true, icon: 'arrow', kind: 'primary', onclick: () => openTask(nx.id) }) : null,
          DV.ui.button(RU('Ещё задание: ') + dname(t.drill), { small: true, icon: 'arrow', onclick: () => openTask(drillRandom(t.drill, t.id)) }),
          DV.ui.button(RU('К тренажёру'), { small: true, onclick: () => openTask('__drill:' + t.drill) })));
    }
    const list = t.ai ? Array.from(AI.values()).filter((x) => !x.drill) : TASKS;
    const i = list.indexOf(t);
    const d = done();
    const next = list.slice(i + 1).concat(list.slice(0, i)).find((x) => !d[x.id]);
    return H('div', { class: 'lab-win', role: 'status' },
      H('b', null, RU('Задача решена')),
      H('p', null, (d[t.id] && d[t.id].by === 'ai' ? RU('ИИ засчитал решение за ') : RU('Все критерии выполнены за ')) + fmtDur(cur.solvedAt - cur.started) + (cur.hints ? RU(', подсказок: ') + cur.hints : '') + (cur.solution ? RU(', с решением') : '') + '.'),
      next ? DV.ui.button(RU('Следующая: ') + next.title, { small: true, icon: 'arrow', onclick: () => openTask(next.id) }) : H('p', null, RU('Вы решили все задачи эмулятора.')));
  }

  function resetBtn(label, act) {
    const b = DV.ui.button(label, { icon: 'reset' });
    let armed = 0;
    b.addEventListener('click', () => {
      if (Date.now() - armed < 4000) {
        if (act) act();
        else start(cur.task);
        return;
      }
      armed = Date.now();
      b.lastChild.textContent = RU('Нажмите ещё раз — кластер пересоздастся');
      setTimeout(() => {
        if (b.isConnected) b.lastChild.textContent = label;
      }, 4000);
    });
    return b;
  }

  function openTask(id) {
    if (examOn()) id = '__exam';
    viewTask = id;
    side = 'task';
    mview = 'side';
    const hash = id && !/^__/.test(id) ? '#' + id : id === '__drills' ? '#drills' : id === '__vims' ? '#vim' : /^__drill:/.test(id || '') ? '#drill:' + id.slice(8) : ' ';
    try {
      root.history.replaceState(null, '', hash === ' ' ? root.location.pathname + root.location.search : hash);
    } catch (e) {
      /* file:// */
    }
    renderSide();
    E.side.scrollTop = 0;
  }

  /** Начать задачу (или свободный режим — id null): свежий кластер, поломка, чистый экран. */
  function start(id) {
    if (examOn()) return;
    const t = id ? byId(id) : null;
    c = t ? prep(t, Date.now() % 100000) : K.Cluster.fresh(Date.now() % 100000);
    term = new K.Term(c);
    cur = { task: t ? t.id : null, started: Date.now(), hints: 0, solution: false, results: null, solvedAt: 0 };
    pending = '';
    clearScreen();
    welcome();
    if (t) write(RU('Задача: ') + t.title + '\n\n', 'a-blue');
    setPrompt();
    viewTask = t ? t.id : '__free';
    renderSide();
    renderCluster(true);
    save(true);
    showTerm();
    E.input.focus();
  }



  /* =================================================================================
   * Заказ задач у ИИ-наставника (K.gen): форма, запрос, прогон в эмуляторе, исправление.
   * Заказы — dv:lab:orders: [{id, at, track, level, topics, note, source: 'ai'|'bank', items: [{id, spec} | {ref}]}].
   * ================================================================================= */
  const ORDERS_KEY = 'lab:orders';
  const ORDER_KEY = 'lab:order'; // форма заказа
  const MODE_KEY = 'lab:checkmode'; // auto — ИИ, если он запущен, иначе эмулятор; emu — только эмулятор
  const MAX_ORDERS = 30;
  const G = K.gen;
  let orders = [];
  const AI = new Map(); // id → задача из заказа (K.gen.compile)
  // форма из хранилища — недоверенные данные: каждое поле проверяется
  const form = (() => {
    const f = DV.storage.get(ORDER_KEY, {}) || {};
    const track = K.gen.TRACKS[f.track] ? f.track : 'cka';
    const ids = K.gen.TRACKS[track].topics.map((x) => x[0]);
    return {
      track,
      topics: Array.isArray(f.topics) ? f.topics.filter((x) => ids.includes(x)) : [],
      level: [1, 2, 3].includes(f.level) ? f.level : 2,
      count: [1, 2, 3, 4, 5].includes(f.count) ? f.count : 3,
      note: typeof f.note === 'string' ? f.note.slice(0, 1500) : '',
      prompt: typeof f.prompt === 'string' ? f.prompt.slice(0, 4000) : '',
    };
  })();
  const ord = { busy: false, abort: null, t0: 0, step: '', msg: null, edited: !!form.prompt };

  function loadOrders() {
    const raw = DV.storage.get(ORDERS_KEY, []);
    orders = Array.isArray(raw) ? raw.filter((o) => o && Array.isArray(o.items)) : [];
    AI.clear();
    for (const o of orders) {
      for (const it of o.items) {
        if (!it.spec) continue;
        try {
          AI.set(it.id, G.compile(it.spec, { id: it.id, track: o.track }));
        } catch (e) {
          console.warn(RU('[lab] заказанная задача не читается'), it.id, e);
        }
      }
    }
    loadDrillAI();
  }
  function saveOrders() {
    if (!DV.storage.set(ORDERS_KEY, orders.slice(-MAX_ORDERS))) DV.ui.toast(RU('Не удалось сохранить заказ: хранилище браузера переполнено'));
  }
  const saveForm = () => DV.storage.set(ORDER_KEY, form);
  const checkMode = () => (DV.storage.get(MODE_KEY, 'auto') === 'emu' ? 'emu' : 'auto');
  const fmtWhen = (at) => new Date(at).toLocaleString(K.i18n.locale, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const orderTitles = () => orders.flatMap((o) => o.items.map((it) => (it.spec ? it.spec.title : (byId(it.ref) || {}).title)).filter(Boolean));

  /** Сегментированный переключатель: [[значение, подпись]], текущее, onchange. */
  function seg(label, opts, value, onchange) {
    const box = H('div', { class: 'lab-seg', role: 'group', 'aria-label': label });
    for (const [v, text] of opts) {
      box.appendChild(H('button', { type: 'button', 'aria-pressed': String(v === value), onclick: () => onchange(v) }, text));
    }
    return H('div', { class: 'lab-field' }, H('span', { class: 'lab-flabel' }, label), box);
  }

  function orderCard() {
    const tr = G.TRACKS[form.track];
    const card = H('div', { class: 'lab-card lab-order' }, back(),
      H('span', { class: 'kicker' }, RU('ИИ-наставник')),
      H('h1', null, RU('Заказать задачи')),
      H('div', { class: 'lab-story', html: RU('<p>ИИ составит задачи под ваш запрос: поломку, условие, проверки, подсказки и решение. Прежде чем показать задачу, эмулятор прогоняет её сам: поломка действительно ломает, а эталонное решение проходит все проверки. Не прошедшие задачи ИИ исправляет один раз, остальные отбрасываются.</p>') }));
    const reform = (patch) => {
      Object.assign(form, patch);
      if (!ord.edited) form.prompt = '';
      saveForm();
      renderTask();
    };
    card.appendChild(seg(RU('Направление'), Object.keys(G.TRACKS).map((k) => [k, G.TRACKS[k].label]), form.track, (v) => reform({ track: v, topics: [] })));
    const chips = H('div', { class: 'lab-chips', role: 'group', 'aria-label': RU('Темы') });
    for (const [id, label] of tr.topics) {
      const on = form.topics.includes(id);
      chips.appendChild(H('button', { type: 'button', 'aria-pressed': String(on), onclick: () => reform({ topics: on ? form.topics.filter((x) => x !== id) : form.topics.concat(id) }) }, label));
    }
    card.appendChild(H('div', { class: 'lab-field' }, H('span', { class: 'lab-flabel' }, RU('Темы'), H('small', null, form.topics.length ? RU('выбрано: ') + form.topics.length : RU('не выбраны — любые'))), chips));
    card.appendChild(seg(RU('Сложность'), [[1, RU('★ базовая')], [2, RU('★★ средняя')], [3, RU('★★★ сложная')]], form.level, (v) => reform({ level: v })));
    card.appendChild(seg(RU('Сколько задач'), [1, 2, 3, 4, 5].map((n) => [n, String(n)]), form.count, (v) => reform({ count: v })));
    const note = H('textarea', { class: 'lab-input', rows: 3, maxlength: 1500, placeholder: RU('Например: как на экзамене, с ловушкой в YAML; больше про NetworkPolicy и DNS; задачи на узел node01'), 'aria-label': RU('Пожелания и заметки') });
    note.value = form.note;
    note.addEventListener('input', () => {
      form.note = note.value;
      if (!ord.edited) prompt.value = G.requestText(form, orderTitles());
      saveForm();
    });
    card.appendChild(H('label', { class: 'lab-field' }, H('span', { class: 'lab-flabel' }, RU('Пожелания и заметки')), note));
    const prompt = H('textarea', { class: 'lab-input mono', rows: 7, maxlength: 4000, 'aria-label': RU('Текст запроса для ИИ') });
    prompt.value = ord.edited && form.prompt ? form.prompt : G.requestText(form, orderTitles());
    prompt.addEventListener('input', () => {
      ord.edited = true;
      form.prompt = prompt.value;
      saveForm();
    });
    const resetPrompt = H('button', { type: 'button', class: 'lab-mini', onclick: () => {
      ord.edited = false;
      form.prompt = '';
      prompt.value = G.requestText(form, orderTitles());
      saveForm();
    } }, DV.ui.icon('reset'), RU('Собрать заново по форме'));
    card.appendChild(H('details', { class: 'lab-prompt', open: ord.edited || null },
      H('summary', null, RU('Текст запроса для ИИ')),
      H('p', { class: 'lab-note' }, RU('Его можно переписать своими словами. Правила формата и возможности эмулятора ИИ получает отдельно — их менять не нужно.')),
      prompt, resetPrompt));
    const go = DV.ui.button(ord.busy ? RU('Идёт заказ…') : RU('Заказать задачи'), { kind: 'primary', icon: 'arrow', onclick: () => orderAI(prompt.value) });
    go.disabled = ord.busy;
    const fromBank = DV.ui.button(RU('Подобрать из встроенных'), { onclick: () => orderBank() });
    fromBank.disabled = ord.busy;
    card.appendChild(H('div', { class: 'lab-actions' }, go, fromBank));
    E.orderMsg = H('div', { class: 'lab-omsg', 'aria-live': 'polite' });
    renderOrderMsg();
    card.appendChild(E.orderMsg);
    return card;
  }

  function renderOrderMsg() {
    const box = E.orderMsg;
    if (!box) return;
    box.textContent = '';
    if (ord.busy) {
      E.orderClock = H('span', { class: 'lab-oclock' }, Math.round((Date.now() - ord.t0) / 1000) + RU(' с'));
      box.appendChild(H('div', { class: 'lab-obusy' },
        H('span', { class: 'lab-spin', 'aria-hidden': 'true' }),
        H('span', null, H('b', null, ord.step), E.orderClock),
        H('button', { type: 'button', class: 'lab-mini', onclick: () => ord.abort && ord.abort.abort() }, RU('Отменить'))));
      return;
    }
    const m = ord.msg;
    if (!m) return;
    const kids = [H('b', null, m.title)];
    if (m.text) kids.push(H('p', null, m.text));
    if (m.list && m.list.length) {
      kids.push(H('ul', { class: 'lab-olist' }, m.list.map((x) => H('li', null, H('span', null, x.title), x.note ? H('small', null, x.note) : null))));
    }
    if (m.offline) {
      kids.push(H('div', { class: 'lab-actions' },
        DV.ui.button(RU('Как запустить ИИ-наставника'), { small: true, onclick: () => DV.assistant && DV.assistant.open(null) }),
        DV.ui.button(RU('Подобрать из встроенных'), { small: true, kind: 'primary', onclick: () => orderBank() })));
    }
    box.appendChild(H('div', { class: 'lab-omsg-box ' + (m.kind || '') }, kids));
    // готовый заказ — теми же строками, что и в списке «Заказанные у ИИ»
    const o = m.order && orders.find((x) => x.id === m.order);
    if (o) {
      const rows = orderList(o, done(), m.notes);
      if (rows) box.appendChild(H('div', { class: 'lab-obatch lab-obatch-new' }, orderHead(o, false), rows,
        H('div', { class: 'lab-actions' }, DV.ui.button(RU('Начать с первой'), { kind: 'primary', small: true, onclick: () => openTask(o.items[0].id || o.items[0].ref) }),
          DV.ui.button(RU('Все заказанные задачи'), { small: true, onclick: () => { Object.assign(listPref, { source: 'ordered', filter: 'all' }); DV.storage.set(LIST_KEY, listPref); openTask(null); } }))));
    }
  }
  function orderStep(text) {
    ord.step = text;
    if (side === 'task' && viewTask === '__order') renderOrderMsg();
  }
  const yieldUI = () => new Promise((r) => setTimeout(r, 0));

  /** Заказ у ИИ: запрос → разбор → прогон в эмуляторе → исправление неверных → сохранение. */
  async function orderAI(request) {
    if (ord.busy) return;
    request = String(request || '').trim() || G.requestText(form, orderTitles());
    const snapshot = Object.assign({}, form);
    ord.msg = null;
    if (!DV.assistant || !DV.assistant.complete) {
      ord.msg = { kind: 'bad', title: RU('ИИ-наставник не загрузился'), text: RU('Обновите страницу или подберите задачи из встроенного набора.'), offline: true };
      return renderTask();
    }
    ord.busy = true;
    ord.t0 = Date.now();
    ord.abort = new AbortController();
    ord.step = RU('Проверяю, запущен ли ИИ-наставник…');
    renderTask();
    const signal = ord.abort.signal;
    try {
      const st = DV.assistant.ping ? await DV.assistant.ping() : { online: true };
      if (!st.online) {
        ord.msg = { kind: 'off', title: RU('ИИ-наставник не запущен'), text: st.forbidden ? RU('Сервер работает, но не разрешает этот сайт. Откройте панель наставника — там команда запуска с нужным адресом.') : RU('Задачи составляет ИИ через локальный claude-server. Запустите его (инструкция — в панели наставника) или возьмите задачи из встроенного набора.'), offline: true };
        return;
      }
      orderStep(RU('ИИ составляет задачи…'));
      const text = await DV.assistant.complete(G.messages(request), { jsonSchema: G.SCHEMA, signal });
      const raws = G.parse(text).slice(0, Math.max(snapshot.count, 1));
      if (!raws.length) throw new SyntaxError(RU('пустой список задач'));
      const results = [];
      for (let i = 0; i < raws.length; i++) {
        orderStep(RU('Эмулятор прогоняет задачу ') + (i + 1) + RU(' из ') + raws.length + '…');
        await yieldUI();
        results.push(checkRaw(raws[i], snapshot, i));
      }
      const bad = results.filter((r) => !r.ok);
      if (bad.length) {
        orderStep(RU('ИИ исправляет ') + bad.length + ' ' + G.plural(bad.length, RU('задачу'), RU('задачи'), RU('задач')) + RU(' по замечаниям эмулятора…'));
        await Promise.all(bad.map(async (r) => {
          try {
            const fixed = G.parse(await DV.assistant.complete(G.fixMessages(request, r.raw, r.errors), { jsonSchema: G.SCHEMA, signal }))[0];
            if (!fixed) return;
            await yieldUI();
            const again = checkRaw(fixed, snapshot, r.i);
            if (again.ok) Object.assign(r, again, { fixed: true });
            else r.errors = again.errors;
          } catch (e) {
            if (e.name === 'AbortError') throw e;
            r.errors = r.errors.concat(RU('исправление не удалось: ') + (e.message || e));
          }
        }));
      }
      const good = results.filter((r) => r.ok);
      const dropped = results.filter((r) => !r.ok);
      if (!good.length) {
        ord.msg = { kind: 'bad', title: RU('Ни одна задача не прошла проверку эмулятора'), text: RU('ИИ предложил задачи, которые эмулятор не смог воспроизвести. Попробуйте ещё раз или измените запрос.'), list: dropped.map((r) => ({ title: r.spec.title || RU('Задача ') + (r.i + 1), note: r.errors[0] })) };
        return;
      }
      const at = Date.now();
      const batch = { id: 'o' + at.toString(36), at, track: snapshot.track, level: snapshot.level, topics: snapshot.topics, note: snapshot.note, source: 'ai', items: good.map((r, k) => ({ id: 'ai-' + at.toString(36) + '-' + (k + 1), spec: r.spec })) };
      orders.push(batch);
      saveOrders();
      loadOrders();
      ord.msg = {
        kind: 'ok',
        title: RU('Готово: ') + good.length + ' ' + G.plural(good.length, RU('задача'), RU('задачи'), RU('задач')) + RU(', каждая проверена в эмуляторе'),
        text: [dropped.length ? RU('Отброшено ') + dropped.length + RU(': эмулятор не смог их воспроизвести даже после исправления.') : '', raws.length < snapshot.count ? RU('ИИ прислал ') + raws.length + RU(' из ') + snapshot.count + RU(' заказанных.') : ''].filter(Boolean).join(' '),
        order: batch.id,
        notes: Object.fromEntries(batch.items.map((it, k) => [it.id, good[k].fixed ? RU('исправлена ИИ после прогона') : ''])),
      };
      listPref.source = 'ordered';
      DV.storage.set(LIST_KEY, listPref);
    } catch (e) {
      if (e.name === 'AbortError') ord.msg = { kind: 'muted', title: RU('Заказ отменён') };
      else if (e.kind === 'offline' || e.kind === 'forbidden') ord.msg = { kind: 'off', title: RU('ИИ-наставник недоступен'), text: e.message, offline: true };
      else if (e instanceof SyntaxError) ord.msg = { kind: 'bad', title: RU('ИИ ответил не по формату'), text: RU('Попробуйте ещё раз. Если повторяется — обновите claude-server: нужна поддержка json_schema (скачайте свежий архив в панели наставника). (') + e.message + ')' };
      else ord.msg = { kind: 'bad', title: RU('Не удалось заказать задачи'), text: String(e.message || e) };
    } finally {
      ord.busy = false;
      ord.abort = null;
      if (side === 'task' && viewTask === '__order') renderTask();
      else if (ord.msg) DV.ui.toast(ord.msg.title);
    }
  }
  /** Одна задача из ответа: форма + прогон. {ok, spec, errors, raw, i}. */
  function checkRaw(raw, order, i) {
    const s = G.sanitize(raw, order);
    if (s.errors.length) return { ok: false, spec: s.spec, errors: s.errors, raw, i };
    // два прогона с разными зёрнами: проверки не должны зависеть от случайных имён подов
    let v = G.validate(s.spec, 7 + i);
    if (v.ok) v = G.validate(s.spec, 1009 + i * 31);
    return { ok: v.ok, spec: s.spec, errors: v.errors, raw, i };
  }

  /** Без ИИ: подборка встроенных задач под форму. */
  function orderBank() {
    const ids = G.bank(form, done());
    if (!ids.length) return DV.ui.toast(RU('Подходящих встроенных задач нет'));
    const at = Date.now();
    orders.push({ id: 'o' + at.toString(36), at, track: form.track, level: form.level, topics: form.topics, note: form.note, source: 'bank', items: ids.map((ref) => ({ ref })) });
    saveOrders();
    loadOrders();
    ord.msg = { kind: 'ok', title: RU('Подборка из встроенных задач: ') + ids.length, text: RU('Темы и пожелания учитывает только ИИ; здесь — направление и сложность.'), order: orders[orders.length - 1].id };
    listPref.source = 'ordered';
    DV.storage.set(LIST_KEY, listPref);
    renderTask();
  }

  function deleteOrder(o) {
    const ids = o.items.map((it) => it.id).filter(Boolean);
    if (examOn() && exam.ids.some((id) => ids.includes(id))) return DV.ui.toast(RU('Это вопросы идущего экзамена — удалить заказ можно после него'));
    if (xready && xready.order === o.id) {
      xready = null;
      DV.storage.set(READY_KEY, null);
    }
    orders = orders.filter((x) => x !== o);
    saveOrders();
    const gone = o.items.map((it) => it.id).filter(Boolean);
    loadOrders();
    if (cur.task && gone.includes(cur.task)) {
      cur = Object.assign({}, cur, { task: null, results: null, solvedAt: 0 });
      save(true);
    }
    DV.ui.toast(RU('Заказ удалён'));
    renderTask();
  }

  /** Шапка заказа: когда, направление, сложность, источник; «Удалить» — двойным нажатием. */
  function orderHead(o, withDelete) {
    let del = null;
    if (withDelete) {
      del = H('button', { type: 'button', class: 'lab-mini', title: RU('Удалить заказ') }, RU('Удалить'));
      let armed = 0;
      del.addEventListener('click', () => {
        if (Date.now() - armed < 4000) return deleteOrder(o);
        armed = Date.now();
        del.textContent = RU('Ещё раз — удалить');
        setTimeout(() => del.isConnected && (del.textContent = RU('Удалить')), 4000);
      });
    }
    const src = o.source === 'bank' ? RU('из встроенных') : RU('ИИ');
    return H('div', { class: 'lab-ohead' },
      H('span', null, H('span', { class: 'lab-otag' + (o.source === 'bank' ? ' bank' : '') }, src), fmtWhen(o.at) + ' · ' + G.TRACKS[o.track].label + ' · ' + (o.kind === 'exam' ? RU('пробный экзамен') : LEVEL[o.level])), del);
  }
  /** Задачи заказа строками списка (notes — пометки по id). */
  function orderList(o, d, notes, filter) {
    const ul = H('ul', { class: 'lab-tasks' });
    for (const it of o.items) {
      const t = byId(it.id || it.ref);
      if (!t || (filter && filter !== 'all' && trackOf(t) !== filter)) continue;
      ul.appendChild(taskRow(t, d, notes && notes[t.id]));
    }
    return ul.children.length ? ul : null;
  }
  /** Раздел «Заказанные задачи»: заказы от новых к старым. */
  function ordersSection(d, filter) {
    const sec = H('section', { class: 'lab-group lab-orders' }, H('h2', null, RU('Заказанные задачи')));
    for (const o of orders.slice().reverse()) {
      const ul = orderList(o, d, null, filter);
      if (!ul) continue;
      sec.appendChild(H('div', { class: 'lab-obatch' }, orderHead(o, true), ul));
    }
    return sec.querySelector('.lab-obatch') ? sec : null;
  }
  const clipText = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  /* ------------------------------ проверка решения: ИИ или эмулятор ------------------------------ */
  function modeSwitch() {
    const m = checkMode();
    const box = H('div', { class: 'lab-seg lab-mode', role: 'group', 'aria-label': RU('Чем проверять') });
    for (const [v, label, title] of [['auto', RU('ИИ + эмулятор'), RU('ИИ оценивает решение по фактам эмулятора; если ИИ не запущен — проверяет эмулятор')], ['emu', RU('Только эмулятор'), RU('Автоматические проверки эмулятора, без ИИ')]]) {
      box.appendChild(H('button', { type: 'button', title, 'aria-pressed': String(v === m), onclick: () => {
        DV.storage.set(MODE_KEY, v);
        renderTask();
      } }, label));
    }
    return H('div', { class: 'lab-field lab-modef' }, H('span', { class: 'lab-flabel' }, RU('Проверка')), box);
  }

  /** Вердикт ИИ над фактами эмулятора. */
  function aiBox(t, res) {
    const a = res.ai;
    const box = H('section', { class: 'lab-sec lab-aiv ' + (a.verdict === 'pass' ? 'ok' : 'bad') + (res.stale ? ' stale' : '') });
    box.appendChild(H('h2', null, RU('Вердикт ИИ'), res.stale ? H('small', null, RU('кластер изменился — проверьте снова')) : null));
    box.appendChild(H('p', { class: 'lab-aiv-v' }, a.verdict === 'pass' ? RU('Засчитано') : RU('Пока не засчитано')));
    if (a.summary) box.appendChild(H('div', { class: 'lab-story', html: G.richHtml(a.summary) }));
    if (a.verdict === 'pass' && !res.facts.every((f) => f.ok)) box.appendChild(H('p', { class: 'lab-warn' }, RU('Эмулятор не подтвердил: ') + res.facts.filter((f) => !f.ok).map((f) => f.text).join('; ') + RU('. ИИ засчитал решение по своей оценке — посмотрите факты ниже.')));
    if (a.next) box.appendChild(H('div', { class: 'lab-next' }, H('b', null, RU('Что дальше')), H('div', { class: 'lab-story', html: G.richHtml(a.next) })));
    return box;
  }
  function factsBox(t, facts) {
    const d = H('details', { class: 'lab-facts' }, H('summary', null, RU('Проверка эмулятора: ') + facts.filter((f) => f.ok).length + RU(' из ') + facts.length));
    const ul = H('ul', { class: 'lab-crit' });
    facts.forEach((f) => {
      ul.appendChild(H('li', { class: f.ok ? 'ok' : 'bad' },
        H('span', { class: 'dot', 'aria-hidden': 'true' }, f.ok ? DV.ui.icon('check') : '×'),
        H('span', null, f.text, f.ok ? null : H('small', null, f.why), f.cmd ? H('code', { class: 'lab-fcmd' }, f.cmd) : null)));
    });
    d.appendChild(ul);
    return d;
  }

  /** Проверить решение: факты эмулятора; в режиме auto — ещё вердикт ИИ по ним. */
  async function check(t) {
    if (cur.checking) return;
    const facts = K.tasks.runChecks(c, t).map((r, i) => {
      const ch = t.checks[i];
      return Object.assign({}, r, ch.cmd ? { cmd: ch.cmd, out: ch.last ? ch.last.out : undefined } : {});
    });
    let results = facts.map((f) => ({ ok: f.ok, why: f.why }));
    results.facts = facts;
    let by = 'emulator';
    if (checkMode() === 'auto' && !examStrict() && DV.assistant && DV.assistant.complete) {
      const token = (cur.checkToken = Date.now());
      cur.checking = { abort: new AbortController() };
      renderTask();
      try {
        const st = DV.assistant.ping ? await DV.assistant.ping() : { online: true };
        if (!st.online) throw Object.assign(new Error(RU('ИИ-наставник не запущен')), { kind: 'offline' });
        let screen = segments.map((x) => x.t).join('');
        if (screen.length > 3000) screen = screen.slice(-3000);
        const text = await DV.assistant.complete(G.checkMessages(t, facts, term.hist, screen), { jsonSchema: G.CHECK_SCHEMA, signal: cur.checking.abort.signal });
        if (cur.checkToken !== token || cur.task !== t.id) return;
        const ai = G.parseCheck(text, t.checks.length);
        results = ai.criteria.map((x, i) => ({ ok: x.ok, why: x.why || (x.ok ? '' : facts[i].why) }));
        results.ai = ai;
        results.facts = facts;
        by = 'ai';
      } catch (e) {
        if (cur.checkToken !== token || cur.task !== t.id) return;
        results.note = e.name === 'AbortError' ? RU('Проверка ИИ отменена — результат эмулятора.') : (e.kind === 'offline' || e.kind === 'forbidden' ? RU('ИИ-наставник не запущен') : RU('ИИ не ответил (') + (e.message || e) + ')') + RU(' — проверил эмулятор.');
      } finally {
        if (cur.checkToken === token) cur.checking = null;
      }
    }
    cur.results = results;
    const ok = by === 'ai' ? results.ai.verdict === 'pass' : facts.every((f) => f.ok);
    if (ok && !cur.solvedAt) {
      cur.solvedAt = Date.now();
      const d = done();
      const prev = d[t.id];
      const ms = cur.solvedAt - cur.started;
      d[t.id] = { at: cur.solvedAt, ms: prev && prev.ms && prev.ms < ms ? prev.ms : ms, hints: cur.hints, solution: cur.solution, by };
      DV.storage.set(DONE_KEY, d);
    }
    const n = results.filter((r) => r.ok).length;
    DV.ui.toast(ok ? (by === 'ai' ? RU('ИИ засчитал решение') : RU('Все критерии выполнены')) : RU('Выполнено ') + n + RU(' из ') + results.length);
    save();
    renderTask();
    renderCluster();
  }


  /* =================================================================================
   * «Следующий шаг»: ИИ предлагает одно действие, объясняет его, эмулятор пробует его на копии
   * кластера; ученик копирует, вставляет в терминал или вставляет и выполняет. Каждое нажатие —
   * следующий шаг (ИИ видит, что уже сделано: команды, вывод, кластер, прежние шаги).
   * На экзамене шаг доступен, но это помощь: вопрос отмечается в итоге и истории.
   * ================================================================================= */
  const STEPS_KEY = 'lab:steps'; // история ответов «Следующего шага» (K.gen.stepRecord)
  const stepS = { busy: false, abort: null, t0: 0, phase: '', data: null, dry: null, err: null, fixed: false, entry: null, ret: null, view: 'step' };
  // история: все ответы ИИ, по задачам; filter — эта задача или все; open — открытая запись
  const histS = { filter: null, q: '', open: null, clear: false, focus: null };
  let steps = G.stepClean(DV.storage.get(STEPS_KEY, []));
  function saveSteps() {
    steps = G.stepTrim(steps);
    if (!DV.storage.set(STEPS_KEY, steps)) {
      // хранилище переполнено — отдаём старую половину истории, но не новые шаги
      steps = steps.slice(Math.floor(steps.length / 2));
      DV.storage.set(STEPS_KEY, steps);
    }
    histBadge();
  }
  function histBadge() {
    if (!E.histBtn) return;
    const n = steps.length;
    E.histN.textContent = n ? String(n > 99 ? '99+' : n) : '';
    E.histN.hidden = !n;
    E.histBtn.title = RU('История шагов: ') + (n ? n + ' ' + G.plural(n, RU('ответ'), RU('ответа'), RU('ответов')) + RU(' ИИ') : RU('пока пусто')) + ' (Alt+Shift+N)';
  }
  /** Ученик что-то сделал с шагом — отмечаем в истории (выполнен / вставлен / скопирован). */
  function stepUsed(entry, how) {
    if (!entry) return;
    const e = steps.find((x) => x.id === entry.id) || entry;
    if (!e.used.includes(how)) e.used.push(how);
    saveSteps();
  }
  function stepOpen() {
    if (editor && !editor.vim) return;
    if (E.step.hidden) stepS.ret = doc.activeElement;
    stepS.view = 'step';
    E.step.hidden = false;
    doc.documentElement.classList.add('lab-stepping');
    if (!stepS.busy) stepRequest();
    else stepRender();
  }
  /** Открыть историю шагов (из терминала, из окна шага или Alt+Shift+N). */
  function histOpen(id) {
    if (editor && !editor.vim) return;
    if (E.step.hidden) stepS.ret = doc.activeElement;
    stepS.view = 'hist';
    histS.open = id || null;
    histS.clear = false;
    if (!histS.filter) histS.filter = 'auto';
    E.step.hidden = false;
    doc.documentElement.classList.add('lab-stepping');
    stepRender();
  }
  function stepClose() {
    if (E.step.hidden) return;
    if (stepS.busy && stepS.abort) stepS.abort.abort();
    E.step.hidden = true;
    doc.documentElement.classList.remove('lab-stepping');
    (stepS.ret && stepS.ret.isConnected ? stepS.ret : E.input).focus();
  }
  function stepPhase(text) {
    stepS.phase = text;
    if (!E.step.hidden && stepS.view === 'step') stepRender();
  }
  async function stepRequest() {
    stepS.busy = true;
    stepS.t0 = Date.now();
    stepS.data = null;
    stepS.dry = null;
    stepS.err = null;
    stepS.fixed = false;
    stepS.entry = null;
    stepS.abort = new AbortController();
    const signal = stepS.abort.signal;
    stepPhase(RU('Проверяю, запущен ли ИИ-наставник…'));
    try {
      if (!DV.assistant || !DV.assistant.complete) throw Object.assign(new Error(RU('ИИ-наставник не загрузился — обновите страницу.')), { kind: 'offline' });
      const st = DV.assistant.ping ? await DV.assistant.ping() : { online: true };
      if (!st.online) throw Object.assign(new Error(st.forbidden ? RU('Сервер работает, но не разрешает этот сайт. Откройте панель наставника — там команда запуска с нужным адресом.') : RU('Шаги составляет ИИ через локальный claude-server. Запустите его — инструкция в панели наставника.')), { kind: 'offline' });
      const ctx = context();
      const t = cur.task ? byId(cur.task) : null;
      const ex = examStrict();
      const prev = G.stepPrev(steps, ctx.key, 6);
      // открыт vim или BusyBox vi — шаг клавишами в редакторе; задание тренажёра vim и vi — только через редактор
      const keysMode = !!(editor && editor.vim);
      const edInfo = keysMode ? { kind: editor.v.kind === 'busybox' ? 'busybox' : 'vim', version: editor.v.version || '' } : null;
      const target = keysMode && t && t.vfile ? t.vfile : null;
      const vimTask = !!(t && t.track === 'vim');
      const ask = async (fix) => G.parseStep(await DV.assistant.complete(G.stepMessages({ ctx: ctx.text, solution: t ? t.solution : null, exam: ex, prev, fix, editor: edInfo, target: target ? target.after : null, vimTask }), { jsonSchema: keysMode ? G.KEYS_SCHEMA : G.STEP_SCHEMA, signal }), keysMode);
      const tryStep = (st) => (keysMode ? vimDry(st.keys || '', target) : G.dryRun(c, term.toJSON(), st.commands, { allowEditor: vimTask }));
      const fixText = (st, d) => (keysMode
        ? d.problems.join('\n') + RU('\nКлавиши: ') + (st.keys || '') + RU('\nБуфер после них:\n') + d.after.slice(0, 1500)
        : d.problems.join('\n') + '\n' + d.runs.map((r) => '$ ' + r.cmd.split('\n')[0] + '\n' + (r.err || r.out).slice(0, 300)).join('\n'));
      stepPhase(keysMode ? RU('ИИ смотрит на буфер, курсор и режим и готовит следующее действие…') : RU('ИИ разбирает, что уже сделано, и готовит следующий шаг…'));
      let step = await ask();
      stepPhase(keysMode ? RU('Эмулятор нажимает клавиши на копии редактора…') : RU('Эмулятор пробует шаг на копии кластера…'));
      await new Promise((r) => setTimeout(r, 0));
      let dry = tryStep(step);
      if (!dry.ok) {
        stepPhase(RU('ИИ исправляет шаг по замечаниям эмулятора…'));
        const fix = fixText(step, dry);
        try {
          const again = await ask(fix);
          const dry2 = tryStep(again);
          if (dry2.ok || dry2.problems.length < dry.problems.length) {
            step = again;
            dry = dry2;
            stepS.fixed = true;
          }
        } catch (e) {
          if (e.name === 'AbortError') throw e;
        }
      }
      stepS.data = step;
      stepS.dry = dry;
      // в историю — каждый ответ: задача, время, проба, что ученик с ним сделал
      const entry = G.stepRecord(step, keysMode ? vimDryRecord(step, dry) : dry, { key: ctx.key, task: cur.task, taskTitle: t ? t.title : RU('Свободный режим'), exam: ex, q: ex ? exam.at || 0 : null, of: ex ? exam.ids.length : null, editor: edInfo ? (edInfo.kind === 'busybox' ? 'BusyBox vi' : 'vim') : '' }, { fixed: stepS.fixed });
      steps.push(entry);
      stepS.entry = entry;
      saveSteps();
      if (ex) {
        const id = exam.ids[exam.at];
        exam.helped = exam.helped || {};
        exam.helped[id] = (exam.helped[id] || 0) + 1;
        save();
        renderTask();
      }
    } catch (e) {
      if (e.name === 'AbortError') stepS.err = { kind: 'muted', title: RU('Отменено') };
      else if (e.kind === 'offline' || e.kind === 'forbidden') stepS.err = { kind: 'off', title: RU('ИИ-наставник недоступен'), text: e.message, offline: true };
      else if (e instanceof SyntaxError) stepS.err = { kind: 'bad', title: RU('ИИ ответил не по формату'), text: RU('Попробуйте ещё раз. Если повторяется — обновите claude-server: нужна поддержка json_schema. (') + e.message + ')' };
      else stepS.err = { kind: 'bad', title: RU('Не удалось получить шаг'), text: String(e.message || e) };
    } finally {
      stepS.busy = false;
      stepS.abort = null;
      if (!E.step.hidden && stepS.view === 'step') stepRender();
    }
  }
  /** Итог пробы клавиш словами — для окна шага и истории. */
  function vimDryText(d) {
    const out = [];
    out.push(d.before === d.after ? RU('Буфер не изменился.') : RU('Буфер изменился.'));
    if (d.wrote) out.push(RU('Файл записан.'));
    if (d.closed) out.push(RU('Редактор закрылся.'));
    else if (d.mode) out.push(RU('Режим после клавиш: ') + d.mode + '.');
    if (d.exact === false) out.push(RU('Проба — с текущего буфера и курсора, без истории правок окна.'));
    if (d.match === true) out.push(RU('Файл совпадёт с заданием.'));
    else if (typeof d.match === 'string') out.push(RU('До задания ещё не совпадает: ') + d.match + '.');
    return out.join(' ');
  }
  /** Проба клавиш в виде записи истории (как у команд: «что нажато» и итог). */
  function vimDryRecord(step, d) {
    return { ok: d.ok, problems: d.problems, runs: step.keys ? [{ cmd: step.keys, out: vimDryText(d) }] : [] };
  }
  /** Нажать клавиши шага в открытом редакторе (считаются как нажатия ученика). */
  function stepPress(keys, entry) {
    if (!keys || !editor || !editor.vim) return;
    let list;
    try {
      list = K.Vim.parseKeys(keys);
    } catch (e) {
      DV.ui.toast(RU('Не удалось разобрать клавиши'));
      return;
    }
    stepUsed(entry, 'press');
    stepClose();
    vimKeys(list);
    vimFocus();
  }
  /** Вставить команды: paste — в строку ввода, run — сразу выполнить. entry — запись истории. */
  function stepApply(mode, cmds, entry) {
    if (!cmds || !cmds.length) return;
    const text = cmds.join('\n');
    stepUsed(entry, mode === 'run' ? 'run' : 'paste');
    stepClose();
    if (mode === 'run') {
      E.input.value = '';
      submit(text);
    } else {
      E.input.value = text;
      fitInput();
    }
    showTerm();
    E.input.focus();
    scrollDown();
  }
  async function stepCopy(cmds, entry) {
    const ok = await DV.ui.copyText(cmds.join('\n'));
    if (ok) stepUsed(entry, 'copy');
    DV.ui.toast(ok ? RU('Команды скопированы') : RU('Не удалось скопировать'));
    if (ok && stepS.view === 'hist') stepRender();
  }
  /** Содержимое шага — одно для свежего ответа и для записи истории. */
  function stepContent(d, dry, fixed) {
    const rich = (t) => H('div', { class: 'st-rich', html: G.richHtml(t) });
    const out = [];
    if (d.done) out.push(H('p', { class: 'st-done' }, DV.ui.icon('check'), RU('Похоже, задача уже решена — шаг ниже только проверяет это.')));
    if (d.why) out.push(H('section', null, H('h3', null, RU('Зачем этот шаг')), rich(d.why)));
    if (d.keys) {
      out.push(H('section', null, H('h3', null, RU('Клавиши в редакторе')), H('div', { class: 'st-cmds' }, H('pre', { class: 'st-cmd st-keys' }, d.keys))));
    }
    if (d.commands.length) {
      const cmds = H('div', { class: 'st-cmds' });
      for (const cmd of d.commands) cmds.appendChild(H('pre', { class: 'st-cmd' }, H('span', { class: 'ps', 'aria-hidden': 'true' }, '$ '), cmd));
      out.push(H('section', null, H('h3', null, d.commands.length > 1 ? RU('Команды (') + d.commands.length + RU(', по порядку)') : RU('Команда')), cmds));
    }
    if (d.what) out.push(H('section', null, H('h3', null, d.keys ? RU('Что делают клавиши') : RU('Что делает команда')), rich(d.what)));
    if (d.expect) out.push(H('section', null, H('h3', null, RU('Что вы увидите')), rich(d.expect)));
    if (d.caution) out.push(H('div', { class: 'st-caution' }, H('b', null, RU('Осторожно')), rich(d.caution)));
    if (dry && dry.before !== undefined) {
      // свежая проба клавиш: итог словами и «было / стало» буфера
      const det = H('details', { class: 'st-dry' + (dry.ok ? ' ok' : ' bad'), open: dry.ok ? null : '' },
        H('summary', null, dry.ok ? RU('Эмулятор нажал клавиши на копии редактора: ошибок нет') + (fixed ? RU(' (ИИ исправил шаг после пробы)') : '') : RU('Эмулятор на копии редактора: ') + dry.problems.join('; ')));
      det.appendChild(H('p', { class: 'lab-note' }, vimDryText(dry)));
      if (dry.before !== dry.after && VD) det.appendChild(H('div', { class: 'lab-story', html: VD.diffHtml(dry.path || 'buffer', dry.before + '\n', dry.after + '\n') }));
      out.push(det);
    } else if (dry && dry.runs.length) {
      const det = H('details', { class: 'st-dry' + (dry.ok ? ' ok' : ' bad') },
        H('summary', null, dry.ok ? RU('Эмулятор попробовал шаг на копии кластера: команды выполняются') + (fixed ? RU(' (ИИ исправил шаг после пробы)') : '') : RU('Эмулятор на копии кластера: ') + dry.problems.join('; ')));
      for (const r of dry.runs) det.appendChild(H('pre', { class: 'st-out' }, '$ ' + r.cmd + '\n' + (((r.out || '') + (r.err || '')).trim() || RU('(вывода нет)'))));
      out.push(det);
    }
    if (d.after) out.push(H('p', { class: 'lab-note st-after' }, H('b', null, RU('Дальше: ')), d.after));
    return out;
  }
  /** Каркас окна: шапка, тело, кнопки; фокус — на главную кнопку или на заданный элемент. */
  function stepFrame(head, body, acts, focus) {
    E.step.replaceChildren(H('div', { class: 'st-box' + (stepS.view === 'hist' ? ' st-hist' : '') },
      H('header', { class: 'st-head' + (head.tool ? ' has-tool' : '') },
        head.back || null,
        H('span', { class: 'kicker' }, head.kicker),
        H('h2', { id: 'lab-step-title' }, head.title),
        head.sub ? H('small', null, head.sub) : null,
        head.tool || null,
        H('button', { type: 'button', class: 'icon-btn st-x', title: RU('Закрыть (Esc)'), 'aria-label': RU('Закрыть'), onclick: () => stepClose() }, '×')),
      body, acts));
    const f = focus || acts.querySelector('.b1') || acts.lastChild;
    if (f) f.focus();
  }
  function stepRender() {
    if (stepS.view === 'hist') return histRender();
    const ex = examStrict();
    const d = stepS.data;
    const body = H('div', { class: 'st-body' });
    const t = cur.task ? byId(cur.task) : null;
    if (ex) body.appendChild(H('p', { class: 'lab-warn' }, RU('Идёт пробный экзамен. Шаг от ИИ — это помощь: вопрос будет отмечен в итоге «с помощью ИИ». Баллы считаются как обычно — по кластеру.')));
    if (stepS.busy) {
      E.stepClock = H('span', { class: 'lab-oclock' }, Math.round((Date.now() - stepS.t0) / 1000) + RU(' с'));
      body.appendChild(H('div', { class: 'lab-obusy' },
        H('span', { class: 'lab-spin', 'aria-hidden': 'true' }),
        H('span', null, H('b', null, stepS.phase), E.stepClock),
        H('button', { type: 'button', class: 'lab-mini', onclick: () => stepS.abort && stepS.abort.abort() }, RU('Отменить'))));
      body.appendChild(H('p', { class: 'lab-note' }, RU('ИИ видит задачу, ваши команды, вывод терминала, файл в редакторе и состояние кластера — ничего копировать не нужно.')));
    } else if (stepS.err) {
      const m = stepS.err;
      body.appendChild(H('div', { class: 'lab-omsg-box ' + m.kind }, H('b', null, m.title), m.text ? H('p', null, m.text) : null,
        m.offline ? H('div', { class: 'lab-actions' }, DV.ui.button(RU('Как запустить ИИ-наставника'), { small: true, onclick: () => { stepClose(); DV.assistant && DV.assistant.open(null); } })) : null));
    } else if (d) {
      body.append(...stepContent(d, stepS.dry, stepS.fixed));
    }
    const acts = H('div', { class: 'st-actions' });
    if (d && d.keys && !stepS.busy) {
      const press = DV.ui.button(RU('Нажать в редакторе'), { kind: 'primary', icon: 'file', title: 'Ctrl+Enter', onclick: () => stepPress(d.keys, stepS.entry) });
      press.disabled = !(editor && editor.vim);
      acts.appendChild(press);
      acts.appendChild(DV.ui.button(RU('Скопировать клавиши'), { icon: 'copy', onclick: () => stepCopy([d.keys], stepS.entry) }));
    }
    if (d && d.commands.length && !stepS.busy && !editor) {
      acts.appendChild(DV.ui.button(RU('Вставить и выполнить'), { kind: 'primary', icon: 'terminal', title: 'Ctrl+Enter', onclick: () => stepApply('run', d.commands, stepS.entry) }));
      acts.appendChild(DV.ui.button(RU('Вставить в терминал'), { onclick: () => stepApply('paste', d.commands, stepS.entry) }));
      acts.appendChild(DV.ui.button(RU('Скопировать'), { icon: 'copy', onclick: () => stepCopy(d.commands, stepS.entry) }));
    }
    if (d && d.done && t && !ex && !stepS.busy) acts.appendChild(DV.ui.button(RU('Проверить задачу'), { icon: 'check', onclick: () => { stepClose(); check(t); } }));
    if (!stepS.busy && (d || stepS.err)) {
      acts.appendChild(DV.ui.button(d ? RU('Другой вариант') : RU('Ещё раз'), { icon: 'reset', onclick: () => {
        // заменённый шаг остаётся в истории (с пометкой), но ИИ его больше не считает сделанным
        if (d && stepS.entry) {
          stepS.entry.replaced = true;
          saveSteps();
        }
        stepRequest();
      } }));
    }
    acts.appendChild(DV.ui.button(RU('Закрыть'), { onclick: () => stepClose() }));
    const where = t ? (ex ? RU('Вопрос ') + (exam.at + 1) + RU(' из ') + exam.ids.length + ' · ' : '') + t.title : RU('Свободный режим');
    const tool = steps.length && !stepS.busy ? H('button', { type: 'button', class: 'st-tool', title: RU('Все ответы «Следующего шага» (Alt+Shift+N)'), onclick: () => histOpen() }, DV.ui.icon('history'), RU('История'), H('span', { class: 'n' }, String(steps.length))) : null;
    stepFrame({ tool, kicker: RU('Следующий шаг · ИИ-наставник') + (ex ? RU(' · экзамен') : ''), title: d ? d.title : stepS.busy ? RU('Готовлю следующий шаг') : stepS.err ? stepS.err.title : RU('Следующий шаг'), sub: where }, body, acts, stepS.busy ? acts.lastChild : null);
  }

  /* ---- История шагов: список по задачам, поиск, запись целиком, повтор, файл ---- */
  const stepWhen = (at) => {
    const d = new Date(at);
    const now = new Date();
    const hm = d.toLocaleTimeString(K.i18n.locale, { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === now.toDateString()) return RU('сегодня, ') + hm;
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return RU('вчера, ') + hm;
    return d.toLocaleDateString(K.i18n.locale, { day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }) + ', ' + hm;
  };
  const groupTitle = (e) => (e.exam ? RU('Экзамен · вопрос ') + ((e.q || 0) + 1) + (e.of ? RU(' из ') + e.of : '') + ' · ' : '') + e.taskTitle;
  const USED_TEXT = { run: RU('выполнен'), paste: RU('вставлен'), copy: RU('скопирован'), press: RU('нажат в редакторе') };
  function histTags(e) {
    const tags = [];
    for (const u of ['run', 'press', 'paste', 'copy']) if (e.used.includes(u)) tags.push(H('span', { class: 'sh-tag ok' }, USED_TEXT[u]));
    if (e.step.done) tags.push(H('span', { class: 'sh-tag ok' }, RU('задача решена')));
    if (e.replaced) tags.push(H('span', { class: 'sh-tag' }, RU('заменён другим вариантом')));
    if (e.dry && !e.dry.ok) tags.push(H('span', { class: 'sh-tag warm' }, RU('проба: есть замечания')));
    if (e.exam) tags.push(H('span', { class: 'sh-tag warm' }, RU('экзамен')));
    return tags;
  }
  function histDownload() {
    const md = G.stepMarkdown(steps);
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown;charset=utf-8' }));
    const a = H('a', { href: url, download: 'devops-lab-next-steps-' + new Date().toISOString().slice(0, 10) + '.md' });
    doc.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    DV.ui.toast(RU('История сохранена в файл Markdown'));
  }
  function histRender() {
    const key = context().key;
    const e = histS.open ? steps.find((x) => x.id === histS.open) : null;
    if (e) return histEntry(e, key);
    histS.open = null;
    // на идущем экзамене — только шаги этого экзамена: остальная история (с решениями) откроется после него
    const ex = examOn();
    const base = ex ? steps.filter((x) => x.key.startsWith('exam-' + exam.started + '-')) : steps;
    const mine = base.filter((x) => x.key === key);
    if (histS.filter === 'auto') histS.filter = mine.length ? 'task' : 'all';
    if (histS.filter === 'task' && !mine.length) histS.filter = 'all';
    const pool = histS.filter === 'task' ? mine : base;
    const found = G.stepFind(pool, histS.q);
    const body = H('div', { class: 'st-body' });

    const seg = H('div', { class: 'sh-seg', role: 'tablist', 'aria-label': RU('Какие шаги показать') });
    for (const [k, label, n] of [['task', ex ? RU('Этот вопрос') : RU('Эта задача'), mine.length], ['all', ex ? RU('Весь экзамен') : RU('Все задачи'), base.length]]) {
      seg.appendChild(H('button', { type: 'button', role: 'tab', 'aria-selected': String(histS.filter === k), disabled: k === 'task' && !mine.length ? true : null,
        onclick: () => { histS.filter = k; stepRender(); } }, label, H('span', { class: 'n' }, String(n))));
    }
    const search = H('input', { type: 'search', class: 'sh-q', placeholder: RU('Поиск: команда, ресурс, слово…'), 'aria-label': RU('Поиск по истории шагов') });
    search.value = histS.q;
    search.addEventListener('input', () => {
      histS.q = search.value;
      histS.focus = 'q';
      const pos = search.selectionStart;
      stepRender();
      const q = E.step.querySelector('.sh-q');
      if (q) {
        q.focus();
        q.setSelectionRange(pos, pos);
      }
    });
    if (ex) body.appendChild(H('p', { class: 'lab-note' }, RU('Идёт пробный экзамен: здесь только шаги этого экзамена. Вся остальная история откроется после него.')));
    if (base.length) body.appendChild(H('div', { class: 'sh-tools' }, seg, search));

    if (!base.length) {
      body.appendChild(H('div', { class: 'sh-empty' },
        DV.ui.icon('history'),
        H('b', null, ex ? RU('На этом экзамене шагов от ИИ не было') : RU('Пока нет ни одного шага')),
        H('p', null, RU('Нажмите «Следующий шаг» в шапке терминала (Alt+N) — каждый ответ ИИ появится здесь целиком: зачем шаг, команды, что они делают, что вы увидите. Из истории шаг можно снова вставить или выполнить.'))));
    } else if (!found.length) {
      body.appendChild(H('p', { class: 'sh-none' }, histS.q ? RU('По запросу «') + histS.q.trim() + RU('» ничего не нашлось.') : RU('В этой задаче шагов пока нет.')));
    } else {
      // группы — по задачам (вопросам экзамена), свежие сверху; внутри — по порядку, как шло решение
      const groups = new Map();
      for (const x of found) {
        if (!groups.has(x.key)) groups.set(x.key, []);
        groups.get(x.key).push(x);
      }
      const order = [...groups.entries()].sort((a, b) => b[1][b[1].length - 1].at - a[1][a[1].length - 1].at);
      for (const [k, items] of order) {
        const all = steps.filter((x) => x.key === k);
        const g = H('section', { class: 'sh-group' + (k === key ? ' cur' : '') },
          H('h3', null, H('span', null, groupTitle(items[0])), k === key ? H('span', { class: 'sh-here' }, RU('сейчас')) : null, H('span', { class: 'sh-cnt' }, items.length === all.length ? all.length + ' ' + G.plural(all.length, RU('шаг'), RU('шага'), RU('шагов')) : items.length + RU(' из ') + all.length)));
        const ol = H('ol', { class: 'sh-list' });
        for (const x of items) {
          const n = all.indexOf(x) + 1;
          ol.appendChild(H('li', null, H('button', { type: 'button', class: 'sh-row' + (x.replaced ? ' replaced' : ''), 'data-id': x.id, onclick: () => { histS.open = x.id; stepRender(); } },
            H('span', { class: 'sh-num' }, String(n)),
            H('span', { class: 'sh-main' },
              H('b', null, x.step.title || RU('Шаг')),
              x.step.keys ? H('code', null, x.step.keys.length > 60 ? x.step.keys.slice(0, 60) + ' …' : x.step.keys) : x.step.commands.length ? H('code', null, '$ ' + x.step.commands[0].split('\n')[0] + (x.step.commands.length > 1 || x.step.commands[0].includes('\n') ? ' …' : '')) : null,
              H('span', { class: 'sh-meta' }, H('span', null, stepWhen(x.at)), ...histTags(x))),
            H('span', { class: 'sh-go', 'aria-hidden': 'true' }, DV.ui.icon('arrow')))));
        }
        g.appendChild(ol);
        body.appendChild(g);
      }
    }

    const acts = H('div', { class: 'st-actions' });
    if (histS.clear) {
      acts.appendChild(H('span', { class: 'sh-confirm' }, RU('Удалить все ') + steps.length + ' ' + G.plural(steps.length, RU('шаг'), RU('шага'), RU('шагов')) + RU(' из истории?')));
      acts.appendChild(DV.ui.button(RU('Да, очистить'), { kind: 'primary', onclick: () => { steps = []; saveSteps(); histS.clear = false; histS.q = ''; DV.ui.toast(RU('История шагов очищена')); stepRender(); } }));
      acts.appendChild(DV.ui.button(RU('Отмена'), { onclick: () => { histS.clear = false; stepRender(); } }));
    } else {
      acts.appendChild(DV.ui.button(RU('Следующий шаг'), { kind: 'primary', icon: 'arrow', title: 'Alt+N', onclick: () => stepOpen() }));
      if (steps.length && !ex) {
        acts.appendChild(DV.ui.button(RU('Скачать (.md)'), { icon: 'file', title: RU('Вся история одним файлом Markdown'), onclick: histDownload }));
        acts.appendChild(DV.ui.button(RU('Очистить историю'), { onclick: () => { histS.clear = true; stepRender(); } }));
      }
      acts.appendChild(DV.ui.button(RU('Закрыть'), { onclick: () => stepClose() }));
    }
    const sub = steps.length ? steps.length + ' ' + G.plural(steps.length, RU('ответ'), RU('ответа'), RU('ответов')) + RU(' ИИ · хранятся в этом браузере, последние ') + G.STEP_HIST.max : RU('Ответы ИИ хранятся в этом браузере');
    const want = histS.focus;
    histS.focus = null;
    const focus = want === 'q' ? search : want ? body.querySelector('.sh-row[data-id="' + want + '"]') : body.querySelector('.sh-row') || acts.querySelector('.b1');
    stepFrame({ kicker: RU('История шагов · ИИ-наставник'), title: RU('Все ответы «Следующего шага»'), sub }, body, acts, focus);
  }
  /** Одна запись истории целиком: тот же вид, что у свежего шага, и те же кнопки. */
  function histEntry(e, key) {
    const all = steps.filter((x) => x.key === e.key);
    const n = all.indexOf(e);
    const body = H('div', { class: 'st-body' });
    const del = H('button', { type: 'button', class: 'sh-del', title: RU('Удалить этот шаг из истории'), onclick: () => { steps = steps.filter((x) => x.id !== e.id); saveSteps(); histS.open = null; DV.ui.toast(RU('Шаг удалён из истории')); stepRender(); } }, RU('Удалить'));
    const meta = H('p', { class: 'sh-meta sh-meta-top' }, H('span', null, RU('Шаг ') + (n + 1) + RU(' из ') + all.length + ' · ' + stepWhen(e.at)), ...histTags(e), del);
    body.appendChild(meta);
    if (e.key !== key) body.appendChild(H('p', { class: 'lab-warn' }, RU('Этот шаг ИИ составил для другой задачи') + (e.exam ? RU(' (вопрос пробного экзамена)') : '') + RU('. Перед выполнением убедитесь, что он подходит к текущему кластеру.')));
    else if (n < all.length - 1) body.appendChild(H('p', { class: 'lab-note' }, RU('Это не последний шаг задачи: после него были ещё ') + (all.length - 1 - n) + RU('. Повторное выполнение может ничего не изменить или дать ошибку «уже существует».')));
    body.append(...stepContent(e.step, e.dry, e.fixed));
    const nav = H('div', { class: 'sh-nav' });
    if (n > 0) nav.appendChild(H('button', { type: 'button', class: 'lab-mini', onclick: () => { histS.open = all[n - 1].id; stepRender(); } }, RU('‹ Шаг ') + n));
    if (n < all.length - 1) nav.appendChild(H('button', { type: 'button', class: 'lab-mini next', onclick: () => { histS.open = all[n + 1].id; stepRender(); } }, RU('Шаг ') + (n + 2) + ' ›'));
    if (nav.childNodes.length) body.appendChild(nav);
    const acts = H('div', { class: 'st-actions' });
    if (e.step.keys) {
      const press = DV.ui.button(RU('Нажать в редакторе'), { kind: 'primary', icon: 'file', title: 'Ctrl+Enter', onclick: () => stepPress(e.step.keys, e) });
      press.disabled = !(editor && editor.vim);
      acts.appendChild(press);
      acts.appendChild(DV.ui.button(RU('Скопировать клавиши'), { icon: 'copy', onclick: () => stepCopy([e.step.keys], e) }));
      if (!(editor && editor.vim)) body.appendChild(H('p', { class: 'lab-note' }, RU('Клавиши этого шага нажимаются в открытом редакторе vim или vi — откройте файл и вернитесь к истории.')));
    }
    if (e.step.commands.length && editor) body.appendChild(H('p', { class: 'lab-note' }, RU('Сейчас открыт редактор: команды этого шага можно выполнить после выхода из него.')));
    if (e.step.commands.length && !editor) {
      acts.appendChild(DV.ui.button(RU('Вставить и выполнить'), { kind: 'primary', icon: 'terminal', title: 'Ctrl+Enter', onclick: () => stepApply('run', e.step.commands, e) }));
      acts.appendChild(DV.ui.button(RU('Вставить в терминал'), { onclick: () => stepApply('paste', e.step.commands, e) }));
      acts.appendChild(DV.ui.button(RU('Скопировать'), { icon: 'copy', onclick: () => stepCopy(e.step.commands, e) }));
    }
    acts.appendChild(DV.ui.button(RU('Закрыть'), { onclick: () => stepClose() }));
    const back = H('button', { type: 'button', class: 'st-back', title: 'Esc', onclick: () => { histS.open = null; histS.focus = e.id; stepRender(); } }, RU('‹ Вся история'));
    stepFrame({ back, kicker: RU('История шагов · ') + groupTitle(e), title: e.step.title || RU('Шаг'), sub: null }, body, acts);
  }

  /* =================================================================================
   * Пробный экзамен: случайный набор задач, у каждой свой кластер, общий таймер,
   * без подсказок, решений и проверки до конца; итог — частичный зачёт с весами.
   * ================================================================================= */
  const examOn = () => !!(exam && !exam.finished);
  /** Строгие правила экзамена (без проверки до конца, подсказок, решения, карты кластера) — только у пробного
   * экзамена CKA/CKS. Тренажёр kubectl — серия обычных задач: проверка, подсказки, решение, «Начать заново». */
  const examStrict = () => examOn() && !exam.drill;
  const examLeft = () => (exam ? exam.started + exam.minutes * 60000 - Date.now() : 0);
  // тренажёр kubectl идёт без ограничения времени: часы показывают, сколько прошло (секундомер)
  const examSpent = () => (exam ? Math.max(0, Date.now() - exam.started) : 0);
  const clockText = () => (exam && exam.drill ? fmtClock(examSpent()) : fmtClock(examLeft()));
  function fmtClock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600);
    const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
    return (h ? h + ':' : '') + mm + ':' + String(s % 60).padStart(2, '0');
  }
  function examWeights() {
    // задачу из удалённого набора от ИИ уже не найти — считаем её вес как у средней задачи
    const mins = (id) => (byId(id) || { minutes: 4 }).minutes;
    const total = exam.ids.reduce((a, id) => a + mins(id), 0);
    return (id) => Math.round((mins(id) / total) * 100);
  }

  function examSetup() {
    const card = H('div', { class: 'lab-card' }, back(),
      H('span', { class: 'kicker' }, RU('Как на экзамене CNCF')),
      H('h1', null, RU('Пробный экзамен')),
      H('div', { class: 'lab-story', html: RU('<p>Случайный набор задач из разных глав, общий таймер и только терминал. У каждого вопроса свой кластер: переходите между вопросами в любом порядке — состояние каждого кластера сохраняется, как при смене контекста на настоящем экзамене.</p><ul><li>подсказок, решений и кнопки «Проверить» нет, карта кластера скрыта;</li><li>вопрос можно отметить, чтобы вернуться к нему;</li><li>итог — после «Завершить» или по таймеру: за каждый критерий задачи — часть её баллов, вес задачи пропорционален её объёму;</li><li>проходной балл — как у CNCF: CKA 66 %, CKS 67 %.</li></ul>') }));
    card.appendChild(H('h2', { class: 'lab-xh' }, RU('Из встроенных задач')));
    const opts = H('div', { class: 'lab-exopts' });
    for (const tr of ['cka', 'cks']) {
      const cfg = K.tasks.EXAM[tr];
      const pool = TASKS.filter((t) => t.track === tr);
      const avg = pool.reduce((a, t) => a + t.minutes, 0) / pool.length;
      const approx = Math.round((avg * cfg.size * 1.25) / 5) * 5;
      opts.appendChild(H('button', { type: 'button', class: 'lab-free lab-exopt', onclick: () => examStart(tr) },
        DV.ui.icon('clock'),
        H('span', null, H('b', null, TRACK_LONG[tr]), H('small', null, cfg.size + RU(' задач · около ') + approx + RU(' мин · проходной ') + cfg.pass + ' %'))));
    }
    card.appendChild(opts);
    card.appendChild(examAIBox());
    if (D) card.appendChild(H('section', { class: 'lab-sec' }, H('h2', { class: 'lab-xh' }, 'По одной команде kubectl'),
      H('p', { class: 'lab-note' }, 'Тот же формат, но все задания — на одну команду или подкоманду: get, rollout undo, create secret tls, config use-context…'),
      H('div', { class: 'lab-actions' }, DV.ui.button('Тренажёры по командам kubectl', { small: true, icon: 'terminal', onclick: () => openTask('__drills') }))));
    if (VD) card.appendChild(H('section', { class: 'lab-sec' }, H('h2', { class: 'lab-xh' }, RU('vim и vi')),
      H('p', { class: 'lab-note' }, RU('Тот же формат, но задания — на правку файлов в vim и BusyBox vi: движения, замена, макросы, блоки, YAML, kubectl edit.')),
      H('div', { class: 'lab-actions' }, DV.ui.button(RU('Тренажёр vim и vi'), { small: true, icon: 'file', onclick: () => openTask('__vims') }))));
    card.appendChild(H('p', { class: 'lab-note' }, cur.task || segments.length ? RU('Текущий сеанс (задача или свободный режим) сохранится и вернётся после экзамена.') : RU('После экзамена вернётся обычный режим.')));
    const hist = DV.storage.get(EXAMS_KEY, []) || [];
    if (hist.length) {
      const ul = H('ul', { class: 'lab-crit lab-exhist' });
      for (const h of hist.slice().reverse()) {
        ul.appendChild(H('li', { class: h.pass ? 'ok' : 'bad' },
          H('span', { class: 'dot', 'aria-hidden': 'true' }, h.pass ? DV.ui.icon('check') : '×'),
          H('span', null, TRACK[h.track] + (h.ai ? RU(' · от ИИ') : '') + ' — ' + h.score + ' %' + (h.pass ? RU(', сдан') : RU(', не сдан')) + (h.helped ? RU(' · шагов ИИ: ') + h.helped : ''), H('small', { class: 'when' }, new Date(h.at).toLocaleString(K.i18n.locale, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + ' · ' + h.n + RU(' задач · ') + fmtDur(h.used)))));
      }
      card.appendChild(H('section', { class: 'lab-sec' }, H('h2', null, RU('Ваши экзамены')), ul));
    }
    return card;
  }

  /* ------------------------------ пробный экзамен от ИИ ------------------------------ */
  const XFORM_KEY = 'lab:examorder'; // форма экзамена от ИИ
  const READY_KEY = 'lab:examready'; // составленный, но ещё не начатый экзамен
  const xform = (() => {
    const f = DV.storage.get(XFORM_KEY, {}) || {};
    return {
      track: f.track === 'cks' ? 'cks' : 'cka',
      size: f.size === 'short' ? 'short' : 'full',
      mix: f.mix === 'hard' ? 'hard' : 'exam',
      note: typeof f.note === 'string' ? f.note.slice(0, 1500) : '',
    };
  })();
  const xai = { busy: false, abort: null, t0: 0, step: '', msg: null };
  let xready = null;
  const domainName = (track, id) => ((G.TRACKS[track].topics.find((t) => t[0] === id) || [])[1] || id).replace(/\s*\(.*$/, '');

  function examAIBox() {
    const box = H('section', { class: 'lab-sec lab-xai' },
      H('h2', { class: 'lab-xh' }, RU('Новый экзамен от ИИ')),
      H('p', { class: 'lab-note' }, RU('ИИ составит новые задачи по доменам программы CNCF — столько вопросов на домен, сколько требует его вес. Эмулятор прогонит каждую задачу, прежде чем включить её в экзамен; неверные ИИ исправит, а если не выйдет — вопрос займёт встроенная задача того же направления. Условия вы увидите только после начала, как на настоящем экзамене.')));
    if (xready && !xai.busy) box.appendChild(readyCard());
    const re = (patch) => {
      Object.assign(xform, patch);
      DV.storage.set(XFORM_KEY, xform);
      renderTask();
    };
    const sizes = G.EXAM_SIZES[xform.track];
    box.appendChild(seg(RU('Экзамен'), [['cka', 'CKA'], ['cks', 'CKS']], xform.track, (v) => re({ track: v })));
    box.appendChild(seg(RU('Объём'), [['full', RU('Полный · ') + sizes.full + ' ' + G.plural(sizes.full, RU('вопрос'), RU('вопроса'), RU('вопросов'))], ['short', RU('Короткий · ') + sizes.short + RU(' вопроса')]], xform.size, (v) => re({ size: v })));
    box.appendChild(seg(RU('Сложность'), Object.entries(G.EXAM_MIX), xform.mix, (v) => re({ mix: v })));
    // план: домены, их вес и сложность вопросов
    const plan = G.examPlan(xform.track, sizes[xform.size], xform.mix, 1);
    const rows = H('ul', { class: 'lab-xplan' });
    for (const [id] of G.TRACKS[xform.track].topics) {
      const mine = plan.filter((p) => p.domain === id);
      rows.appendChild(H('li', { class: mine.length ? null : 'off' },
        H('span', { class: 'w' }, G.WEIGHTS[xform.track][id] + ' %'),
        H('span', { class: 'd' }, domainName(xform.track, id)),
        H('span', { class: 'q' }, mine.length ? mine.map((p) => stars(p.level)) : H('small', null, RU('нет вопроса')))));
    }
    box.appendChild(H('div', { class: 'lab-field' }, H('span', { class: 'lab-flabel' }, RU('План'), H('small', null, RU('вес домена в программе · вопросы и их сложность'))), rows));
    const note = H('textarea', { class: 'lab-input', rows: 2, maxlength: 1500, placeholder: RU('Например: больше задач на узлы и kubelet; с ловушками в YAML; без Helm'), 'aria-label': RU('Пожелания к экзамену') });
    note.value = xform.note;
    note.addEventListener('input', () => {
      xform.note = note.value;
      DV.storage.set(XFORM_KEY, xform);
    });
    box.appendChild(H('label', { class: 'lab-field' }, H('span', { class: 'lab-flabel' }, RU('Пожелания')), note));
    const go = DV.ui.button(xai.busy ? RU('ИИ составляет экзамен…') : xready ? RU('Составить другой') : RU('Составить экзамен'), { kind: xready ? null : 'primary', icon: 'arrow', onclick: () => examAI() });
    go.disabled = xai.busy;
    box.appendChild(H('div', { class: 'lab-actions' }, go));
    E.xmsg = H('div', { class: 'lab-omsg', 'aria-live': 'polite' });
    renderXMsg();
    box.appendChild(E.xmsg);
    return box;
  }

  function renderXMsg() {
    const box = E.xmsg;
    if (!box) return;
    box.textContent = '';
    if (xai.busy) {
      E.xClock = H('span', { class: 'lab-oclock' }, Math.round((Date.now() - xai.t0) / 1000) + RU(' с'));
      box.appendChild(H('div', { class: 'lab-obusy' },
        H('span', { class: 'lab-spin', 'aria-hidden': 'true' }),
        H('span', null, H('b', null, xai.step), E.xClock),
        H('button', { type: 'button', class: 'lab-mini', onclick: () => xai.abort && xai.abort.abort() }, RU('Отменить'))));
      return;
    }
    const m = xai.msg;
    if (m) {
      const kids = [H('b', null, m.title)];
      if (m.text) kids.push(H('p', null, m.text));
      if (m.offline) {
        kids.push(H('div', { class: 'lab-actions' },
          DV.ui.button(RU('Как запустить ИИ-наставника'), { small: true, onclick: () => DV.assistant && DV.assistant.open(null) }),
          DV.ui.button(RU('Экзамен из встроенных задач'), { small: true, kind: 'primary', onclick: () => examStart(xform.track) })));
      }
      box.appendChild(H('div', { class: 'lab-omsg-box ' + (m.kind || '') }, kids));
    }
  }
  /** Составленный экзамен: что в нём (без условий) и «Начать». */
  function readyCard() {
    const r = xready;
    const ai = r.slots.filter((x) => !x.filled).length;
    const fixed = r.slots.filter((x) => x.fixed).length;
    const filled = r.slots.length - ai;
    const ul = H('ol', { class: 'lab-xq' });
    for (const x of r.slots) {
      ul.appendChild(H('li', null,
        H('span', { class: 'd' }, domainName(r.track, x.domain), x.filled ? H('small', null, RU('встроенная задача вместо не прошедшей проверку')) : x.fixed ? H('small', null, RU('исправлена ИИ после прогона')) : null),
        H('span', { class: 'm' }, '~' + byId(x.id).minutes + RU(' мин')), stars(byId(x.id).level)));
    }
    return H('div', { class: 'lab-xready' },
      H('div', { class: 'lab-xready-h' },
        H('span', { class: 'lab-otag' }, RU('ИИ')),
        H('b', null, RU('Экзамен готов: ') + TRACK[r.track] + ' · ' + r.ids.length + ' ' + G.plural(r.ids.length, RU('вопрос'), RU('вопроса'), RU('вопросов')) + ' · ' + r.minutes + RU(' мин · проходной ') + r.pass + ' %')),
      H('p', { class: 'lab-note' }, RU('Составлено ') + fmtWhen(r.at) + RU('. От ИИ — ') + ai + (filled ? RU(', встроенных на замену — ') + filled : '') + (fixed ? RU(', исправлено после прогона — ') + fixed : '') + RU('. Каждая задача проверена в эмуляторе: поломка воспроизводится, эталонное решение проходит все критерии.')),
      ul,
      H('div', { class: 'lab-actions' },
        DV.ui.button(RU('Начать экзамен'), { kind: 'primary', icon: 'clock', onclick: () => startReady() }),
        DV.ui.button(RU('Отложить'), { small: true, onclick: () => { xready = null; DV.storage.set(READY_KEY, null); DV.ui.toast(RU('Экзамен отложен: его задачи — в «Заказанных у ИИ»')); renderTask(); } })),
      H('p', { class: 'lab-note' }, RU('После экзамена задачи останутся в «Заказанных у ИИ» — их можно разобрать с подсказками и решением.')));
  }
  function xStep(text) {
    xai.step = text;
    if (side === 'task' && viewTask === '__exam' && !examOn()) renderXMsg();
  }
  function startReady() {
    if (!xready || !xready.ids.every(byId)) {
      xready = null;
      DV.storage.set(READY_KEY, null);
      DV.ui.toast(RU('Задачи этого экзамена больше недоступны — составьте новый'));
      return renderTask();
    }
    const r = xready;
    xready = null;
    DV.storage.set(READY_KEY, null);
    examStart(r.track, r);
  }

  /** Экзамен от ИИ: план по доменам → задачи частями → прогон → исправление → замена встроенными → готово. */
  async function examAI() {
    if (xai.busy) return;
    const snap = Object.assign({}, xform);
    const size = G.EXAM_SIZES[snap.track][snap.size];
    const plan = G.examPlan(snap.track, size, snap.mix, 1);
    xai.msg = null;
    if (!DV.assistant || !DV.assistant.complete) {
      xai.msg = { kind: 'bad', title: RU('ИИ-наставник не загрузился'), text: RU('Обновите страницу или начните экзамен из встроенных задач.'), offline: true };
      return renderTask();
    }
    xai.busy = true;
    xai.t0 = Date.now();
    xai.abort = new AbortController();
    xai.step = RU('Проверяю, запущен ли ИИ-наставник…');
    renderTask();
    const signal = xai.abort.signal;
    try {
      const st = DV.assistant.ping ? await DV.assistant.ping() : { online: true };
      if (!st.online) {
        xai.msg = { kind: 'off', title: RU('ИИ-наставник не запущен'), text: st.forbidden ? RU('Сервер работает, но не разрешает этот сайт. Откройте панель наставника — там команда запуска с нужным адресом.') : RU('Экзамен составляет ИИ через локальный claude-server. Запустите его (инструкция — в панели наставника) или начните экзамен из встроенных задач.'), offline: true };
        return;
      }
      const recent = orderTitles();
      // части по 3 вопроса, по две части одновременно: так ответы короче и приходят быстрее
      const chunks = [];
      for (let i = 0; i < plan.length; i += 3) chunks.push(plan.slice(i, i + 3).map((x, k) => Object.assign({ i: i + k }, x)));
      const got = new Array(plan.length).fill(null);
      let n = 0;
      xStep(RU('ИИ составляет задачи: 0 из ') + plan.length + '…');
      let formatErr = null;
      const runChunk = async (ch) => {
        const req = G.examRequestText(snap.track, ch, snap.note, recent);
        let raws = [];
        try {
          raws = G.parse(await DV.assistant.complete(G.messages(req), { jsonSchema: G.SCHEMA, signal }));
        } catch (e) {
          if (e.name === 'AbortError' || e.kind === 'offline' || e.kind === 'forbidden') throw e;
          formatErr = e;
        }
        ch.forEach((x, k) => (got[x.i] = { raw: raws[k] || null, req }));
        n += Math.min(raws.length, ch.length);
        xStep(RU('ИИ составляет задачи: получено ') + n + RU(' из ') + plan.length + '…');
      };
      for (let i = 0; i < chunks.length; i += 2) await Promise.all(chunks.slice(i, i + 2).map(runChunk));
      const results = [];
      for (let i = 0; i < plan.length; i++) {
        xStep(RU('Эмулятор прогоняет вопрос ') + (i + 1) + RU(' из ') + plan.length + '…');
        await yieldUI();
        const g = got[i];
        results.push(g.raw ? Object.assign(checkRaw(g.raw, { track: snap.track, level: plan[i].level }, i), { req: g.req }) : { ok: false, missing: true, errors: [RU('ИИ не прислал задачу')], i });
      }
      const bad = results.filter((r) => !r.ok && !r.missing);
      if (bad.length) {
        xStep(RU('ИИ исправляет ') + bad.length + ' ' + G.plural(bad.length, RU('задачу'), RU('задачи'), RU('задач')) + RU(' по замечаниям эмулятора…'));
        for (let i = 0; i < bad.length; i += 3) {
          await Promise.all(bad.slice(i, i + 3).map(async (r) => {
            try {
              const fixed = G.parse(await DV.assistant.complete(G.fixMessages(r.req, r.raw, r.errors), { jsonSchema: G.SCHEMA, signal }))[0];
              if (!fixed) return;
              await yieldUI();
              const again = checkRaw(fixed, { track: snap.track, level: plan[r.i].level }, r.i);
              if (again.ok) Object.assign(r, again, { fixed: true });
            } catch (e) {
              if (e.name === 'AbortError') throw e;
            }
          }));
        }
      }
      if (!results.some((r) => r.ok)) {
        xai.msg = formatErr
          ? { kind: 'bad', title: RU('ИИ ответил не по формату'), text: RU('Попробуйте ещё раз. Если повторяется — обновите claude-server: нужна поддержка json_schema (свежий архив — в панели наставника). (') + (formatErr.message || formatErr) + ')' }
          : { kind: 'bad', title: RU('Ни одна задача не прошла проверку эмулятора'), text: RU('Попробуйте ещё раз или начните экзамен из встроенных задач.') };
        return;
      }
      // экзамен: задачи ИИ на своих местах, пустые места — встроенные задачи близкой сложности
      const at = Date.now();
      const items = [];
      const slots = [];
      const used = new Set();
      results.forEach((r, i) => {
        if (!r.ok) return;
        const id = 'ai-' + at.toString(36) + '-' + (i + 1);
        items.push({ id, spec: r.spec });
        slots[i] = { id, domain: plan[i].domain, fixed: !!r.fixed };
      });
      const d = done();
      const pool = TASKS.filter((t) => t.track === snap.track);
      for (let i = 0; i < plan.length; i++) {
        if (slots[i]) continue;
        const want = plan[i].level;
        const pick = pool.filter((t) => !used.has(t.id)).sort((a, b) => (Math.abs(a.level - want) * 3 + (d[a.id] ? 1 : 0)) - (Math.abs(b.level - want) * 3 + (d[b.id] ? 1 : 0)))[0];
        used.add(pick.id);
        slots[i] = { id: pick.id, domain: plan[i].domain, filled: true };
      }
      const oid = 'o' + at.toString(36);
      orders.push({ id: oid, at, kind: 'exam', track: snap.track, level: 0, mix: snap.mix, topics: [], note: snap.note, source: 'ai', items });
      saveOrders();
      loadOrders();
      const ids = slots.map((x) => x.id);
      xready = { v: VERSION, at, track: snap.track, ids, slots, order: oid, minutes: Math.ceil((ids.reduce((sum, id) => sum + byId(id).minutes, 0) * 1.25) / 5) * 5, pass: K.tasks.EXAM[snap.track].pass };
      DV.storage.set(READY_KEY, xready);
    } catch (e) {
      if (e.name === 'AbortError') xai.msg = { kind: 'muted', title: RU('Составление экзамена отменено') };
      else if (e.kind === 'offline' || e.kind === 'forbidden') xai.msg = { kind: 'off', title: RU('ИИ-наставник недоступен'), text: e.message, offline: true };
      else xai.msg = { kind: 'bad', title: RU('Не удалось составить экзамен'), text: String(e.message || e) };
    } finally {
      xai.busy = false;
      xai.abort = null;
      if (side === 'task' && viewTask === '__exam' && !examOn()) renderTask();
      else DV.ui.toast(xready && !xai.msg ? RU('Экзамен от ИИ готов — откройте «Пробный экзамен»') : (xai.msg && xai.msg.title) || RU('Экзамен от ИИ: готово'));
    }
  }

  function examStart(track, preset) {
    if (c && !examOn()) saveNow();
    const pick = preset
      ? { track: preset.track, ids: preset.ids.slice(), minutes: preset.minutes, pass: preset.pass, ai: preset.order, drill: preset.drill }
      : K.tasks.exam(track, Date.now() % 1000003);
    exam = Object.assign(pick, { v: VERSION, started: Date.now(), at: 0, flags: {}, visited: {}, states: {}, seeds: {}, finished: null });
    pick.ids.forEach((id, i) => (exam.seeds[id] = (Date.now() + i * 7919) % 100000));
    examLoad(0);
    save(true);
    showTerm();
    E.input.focus();
  }

  /** Сохранить кластер текущего вопроса в exam.states. */
  function examStash() {
    if (!examOn() || !c) return;
    exam.states[exam.ids[exam.at]] = { cluster: c.toJSON(), term: term.toJSON(), screen: segments.slice(-600) };
  }
  /** Открыть вопрос i: восстановить его кластер или подготовить новый. */
  function examLoad(i) {
    exam.at = i;
    const id = exam.ids[i];
    const t = byId(id);
    const st = exam.states[id];
    clearScreen();
    pending = '';
    if (rsearch) rsearch = null;
    if (st) {
      c = K.Cluster.fromJSON(st.cluster);
      term = new K.Term(c, st.term);
      writeScreen(st.screen);
    } else {
      c = prep(t, exam.seeds[id]);
      term = new K.Term(c);
      write(exLabel() + RU(' · вопрос ') + (i + 1) + RU(' из ') + exam.ids.length + RU(' · свой кластер\n'), 'dim');
      write(RU('Задача: ') + t.title + '\n\n', 'a-blue');
    }
    exam.visited[id] = true;
    if (exam.drill) {
      // тренажёр: у задания свой ход — время, подсказки, решение, результат проверки (как у обычной задачи)
      exam.q = exam.q && typeof exam.q === 'object' ? exam.q : {};
      const q = exam.q[id] && typeof exam.q[id] === 'object' ? exam.q[id] : (exam.q[id] = { task: id, started: Date.now(), hints: 0, solution: false, results: null, solvedAt: 0 });
      Object.assign(q, { task: id, checking: null, checkToken: 0 });
      if (!Array.isArray(q.results)) q.results = null;
      cur = q;
    } else cur = { task: id, started: exam.started, hints: 0, solution: false, results: null, solvedAt: 0 };
    viewTask = '__exam';
    side = 'task';
    setPrompt();
    renderSide();
    scrollDown();
    examTick();
  }
  function examGo(i) {
    if (!examOn() || i === exam.at || i < 0 || i >= exam.ids.length) return;
    if (editor) closeEditor('', false);
    examStash();
    examLoad(i);
    save(true);
    if (!narrow()) E.input.focus({ preventScroll: true });
  }

  function examCard() {
    const n = exam.ids.length;
    const t = byId(exam.ids[exam.at]);
    const w = examWeights();
    const card = H('div', { class: 'lab-card lab-exam' });
    E.examClock = H('b', { class: 'lab-exclock', role: 'timer', 'aria-label': exam.drill ? RU('Прошло времени') : RU('Осталось времени') }, clockText());
    card.appendChild(H('div', { class: 'lab-exhead' },
      H('span', { class: 'kicker' }, exLabel()),
      H('span', { class: 'lab-exleft' }, DV.ui.icon('clock'), E.examClock)));
    const nav = H('div', { class: 'lab-exnav', role: 'group', 'aria-label': RU('Вопросы') });
    exam.ids.forEach((id, i) => {
      const cls = [i === exam.at ? 'cur' : '', exam.flags[id] ? 'flag' : '', exam.visited[id] ? 'seen' : ''].filter(Boolean).join(' ');
      nav.appendChild(H('button', { type: 'button', class: cls || null, 'aria-current': i === exam.at ? 'step' : null, title: byId(id).title + (exam.flags[id] ? RU(' (отмечен)') : ''), onclick: () => examGo(i) }, String(i + 1)));
    });
    card.appendChild(nav);
    card.appendChild(H('div', { class: 'lab-meta' }, H('span', null, RU('Вопрос ') + (exam.at + 1) + RU(' из ') + n), H('span', null, RU('вес ') + w(t.id) + ' %'), stars(t.level)));
    card.appendChild(H('h1', null, t.title));
    card.appendChild(H('div', { class: 'lab-story', html: t.story }));
    if (exam.drill) card.appendChild(drillWork(t));
    const flag = DV.ui.button(exam.flags[t.id] ? RU('Снять отметку') : RU('Отметить, чтобы вернуться'), { small: true, onclick: () => {
      exam.flags[t.id] = !exam.flags[t.id];
      if (!exam.flags[t.id]) delete exam.flags[t.id];
      save();
      renderTask();
    } });
    const row = H('div', { class: 'lab-actions' },
      DV.ui.button(RU('← Назад'), { small: true, onclick: () => examGo(exam.at - 1) }),
      DV.ui.button(RU('Дальше →'), { small: true, onclick: () => examGo(exam.at + 1) }),
      flag);
    if (exam.at === 0) row.firstChild.disabled = true;
    if (exam.at === n - 1) row.children[1].disabled = true;
    card.appendChild(row);
    const finText = exam.drill ? RU('Завершить тренажёр') : RU('Завершить экзамен');
    const fin = DV.ui.button(finText, { kind: 'primary', icon: 'check' });
    let armed = 0;
    fin.addEventListener('click', () => {
      if (Date.now() - armed < 4000) return examFinish('done');
      armed = Date.now();
      const left = exam.ids.filter((id) => !exam.visited[id]).length;
      fin.lastChild.textContent = left ? RU('Не открыто вопросов: ') + left + RU('. Нажмите ещё раз') : RU('Нажмите ещё раз — работа будет проверена');
      setTimeout(() => {
        if (fin.isConnected) fin.lastChild.textContent = finText;
      }, 4000);
    });
    card.appendChild(H('section', { class: 'lab-sec' }, H('h2', null, RU('Сдать работу')),
      H('p', { class: 'lab-note' }, exam.drill ? RU('«Проверить» показывает результат задания сразу. Итог в процентах по всем заданиям — после «Завершить тренажёр». Время не ограничено: часы показывают, сколько вы уже потратили, и это время попадёт в итог.') : RU('Проверка всех вопросов — только в конце. По истечении времени экзамен завершится сам.')),
      H('div', { class: 'lab-actions' }, fin)));
    return card;
  }

  /** Задание тренажёра — всё, что есть у обычной задачи: «Проверить» (ИИ + эмулятор или только эмулятор), «Начать
   * заново», «Задача решена» со временем, вердикт ИИ, критерии с отметками, факты эмулятора, подсказки, решение, разбор. */
  function drillWork(t) {
    const box = H('div', { class: 'lab-dwork' });
    if (cur.solvedAt) box.appendChild(H('p', { class: 'lab-solved' }, DV.ui.icon('check'), RU('Решено за ') + fmtDur(cur.solvedAt - cur.started) + (cur.hints ? RU(', подсказок: ') + cur.hints : '') + (cur.solution ? RU(', с решением') : '')));
    const checkBtn = DV.ui.button(cur.checking ? RU('ИИ проверяет…') : RU('Проверить'), { kind: 'primary', icon: 'check', onclick: () => check(t) });
    checkBtn.classList.add('lab-check');
    checkBtn.disabled = !!cur.checking;
    box.appendChild(H('div', { class: 'lab-actions' }, checkBtn, cur.checking ? H('button', { type: 'button', class: 'lab-mini', onclick: () => cur.checking && cur.checking.abort.abort() }, RU('Отменить проверку ИИ')) : resetBtn(RU('Начать заново'), drillReset)));
    box.appendChild(modeSwitch());
    if (t.track === 'vim') box.appendChild(keysLine(t));
    if (cur.solvedAt) box.appendChild(drillBanner(t));
    const res = cur.results;
    if (res && res.note) box.appendChild(H('p', { class: 'lab-note lab-fallback' }, res.note));
    if (res && res.ai) box.appendChild(aiBox(t, res));
    box.appendChild(criteria(t, res));
    if (res && res.ai && res.facts) box.appendChild(factsBox(t, res.facts));
    if (t.track === 'vim') box.appendChild(vimCheatBox(t));
    box.appendChild(hintsBox(t));
    box.appendChild(solutionBox(t));
    if (t.explain && (cur.solvedAt || cur.solution)) box.appendChild(H('section', { class: 'lab-sec' }, H('h2', null, RU('Разбор')), H('div', { class: 'lab-story', html: t.explain })));
    return box;
  }
  /** Тренажёр vim и vi: сколько клавиш нажато в редакторе и сколько в эталонном решении (обновляет vimKeys). */
  function keysLine(t) {
    E.keyCount = H('b', null, String(cur.keys || 0));
    return H('p', { class: 'lab-keys', title: RU('Считаются клавиши, нажатые в vim и vi, пока идёт это задание; вставка — по одному нажатию на символ') },
      DV.ui.icon('terminal'), RU('Нажатий в редакторе: '), E.keyCount, H('span', null, RU(' · эталонное решение — ') + t.golf + RU(' (ориентир, а не требование)')));
  }
  /** «Задача решена» в тренажёре: время, помощь и переход к следующему нерешённому заданию серии. */
  function drillBanner(t) {
    const q = exam.q || {};
    const n = exam.ids.length;
    const next = [];
    for (let k = 1; k < n; k++) next.push((exam.at + k) % n);
    const nx = next.find((i) => !(q[exam.ids[i]] && q[exam.ids[i]].solvedAt));
    const solved = exam.ids.filter((id) => q[id] && q[id].solvedAt).length;
    return H('div', { class: 'lab-win', role: 'status' },
      H('b', null, RU('Задача решена')),
      H('p', null, ((done()[t.id] || {}).by === 'ai' ? RU('ИИ засчитал решение за ') : RU('Все критерии выполнены за ')) + fmtDur(cur.solvedAt - cur.started) + (cur.hints ? RU(', подсказок: ') + cur.hints : '') + (cur.solution ? RU(', с решением') : '') + (t.track === 'vim' ? RU(', нажатий: ') + (cur.keys || 0) + RU(' (эталон — ') + t.golf + ')' : '') + RU('. Решено заданий: ') + solved + RU(' из ') + n + '.'),
      nx != null
        ? DV.ui.button(RU('Следующее задание: ') + byId(exam.ids[nx]).title, { small: true, icon: 'arrow', onclick: () => examGo(nx) })
        : H('p', null, RU('Все задания решены — нажмите «Завершить тренажёр», чтобы получить итог.')));
  }
  /** «Начать заново» в тренажёре: новый кластер этого задания (новое зерно), ход задания с нуля. */
  function drillReset() {
    if (!examOn() || !exam.drill) return;
    if (editor) closeEditor('', false);
    const id = exam.ids[exam.at];
    exam.seeds[id] = (Date.now() + 104729) % 100000;
    delete exam.states[id];
    if (exam.q) delete exam.q[id];
    examLoad(exam.at);
    save(true);
    showTerm();
    if (!narrow()) E.input.focus({ preventScroll: true });
  }

  /** Завершить: проверить каждый кластер, посчитать баллы, вернуть обычный сеанс. */
  function examFinish(reason) {
    if (!examOn()) return;
    const drillDone = !!exam.drill;
    if (editor) closeEditor('', false);
    examStash();
    const results = {};
    for (const id of exam.ids) {
      const t = byId(id);
      const st = exam.states[id];
      if (!st) {
        results[id] = t.checks.map((ch) => ({ text: ch.text, ok: false, why: RU('вопрос не открывался') }));
        continue;
      }
      try {
        results[id] = K.tasks.runChecks(K.Cluster.fromJSON(st.cluster), t);
      } catch (e) {
        results[id] = t.checks.map((ch) => ({ text: ch.text, ok: false, why: RU('кластер не читается') }));
      }
    }
    const sc = K.tasks.examScore(exam.ids, results, byId);
    const used = exam.drill ? examSpent() : Math.min(exam.minutes * 60000, Date.now() - exam.started);
    exam.finished = { at: Date.now(), used, reason, score: sc.score, per: sc.per, pass: sc.score >= exam.pass, results };
    exam.states = {};
    DV.storage.set(EXAM_KEY, exam);
    if (exam.drill) {
      const dh = (DV.storage.get(DRILLS_KEY, []) || []).concat([{ at: exam.finished.at, drill: exam.drill, set: exam.ai || undefined, score: sc.score, pass: exam.finished.pass, n: exam.ids.length, used, helped: Object.values(exam.helped || {}).reduce((a, b) => a + b, 0) }]).slice(-200);
      DV.storage.set(DRILLS_KEY, dh);
    } else {
    const hist = (DV.storage.get(EXAMS_KEY, []) || []).concat([{ at: exam.finished.at, track: exam.track, score: sc.score, pass: exam.finished.pass, n: exam.ids.length, used, ai: !!exam.ai, helped: Object.values(exam.helped || {}).reduce((a, b) => a + b, 0) }]).slice(-10);
    DV.storage.set(EXAMS_KEY, hist);
    }
    const d = done();
    for (const id of exam.ids) if (sc.per[id] === 100 && !d[id] && !/^(kd|vd):/.test(id)) d[id] = { at: exam.finished.at, exam: true, hints: 0, solution: false };
    DV.storage.set(DONE_KEY, d);
    // обычный сеанс — как был до экзамена
    clearScreen();
    pending = '';
    if (!restore()) {
      c = K.Cluster.fresh(Date.now() % 100000);
      term = new K.Term(c);
      cur = { task: null, started: Date.now(), hints: 0, solution: false, results: null, solvedAt: 0 };
      welcome();
    }
    viewTask = '__exam';
    side = 'task';
    mview = 'side';
    setPrompt();
    renderSide();
    renderCluster(true);
    scrollDown();
    examTick();
    DV.ui.toast(drillDone ? RU('Тренажёр завершён') : reason === 'time' ? RU('Время вышло — экзамен завершён') : RU('Экзамен завершён'));
  }

  /** Помощь в задании тренажёра — для итога: подсказки и решение. */
  function drillHelp(id) {
    const q = exam && exam.drill && exam.q && exam.q[id];
    if (!q) return '';
    return (q.hints ? RU(' · подсказок: ') + q.hints : '') + (q.solution ? RU(' · с решением') : '') + (q.keys && byId(id) && byId(id).track === 'vim' ? RU(' · нажатий: ') + q.keys : '');
  }
  function examResult() {
    const f = exam.finished;
    const card = H('div', { class: 'lab-card' }, back(),
      H('span', { class: 'kicker' }, exLabel() + (f.reason === 'time' ? RU(' · время вышло') : '')),
      H('div', { class: 'lab-exscore ' + (f.pass ? 'ok' : 'bad'), role: 'status' },
        H('b', null, String(f.score), H('i', null, '%')),
        H('span', null, f.pass ? RU('Сдан') : RU('Не сдан'), H('small', null, RU('проходной балл ') + exam.pass + RU(' % · время ') + fmtDur(f.used) + (exam.drill ? '' : RU(' из ') + exam.minutes + RU(' мин'))))));
    const w = examWeights();
    exam.ids.forEach((id, i) => {
      const t = byId(id);
      const pct = f.per[id];
      if (!t) {
        card.appendChild(H('section', { class: 'lab-sec lab-exres' }, H('h2', null, RU('Вопрос ') + (i + 1) + ' · ' + pct + ' %'), H('p', { class: 'lab-note' }, RU('Задание удалено вместе с набором от ИИ.'))));
        return;
      }
      card.appendChild(H('section', { class: 'lab-sec lab-exres' },
        H('h2', null, RU('Вопрос ') + (i + 1) + ' · ' + pct + RU(' % · вес ') + w(id) + ' %' + (exam.helped && exam.helped[id] ? RU(' · с помощью ИИ: шагов ') + exam.helped[id] : '') + drillHelp(id)),
        H('p', { class: 'lab-extitle' }, t.title, ' ', chapterLink(t)),
        criteria(t, f.results[id]).lastChild,
        H('button', { type: 'button', class: 'lab-mini', onclick: () => openTask(id) }, DV.ui.icon('terminal'), pct === 100 ? RU('Открыть задачу') : RU('Разобрать с подсказками'))));
    });
    if (exam.drill) {
      const id = exam.drill;
      card.appendChild(H('div', { class: 'lab-actions' },
        DV.ui.button(exam.ai ? RU('Пройти этот набор ещё раз') : RU('Пройти ещё раз'), { kind: 'primary', icon: 'reset', onclick: () => {
          const set = exam.ai && dsets.find((x) => x.id === exam.ai);
          exam = null;
          DV.storage.set(EXAM_KEY, null);
          if (set) dsetStart(set);
          else drillStart(id);
        } }),
        DV.ui.button(RU('К тренажёру'), { onclick: () => {
          exam = null;
          DV.storage.set(EXAM_KEY, null);
          openTask('__drill:' + id);
        } }),
        famOf(id) === D ? H('a', { class: 'lab-mini', href: DV.page.rootPath() + D.article(id) }, DV.ui.icon('book'), 'Статья о команде') : null));
      return card;
    }
    card.appendChild(H('div', { class: 'lab-actions' },
      DV.ui.button(RU('Новый экзамен'), { kind: 'primary', icon: 'reset', onclick: () => examClose(true) }),
      DV.ui.button(RU('К задачам'), { onclick: () => examClose(false) })));
    return card;
  }
  /* =================================================================================
   * Тренажёры — серия заданий одной темы как пробный экзамен, с секундомером; каждое задание —
   * как обычная задача (проверка, подсказки, решение, разбор). Две семьи (famOf):
   *   kubectl (engine/drills.js) — засчитывается, только если результат получен нужной командой
   *     (журнал kubectl); только на русском — как справочник kubectl/;
   *   vim и vi (engine/vimdrills.js) — правка файла в настоящем vim или BusyBox vi, засчитывается
   *     файл, совпавший до символа и записанный из редактора (журнал vimlog); три языка.
   * ================================================================================= */
  /** Подпись идущего экзамена или тренажёра. */
  function exLabel() {
    if (exam && exam.drill && famOf(exam.drill)) return RU('Тренажёр · ') + dname(exam.drill) + (exam.ai ? RU(' · задания от ИИ') : '');
    return RU('Пробный экзамен ') + TRACK[exam.track] + (exam.ai ? RU(' · от ИИ') : '');
  }
  /** #drills, #vim, #drill:<цель> → вид боковой панели. */
  function drillView(h) {
    if (!h) return null;
    if (h === 'drills') return D ? '__drills' : null;
    if (h === 'vim') return VD ? '__vims' : null;
    const m = /^drill:(.+)$/.exec(h);
    return m && famOf(m[1]) ? '__drill:' + m[1] : null;
  }
  /** Случайное задание по цели (не то же, что сейчас). */
  function drillRandom(id, not) {
    const F = famOf(id);
    const pool = F.pool(id);
    for (let i = 0; i < 6; i++) {
      const x = pool[Math.floor(Math.random() * pool.length)];
      const tid = (F === VD ? 'vd:' : 'kd:') + x.target + ':' + x.k + ':' + (1 + Math.floor(Math.random() * 99998));
      if (tid !== not) return tid;
    }
    return not;
  }
  function drillStart(id) {
    if (examOn()) return;
    examStart(null, famOf(id).session(id, Date.now() % 1000003));
  }
  const drillHist = () => (DV.storage.get(DRILLS_KEY, []) || []).filter((h) => h && famOf(h.drill));
  /** Лучший результат и число попыток по цели. */
  function drillBest(id) {
    const list = drillHist().filter((h) => h.drill === id);
    return list.length ? { n: list.length, best: Math.max(...list.map((h) => h.score)), pass: list.some((h) => h.pass) } : null;
  }
  function drillRow(id, small) {
    const t = D.BY[id];
    const b = drillBest(id);
    const n = D.pool(id).length;
    const ns = dsets.filter((s) => s.drill === id).length;
    const sub = t.subs.length ? t.subs.length + ' ' + G.plural(t.subs.length, 'подкоманда', 'подкоманды', 'подкоманд') + ' · ' : '';
    return H('li', null, H('button', { type: 'button', class: 'lab-task' + (b && b.pass ? ' ok' : '') + (small ? ' lab-dsub' : ''), 'data-drill': id, onclick: () => openTask('__drill:' + id) },
      H('span', { class: 'mark', 'aria-hidden': 'true' }, b && b.pass ? DV.ui.icon('check') : null),
      H('span', { class: 'txt' }, H('b', null, H('code', null, 'kubectl ' + t.path)),
        H('small', null, (t.parent ? '' : (D.TITLES[id] || '') + ' · ') + sub + n + ' ' + G.plural(n, 'вид заданий', 'вида заданий', 'видов заданий') + (ns ? ' · наборов от ИИ: ' + ns : '') + (b ? ' · лучший результат ' + b.best + ' %, попыток ' + b.n : ''))),
      null));
  }
  function drillList() {
    const wrap = H('div', { class: 'lab-list' }, back(),
      H('div', { class: 'lab-intro' },
        H('span', { class: 'kicker' }, 'Команды kubectl · ' + D.TARGETS.length + ' тренажёров'),
        H('h1', null, 'Тренажёры по командам kubectl'),
        H('p', null, 'Для каждой команды и подкоманды из справочника — тренажёр в формате пробного экзамена: несколько заданий, у каждого свой кластер, секундомер и итог в процентах. Задание засчитывается, только если результат верный и он получен именно этой командой — эмулятор ведёт журнал вызовов kubectl. Проходной балл — 80 %. В карточке каждого тренажёра можно заказать новые задания у ИИ — эмулятор проверит каждое, прежде чем показать.'),
        H('p', null, H('a', { href: DV.page.rootPath() + 'kubectl/index.html' }, 'Справочник «Команды kubectl»'), ' — статья о каждой команде с флагами и примерами.')));
    const q = H('input', { type: 'search', class: 'sh-q lab-dq', placeholder: 'Найти команду: rollout, secret, taint…', 'aria-label': 'Поиск тренажёра' });
    const body = H('div');
    const draw = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const hit = (id) => {
        const t = D.BY[id];
        const hay = ('kubectl ' + t.path + ' ' + (D.TITLES[id] || D.TITLES[t.parent] || '')).toLowerCase();
        return words.every((w) => hay.includes(w));
      };
      body.textContent = '';
      let shown = 0;
      for (const [title, ids] of D.GROUPS) {
        const ul = H('ul', { class: 'lab-tasks' });
        for (const id of ids) {
          const t = D.BY[id];
          const subs = [];
          for (const s of t.subs) for (const x of [s, ...D.BY[s].subs]) if (!subs.includes(x)) subs.push(x);
          const subHits = subs.filter(hit);
          if (!hit(id) && !subHits.length) continue;
          ul.appendChild(drillRow(id));
          for (const s of words.length ? subHits : subs) ul.appendChild(drillRow(s, true));
          shown++;
        }
        if (ul.children.length) body.appendChild(H('section', { class: 'lab-group' }, H('h2', null, title), ul));
      }
      if (!shown) body.appendChild(H('p', { class: 'lab-note' }, 'Ничего не нашлось. Попробуйте имя команды: get, apply, config…'));
    };
    q.addEventListener('input', draw);
    draw();
    wrap.appendChild(H('div', { class: 'lab-dsearch' }, q));
    wrap.appendChild(body);
    return wrap;
  }

  /** Строка темы тренажёра vim и vi: название, клавиши темы, лучший результат. */
  function vimRow(id, small) {
    const t = VD.BY[id];
    const b = drillBest(id);
    const n = VD.pool(id).length;
    const ns = dsets.filter((s) => s.drill === id).length;
    const keys = VD.cheat(id).slice(0, 3).map((x) => x[0]).join('   ');
    return H('li', null, H('button', { type: 'button', class: 'lab-task' + (b && b.pass ? ' ok' : '') + (small ? ' lab-dsub' : ''), 'data-drill': id, onclick: () => openTask('__drill:' + id) },
      H('span', { class: 'mark', 'aria-hidden': 'true' }, b && b.pass ? DV.ui.icon('check') : null),
      H('span', { class: 'txt' }, H('b', null, VD.title(id)),
        H('small', null, H('code', { class: 'lab-vkeys' }, keys), ' · ' + RU('видов заданий: ') + n + (ns ? RU(' · наборов от ИИ: ') + ns : '') + (b ? RU(' · лучший результат ') + b.best + RU(' %, попыток ') + b.n : ''))),
      null));
  }
  function vimList() {
    const total = VD.TARGETS.filter((t) => t.parent).reduce((s, t) => s + VD.pool(t.id).length, 0);
    const wrap = H('div', { class: 'lab-list' }, back(),
      H('div', { class: 'lab-intro' },
        H('span', { class: 'kicker' }, RU('Vim и vi · видов заданий: ') + total),
        H('h1', null, RU('Тренажёр vim и vi')),
        H('p', null, RU('На экзаменах CKA и CKS файлы правят прямо в терминале: манифесты, kubectl edit, static Pod, конфиги. Здесь каждое задание — правка настоящего файла в эмуляторе: Vim 9.1 на узлах (как в Ubuntu) и BusyBox vi внутри контейнеров busybox и alpine. Задание засчитывается, только если файл совпал с заданием до символа и сохранён из редактора.')),
        H('p', null, RU('Тема — серия заданий как пробный экзамен с секундомером, а каждое задание — как обычная задача: «Проверить», подсказки, решение клавишами с пояснениями, разбор и счётчик нажатий. В карточке темы можно заказать новые задания у ИИ: эмулятор сам нажмёт их клавиши в редакторе и сверит результат, прежде чем показать.'))));
    // поиск — как в тренажёрах kubectl: по названию темы, клавишам и описаниям шпаргалки
    const q = H('input', { type: 'search', class: 'sh-q lab-dq', placeholder: RU('Найти тему или клавишу: макрос, :g, ciw, dos…'), 'aria-label': RU('Поиск темы') });
    const body = H('div');
    const hay = (id) => [VD.title(id), VD.label(id), id].concat(...VD.cheat(id)).join(' ').toLowerCase();
    const draw = () => {
      const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
      const hit = (id) => words.every((w) => hay(id).includes(w));
      body.textContent = '';
      let shown = 0;
      for (const [title, ids] of VD.groups()) {
        const ul = H('ul', { class: 'lab-tasks' });
        for (const id of ids) {
          const subs = VD.BY[id].subs;
          const subHits = words.length ? subs.filter(hit) : subs;
          if (words.length && !hit(id) && !subHits.length) continue;
          ul.appendChild(vimRow(id));
          for (const s of subHits) ul.appendChild(vimRow(s, true));
          shown++;
        }
        if (ul.children.length) body.appendChild(H('section', { class: 'lab-group' }, H('h2', null, title), ul));
      }
      if (!shown) body.appendChild(H('p', { class: 'lab-note' }, RU('Ничего не нашлось. Попробуйте: поиск, замена, регистр, блок, yaml, kubectl edit…')));
    };
    q.addEventListener('input', draw);
    draw();
    wrap.appendChild(H('div', { class: 'lab-dsearch' }, q));
    wrap.appendChild(body);
    return wrap;
  }

  function drillCard(id) {
    const F = famOf(id);
    const vim = F === VD;
    const vi = vim && (id === 'vi' || F.BY[id].parent === 'vi');
    const t = F.BY[id];
    const parent = t.parent ? F.BY[t.parent] : null;
    const all = F.pool(id);
    const targets = [...new Set(all.map((x) => x.target))];
    const sess = F.session(id, 1);
    const rule = vim
      ? vi
        ? RU('файл в контейнере совпал с заданием до символа (пробелы в конце строк и переводы строк тоже) и записан из vi внутри контейнера;')
        : RU('файл совпал с заданием до символа (пробелы в конце строк и концы строк тоже) и записан из vim — правка через echo, sed или nano не засчитывается;')
      : 'результат верный и в терминале успешно выполнена команда <code>kubectl ' + t.path + '</code> (её дополнительные флаги — на ваше усмотрение);';
    const card = H('div', { class: 'lab-card' },
      H('button', { type: 'button', class: 'lab-back', onclick: () => openTask(vim ? '__vims' : '__drills') }, vim ? RU('← Все темы vim и vi') : '← Все тренажёры'),
      H('span', { class: 'kicker' }, vim ? RU('Тренажёр vim и vi · как пробный экзамен') : 'Тренажёр по команде · как пробный экзамен'),
      H('h1', null, vim ? VD.title(id) : H('code', null, 'kubectl ' + t.path)),
      H('p', { class: 'lab-topic' }, vim
        ? vi ? RU('BusyBox vi 1.36 внутри контейнера: kubectl exec -it <под> -- vi <файл>') : RU('Vim 9.1 на узле controlplane — как vim.basic в Ubuntu 24.04 на экзамене')
        : D.TITLES[id] || (parent ? 'Подкоманда kubectl ' + parent.path + ' — ' + (D.TITLES[parent.parent || parent.id] || '') : '')),
      H('div', { class: 'lab-meta' },
        H('span', null, sess.ids.length + ' ' + G.plural(sess.ids.length, RU('задание'), RU('задания'), RU('заданий'))),
        H('span', null, RU('без ограничения времени · ориентир ~') + sess.minutes + RU(' мин')),
        H('span', null, RU('проходной ') + F.PASS + ' %'),
        H('span', null, all.length + ' ' + G.plural(all.length, RU('вид заданий'), RU('вида заданий'), RU('видов заданий')))),
      H('div', { class: 'lab-story', html: '<p>' + RU('Задания выбираются случайно из ') + all.length + ' ' + G.plural(all.length, RU('вида'), RU('видов'), RU('видов')) + (targets.length > 1 ? (vim ? RU(' — по кругу между темами, чтобы попались все') : ' — по кругу между подкомандами, чтобы попались все') : '') + RU('; имена, значения и файлы каждый раз новые. Как на пробном экзамене:') + '</p><ul><li>' + RU('у каждого задания свой кластер, переходите между ними в любом порядке;') + '</li><li>' + RU('у каждого задания — «Проверить» (ИИ + эмулятор или только эмулятор), «Начать заново», подсказки, решение и разбор, как у обычной задачи;') + '</li><li>' + RU('времени не ограничено: секундомер показывает, сколько прошло, а затраченное время попадает в итог и историю попыток;') + '</li><li>' + RU('задание засчитывается, только если ') + rule + '</li><li>' + RU('вес задания пропорционален его объёму, проходной балл — ') + F.PASS + ' %.</li>' + (vim ? '<li>' + RU('счётчик показывает, сколько клавиш вы нажали в редакторе, а рядом — длину эталонного решения: это ориентир, а не требование.') + '</li>' : '') + '</ul>' }));
    if (targets.length > 1) {
      card.appendChild(H('section', { class: 'lab-sec' }, H('h2', null, RU('Что попадётся')),
        H('ul', { class: 'lab-tasks' }, ...targets.filter((x) => x !== id).map((x) => (vim ? vimRow(x, true) : drillRow(x, true))))));
    }
    if (vim) {
      card.appendChild(H('section', { class: 'lab-sec' }, H('h2', null, RU('Шпаргалка темы')),
        H('dl', { class: 'lab-vcheat' }, ...VD.cheat(id).flatMap(([k, d]) => [H('dt', null, H('kbd', null, k)), H('dd', null, d)]))));
    }
    const go = DV.ui.button(RU('Начать тренажёр'), { kind: 'primary', icon: 'clock', onclick: () => drillStart(id) });
    if (examOn()) go.disabled = true;
    card.appendChild(H('div', { class: 'lab-actions' }, go,
      DV.ui.button(RU('Одно задание с подсказками'), { onclick: () => openTask(drillRandom(id)) }),
      vim ? null : H('a', { class: 'lab-mini', href: DV.page.rootPath() + D.article(id) }, DV.ui.icon('file'), 'Статья о команде')));
    card.appendChild(H('p', { class: 'lab-note' }, cur.task || segments.length ? RU('Текущий сеанс сохранится и вернётся после тренажёра.') : RU('После тренажёра вернётся обычный режим.')));
    card.appendChild(drillAIBox(id));
    const hist = drillHist().filter((h) => h.drill === id);
    if (hist.length) {
      const ul = H('ul', { class: 'lab-crit lab-exhist' });
      for (const h of hist.slice(-10).reverse()) {
        ul.appendChild(H('li', { class: h.pass ? 'ok' : 'bad' },
          H('span', { class: 'dot', 'aria-hidden': 'true' }, h.pass ? DV.ui.icon('check') : '×'),
          H('span', null, h.score + ' %' + (h.pass ? RU(', пройден') : RU(', не пройден')) + (h.set ? RU(' · задания от ИИ') : '') + (h.helped ? RU(' · шагов ИИ: ') + h.helped : ''), H('small', { class: 'when' }, fmtWhen(h.at) + ' · ' + h.n + ' ' + G.plural(h.n, RU('задание'), RU('задания'), RU('заданий')) + ' · ' + fmtDur(h.used)))));
      }
      card.appendChild(H('section', { class: 'lab-sec' }, H('h2', null, RU('Ваши попытки')), ul));
    }
    return card;
  }

  /* ---------------------------------------------------------------------------------
   * Задания тренажёра от ИИ (F.ai*): набор новых заданий по выбранной теме. kubectl — прогон на двух
   * зёрнах (поломка, решение, нужная команда в журнале); vim и vi — клавиши ИИ нажимаются в настоящем
   * редакторе, файл сверяется с ожидаемым, затем задание прогоняется в кластере. Не прошедшие ИИ
   * исправляет один раз, оставшиеся места занимают встроенные. Наборы — dv:lab:drillai (kubectl) и
   * dv:lab:vimai (vim и vi), недоверенные данные: F.aiClean; формы — dv:lab:drillaiform, dv:lab:vimaiform.
   * --------------------------------------------------------------------------------- */
  const DAI_KEY = 'lab:drillai';
  const DAI_FORM_KEY = 'lab:drillaiform';
  const VAI_KEY = 'lab:vimai';
  const VAI_FORM_KEY = 'lab:vimaiform';
  const aiKeyOf = (F) => (F === VD ? VAI_KEY : DAI_KEY);
  let dsets = [];
  const dforms = new Map();
  /** Форма заказа семьи: количество, сложность, пожелания (своя у kubectl и у vim). */
  function dformOf(F) {
    if (!dforms.has(F)) {
      const f = DV.storage.get(F === VD ? VAI_FORM_KEY : DAI_FORM_KEY, {}) || {};
      dforms.set(F, {
        count: F.AI_SIZES.includes(f.count) ? f.count : 5,
        level: [0, 1, 2, 3].includes(f.level) ? f.level : 0,
        note: typeof f.note === 'string' ? f.note.slice(0, 1500) : '',
      });
    }
    return dforms.get(F);
  }
  const saveDform = (F) => DV.storage.set(F === VD ? VAI_FORM_KEY : DAI_FORM_KEY, dformOf(F));
  // prompt — текст запроса, который ученик переписал (по цели; не сохраняется между сеансами)
  const dai = { busy: false, abort: null, t0: 0, step: '', msg: null, drill: null, prompt: {} };

  function loadDrillAI() {
    dsets = [];
    for (const F of [D, VD]) {
      if (!F) continue;
      for (const s of F.aiClean(DV.storage.get(aiKeyOf(F), []))) {
        dsets.push(s);
        for (const it of s.items) {
          try {
            AI.set(it.id, F.aiCompile(it.spec, { id: it.id, drill: s.drill, set: s.id }));
          } catch (e) {
            console.warn('[lab] задание тренажёра от ИИ не читается', it.id, e);
          }
        }
      }
    }
    dsets.sort((a, b) => a.at - b.at);
  }
  function saveDrillAI() {
    let ok = true;
    for (const F of [D, VD]) if (F) ok = DV.storage.set(aiKeyOf(F), dsets.filter((s) => famOf(s.drill) === F).slice(-F.AI_MAX_SETS)) && ok;
    if (!ok) DV.ui.toast(RU('Не удалось сохранить задания: хранилище браузера переполнено'));
  }
  const dsetTitles = (id) => dsets.filter((s) => s.drill === id).flatMap((s) => s.items.map((it) => it.spec.title));
  const dsetIds = (s) => s.items.map((it) => it.id).concat(s.fill || []);

  /** Справка kubectl (lab/engine/kref.js): страница грузит её сама; если не загрузилась — пробуем ещё раз. */
  let krefWait = null;
  function needKref() {
    if (K.kref) return Promise.resolve(true);
    if (!krefWait) {
      krefWait = new Promise((resolve) => {
        const s = doc.createElement('script');
        s.src = DV.page.rootPath() + 'lab/engine/kref.js';
        s.onload = () => resolve(!!K.kref);
        s.onerror = () => {
          krefWait = null;
          resolve(false);
        };
        doc.head.appendChild(s);
      });
    }
    return krefWait;
  }

  function drillAIBox(id) {
    const F = famOf(id);
    const vim = F === VD;
    const form = dformOf(F);
    const box = H('section', { class: 'lab-sec lab-xai lab-dai' },
      H('h2', { class: 'lab-xh' }, RU('Новые задания от ИИ')),
      H('p', { class: 'lab-note' }, vim
        ? RU('ИИ составит задания по теме «') + VD.title(id) + RU('»: свои файлы и ситуации из работы DevOps. Прежде чем показать задание, эмулятор открывает файл в настоящем редакторе, нажимает эталонные клавиши ИИ и сверяет результат до символа, а затем прогоняет задание в кластере. Не прошедшие ИИ исправляет один раз, а если не выйдет — место занимает встроенное задание.')
        : 'ИИ составит задания именно по команде kubectl ' + F.BY[id].path + ': разные флаги и сценарии, по справке kubectl ' + ((K.kref && K.kref.version) || 'v1.37') + '. Прежде чем показать задание, эмулятор прогоняет его на двух кластерах: подготовка ломает, эталонное решение проходит все проверки и выполняет нужную команду. Не прошедшие ИИ исправляет один раз, а если не выйдет — место занимает встроенное задание.'));
    const re = (patch) => {
      Object.assign(form, patch);
      saveDform(F);
      renderTask();
    };
    box.appendChild(seg(RU('Сколько заданий'), F.AI_SIZES.map((n) => [n, String(n)]), form.count, (v) => re({ count: v })));
    box.appendChild(seg(RU('Сложность'), F.AI_LEVELS, form.level, (v) => re({ level: v })));
    const note = H('textarea', { class: 'lab-input', rows: 2, maxlength: 1500, placeholder: vim ? RU('Например: больше про макросы и :g; манифесты Deployment; задания как на CKA') : 'Например: больше про -o jsonpath и --dry-run; с ловушкой в namespace; задания как на CKA', 'aria-label': RU('Пожелания к заданиям') });
    note.value = form.note;
    const prompt = H('textarea', { class: 'lab-input mono', rows: 6, maxlength: 4000, 'aria-label': RU('Текст запроса для ИИ') });
    const fresh = () => F.aiRequest(id, form, dsetTitles(id));
    prompt.value = dai.prompt[id] != null ? dai.prompt[id] : fresh();
    note.addEventListener('input', () => {
      form.note = note.value;
      saveDform(F);
      if (dai.prompt[id] == null) prompt.value = fresh();
    });
    prompt.addEventListener('input', () => (dai.prompt[id] = prompt.value));
    box.appendChild(H('label', { class: 'lab-field' }, H('span', { class: 'lab-flabel' }, RU('Пожелания')), note));
    box.appendChild(H('details', { class: 'lab-prompt', open: dai.prompt[id] != null || null },
      H('summary', null, RU('Текст запроса для ИИ')),
      H('p', { class: 'lab-note' }, vim ? RU('Его можно переписать своими словами. Правила формата, возможности редактора и примеры заданий ИИ получает отдельно.') : 'Его можно переписать своими словами. Справку kubectl, правила формата и возможности эмулятора ИИ получает отдельно.'),
      prompt,
      H('button', { type: 'button', class: 'lab-mini', onclick: () => {
        delete dai.prompt[id];
        prompt.value = fresh();
      } }, DV.ui.icon('reset'), RU('Собрать заново по форме'))));
    const other = dai.busy && dai.drill !== id;
    const go = DV.ui.button(dai.busy && !other ? RU('ИИ составляет задания…') : RU('Составить задания'), { kind: 'primary', icon: 'arrow', onclick: () => drillAI(id, prompt.value) });
    go.disabled = dai.busy || examOn();
    box.appendChild(H('div', { class: 'lab-actions' }, go));
    if (other) box.appendChild(H('p', { class: 'lab-note' }, RU('Сейчас ИИ составляет задания для «') + dname(dai.drill) + RU('» — дождитесь или отмените их там.')));
    E.daiMsg = H('div', { class: 'lab-omsg', 'aria-live': 'polite' });
    E.daiFor = id;
    renderDaiMsg();
    box.appendChild(E.daiMsg);
    // готовые наборы этой темы: свежий сверху
    const mine = dsets.filter((s) => s.drill === id).reverse();
    if (mine.length) {
      const fresh0 = dai.msg && dai.msg.set;
      box.appendChild(H('div', { class: 'lab-field' }, H('span', { class: 'lab-flabel' }, RU('Наборы от ИИ'), H('small', null, String(mine.length))),
        H('div', { class: 'lab-dsets' }, mine.slice(0, 8).map((s) => dsetCard(s, s.id === fresh0)))));
    }
    return box;
  }

  function renderDaiMsg() {
    const box = E.daiMsg;
    if (!box) return;
    box.textContent = '';
    if (dai.busy && dai.drill === E.daiFor) {
      E.daiClock = H('span', { class: 'lab-oclock' }, Math.round((Date.now() - dai.t0) / 1000) + RU(' с'));
      box.appendChild(H('div', { class: 'lab-obusy' },
        H('span', { class: 'lab-spin', 'aria-hidden': 'true' }),
        H('span', null, H('b', null, dai.step), E.daiClock),
        H('button', { type: 'button', class: 'lab-mini', onclick: () => dai.abort && dai.abort.abort() }, RU('Отменить'))));
      return;
    }
    const m = dai.msg;
    if (!m || m.drill !== E.daiFor) return;
    const kids = [H('b', null, m.title)];
    if (m.text) kids.push(H('p', null, m.text));
    if (m.list && m.list.length) kids.push(H('ul', { class: 'lab-olist' }, m.list.map((x) => H('li', null, H('span', null, x.title), x.note ? H('small', null, x.note) : null))));
    if (m.offline) {
      kids.push(H('div', { class: 'lab-actions' },
        DV.ui.button(RU('Как запустить ИИ-наставника'), { small: true, onclick: () => DV.assistant && DV.assistant.open(null) }),
        DV.ui.button(RU('Тренажёр из встроенных заданий'), { small: true, kind: 'primary', onclick: () => drillStart(m.drill) })));
    }
    box.appendChild(H('div', { class: 'lab-omsg-box ' + (m.kind || '') }, kids));
  }
  function daiStep(text) {
    dai.step = text;
    renderDaiMsg();
  }

  /** Набор: задания (решать по одному), «Начать тренажёр», удалить. */
  function dsetCard(s, fresh) {
    const F = famOf(s.drill);
    const d = done();
    const ids = dsetIds(s);
    const sess = F.aiSession(s, byId);
    const ol = H('ul', { class: 'lab-tasks' });
    ids.forEach((tid) => {
      const t = byId(tid);
      if (t) ol.appendChild(taskRow(t, d, /^(kd|vd):/.test(tid) ? RU('встроенное на замену') : (s.items.find((x) => x.id === tid) || {}).fixed ? RU('исправлено ИИ после прогона') : ''));
    });
    const hist = drillHist().filter((h) => h.set === s.id);
    const best = hist.length ? Math.max(...hist.map((h) => h.score)) : null;
    const del = H('button', { type: 'button', class: 'lab-mini', title: RU('Удалить набор') }, RU('Удалить'));
    let armed = 0;
    del.addEventListener('click', () => {
      if (Date.now() - armed < 4000) return dsetDelete(s);
      armed = Date.now();
      del.textContent = RU('Ещё раз — удалить');
      setTimeout(() => del.isConnected && (del.textContent = RU('Удалить')), 4000);
    });
    const go = DV.ui.button(RU('Начать тренажёр'), { kind: fresh ? 'primary' : null, small: true, icon: 'clock', onclick: () => dsetStart(s) });
    go.disabled = examOn();
    const solo = DV.ui.button(RU('Решать по одному'), { small: true, onclick: () => openTask(ids.find((x) => !d[x] && byId(x)) || ids[0]) });
    return H('div', { class: 'lab-obatch lab-dset' + (fresh ? ' lab-obatch-new' : ''), 'data-set': s.id },
      H('div', { class: 'lab-ohead' },
        H('span', null, H('span', { class: 'lab-otag' }, RU('ИИ')), fmtWhen(s.at) + ' · ' + (s.level ? LEVEL[s.level] : RU('смешанная сложность'))), del),
      H('p', { class: 'lab-dset-meta' }, RU('заданий от ИИ: ') + s.items.length + (s.fill.length ? RU(' · встроенных на замену: ') + s.fill.length : '') + RU(' · ориентир ~') + sess.minutes + RU(' мин · проходной ') + F.PASS + ' %' + (best != null ? RU(' · лучший результат ') + best + RU(' %, попыток ') + hist.length : '')),
      s.note ? H('p', { class: 'lab-note' }, RU('Пожелания: ') + clipText(s.note, 200)) : null,
      ol,
      H('div', { class: 'lab-actions' }, go, solo));
  }
  function dsetStart(s) {
    if (examOn()) return;
    if (!dsetIds(s).every(byId)) return DV.ui.toast(RU('Задания этого набора больше недоступны'));
    examStart(null, famOf(s.drill).aiSession(s, byId));
  }
  function dsetDelete(s) {
    if (exam && exam.ai === s.id && examOn()) return DV.ui.toast(RU('Этот набор сейчас решается — сначала завершите тренажёр'));
    dsets = dsets.filter((x) => x !== s);
    for (const it of s.items) AI.delete(it.id);
    saveDrillAI();
    if (dai.msg && dai.msg.set === s.id) dai.msg = null;
    DV.ui.toast(RU('Набор удалён'));
    renderTask();
  }

  /** Заказ заданий по теме: части параллельно → прогон → исправление → замена встроенными. */
  async function drillAI(id, request) {
    if (dai.busy || examOn()) return;
    const F = famOf(id);
    const vim = F === VD;
    const parse = F.aiParse || G.parse;
    const schema = F.SCHEMA || G.SCHEMA;
    const snap = Object.assign({}, dformOf(F));
    request = String(request || '').trim() || F.aiRequest(id, snap, dsetTitles(id));
    const done0 = (msg) => (dai.msg = Object.assign({ drill: id }, msg));
    dai.msg = null;
    if (!DV.assistant || !DV.assistant.complete) {
      done0({ kind: 'bad', title: RU('ИИ-наставник не загрузился'), text: RU('Обновите страницу или пройдите тренажёр из встроенных заданий.'), offline: true });
      return renderTask();
    }
    Object.assign(dai, { busy: true, drill: id, t0: Date.now(), abort: new AbortController(), step: RU('Проверяю, запущен ли ИИ-наставник…') });
    renderTask();
    const signal = dai.abort.signal;
    try {
      const st = DV.assistant.ping ? await DV.assistant.ping() : { online: true };
      if (!st.online) {
        done0({ kind: 'off', title: RU('ИИ-наставник не запущен'), text: st.forbidden ? RU('Сервер работает, но не разрешает этот сайт. Откройте панель наставника — там команда запуска с нужным адресом.') : RU('Задания составляет ИИ через локальный claude-server. Запустите его (инструкция — в панели наставника) или пройдите тренажёр из встроенных заданий.'), offline: true });
        return;
      }
      if (!vim) await needKref();
      const levels = F.aiLevels(snap.count, snap.level);
      const parts = [];
      for (let i = 0; i < levels.length; i += F.AI_PART) parts.push(levels.slice(i, i + F.AI_PART));
      // не больше двух частей: 8 заданий — 4 + 4
      while (parts.length > 2) parts[1] = parts[1].concat(parts.pop());
      let n = 0;
      let formatErr = null;
      daiStep(RU('ИИ составляет задания: 0 из ') + levels.length + '…');
      const raws = await Promise.all(parts.map(async (lv, k) => {
        let list = [];
        try {
          list = parse(await DV.assistant.complete(F.aiMessages(id, request, { levels: lv, k, of: parts.length }), { jsonSchema: schema, signal })).slice(0, lv.length);
        } catch (e) {
          if (e.name === 'AbortError' || e.kind === 'offline' || e.kind === 'forbidden') throw e;
          formatErr = e;
        }
        n += list.length;
        daiStep(RU('ИИ составляет задания: получено ') + n + RU(' из ') + levels.length + '…');
        return list.map((raw, j) => ({ raw, level: lv[j] }));
      }));
      const flat = raws.flat();
      const results = [];
      for (let i = 0; i < flat.length; i++) {
        daiStep(RU('Эмулятор прогоняет задание ') + (i + 1) + RU(' из ') + flat.length + '…');
        await yieldUI();
        results.push(Object.assign(F.aiCheck(flat[i].raw, id, flat[i].level, i), { i, level: flat[i].level }));
      }
      const bad = results.filter((r) => !r.ok);
      if (bad.length) {
        daiStep(RU('ИИ исправляет задания по замечаниям эмулятора: ') + bad.length + '…');
        for (let i = 0; i < bad.length; i += 3) {
          await Promise.all(bad.slice(i, i + 3).map(async (r) => {
            try {
              const fixed = parse(await DV.assistant.complete(F.aiFixMessages(id, request, r.raw, r.errors), { jsonSchema: schema, signal }))[0];
              if (!fixed) return;
              await yieldUI();
              const again = F.aiCheck(fixed, id, r.level, r.i);
              if (again.ok) Object.assign(r, again, { fixed: true });
              else r.errors = again.errors;
            } catch (e) {
              if (e.name === 'AbortError') throw e;
              r.errors = r.errors.concat(RU('исправление не удалось: ') + (e.message || e));
            }
          }));
        }
      }
      // части идут параллельно — одинаковые задания (по названию или условию) оставляем один раз
      const seen = new Set(dsetTitles(id).map((x) => x.toLowerCase()));
      for (const r of results) {
        if (!r.ok) continue;
        const keys = [r.spec.title.toLowerCase(), r.spec.story.toLowerCase()];
        if (keys.some((k) => seen.has(k))) Object.assign(r, { ok: false, errors: [RU('повторяет другое задание')] });
        keys.forEach((k) => seen.add(k));
      }
      const good = results.filter((r) => r.ok);
      const dropped = results.filter((r) => !r.ok);
      if (!good.length) {
        done0(formatErr && !results.length
          ? { kind: 'bad', title: RU('ИИ ответил не по формату'), text: RU('Попробуйте ещё раз. Если повторяется — обновите claude-server: нужна поддержка json_schema (свежий архив — в панели наставника).') + ' (' + (formatErr.message || formatErr) + ')' }
          : { kind: 'bad', title: RU('Ни одно задание не прошло проверку эмулятора'), text: RU('Попробуйте ещё раз, измените пожелания или пройдите тренажёр из встроенных заданий.'), list: dropped.map((r) => ({ title: r.spec.title || RU('Задание ') + (r.i + 1), note: r.errors[0] })), offline: false });
        return;
      }
      const at = Date.now();
      const sid = (vim ? 'vs' : 'ds') + at.toString(36);
      const items = good.map((r, k) => ({ id: (vim ? 'vai-' : 'kai-') + at.toString(36) + '-' + (k + 1), spec: r.spec, fixed: !!r.fixed }));
      // недостающие места — встроенные задания близкой сложности
      const missing = levels.slice(good.length);
      const fill = missing.length ? F.aiFill(id, missing, at % 100003) : [];
      const set = { id: sid, at, drill: id, level: snap.level, count: snap.count, note: snap.note, items, fill, dropped: dropped.length };
      dsets.push(set);
      saveDrillAI();
      loadDrillAI();
      done0({
        kind: 'ok',
        set: sid,
        title: RU('Готово: заданий от ИИ — ') + items.length + RU(', каждое проверено в эмуляторе'),
        text: [dropped.length ? RU('Отброшено: ') + dropped.length + RU(' — эмулятор не смог их воспроизвести даже после исправления.') : '', fill.length ? RU('Встроенных на замену: ') + fill.length + '.' : '', RU('Пройдите набор как тренажёр с секундомером или решайте задания по одному — с подсказками, решением и разбором.')].filter(Boolean).join(' '),
      });
    } catch (e) {
      if (e.name === 'AbortError') done0({ kind: 'muted', title: RU('Составление заданий отменено') });
      else if (e.kind === 'offline' || e.kind === 'forbidden') done0({ kind: 'off', title: RU('ИИ-наставник недоступен'), text: e.message, offline: true });
      else done0({ kind: 'bad', title: RU('Не удалось составить задания'), text: String(e.message || e) });
    } finally {
      dai.busy = false;
      dai.abort = null;
      if (side === 'task' && viewTask === '__drill:' + id && !examOn()) renderTask();
      else if (dai.msg) DV.ui.toast(dname(id) + ': ' + dai.msg.title);
    }
  }
  function examClose(again) {
    exam = null;
    DV.storage.set(EXAM_KEY, null);
    openTask(again ? '__exam' : null);
  }
  /** Раз в секунду: таймер и конец времени (идёт и во скрытой вкладке). */
  function examTick() {
    if (!examOn()) {
      E.timer.hidden = true;
      return;
    }
    const drill = !!exam.drill;
    const left = examLeft();
    if (!drill && left <= 0) return examFinish('time');
    const txt = clockText();
    const low = !drill && left < 5 * 60000;
    E.timer.hidden = false;
    E.timer.textContent = txt;
    E.timer.classList.toggle('low', low);
    E.timer.setAttribute('aria-label', drill ? 'Прошло времени в тренажёре' : RU('Осталось времени экзамена'));
    if (E.examClock && E.examClock.isConnected) {
      E.examClock.textContent = txt;
      E.examClock.classList.toggle('low', low);
    }
  }

  /* =================================================================================
   * Карта кластера — то, что видит kubectl
   * ================================================================================= */
  const SYS = ['kube-system', 'ingress-nginx', 'local-path-storage', 'kube-node-lease', 'kube-public'];
  function podTone(p) {
    const s = K.print.podStatus(p);
    if (s === 'Running') return c.podIsReady(p) ? 'ok' : 'warn';
    if (s === 'Completed' || s === 'Succeeded') return 'done';
    if (/Pending|ContainerCreating|PodInitializing|Init:\d|Terminating|NotReady/.test(s)) return 'warn';
    return 'bad';
  }
  let lastMap = 0;
  function renderCluster(force) {
    if (!c || side !== 'cluster' || (mview === 'term' && narrow())) return;
    if (!force && Date.now() - lastMap < 900) return;
    lastMap = Date.now();
    const box = E.panelCluster;
    const keepScroll = E.side.scrollTop;
    box.textContent = '';
    box.appendChild(H('div', { class: 'lab-maphead' },
      H('div', null, H('span', { class: 'kicker' }, RU('Карта кластера')), H('h1', null, RU('Узлы и поды'))),
      H('span', { class: 'lab-clock', title: RU('Время в кластере (UTC)') }, DV.ui.icon('clock'), new Date(c.time).toISOString().slice(11, 19))));
    box.appendChild(H('p', { class: 'lab-note' }, RU('То же, что показывают kubectl get nodes и kubectl get pods -A. Обновляется само.')));
    if (!c.apiUp()) {
      box.appendChild(H('div', { class: 'lab-down', role: 'status' }, H('b', null, RU('API-сервер не отвечает')), H('p', null, RU('kubectl не работает, поэтому карта пуста. Разбирайтесь на узле controlplane: crictl ps -a, журнал kubelet, манифесты в /etc/kubernetes/manifests.'))));
      E.side.scrollTop = keepScroll;
      return;
    }
    box.appendChild(H('label', { class: 'lab-toggle' }, H('input', { type: 'checkbox', checked: showSystem, onchange: (e) => { showSystem = e.target.checked; renderCluster(true); } }), RU('Системные поды (kube-system, ingress-nginx…)')));
    const pods = c.list('Pod').filter((p) => showSystem || !SYS.includes(p.metadata.namespace));
    const nodes = c.list('Node');
    const grid = H('div', { class: 'lab-nodes' });
    for (const n of nodes) {
      const ready = (n.status.conditions || []).find((x) => x.type === 'Ready');
      const st = !ready ? 'Unknown' : ready.status === 'True' ? 'Ready' : ready.status === 'Unknown' ? 'NotReady' : 'NotReady';
      const cp = 'node-role.kubernetes.io/control-plane' in (n.metadata.labels || {});
      const mine = pods.filter((p) => p.spec.nodeName === n.metadata.name);
      const tags = [];
      if (n.spec.unschedulable) tags.push('SchedulingDisabled');
      for (const tt of n.spec.taints || []) if (!/control-plane|unschedulable/.test(tt.key)) tags.push(tt.key + (tt.value ? '=' + tt.value : '') + ':' + tt.effect);
      const ul = H('ul', { class: 'lab-pods' });
      for (const p of mine.sort((a, b) => (a.metadata.namespace + a.metadata.name).localeCompare(b.metadata.namespace + b.metadata.name))) ul.appendChild(podItem(p));
      grid.appendChild(H('div', { class: 'lab-node ' + (st === 'Ready' ? 'ok' : 'bad'), role: 'group', 'aria-label': RU('Узел ') + n.metadata.name },
        H('div', { class: 'lab-nh' },
          H('span', { class: 'dot', 'aria-hidden': 'true' }),
          H('b', null, n.metadata.name),
          H('span', { class: 'role' }, cp ? 'control-plane' : 'worker'),
          H('span', { class: 'st' }, st + (n.spec.unschedulable ? ',SchedulingDisabled' : ''))),
        tags.filter((x) => x !== 'SchedulingDisabled').length ? H('p', { class: 'taints' }, 'taints: ' + tags.filter((x) => x !== 'SchedulingDisabled').join(', ')) : null,
        mine.length ? ul : H('p', { class: 'lab-empty' }, RU('подов нет'))));
    }
    const lost = pods.filter((p) => !p.spec.nodeName);
    if (lost.length) {
      const ul = H('ul', { class: 'lab-pods' });
      for (const p of lost) ul.appendChild(podItem(p));
      grid.appendChild(H('div', { class: 'lab-node pend', role: 'group', 'aria-label': RU('Поды без узла') }, H('div', { class: 'lab-nh' }, H('span', { class: 'dot', 'aria-hidden': 'true' }), H('b', null, RU('Не назначены на узел')), H('span', { class: 'st' }, 'Pending')), ul));
    }
    box.appendChild(grid);
    box.appendChild(H('div', { class: 'lab-legend', 'aria-hidden': 'true' }, H('span', { class: 'ok' }, RU('работает')), H('span', { class: 'warn' }, RU('запускается / не готов')), H('span', { class: 'bad' }, RU('ошибка')), H('span', { class: 'done' }, RU('завершён'))));
    E.side.scrollTop = keepScroll;
  }
  function podItem(p) {
    const tone = podTone(p);
    const s = K.print.podStatus(p);
    const ready = (p.status.containerStatuses || []).filter((x) => x.ready).length + '/' + p.spec.containers.length;
    return H('li', { class: tone, title: p.metadata.namespace + '/' + p.metadata.name + ' — ' + s },
      H('span', { class: 'dot', 'aria-hidden': 'true' }),
      H('span', { class: 'nm' }, p.metadata.namespace !== 'default' ? H('small', null, p.metadata.namespace + '/') : null, p.metadata.name),
      H('span', { class: 'ps' }, ready + ' ' + s));
  }

  /* =================================================================================
   * Сохранение
   * ================================================================================= */
  let saveTimer = 0;
  function save(now) {
    clearTimeout(saveTimer);
    if (now) return saveNow();
    saveTimer = setTimeout(saveNow, 1500);
  }
  function saveNow() {
    if (!c) return;
    if (examOn()) {
      examStash();
      if (!DV.storage.set(EXAM_KEY, exam)) console.warn(RU('[lab] не удалось сохранить экзамен (localStorage переполнен?)'));
      dirty = false;
      return;
    }
    const segs = segments.slice(-600);
    const ok = DV.storage.set(STATE_KEY, { v: VERSION, cur: Object.assign({}, cur, { results: null, checking: null, checkToken: 0 }), cluster: c.toJSON(), term: term.toJSON(), screen: segs });
    if (!ok) console.warn(RU('[lab] не удалось сохранить состояние (localStorage недоступен или переполнен)'));
    dirty = false;
  }
  function restore() {
    const s = DV.storage.get(STATE_KEY, null);
    if (!s || s.v !== VERSION || !s.cluster) return false;
    try {
      c = K.Cluster.fromJSON(s.cluster);
      term = new K.Term(c, s.term);
      cur = Object.assign({ task: null, started: Date.now(), hints: 0, solution: false, results: null, solvedAt: 0 }, s.cur);
      if (cur.task && !byId(cur.task)) cur.task = null;
      writeScreen(s.screen);
      write(RESTORED, 'dim');
      return true;
    } catch (e) {
      console.warn(RU('[lab] сохранённое состояние не читается — новый кластер'), e);
      return false;
    }
  }

  /* =================================================================================
   * Каркас страницы
   * ================================================================================= */
  const narrow = () => root.matchMedia && root.matchMedia('(max-width: 900px)').matches;
  function showTerm() {
    if (!narrow()) return;
    mview = 'term';
    renderSide();
    setTimeout(scrollDown, 0);
  }

  function build() {
    const head = DV.page.header(null, { alt: { ru: 'lab/', en: 'en/lab/', uz: 'uz/lab/' } });
    E.out = H('pre', { class: 'term-out', 'aria-live': 'off' });
    E.ps = H('span', { class: 'term-ps', 'aria-hidden': 'true' });
    E.input = H('textarea', { class: 'term-in', rows: 1, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', 'aria-label': RU('Команда терминала'), enterkeyhint: 'send' });
    E.screen = H('div', { class: 'term-screen', onclick: () => {
      const sel = root.getSelection && String(root.getSelection());
      if (!sel) E.input.focus({ preventScroll: true });
    } }, E.out, H('div', { class: 'term-line' }, E.ps, E.input));
    E.where = H('b', null);
    E.ns = H('span', { class: 'ns' });
    const keys = H('div', { class: 'term-keys', role: 'toolbar', 'aria-label': RU('Клавиши терминала') });
    for (const [label, act, title] of [['Tab', () => complete(), RU('Дополнить')], ['↑', () => history(-1), RU('Предыдущая команда')], ['↓', () => history(1), RU('Следующая команда')], ['Ctrl+C', () => interrupt(), RU('Прервать ввод')], ['|', '|'], ['-', '-'], ['--', '--'], ['/', '/'], ['~', '~'], ['$do', '$do'], ['-n', '-n ']]) {
      keys.appendChild(H('button', { type: 'button', title: title || null, onmousedown: (e) => e.preventDefault(), onclick: () => {
        if (typeof act === 'function') act();
        else typeIn(act);
        E.input.focus();
      } }, label));
    }
    const termEl = H('section', { class: 'lab-term', 'aria-label': RU('Терминал') },
      H('div', { class: 'term-bar' },
        H('span', { class: 'term-dots', 'aria-hidden': 'true' }, H('i'), H('i'), H('i')),
        H('span', { class: 'term-where' }, E.where, E.ns),
        E.timer = H('span', { class: 'term-timer', role: 'timer', 'aria-label': RU('Осталось времени экзамена'), hidden: true }),
        H('span', { class: 'term-tools' },
          E.stepBtn = H('button', { type: 'button', class: 'term-btn term-step', title: RU('ИИ предложит и объяснит следующее действие, команду можно вставить в терминал (Alt+N)'), onclick: () => stepOpen() }, DV.ui.icon('arrow'), H('span', { class: 'full' }, RU('Следующий шаг')), H('span', { class: 'short' }, RU('Шаг'))),
          E.histBtn = H('button', { type: 'button', class: 'term-btn term-hist', 'aria-label': RU('История шагов'), onclick: () => histOpen() }, DV.ui.icon('history'), E.histN = H('span', { class: 'n', hidden: true })),
          H('button', { type: 'button', class: 'term-btn', title: RU('Очистить экран (Ctrl+L)'), onclick: () => { clearScreen(); E.input.focus(); } }, 'clear'))),
      E.screen,
      keys);

    E.tabTask = H('button', { type: 'button', role: 'tab', class: 'lab-tab', onclick: () => { side = 'task'; renderSide(); } }, RU('Задача'));
    E.tabCluster = H('button', { type: 'button', role: 'tab', class: 'lab-tab', onclick: () => { side = 'cluster'; renderSide(); } }, RU('Кластер'));
    E.panelTask = H('div', { class: 'lab-panel', role: 'tabpanel' });
    E.panelCluster = H('div', { class: 'lab-panel', role: 'tabpanel' });
    E.side = H('aside', { class: 'lab-side', 'aria-label': RU('Задачи и кластер') }, H('div', { class: 'lab-tabs', role: 'tablist' }, E.tabTask, E.tabCluster), E.panelTask, E.panelCluster);
    E.mswitch = H('div', { class: 'lab-switch', role: 'tablist', 'aria-label': RU('Вид') });
    for (const [v, label] of [['task', RU('Задача')], ['term', RU('Терминал')], ['cluster', RU('Кластер')]]) {
      E.mswitch.appendChild(H('button', { type: 'button', role: 'tab', 'data-v': v, onclick: () => {
        if (v === 'term') showTerm();
        else {
          side = v;
          mview = 'side';
          renderSide();
        }
        if (v === 'term') E.input.focus();
      } }, label));
    }
    E.lab = H('div', { class: 'lab', id: 'lab' }, E.mswitch, E.side, termEl);

    // редактор
    E.edName = H('b', null);
    E.edHelp = H('span', { class: 'help' });
    E.edText = H('textarea', { class: 'ed-text', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', wrap: 'off', 'aria-label': RU('Текст файла'), onkeydown: edKey, onkeyup: edPos, onclick: edPos });
    E.edMsg = H('span', { class: 'msg', role: 'status' });
    E.edPos = H('span', { class: 'pos' });
    E.edCmd = H('input', { class: 'ed-cmd', type: 'text', spellcheck: 'false', autocapitalize: 'off', 'aria-label': RU('Команда редактора'), hidden: true, onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        edCommand(E.edCmd.value);
      } else if (e.key === 'Escape' || (e.key === 'Backspace' && E.edCmd.value === ':')) {
        e.preventDefault();
        E.edCmd.hidden = true;
        E.edText.focus();
      }
    } });
    E.edWrite = DV.ui.button(RU('Сохранить'), { small: true, onclick: () => edSave(false) });
    E.ed = H('div', { class: 'lab-ed', role: 'dialog', 'aria-modal': 'true', 'aria-label': RU('Редактор'), hidden: true },
      H('div', { class: 'ed-box' },
        H('div', { class: 'ed-head' }, E.edName, E.edHelp),
        E.edText,
        H('div', { class: 'ed-status' }, E.edCmd, E.edMsg, E.edPos),
        H('div', { class: 'ed-actions' },
          DV.ui.button(RU('Сохранить и выйти'), { kind: 'primary', small: true, onclick: () => edSave(true) }),
          E.edWrite,
          DV.ui.button(RU('Выйти без сохранения'), { small: true, onclick: () => edQuit(true) }),
          // наставник видит текст в редакторе сам — спросить можно, не закрывая файл
          DV.ui.button(RU('Спросить ИИ'), { small: true, title: RU('ИИ-наставник видит этот файл (Alt+I)'), onclick: () => DV.assistant && DV.assistant.open(null) }))));

    // vim: экран движка K.Vim, скрытое поле ввода, кнопки для мыши и клавиши для телефона
    E.vimName = H('b', null);
    E.vimMode = H('span', { class: 'vim-mode', 'aria-live': 'polite' });
    E.vimScreen = H('div', { class: 'vim-screen', 'aria-hidden': 'true',
      onmousedown: (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        vimMouse(e, false);
        vimFocus();
        const move = (m) => {
          if (m.buttons & 1) vimMouse(m, true);
        };
        const up = () => {
          doc.removeEventListener('mousemove', move);
          doc.removeEventListener('mouseup', up);
        };
        doc.addEventListener('mousemove', move);
        doc.addEventListener('mouseup', up);
      },
      ontouchend: () => vimFocus(),
      onwheel: (e) => {
        if (!editor || !editor.vim) return;
        e.preventDefault();
        editor.v.wheel(e.deltaY > 0 ? 3 : -3);
        vimDraw();
      } });
    E.vimIn = H('textarea', { class: 'vim-in', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', rows: 1, 'aria-label': RU('Ввод в vim'),
      onkeydown: vimKeydown, oninput: vimInput,
      onpaste: (e) => {
        e.preventDefault();
        const t = e.clipboardData && e.clipboardData.getData('text/plain');
        if (t) vimKeys([], t);
      } });
    const vbtn = (label, title, act) => H('button', { type: 'button', class: 'vim-btn', title, onmousedown: (e) => e.preventDefault(), onclick: () => { act(); if (editor && E.step.hidden) vimFocus(); } }, label);
    E.vimCtrl = H('button', { type: 'button', class: 'vim-key', title: RU('Следующая клавиша — с Ctrl'), onmousedown: (e) => e.preventDefault(), onclick: () => {
      vimCtrl = !vimCtrl;
      E.vimCtrl.classList.toggle('on', vimCtrl);
      vimFocus();
    } }, 'Ctrl');
    const vkeys = H('div', { class: 'vim-keys', role: 'toolbar', 'aria-label': RU('Клавиши vim') });
    vkeys.appendChild(H('button', { type: 'button', class: 'vim-key', onmousedown: (e) => e.preventDefault(), onclick: () => { vimKeys(['<Esc>']); vimFocus(); } }, 'Esc'));
    vkeys.appendChild(E.vimCtrl);
    for (const [label, keys] of [['Tab', ['<Tab>']], [':', [':']], ['/', ['/']], ['←', ['<Left>']], ['↓', ['<Down>']], ['↑', ['<Up>']], ['→', ['<Right>']], ['i', ['i']], ['u', ['u']], ['dd', ['d', 'd']], ['p', ['p']], ['0', ['0']], ['$', ['$']], ['Enter', ['<CR>']]]) {
      vkeys.appendChild(H('button', { type: 'button', class: 'vim-key', onmousedown: (e) => e.preventDefault(), onclick: () => { vimKeys(keys); vimFocus(); } }, label));
    }
    E.vimBox = H('div', { class: 'vim-box' },
      H('div', { class: 'vim-head' }, E.vimName, E.vimMode,
        H('span', { class: 'vim-tools' },
          vbtn(':w', RU('Сохранить (:w)'), () => vimEx('w')),
          vbtn(':wq', RU('Сохранить и выйти (:wq)'), () => vimEx('wq')),
          vbtn(':q!', RU('Выйти без сохранения (:q!)'), () => vimEx('q!')),
          vbtn(RU('Шпаргалка'), RU('Команды vim (:help)'), () => {
            if (editor && editor.vim && editor.v.cheat) {
              editor.v.cheat(); // у BusyBox vi нет :help — шпаргалка эмулятора поверх экрана
              vimDraw();
            } else vimEx('help');
          }),
          // наставник видит файл, режим и курсор — спросить можно, не выходя из vim
          vbtn(RU('Следующий шаг'), RU('ИИ предложит одно следующее действие клавишами, эмулятор попробует их на копии редактора (Alt+N)'), () => stepOpen()),
          vbtn(RU('Спросить ИИ'), RU('ИИ-наставник видит этот файл (Alt+I)'), () => DV.assistant && DV.assistant.open(null)))),
      E.vimScreen, E.vimIn, vkeys);
    E.vim = H('div', { class: 'lab-vim', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'vim', hidden: true }, E.vimBox);

    doc.body.prepend(DV.page.skipLink(E.lab), head);
    E.step = H('div', { class: 'lab-step', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'lab-step-title', hidden: true, onclick: (e) => { if (e.target === E.step) stepClose(); } });
    E.step.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (stepS.view === 'hist' && histS.clear) {
          histS.clear = false;
          stepRender();
        } else if (stepS.view === 'hist' && histS.open) {
          histS.focus = histS.open;
          histS.open = null;
          stepRender();
        } else stepClose();
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        const he = stepS.view === 'hist' && histS.open ? steps.find((x) => x.id === histS.open) : null;
        if (he && he.step.keys && editor && editor.vim) {
          e.preventDefault();
          stepPress(he.step.keys, he);
        } else if (stepS.view === 'step' && stepS.data && stepS.data.keys && !stepS.busy && editor && editor.vim) {
          e.preventDefault();
          stepPress(stepS.data.keys, stepS.entry);
        } else if (editor) {
          // в редакторе команды терминала не выполняем
        } else if (he && he.step.commands.length) {
          e.preventDefault();
          stepApply('run', he.step.commands, he);
        } else if (stepS.view === 'step' && stepS.data && stepS.data.commands.length && !stepS.busy) {
          e.preventDefault();
          stepApply('run', stepS.data.commands, stepS.entry);
        }
      }
    });
    head.after(E.lab, E.ed, E.vim, E.step);
    histBadge();
    // Alt+N — «Следующий шаг» откуда угодно, кроме nano (в vim и vi — шаг клавишами)
    doc.addEventListener('keydown', (e) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyN' || e.key === 'n' || e.key === 'N' || e.key === 'т' || e.key === 'Т') && (!editor || editor.vim) && E.step.hidden) {
        e.preventDefault();
        if (e.shiftKey) histOpen();
        else stepOpen();
      }
    });
    DV.page.wireHeader(head);

    E.input.addEventListener('keydown', onKey);
    E.input.addEventListener('input', fitInput);
    E.input.addEventListener('paste', (e) => {
      // переводы строк Windows (\r\n): Chrome в Windows кладёт в буфер именно их
      const text = String((e.clipboardData || root.clipboardData).getData('text') || '').replace(/\r+\n/g, '\n');
      if (text && text.includes('\n')) {
        e.preventDefault();
        const v = E.input.value;
        const a = E.input.selectionStart;
        const all = v.slice(0, a) + text + v.slice(E.input.selectionEnd);
        // как в терминале: строки с переводом выполняются сразу, хвост остаётся в строке ввода
        const lastNl = all.lastIndexOf('\n');
        E.input.value = all.slice(lastNl + 1);
        fitInput();
        submit(all.slice(0, lastNl));
      }
    });
  }

  function tick() {
    examTick();
    if (ord.busy && E.orderClock && E.orderClock.isConnected) E.orderClock.textContent = Math.round((Date.now() - ord.t0) / 1000) + RU(' с');
    if (xai.busy && E.xClock && E.xClock.isConnected) E.xClock.textContent = Math.round((Date.now() - xai.t0) / 1000) + RU(' с');
    if (stepS.busy && E.stepClock && E.stepClock.isConnected) E.stepClock.textContent = Math.round((Date.now() - stepS.t0) / 1000) + RU(' с');
    if (!c || doc.hidden) return;
    c.tick(1);
    renderCluster();
    if (cur.task && cur.results && !cur.results.stale && !cur.solvedAt) {
      /* результаты проверки остаются до следующей команды */
    }
  }

  function init() {
    DV.storage.set('lang', 'ru');
    build();
    loadOrders();
    const xr = DV.storage.get(READY_KEY, null);
    xready = xr && xr.v === VERSION && K.tasks.EXAM[xr.track] && Array.isArray(xr.ids) && xr.ids.length && xr.ids.every(byId) && Array.isArray(xr.slots) && xr.slots.length === xr.ids.length && xr.minutes > 0 ? xr : null;
    const ex = DV.storage.get(EXAM_KEY, null);
    exam = ex && ex.v === VERSION && Array.isArray(ex.ids) && ex.ids.every(byId) ? ex : null;
    let restored = false;
    if (examOn()) {
      try {
        examLoad(Math.min(exam.at || 0, exam.ids.length - 1));
        write(CONTINUES, 'dim');
        restored = true;
      } catch (e) {
        console.warn(RU('[lab] экзамен не читается'), e);
        exam = null;
      }
    }
    if (!restored) restored = restore();
    if (!c) {
      c = K.Cluster.fresh(Date.now() % 100000);
      term = new K.Term(c);
      welcome();
    }
    const hash = decodeURIComponent((root.location.hash || '').slice(1));
    viewTask = examOn() ? '__exam' : drillView(hash) || (byId(hash) ? hash : restored ? (cur.task || null) : null);
    setPrompt();
    renderSide();
    examTick();
    scrollDown();
    if (!narrow()) E.input.focus({ preventScroll: true });
    setInterval(tick, 1000);
    root.addEventListener('pagehide', () => saveNow());
    doc.addEventListener('visibilitychange', () => {
      if (doc.hidden) saveNow();
    });
    setInterval(() => {
      if (c && !doc.hidden) save();
    }, 15000);
    root.addEventListener('hashchange', () => {
      const h = decodeURIComponent(root.location.hash.slice(1));
      if (drillView(h)) openTask(drillView(h));
      else if (byId(h)) openTask(h);
    });
    root.addEventListener('resize', DV.util.rafThrottle(() => renderSide()));
    DV.bus.emit('pageready', { main: E.lab });
  }

  /* =================================================================================
   * Контекст для ИИ-наставника (assets/js/assistant.js): что видит ученик
   * ================================================================================= */
  const CTX_SCREEN = 3000; // символов хвоста терминала
  const CTX_EDITOR = 2500; // символов открытого в редакторе файла
  /** Состояние кластера коротко — то, что ученик сам увидел бы через kubectl get (без системных подов). */
  function clusterBrief() {
    if (!c) return '';
    if (!c.apiUp()) return RU('API-сервер не отвечает: kubectl не работает (ученик видит ошибку подключения).');
    const out = [];
    const nodes = c.list('Node').map((n) => n.metadata.name + ' ' + K.print.nodeStatus(n) + (n.spec.unschedulable ? ',SchedulingDisabled' : '') +
      ((n.spec.taints || []).filter((t) => !/control-plane|unschedulable/.test(t.key)).map((t) => ' taint ' + t.key + (t.value ? '=' + t.value : '') + ':' + t.effect).join('')));
    out.push(RU('Узлы: ') + nodes.join('; ') + '.');
    const pods = c.list('Pod').filter((p) => !SYS.includes(p.metadata.namespace));
    if (pods.length) {
      out.push(RU('Поды (без системных), namespace/имя готовность статус узел:'));
      for (const p of pods.slice(0, 30)) out.push('- ' + p.metadata.namespace + '/' + p.metadata.name + ' ' + K.print.podReady(p) + ' ' + K.print.podStatus(p) + ' ' + (p.spec.nodeName || RU('<не назначен>')));
      if (pods.length > 30) out.push(RU('- … ещё ') + (pods.length - 30));
    } else out.push(RU('Подов вне системных namespace нет.'));
    const nss = c.list('Namespace').map((n) => n.metadata.name).filter((n) => !SYS.includes(n) && !/^kube-|^default$/.test(n));
    if (nss.length) out.push(RU('Пользовательские namespace: ') + nss.join(', ') + '.');
    let text = out.join('\n');
    if (text.length > 1600) text = text.slice(0, 1590) + '\n…';
    return text;
  }
  /**
   * {title, text, exam, key, summary}: задача, проверки, открытые подсказки, эталон (не на экзамене), экзамен (вопрос,
   * время), открытый в редакторе файл, хвост терминала, последние команды и кластер. Наставник берёт это сам при каждом
   * вопросе — ученику не нужно ничего копировать. summary — что показать в панели «Наставник видит».
   */
  function context() {
    const plain = (html) => H('div', { html: String(html || '') }).textContent.replace(/\s+/g, ' ').trim();
    const t = cur.task ? byId(cur.task) : null;
    const ex = examOn();
    const summary = [];
    const lines = [RU('Эмулятор Kubernetes ') + K.K8S_VERSION + RU(' в браузере: кластер из узлов controlplane, node01, node02. Всё ниже наставник получает автоматически — ученику не нужно это копировать.')];
    if (ex) {
      const n = exam.ids.length;
      const id = exam.ids[exam.at || 0];
      const seen = exam.ids.filter((x) => exam.visited[x]).length;
      const vimEx = exam.drill && famOf(exam.drill) === VD;
      lines.push((exam.drill ? (vimEx ? RU('Идёт тренажёр vim и vi «') + dname(exam.drill) + RU('» (как пробный экзамен; задание засчитывается, только если файл совпал с заданием до символа и записан из редактора)') : 'Идёт тренажёр по команде kubectl ' + D.BY[exam.drill].path + ' (как пробный экзамен; задание засчитывается, только если решено этой командой)') : RU('Идёт пробный экзамен ') + TRACK[exam.track] + (exam.ai ? RU(' (задачи составил ИИ)') : '')) + RU(': вопрос ') + ((exam.at || 0) + 1) + RU(' из ') + n + RU(', вес ') + examWeights()(id) + (exam.drill ? RU(' %, прошло ') + fmtClock(examSpent()) + RU(' (время не ограничено)') : RU(' %, осталось ') + fmtClock(examLeft())) + RU(', открыто вопросов ') + seen + RU(' из ') + n + (exam.flags[id] ? RU(', вопрос отмечен для возврата') : '') + RU('. Проходной балл ') + exam.pass + (exam.drill ? RU(' %. Задания тренажёра — как обычные задачи: ученик может проверить задание, открыть подсказки и решение.') : RU(' %, частичный зачёт по критериям. Только общие подсказки, без готовых команд решения.')));
      summary.push((exam.drill ? RU('Тренажёр · ') + dname(exam.drill) : RU('Экзамен ') + TRACK[exam.track]) + RU(': вопрос ') + ((exam.at || 0) + 1) + RU(' из ') + n + (exam.drill ? RU(', прошло ') + fmtClock(examSpent()) : RU(', осталось ') + fmtClock(examLeft())));
    }
    if (t) {
      lines.push('', RU('Задача: «') + t.title + RU('» (') + TRACK_LONG[t.track] + RU(', сложность: ') + LEVEL[t.level] + ').', RU('Условие: ') + plain(t.story), RU('Что проверяется:'));
      t.checks.forEach((ch, i) => {
        const r = !examStrict() && cur.results && !cur.results.stale ? cur.results[i] : null;
        lines.push('- ' + ch.text + (r ? (r.ok ? RU(' — выполнено') : RU(' — не выполнено') + (r.why ? ' (' + r.why + ')' : '')) : ''));
      });
      if (cur.solvedAt) lines.push(RU('Задача решена.'));
      if (t.track === 'vim') lines.push(RU('Тренажёр vim и vi: ученик правит файл в редакторе эмулятора (') + (t.vim === 'vi' ? RU('BusyBox vi в контейнере') : 'Vim 9.1') + RU('). Нажато клавиш в редакторе: ') + (cur.keys || 0) + RU(', в эталонном решении — ') + t.golf + RU('. Ответы — в нотации vim (<Esc>, <CR>, <C-v>).'));
      if (!examStrict()) {
        if (cur.hints) lines.push(RU('Ученик открыл подсказки: ') + t.hints.slice(0, cur.hints).map(plain).join(' | '));
        lines.push(RU('Эталонное решение (для наставника; целиком — только если ученик просит): ') + t.solution.join(' ; '));
      }
      summary.push((ex ? RU('условие и критерии') : RU('задача «') + clipText(t.title, 40) + RU('», критерии')));
    } else if (viewTask && byId(viewTask)) {
      const v = byId(viewTask);
      lines.push('', RU('Ученик читает задачу «') + v.title + RU('», но ещё не начал её: ') + plain(v.story));
      summary.push(RU('задача «') + clipText(v.title, 40) + RU('» (не начата)'));
    } else {
      lines.push('', RU('Задача не выбрана: свободная работа в терминале.'));
      summary.push(RU('свободный режим'));
    }
    if (editor) {
      let body = editor.vim ? editor.v.lines.join('\n') : E.edText ? E.edText.value : editor.text;
      if (body.length > CTX_EDITOR) body = body.slice(0, CTX_EDITOR) + '\n…';
      const dirty = editor.vim ? editor.v.modified : (E.edText ? E.edText.value : editor.text) !== editor.base;
      const path = editor.vim ? editor.v.path || '[No Name]' : editor.req.path;
      lines.push('', RU('Сейчас открыт редактор (') + (editor.req.type === 'edit' ? 'kubectl edit' : editor.nano ? 'nano' : editor.vim && editor.v.kind === 'busybox' ? 'vi (BusyBox)' : 'vim') + '): ' + path + (editor.req.isNew ? RU(' (новый файл)') : '') + (dirty ? RU(', есть несохранённые изменения') : '') + RU('. Текст в редакторе:'), '```', body.replace(/\s+$/, ''), '```');
      if (editor.vim) {
        const sm = editor.v.summary();
        if (sm.kind === 'busybox') lines.push(RU('Это BusyBox vi внутри контейнера (не vim: нет визуального режима, :help, подсветки, окон, текстовых объектов; поиск и :s — без регулярных выражений): режим ') + sm.mode + RU(', курсор — строка ') + sm.line + RU(', столбец ') + sm.col + RU('. Советуйте только команды классического vi (Esc, i, dd, yy, p, u, /, :w, :wq, :q!).'));
        else lines.push(RU('Это настоящий модальный vim: режим ') + sm.mode + RU(', курсор — строка ') + sm.line + RU(', столбец ') + sm.col + RU(', тип файла ') + (sm.ft || '—') + RU('. Советуйте клавиши и команды vim (Esc, i, dd, :wq…).'));
      }
      summary.push(RU('файл в редакторе'));
    }
    if (term) lines.push('', RU('Терминал: ') + E.where.textContent + (E.ns.hidden ? '' : ', ' + E.ns.textContent) + '.');
    let screen = segments.map((x) => x.t).join('');
    if (screen.length > CTX_SCREEN) screen = '…' + screen.slice(-CTX_SCREEN).replace(/^[^\n]*\n/, '');
    if (screen.trim()) {
      lines.push(RU('Последний вывод терминала:'), '```', screen.replace(/\s+$/, ''), '```');
      summary.push(RU('вывод терминала'));
    }
    const hist = term && term.hist ? term.hist.slice(-20) : [];
    if (hist.length) {
      lines.push('', RU('Последние команды ученика') + (ex ? RU(' в этом вопросе') : '') + RU(' (по порядку):'), hist.map((h) => '$ ' + clipText(h, 200)).join('\n'));
      summary.push(RU('команды: ') + (term.hist.length > 20 ? RU('последние 20') : hist.length));
    }
    const cb = clusterBrief();
    if (cb) {
      lines.push('', RU('Состояние кластера сейчас (как в kubectl get):'), cb);
      summary.push(RU('состояние кластера'));
    }
    // key — у каждой задачи и у каждого вопроса пробного экзамена свой диалог с наставником
    const key = ex ? 'exam-' + exam.started + '-' + (exam.at || 0) : cur.task || 'free';
    return { title: t ? t.title : RU('Эмулятор Kubernetes'), text: lines.join('\n'), exam: ex, key, summary };
  }

  DV.app = { init, context, vimDry, get cluster() { return c; }, get term() { return term; }, submit, start, openTask, check: () => cur.task && !examStrict() && check(byId(cur.task)), examStart, examGo, examFinish: () => examFinish('done'), drillStart, drillAI, get drillSets() { return dsets; }, get exam() { return exam; }, orderAI, orderBank, get orders() { return orders; }, examAI, startReady, get examReady() { return xready; } };
})(typeof window !== 'undefined' ? window : globalThis);
