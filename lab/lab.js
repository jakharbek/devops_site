/* =====================================================================================
 * DV.app — эмулятор Kubernetes (lab/index.html).
 *
 * Слева — задачи и карта кластера, справа — терминал узла controlplane. Кластер, его
 * часы и всё, что в нём происходит, — движок DV.k8s (lab/engine/*.js); здесь только интерфейс:
 *   терминал (история, Tab, Ctrl+C, Ctrl+L, многострочный ввод и heredoc, цвета ANSI),
 *   редактор для vim/nano и kubectl edit (:w, :wq, :q!, Ctrl+S; nano — Ctrl+O, Ctrl+X),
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
  const doc = root.document;
  const TASKS = K.tasks.list;
  const byId = (id) => TASKS.find((t) => t.id === id) || null;

  const STATE_KEY = 'lab:state';
  const DONE_KEY = 'lab:done';
  const EXAM_KEY = 'lab:exam'; // идущий или только что завершённый пробный экзамен
  const EXAMS_KEY = 'lab:exams'; // история экзаменов (последние 10)
  const VERSION = 1;
  const MAX_SEGMENTS = 1500; // кусков текста на экране терминала
  const TRACK = { cka: 'CKA', cks: 'CKS', practice: 'Практика' };
  const TRACK_LONG = { cka: 'CKA · администрирование', cks: 'CKS · безопасность', practice: 'Практика · эксплуатация' };
  const LEVEL = ['', 'базовая', 'средняя', 'сложная'];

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
    E.where.textContent = f.kind === 'host' ? f.host : f.pod + ' (контейнер)';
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
      if (req.type === 'exec') {
        term.enterPod(req);
        if (req.note) write(req.note + '\n');
      } else if (req.type === 'edit' || req.type === 'file') openEditor(req);
    }
  }

  /** Ввод из поля: может быть несколько строк (вставка) — идут по очереди, как в bash. */
  function submit(text) {
    const lines = text.split('\n');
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
    write('Ubuntu 24.04.3 LTS · Kubernetes ' + K.K8S_VERSION + ' · узлы: controlplane, node01, node02\n', 'dim');
    write('Это эмулятор: kubectl, ssh, systemctl, journalctl, crictl, etcdctl, kubeadm, vim/nano и привычные утилиты.\n', 'dim');
    write('Алиас k=kubectl, $do = --dry-run=client -o yaml, $now = --force --grace-period 0. Tab дополняет, ↑ ↓ и Ctrl+R — история.\n', 'dim');
    write('Ещё есть helm (репозиторий https://charts.lab.local), kubectl kustomize и diff, jq, yq.\n\n', 'dim');
  }

  /* =================================================================================
   * Редактор (vim, nano, kubectl edit)
   * ================================================================================= */
  function openEditor(req) {
    const nano = req.editor === 'nano';
    editor = { req, nano, text: req.text, base: req.text, reopened: false, lastErr: '', askSave: false };
    E.edName.textContent = (req.type === 'edit' ? 'kubectl edit — ' : (nano ? 'nano ' : 'vim ')) + req.path + (req.isNew ? ' [новый файл]' : '');
    E.edHelp.textContent = nano ? 'Ctrl+O — сохранить · Ctrl+X — выйти' : 'Esc, затем :wq — сохранить и выйти · :q! — выйти без сохранения · :w — сохранить · Ctrl+S — сохранить и выйти';
    E.edWrite.hidden = req.type === 'edit';
    E.edText.value = req.text;
    E.edCmd.hidden = true;
    E.edCmd.value = '';
    edMsg(req.type === 'edit' ? 'Измените объект и сохраните — kubectl применит изменения.' : '');
    E.ed.hidden = false;
    doc.documentElement.classList.add('lab-editing');
    E.edText.focus();
    E.edText.setSelectionRange(0, 0);
    E.edText.scrollTop = 0;
    edPos();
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
    E.edPos.textContent = 'стр. ' + line + ', кол. ' + col;
  }
  function closeEditor(message, isErr) {
    E.ed.hidden = true;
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
      edMsg('Объект не прошёл проверку — причина в комментариях вверху файла. Исправьте и сохраните ещё раз или выйдите без сохранения.', true);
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
    edMsg('"' + ed.req.path + '" ' + lines + 'L, ' + text.length + 'B записано');
  }
  function edQuit(force) {
    const ed = editor;
    const changed = E.edText.value !== ed.base;
    if (changed && !force) {
      edMsg(ed.nano ? 'Есть несохранённые изменения. Сохранить? (Y — да, N — нет)' : 'E37: No write since last change (add ! to override)', true);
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
    if (c0 === 'w' || c0 === 'w!') return editor.req.type === 'edit' ? edMsg('kubectl edit: чтобы применить изменения, выполните :wq', true) : edSave(false);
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
    if (c0.startsWith('%s') || c0.startsWith('s/')) return edMsg('Замена :s в эмуляторе не поддерживается — правьте текст прямо в поле.', true);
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
   * Задачи
   * ================================================================================= */
  function chapterLink(t) {
    if (t.track !== 'cka' && t.track !== 'cks') return null;
    return H('a', { href: '../' + t.track + '/index.html#ch-' + t.chapter, class: 'lab-ch' }, TRACK[t.track] + ' · глава ' + t.chapter);
  }
  function stars(n) {
    return H('span', { class: 'lab-stars', title: 'Сложность: ' + LEVEL[n], 'aria-label': 'Сложность: ' + LEVEL[n] }, '★'.repeat(n), H('span', { class: 'off' }, '★'.repeat(3 - n)));
  }
  function fmtDur(ms) {
    const s = Math.max(1, Math.round(ms / 1000));
    const m = Math.floor(s / 60);
    return m ? m + ' мин ' + (s % 60) + ' с' : s + ' с';
  }

  function renderSide() {
    const ex = examOn();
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
    else if (viewTask === '__free') box.appendChild(freeCard());
    else if (viewTask && byId(viewTask)) box.appendChild(taskCard(byId(viewTask)));
    else box.appendChild(taskList());
  }

  let filter = 'all';
  function taskList() {
    const d = done();
    const solved = TASKS.filter((t) => d[t.id]).length;
    const wrap = H('div', { class: 'lab-list' });
    wrap.appendChild(H('div', { class: 'lab-intro' },
      H('span', { class: 'kicker' }, 'Эмулятор Kubernetes ' + K.K8S_VERSION),
      H('h1', null, 'Почините кластер'),
      H('p', null, 'Кластер из трёх узлов работает прямо в браузере. Выберите задачу — кластер сломается так, как в ней описано. Найдите причину в терминале, исправьте и нажмите «Проверить». Как на экзамене: никаких вариантов ответа, только командная строка.')));
    const freeActive = cur.task === null;
    wrap.appendChild(H('button', { type: 'button', class: 'lab-free' + (freeActive ? ' on' : ''), onclick: () => openTask('__free') },
      DV.ui.icon('terminal'),
      H('span', null, H('b', null, 'Свободный режим'), H('small', null, freeActive ? 'Идёт сейчас: чистый кластер без задачи' : 'Чистый кластер — пробуйте что угодно'))));
    wrap.appendChild(H('button', { type: 'button', class: 'lab-free lab-exbtn', onclick: () => openTask('__exam') },
      DV.ui.icon('clock'),
      H('span', null, H('b', null, 'Пробный экзамен'), H('small', null, exam && exam.finished ? 'Итог: ' + exam.finished.score + ' % — посмотреть разбор' : 'CKA или CKS: случайные задачи, таймер, итог в процентах'))));
    const bar = H('div', { class: 'lab-filter', role: 'group', 'aria-label': 'Набор задач' });
    for (const [k, label] of [['all', 'Все'], ['cka', 'CKA'], ['cks', 'CKS'], ['practice', 'Практика']]) {
      const n = k === 'all' ? TASKS.length : TASKS.filter((t) => t.track === k).length;
      bar.appendChild(H('button', { type: 'button', 'aria-pressed': String(filter === k), onclick: () => { filter = k; renderTask(); } }, label, H('span', null, n)));
    }
    wrap.appendChild(H('div', { class: 'lab-listhead' }, bar, H('span', { class: 'lab-score' }, 'Решено ', H('b', null, solved), ' из ', TASKS.length)));
    for (const tr of ['cka', 'cks', 'practice']) {
      if (filter !== 'all' && filter !== tr) continue;
      const items = TASKS.filter((t) => t.track === tr);
      const ul = H('ul', { class: 'lab-tasks' });
      for (const t of items) {
        const st = cur.task === t.id ? 'cur' : d[t.id] ? 'ok' : '';
        ul.appendChild(H('li', null, H('button', { type: 'button', class: 'lab-task' + (st ? ' ' + st : ''), onclick: () => openTask(t.id) },
          H('span', { class: 'mark', 'aria-hidden': 'true' }, st === 'ok' ? DV.ui.icon('check') : null),
          H('span', { class: 'txt' }, H('b', null, t.title), H('small', null, (t.track === 'practice' ? 'Практика' : TRACK[t.track] + ' · гл. ' + t.chapter) + ' · ~' + t.minutes + ' мин' + (st === 'cur' ? ' · идёт' : st === 'ok' ? ' · решена' : ''))),
          stars(t.level))));
      }
      wrap.appendChild(H('section', { class: 'lab-group' }, H('h2', null, TRACK_LONG[tr]), ul));
    }
    return wrap;
  }

  function back() {
    return H('button', { type: 'button', class: 'lab-back', onclick: () => openTask(null) }, '← Все задачи');
  }

  function freeCard() {
    const active = cur.task === null;
    return H('div', { class: 'lab-card' },
      back(),
      H('span', { class: 'kicker' }, 'Без задачи'),
      H('h1', null, 'Свободный режим'),
      H('div', { class: 'lab-story', html: '<p>Чистый кластер: <code>controlplane</code> и два рабочих узла <code>node01</code>, <code>node02</code>, CoreDNS, ingress-nginx (NodePort 30080), metrics-server и local-path для томов. Создавайте, ломайте и чините что угодно.</p><p>С чего начать:</p><ul><li><code>k get nodes -o wide</code>, <code>k get po -A</code></li><li><code>k create deploy web --image=nginx:1.27 --replicas=3</code>, затем <code>k expose deploy web --port=80</code></li><li><code>ssh node01</code>, <code>systemctl status kubelet</code>, <code>crictl ps</code></li><li><code>cat /etc/kubernetes/manifests/kube-apiserver.yaml</code></li></ul>' }),
      active
        ? H('div', { class: 'lab-actions' }, resetBtn('Сбросить кластер'))
        : H('div', { class: 'lab-actions' }, DV.ui.button('Перейти в свободный режим', { kind: 'primary', onclick: () => start(null) }), H('p', { class: 'lab-note' }, 'Текущая задача будет остановлена, кластер — пересоздан.')));
  }

  function taskCard(t) {
    const active = cur.task === t.id;
    const d = done()[t.id];
    const card = H('div', { class: 'lab-card' });
    card.append(
      back(),
      H('div', { class: 'lab-meta' }, chapterLink(t) || H('span', { class: 'kicker' }, 'Практика'), H('span', null, '~' + t.minutes + ' мин'), stars(t.level)),
      H('h1', null, t.title),
      H('div', { class: 'lab-story', html: t.story })
    );
    if (d) card.appendChild(H('p', { class: 'lab-solved' }, DV.ui.icon('check'), 'Решена' + (d.ms ? ' за ' + fmtDur(d.ms) : '') + (d.hints ? ', подсказок: ' + d.hints : '') + (d.solution ? ', с решением' : '')));
    if (!active) {
      card.appendChild(H('div', { class: 'lab-actions' },
        DV.ui.button(d ? 'Решить ещё раз' : 'Начать задачу', { kind: 'primary', icon: 'terminal', onclick: () => start(t.id) }),
        H('p', { class: 'lab-note' }, cur.task || segments.length ? 'Кластер будет пересоздан и сломан под эту задачу; текущие изменения пропадут.' : 'Кластер будет создан и сломан под эту задачу.')));
      card.appendChild(criteria(t, null));
      return card;
    }
    const checkBtn = DV.ui.button('Проверить', { kind: 'primary', icon: 'check', onclick: () => check(t) });
    checkBtn.classList.add('lab-check');
    card.appendChild(H('div', { class: 'lab-actions' }, checkBtn, resetBtn('Начать заново')));
    if (cur.solvedAt) card.appendChild(solvedBanner(t));
    card.appendChild(criteria(t, cur.results));
    card.appendChild(hintsBox(t));
    card.appendChild(solutionBox(t));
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
        H('span', { class: 'sr' }, st === 'ok' ? ' — выполнено' : st === 'bad' ? ' — не выполнено' : '')));
    });
    return H('section', { class: 'lab-sec' + (results && results.stale ? ' stale' : '') }, H('h2', null, 'Что проверяется', results && results.stale ? H('small', null, 'кластер изменился — проверьте снова') : null), ul);
  }
  function markStale() {
    if (cur.results && !cur.results.stale) {
      cur.results.stale = true;
      if (side === 'task') renderTask();
    }
  }

  function hintsBox(t) {
    const box = H('section', { class: 'lab-sec' }, H('h2', null, 'Подсказки'));
    const ol = H('ol', { class: 'lab-hints' });
    for (let i = 0; i < Math.min(cur.hints, t.hints.length); i++) ol.appendChild(H('li', { html: t.hints[i] }));
    if (cur.hints) box.appendChild(ol);
    if (cur.hints < t.hints.length) {
      box.appendChild(DV.ui.button(cur.hints ? 'Следующая подсказка (' + (cur.hints + 1) + ' из ' + t.hints.length + ')' : 'Показать подсказку (1 из ' + t.hints.length + ')', { small: true, onclick: () => {
        cur.hints += 1;
        save();
        renderTask();
      } }));
    } else box.appendChild(H('p', { class: 'lab-note' }, 'Это все подсказки.'));
    return box;
  }

  function solutionBox(t) {
    const box = H('section', { class: 'lab-sec' }, H('h2', null, 'Решение'));
    if (!cur.solution) {
      box.appendChild(H('p', { class: 'lab-note' }, 'Сначала попробуйте сами: на экзамене решения не будет. Задача, решённая с подсказкой из решения, отмечается.'));
      box.appendChild(DV.ui.button('Показать решение', { small: true, onclick: () => {
        cur.solution = true;
        save();
        renderTask();
      } }));
      return box;
    }
    const list = H('ol', { class: 'lab-sol' });
    for (const cmd of t.solution) {
      list.appendChild(H('li', null,
        H('pre', null, H('code', null, cmd)),
        H('div', { class: 'lab-sol-act' },
          H('button', { type: 'button', class: 'lab-mini', onclick: () => typeIn(cmd, true), title: 'Вставить в строку терминала' }, DV.ui.icon('terminal'), 'В терминал'),
          H('button', { type: 'button', class: 'lab-mini', onclick: async () => DV.ui.toast((await DV.ui.copyText(cmd)) ? 'Скопировано' : 'Не удалось скопировать') }, DV.ui.icon('copy'), 'Копировать'))));
    }
    box.appendChild(list);
    box.appendChild(H('p', { class: 'lab-note' }, 'Команда из решения встаёт в строку ввода — нажмите Enter в терминале, чтобы выполнить её.'));
    return box;
  }

  function solvedBanner(t) {
    const i = TASKS.indexOf(t);
    const d = done();
    const next = TASKS.slice(i + 1).concat(TASKS.slice(0, i)).find((x) => !d[x.id]);
    return H('div', { class: 'lab-win', role: 'status' },
      H('b', null, 'Задача решена'),
      H('p', null, 'Все критерии выполнены за ' + fmtDur(cur.solvedAt - cur.started) + (cur.hints ? ', подсказок: ' + cur.hints : '') + (cur.solution ? ', с решением' : '') + '.'),
      next ? DV.ui.button('Следующая: ' + next.title, { small: true, icon: 'arrow', onclick: () => openTask(next.id) }) : H('p', null, 'Вы решили все задачи эмулятора.'));
  }

  function resetBtn(label) {
    const b = DV.ui.button(label, { icon: 'reset' });
    let armed = 0;
    b.addEventListener('click', () => {
      if (Date.now() - armed < 4000) {
        start(cur.task);
        return;
      }
      armed = Date.now();
      b.lastChild.textContent = 'Нажмите ещё раз — кластер пересоздастся';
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
    const hash = id && id !== '__free' && id !== '__exam' ? '#' + id : ' ';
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
    c = t ? K.tasks.prepare(t, Date.now() % 100000) : K.Cluster.fresh(Date.now() % 100000);
    term = new K.Term(c);
    cur = { task: t ? t.id : null, started: Date.now(), hints: 0, solution: false, results: null, solvedAt: 0 };
    pending = '';
    clearScreen();
    welcome();
    if (t) write('Задача: ' + t.title + '\n\n', 'a-blue');
    setPrompt();
    viewTask = t ? t.id : '__free';
    renderSide();
    renderCluster(true);
    save(true);
    showTerm();
    E.input.focus();
  }

  function check(t) {
    const btn = E.panelTask.querySelector('.lab-check');
    if (btn) btn.disabled = true;
    // проверка сама может создать проверочный под и подождать — время кластера идёт
    const results = K.tasks.runChecks(c, t);
    cur.results = results;
    const ok = results.every((r) => r.ok);
    if (ok && !cur.solvedAt) {
      cur.solvedAt = Date.now();
      const d = done();
      const prev = d[t.id];
      const ms = cur.solvedAt - cur.started;
      d[t.id] = { at: cur.solvedAt, ms: prev && prev.ms && prev.ms < ms ? prev.ms : ms, hints: cur.hints, solution: cur.solution };
      DV.storage.set(DONE_KEY, d);
    }
    DV.ui.toast(ok ? 'Все критерии выполнены' : 'Выполнено ' + results.filter((r) => r.ok).length + ' из ' + results.length);
    save();
    renderTask();
    renderCluster();
  }

  /* =================================================================================
   * Пробный экзамен: случайный набор задач, у каждой свой кластер, общий таймер,
   * без подсказок, решений и проверки до конца; итог — частичный зачёт с весами.
   * ================================================================================= */
  const examOn = () => !!(exam && !exam.finished);
  const examLeft = () => (exam ? exam.started + exam.minutes * 60000 - Date.now() : 0);
  function fmtClock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600);
    const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0');
    return (h ? h + ':' : '') + mm + ':' + String(s % 60).padStart(2, '0');
  }
  function examWeights() {
    const total = exam.ids.reduce((a, id) => a + byId(id).minutes, 0);
    return (id) => Math.round((byId(id).minutes / total) * 100);
  }

  function examSetup() {
    const card = H('div', { class: 'lab-card' }, back(),
      H('span', { class: 'kicker' }, 'Как на экзамене CNCF'),
      H('h1', null, 'Пробный экзамен'),
      H('div', { class: 'lab-story', html: '<p>Случайный набор задач из разных глав, общий таймер и только терминал. У каждого вопроса свой кластер: переходите между вопросами в любом порядке — состояние каждого кластера сохраняется, как при смене контекста на настоящем экзамене.</p><ul><li>подсказок, решений и кнопки «Проверить» нет, карта кластера скрыта;</li><li>вопрос можно отметить, чтобы вернуться к нему;</li><li>итог — после «Завершить» или по таймеру: за каждый критерий задачи — часть её баллов, вес задачи пропорционален её объёму;</li><li>проходной балл — как у CNCF: CKA 66 %, CKS 67 %.</li></ul>' }));
    const opts = H('div', { class: 'lab-exopts' });
    for (const tr of ['cka', 'cks']) {
      const cfg = K.tasks.EXAM[tr];
      const pool = TASKS.filter((t) => t.track === tr);
      const avg = pool.reduce((a, t) => a + t.minutes, 0) / pool.length;
      const approx = Math.round((avg * cfg.size * 1.25) / 5) * 5;
      opts.appendChild(H('button', { type: 'button', class: 'lab-free lab-exopt', onclick: () => examStart(tr) },
        DV.ui.icon('clock'),
        H('span', null, H('b', null, TRACK_LONG[tr]), H('small', null, cfg.size + ' задач · около ' + approx + ' мин · проходной ' + cfg.pass + ' %'))));
    }
    card.appendChild(opts);
    card.appendChild(H('p', { class: 'lab-note' }, cur.task || segments.length ? 'Текущий сеанс (задача или свободный режим) сохранится и вернётся после экзамена.' : 'После экзамена вернётся обычный режим.'));
    const hist = DV.storage.get(EXAMS_KEY, []) || [];
    if (hist.length) {
      const ul = H('ul', { class: 'lab-crit lab-exhist' });
      for (const h of hist.slice().reverse()) {
        ul.appendChild(H('li', { class: h.pass ? 'ok' : 'bad' },
          H('span', { class: 'dot', 'aria-hidden': 'true' }, h.pass ? DV.ui.icon('check') : '×'),
          H('span', null, TRACK[h.track] + ' — ' + h.score + ' %' + (h.pass ? ', сдан' : ', не сдан'), H('small', { class: 'when' }, new Date(h.at).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + ' · ' + h.n + ' задач · ' + fmtDur(h.used)))));
      }
      card.appendChild(H('section', { class: 'lab-sec' }, H('h2', null, 'Ваши экзамены'), ul));
    }
    return card;
  }

  function examStart(track) {
    if (c && !examOn()) saveNow();
    const pick = K.tasks.exam(track, Date.now() % 1000003);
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
      for (const seg of st.screen || []) write(seg.t, seg.k);
    } else {
      c = K.tasks.prepare(t, exam.seeds[id]);
      term = new K.Term(c);
      write('Пробный экзамен ' + TRACK[exam.track] + ' · вопрос ' + (i + 1) + ' из ' + exam.ids.length + ' · свой кластер\n', 'dim');
      write('Задача: ' + t.title + '\n\n', 'a-blue');
    }
    exam.visited[id] = true;
    cur = { task: id, started: exam.started, hints: 0, solution: false, results: null, solvedAt: 0 };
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
    E.examClock = H('b', { class: 'lab-exclock', role: 'timer', 'aria-label': 'Осталось времени' }, fmtClock(examLeft()));
    card.appendChild(H('div', { class: 'lab-exhead' },
      H('span', { class: 'kicker' }, 'Пробный экзамен ' + TRACK[exam.track]),
      H('span', { class: 'lab-exleft' }, DV.ui.icon('clock'), E.examClock)));
    const nav = H('div', { class: 'lab-exnav', role: 'group', 'aria-label': 'Вопросы' });
    exam.ids.forEach((id, i) => {
      const cls = [i === exam.at ? 'cur' : '', exam.flags[id] ? 'flag' : '', exam.visited[id] ? 'seen' : ''].filter(Boolean).join(' ');
      nav.appendChild(H('button', { type: 'button', class: cls || null, 'aria-current': i === exam.at ? 'step' : null, title: byId(id).title + (exam.flags[id] ? ' (отмечен)' : ''), onclick: () => examGo(i) }, String(i + 1)));
    });
    card.appendChild(nav);
    card.appendChild(H('div', { class: 'lab-meta' }, H('span', null, 'Вопрос ' + (exam.at + 1) + ' из ' + n), H('span', null, 'вес ' + w(t.id) + ' %'), stars(t.level)));
    card.appendChild(H('h1', null, t.title));
    card.appendChild(H('div', { class: 'lab-story', html: t.story }));
    const flag = DV.ui.button(exam.flags[t.id] ? 'Снять отметку' : 'Отметить, чтобы вернуться', { small: true, onclick: () => {
      exam.flags[t.id] = !exam.flags[t.id];
      if (!exam.flags[t.id]) delete exam.flags[t.id];
      save();
      renderTask();
    } });
    const row = H('div', { class: 'lab-actions' },
      DV.ui.button('← Назад', { small: true, onclick: () => examGo(exam.at - 1) }),
      DV.ui.button('Дальше →', { small: true, onclick: () => examGo(exam.at + 1) }),
      flag);
    if (exam.at === 0) row.firstChild.disabled = true;
    if (exam.at === n - 1) row.children[1].disabled = true;
    card.appendChild(row);
    const fin = DV.ui.button('Завершить экзамен', { kind: 'primary', icon: 'check' });
    let armed = 0;
    fin.addEventListener('click', () => {
      if (Date.now() - armed < 4000) return examFinish('done');
      armed = Date.now();
      const left = exam.ids.filter((id) => !exam.visited[id]).length;
      fin.lastChild.textContent = left ? 'Не открыто вопросов: ' + left + '. Нажмите ещё раз' : 'Нажмите ещё раз — работа будет проверена';
      setTimeout(() => {
        if (fin.isConnected) fin.lastChild.textContent = 'Завершить экзамен';
      }, 4000);
    });
    card.appendChild(H('section', { class: 'lab-sec' }, H('h2', null, 'Сдать работу'),
      H('p', { class: 'lab-note' }, 'Проверка всех вопросов — только в конце. По истечении времени экзамен завершится сам.'),
      H('div', { class: 'lab-actions' }, fin)));
    return card;
  }

  /** Завершить: проверить каждый кластер, посчитать баллы, вернуть обычный сеанс. */
  function examFinish(reason) {
    if (!examOn()) return;
    if (editor) closeEditor('', false);
    examStash();
    const results = {};
    for (const id of exam.ids) {
      const t = byId(id);
      const st = exam.states[id];
      if (!st) {
        results[id] = t.checks.map((ch) => ({ text: ch.text, ok: false, why: 'вопрос не открывался' }));
        continue;
      }
      try {
        results[id] = K.tasks.runChecks(K.Cluster.fromJSON(st.cluster), t);
      } catch (e) {
        results[id] = t.checks.map((ch) => ({ text: ch.text, ok: false, why: 'кластер не читается' }));
      }
    }
    const sc = K.tasks.examScore(exam.ids, results);
    const used = Math.min(exam.minutes * 60000, Date.now() - exam.started);
    exam.finished = { at: Date.now(), used, reason, score: sc.score, per: sc.per, pass: sc.score >= exam.pass, results };
    exam.states = {};
    DV.storage.set(EXAM_KEY, exam);
    const hist = (DV.storage.get(EXAMS_KEY, []) || []).concat([{ at: exam.finished.at, track: exam.track, score: sc.score, pass: exam.finished.pass, n: exam.ids.length, used }]).slice(-10);
    DV.storage.set(EXAMS_KEY, hist);
    const d = done();
    for (const id of exam.ids) if (sc.per[id] === 100 && !d[id]) d[id] = { at: exam.finished.at, exam: true, hints: 0, solution: false };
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
    DV.ui.toast(reason === 'time' ? 'Время вышло — экзамен завершён' : 'Экзамен завершён');
  }

  function examResult() {
    const f = exam.finished;
    const card = H('div', { class: 'lab-card' }, back(),
      H('span', { class: 'kicker' }, 'Пробный экзамен ' + TRACK[exam.track] + (f.reason === 'time' ? ' · время вышло' : '')),
      H('div', { class: 'lab-exscore ' + (f.pass ? 'ok' : 'bad'), role: 'status' },
        H('b', null, String(f.score), H('i', null, '%')),
        H('span', null, f.pass ? 'Сдан' : 'Не сдан', H('small', null, 'проходной балл ' + exam.pass + ' % · время ' + fmtDur(f.used) + ' из ' + exam.minutes + ' мин'))));
    const w = examWeights();
    exam.ids.forEach((id, i) => {
      const t = byId(id);
      const pct = f.per[id];
      card.appendChild(H('section', { class: 'lab-sec lab-exres' },
        H('h2', null, 'Вопрос ' + (i + 1) + ' · ' + pct + ' % · вес ' + w(id) + ' %'),
        H('p', { class: 'lab-extitle' }, t.title, ' ', chapterLink(t)),
        criteria(t, f.results[id]).lastChild,
        H('button', { type: 'button', class: 'lab-mini', onclick: () => openTask(id) }, DV.ui.icon('terminal'), pct === 100 ? 'Открыть задачу' : 'Разобрать с подсказками')));
    });
    card.appendChild(H('div', { class: 'lab-actions' },
      DV.ui.button('Новый экзамен', { kind: 'primary', icon: 'reset', onclick: () => examClose(true) }),
      DV.ui.button('К задачам', { onclick: () => examClose(false) })));
    return card;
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
    const left = examLeft();
    if (left <= 0) return examFinish('time');
    const txt = fmtClock(left);
    E.timer.hidden = false;
    E.timer.textContent = txt;
    E.timer.classList.toggle('low', left < 5 * 60000);
    if (E.examClock && E.examClock.isConnected) {
      E.examClock.textContent = txt;
      E.examClock.classList.toggle('low', left < 5 * 60000);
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
      H('div', null, H('span', { class: 'kicker' }, 'Карта кластера'), H('h1', null, 'Узлы и поды')),
      H('span', { class: 'lab-clock', title: 'Время в кластере (UTC)' }, DV.ui.icon('clock'), new Date(c.time).toISOString().slice(11, 19))));
    box.appendChild(H('p', { class: 'lab-note' }, 'То же, что показывают kubectl get nodes и kubectl get pods -A. Обновляется само.'));
    if (!c.apiUp()) {
      box.appendChild(H('div', { class: 'lab-down', role: 'status' }, H('b', null, 'API-сервер не отвечает'), H('p', null, 'kubectl не работает, поэтому карта пуста. Разбирайтесь на узле controlplane: crictl ps -a, журнал kubelet, манифесты в /etc/kubernetes/manifests.')));
      E.side.scrollTop = keepScroll;
      return;
    }
    box.appendChild(H('label', { class: 'lab-toggle' }, H('input', { type: 'checkbox', checked: showSystem, onchange: (e) => { showSystem = e.target.checked; renderCluster(true); } }), 'Системные поды (kube-system, ingress-nginx…)'));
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
      grid.appendChild(H('div', { class: 'lab-node ' + (st === 'Ready' ? 'ok' : 'bad'), role: 'group', 'aria-label': 'Узел ' + n.metadata.name },
        H('div', { class: 'lab-nh' },
          H('span', { class: 'dot', 'aria-hidden': 'true' }),
          H('b', null, n.metadata.name),
          H('span', { class: 'role' }, cp ? 'control-plane' : 'worker'),
          H('span', { class: 'st' }, st + (n.spec.unschedulable ? ',SchedulingDisabled' : ''))),
        tags.filter((x) => x !== 'SchedulingDisabled').length ? H('p', { class: 'taints' }, 'taints: ' + tags.filter((x) => x !== 'SchedulingDisabled').join(', ')) : null,
        mine.length ? ul : H('p', { class: 'lab-empty' }, 'подов нет')));
    }
    const lost = pods.filter((p) => !p.spec.nodeName);
    if (lost.length) {
      const ul = H('ul', { class: 'lab-pods' });
      for (const p of lost) ul.appendChild(podItem(p));
      grid.appendChild(H('div', { class: 'lab-node pend', role: 'group', 'aria-label': 'Поды без узла' }, H('div', { class: 'lab-nh' }, H('span', { class: 'dot', 'aria-hidden': 'true' }), H('b', null, 'Не назначены на узел'), H('span', { class: 'st' }, 'Pending')), ul));
    }
    box.appendChild(grid);
    box.appendChild(H('div', { class: 'lab-legend', 'aria-hidden': 'true' }, H('span', { class: 'ok' }, 'работает'), H('span', { class: 'warn' }, 'запускается / не готов'), H('span', { class: 'bad' }, 'ошибка'), H('span', { class: 'done' }, 'завершён')));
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
      if (!DV.storage.set(EXAM_KEY, exam)) console.warn('[lab] не удалось сохранить экзамен (localStorage переполнен?)');
      dirty = false;
      return;
    }
    const segs = segments.slice(-600);
    const ok = DV.storage.set(STATE_KEY, { v: VERSION, cur: Object.assign({}, cur, { results: null }), cluster: c.toJSON(), term: term.toJSON(), screen: segs });
    if (!ok) console.warn('[lab] не удалось сохранить состояние (localStorage недоступен или переполнен)');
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
      for (const seg of s.screen || []) write(seg.t, seg.k);
      write('\n— сеанс восстановлен —\n\n', 'dim');
      return true;
    } catch (e) {
      console.warn('[lab] сохранённое состояние не читается — новый кластер', e);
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
    const head = DV.page.header(null);
    E.out = H('pre', { class: 'term-out', 'aria-live': 'off' });
    E.ps = H('span', { class: 'term-ps', 'aria-hidden': 'true' });
    E.input = H('textarea', { class: 'term-in', rows: 1, spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', 'aria-label': 'Команда терминала', enterkeyhint: 'send' });
    E.screen = H('div', { class: 'term-screen', onclick: () => {
      const sel = root.getSelection && String(root.getSelection());
      if (!sel) E.input.focus({ preventScroll: true });
    } }, E.out, H('div', { class: 'term-line' }, E.ps, E.input));
    E.where = H('b', null);
    E.ns = H('span', { class: 'ns' });
    const keys = H('div', { class: 'term-keys', role: 'toolbar', 'aria-label': 'Клавиши терминала' });
    for (const [label, act, title] of [['Tab', () => complete(), 'Дополнить'], ['↑', () => history(-1), 'Предыдущая команда'], ['↓', () => history(1), 'Следующая команда'], ['Ctrl+C', () => interrupt(), 'Прервать ввод'], ['|', '|'], ['-', '-'], ['--', '--'], ['/', '/'], ['~', '~'], ['$do', '$do'], ['-n', '-n ']]) {
      keys.appendChild(H('button', { type: 'button', title: title || null, onmousedown: (e) => e.preventDefault(), onclick: () => {
        if (typeof act === 'function') act();
        else typeIn(act);
        E.input.focus();
      } }, label));
    }
    const termEl = H('section', { class: 'lab-term', 'aria-label': 'Терминал' },
      H('div', { class: 'term-bar' },
        H('span', { class: 'term-dots', 'aria-hidden': 'true' }, H('i'), H('i'), H('i')),
        H('span', { class: 'term-where' }, E.where, E.ns),
        E.timer = H('span', { class: 'term-timer', role: 'timer', 'aria-label': 'Осталось времени экзамена', hidden: true }),
        H('span', { class: 'term-tools' },
          H('button', { type: 'button', class: 'term-btn', title: 'Очистить экран (Ctrl+L)', onclick: () => { clearScreen(); E.input.focus(); } }, 'clear'))),
      E.screen,
      keys);

    E.tabTask = H('button', { type: 'button', role: 'tab', class: 'lab-tab', onclick: () => { side = 'task'; renderSide(); } }, 'Задача');
    E.tabCluster = H('button', { type: 'button', role: 'tab', class: 'lab-tab', onclick: () => { side = 'cluster'; renderSide(); } }, 'Кластер');
    E.panelTask = H('div', { class: 'lab-panel', role: 'tabpanel' });
    E.panelCluster = H('div', { class: 'lab-panel', role: 'tabpanel' });
    E.side = H('aside', { class: 'lab-side', 'aria-label': 'Задачи и кластер' }, H('div', { class: 'lab-tabs', role: 'tablist' }, E.tabTask, E.tabCluster), E.panelTask, E.panelCluster);
    E.mswitch = H('div', { class: 'lab-switch', role: 'tablist', 'aria-label': 'Вид' });
    for (const [v, label] of [['task', 'Задача'], ['term', 'Терминал'], ['cluster', 'Кластер']]) {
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
    E.edText = H('textarea', { class: 'ed-text', spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off', autocorrect: 'off', wrap: 'off', 'aria-label': 'Текст файла', onkeydown: edKey, onkeyup: edPos, onclick: edPos });
    E.edMsg = H('span', { class: 'msg', role: 'status' });
    E.edPos = H('span', { class: 'pos' });
    E.edCmd = H('input', { class: 'ed-cmd', type: 'text', spellcheck: 'false', autocapitalize: 'off', 'aria-label': 'Команда редактора', hidden: true, onkeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        edCommand(E.edCmd.value);
      } else if (e.key === 'Escape' || (e.key === 'Backspace' && E.edCmd.value === ':')) {
        e.preventDefault();
        E.edCmd.hidden = true;
        E.edText.focus();
      }
    } });
    E.edWrite = DV.ui.button('Сохранить', { small: true, onclick: () => edSave(false) });
    E.ed = H('div', { class: 'lab-ed', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Редактор', hidden: true },
      H('div', { class: 'ed-box' },
        H('div', { class: 'ed-head' }, E.edName, E.edHelp),
        E.edText,
        H('div', { class: 'ed-status' }, E.edCmd, E.edMsg, E.edPos),
        H('div', { class: 'ed-actions' },
          DV.ui.button('Сохранить и выйти', { kind: 'primary', small: true, onclick: () => edSave(true) }),
          E.edWrite,
          DV.ui.button('Выйти без сохранения', { small: true, onclick: () => edQuit(true) }))));

    doc.body.prepend(DV.page.skipLink(E.lab), head);
    head.after(E.lab, E.ed);
    DV.page.wireHeader(head);

    E.input.addEventListener('keydown', onKey);
    E.input.addEventListener('input', fitInput);
    E.input.addEventListener('paste', (e) => {
      const text = (e.clipboardData || root.clipboardData).getData('text');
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
    const ex = DV.storage.get(EXAM_KEY, null);
    exam = ex && ex.v === VERSION && Array.isArray(ex.ids) && ex.ids.every(byId) ? ex : null;
    let restored = false;
    if (examOn()) {
      try {
        examLoad(Math.min(exam.at || 0, exam.ids.length - 1));
        write('— экзамен продолжается —\n\n', 'dim');
        restored = true;
      } catch (e) {
        console.warn('[lab] экзамен не читается', e);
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
    viewTask = examOn() ? '__exam' : byId(hash) ? hash : restored ? (cur.task || null) : null;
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
      if (byId(h)) openTask(h);
    });
    root.addEventListener('resize', DV.util.rafThrottle(() => renderSide()));
    DV.bus.emit('pageready', { main: E.lab });
  }

  /* =================================================================================
   * Контекст для ИИ-наставника (assets/js/assistant.js): что видит ученик
   * ================================================================================= */
  const CTX_SCREEN = 3500; // символов хвоста терминала
  /** {title, text, exam, key}: задача, проверки, открытые подсказки, эталон (не на экзамене) и хвост терминала. */
  function context() {
    const plain = (html) => H('div', { html: String(html || '') }).textContent.replace(/\s+/g, ' ').trim();
    const t = cur.task ? byId(cur.task) : null;
    const ex = examOn();
    const lines = ['Эмулятор Kubernetes ' + K.K8S_VERSION + ' в браузере: кластер из узлов controlplane, node01, node02.'];
    if (ex) lines.push('Идёт пробный экзамен ' + TRACK[exam.track] + ': вопрос ' + ((exam.at || 0) + 1) + ' из ' + exam.ids.length + '. Только общие подсказки, без готовых команд решения.');
    if (t) {
      lines.push('', 'Задача: «' + t.title + '» (' + TRACK_LONG[t.track] + ', сложность: ' + LEVEL[t.level] + ').', 'Условие: ' + plain(t.story), 'Что проверяется:');
      t.checks.forEach((ch, i) => {
        const r = cur.results && !cur.results.stale ? cur.results[i] : null;
        lines.push('- ' + ch.text + (r ? (r.ok ? ' — выполнено' : ' — не выполнено' + (r.why ? ' (' + r.why + ')' : '')) : ''));
      });
      if (cur.solvedAt) lines.push('Задача решена.');
      if (!ex) {
        if (cur.hints) lines.push('Ученик открыл подсказки: ' + t.hints.slice(0, cur.hints).map(plain).join(' | '));
        lines.push('Эталонное решение (для наставника; целиком — только если ученик просит): ' + t.solution.join(' ; '));
      }
    } else if (viewTask && byId(viewTask)) {
      const v = byId(viewTask);
      lines.push('', 'Ученик читает задачу «' + v.title + '», но ещё не начал её: ' + plain(v.story));
    } else lines.push('', 'Задача не выбрана: свободная работа в терминале.');
    if (term) lines.push('', 'Терминал: ' + E.where.textContent + (E.ns.hidden ? '' : ', ' + E.ns.textContent) + '.');
    let screen = segments.map((x) => x.t).join('');
    if (screen.length > CTX_SCREEN) screen = '…' + screen.slice(-CTX_SCREEN).replace(/^[^\n]*\n/, '');
    if (screen.trim()) lines.push('Последний вывод терминала:', '```', screen.replace(/\s+$/, ''), '```');
    // key — у каждой задачи (и у каждого пробного экзамена) свой диалог с наставником
    const key = ex ? 'exam-' + exam.started : cur.task || 'free';
    return { title: t ? t.title : 'Эмулятор Kubernetes', text: lines.join('\n'), exam: ex, key };
  }

  DV.app = { init, context, get cluster() { return c; }, get term() { return term; }, submit, start, openTask, check: () => cur.task && !examOn() && check(byId(cur.task)), examStart, examGo, examFinish: () => examFinish('done'), get exam() { return exam; } };
})(typeof window !== 'undefined' ? window : globalThis);
