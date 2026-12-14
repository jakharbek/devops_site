/* =====================================================================================
 * DV.k8s.vimdrills — тренажёр vim и vi (как тренажёры по командам kubectl, drills.js).
 *
 * Темы (цели) — движения, правка, регистры, поиск и замена, текстовые объекты, визуальный
 * режим, макросы, команды Ex, отступы YAML, файлы и концы строк Windows, ~/.vimrc, сценарии CKA
 * (static Pod, kubectl edit, манифест из dry-run) и BusyBox vi в контейнере. Для каждой темы —
 * шаблоны заданий: зерно → имена и числа, задача в формате задач эмулятора (tasks.js).
 *
 * Проверка смотрит на результат: файл совпадает с образцом «Стало» строка в строку, объект в
 * кластере такой, как нужно. Плюс «Сохранено в vim»: редакторы пишут журнал c.sim.vimlog
 * (term.vimIo, runtime.viIn) — задание засчитывается, только если файл записан из vim (vi).
 * Решение — команды терминала и строки «# vim: клавиши ## пояснение» для открытого редактора;
 * по ним же считается эталонное число нажатий (страница показывает и число нажатий ученика).
 *
 * Идентификатор задачи — vd:<цель>:<номер шаблона>:<зерно>; тексты — на языке страницы (ru, en,
 * uz) прямо в шаблонах: L('рус', 'eng', 'uzb'). Задания от ИИ — свой формат «файл до, файл после,
 * клавиши» (VSCHEMA): эмулятор нажимает эти клавиши в настоящем vim и сверяет результат.
 * Тест tests/js/vimdrills.test.js решает каждый шаблон на нескольких зёрнах и на трёх языках.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});
  const U = K.util;

  const lang = () => (K.i18n ? K.i18n.lang : 'ru');
  /** Текст на языке страницы. */
  const L = (ru, en, uz) => {
    const l = lang();
    return l === 'en' ? en : l === 'uz' ? uz : ru;
  };
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const code = (s) => '<code>' + esc(s) + '</code>';
  const kbd = (s) => '<kbd>' + esc(s) + '</kbd>';

  /* ------------------------------ цели: темы ------------------------------ */
  const TREE = [
    ['vim', ['basics', 'motions', 'edit', 'yank', 'search', 'textobj', 'visual', 'macro', 'ex', 'indent', 'files', 'config', 'cka']],
    ['vi', ['busybox', 'busyedit']],
  ];
  const TARGETS = [];
  const BY = {};
  for (const [id, subs] of TREE) {
    const t = { id, path: id, parent: null, subs: [] };
    TARGETS.push(t);
    BY[id] = t;
    for (const s of subs) {
      const x = { id: id + '/' + s, path: id + ' ' + s, parent: id, subs: [] };
      t.subs.push(x.id);
      TARGETS.push(x);
      BY[x.id] = x;
    }
  }

  /** Название темы (на языке страницы). */
  function title(id) {
    const T = {
      vim: L('Vim целиком: все темы вперемешку', 'All of Vim: every topic mixed', 'Vim to‘liq: barcha mavzular aralash'),
      'vim/basics': L('Режимы, вставка, сохранение и выход', 'Modes, inserting, saving and quitting', 'Rejimlar, kiritish, saqlash va chiqish'),
      'vim/motions': L('Перемещение: строки, слова, символы, скобки', 'Motions: lines, words, characters, brackets', 'Harakat: qatorlar, so‘zlar, belgilar, qavslar'),
      'vim/edit': L('Удаление и изменение текста', 'Deleting and changing text', 'Matnni o‘chirish va o‘zgartirish'),
      'vim/yank': L('Копирование, вставка и регистры', 'Yank, put and registers', 'Nusxalash, qo‘yish va registrlar'),
      'vim/search': L('Поиск и замена', 'Search and replace', 'Qidirish va almashtirish'),
      'vim/textobj': L('Текстовые объекты: iw, i", i[, it, ap', 'Text objects: iw, i", i[, it, ap', 'Matn obyektlari: iw, i", i[, it, ap'),
      'vim/visual': L('Визуальный режим и блоки', 'Visual mode and blocks', 'Vizual rejim va bloklar'),
      'vim/macro': L('Макросы, точка и :normal', 'Macros, dot and :normal', 'Makroslar, nuqta va :normal'),
      'vim/ex': L('Команды Ex: :g, :v, :sort, :m, :t, :r !', 'Ex commands: :g, :v, :sort, :m, :t, :r !', 'Ex buyruqlari: :g, :v, :sort, :m, :t, :r !'),
      'vim/indent': L('Отступы, табы и YAML', 'Indentation, tabs and YAML', 'Chekinishlar, tablar va YAML'),
      'vim/files': L('Файлы: :w, :r, :e и концы строк Windows', 'Files: :w, :r, :e and Windows line endings', 'Fayllar: :w, :r, :e va Windows qator oxirlari'),
      'vim/config': L('Настройка ~/.vimrc для экзамена', 'Setting up ~/.vimrc for the exam', 'Imtihon uchun ~/.vimrc sozlamasi'),
      'vim/cka': L('Сценарии CKA: манифесты, static Pod, kubectl edit', 'CKA scenarios: manifests, static Pods, kubectl edit', 'CKA ssenariylari: manifestlar, static Pod, kubectl edit'),
      vi: L('vi в контейнере (BusyBox): все темы', 'vi in a container (BusyBox): all topics', 'Konteynerdagi vi (BusyBox): barcha mavzular'),
      'vi/busybox': L('BusyBox vi: открыть, править, сохранить', 'BusyBox vi: open, edit, save', 'BusyBox vi: ochish, tahrirlash, saqlash'),
      'vi/busyedit': L('BusyBox vi: замена и правка без текстовых объектов', 'BusyBox vi: substitution and editing without text objects', 'BusyBox vi: matn obyektlarisiz almashtirish va tahrirlash'),
    };
    return T[id] || id;
  }
  /** Подпись цели в интерфейсе: «vim · Поиск и замена». */
  const label = (id) => (BY[id] ? (BY[id].parent || id) + (BY[id].parent ? ' · ' + title(id) : '') : id);
  /** Короткая подпись: «vim search». */
  const short = (id) => (BY[id] ? BY[id].path : id);

  const GROUPS_SRC = [['vim', ['vim']], ['vi', ['vi']]];
  function groups() {
    return GROUPS_SRC.map(([k, ids]) => [k === 'vim' ? L('Vim на узлах (Vim 9.1, как на экзамене CKA/CKS)', 'Vim on the nodes (Vim 9.1, as in the CKA/CKS exam)', 'Tugunlardagi Vim (Vim 9.1, CKA/CKS imtihonidagidek)') : L('vi в контейнере busybox и alpine (BusyBox 1.36)', 'vi in busybox and alpine containers (BusyBox 1.36)', 'busybox va alpine konteynerlaridagi vi (BusyBox 1.36)'), ids]);
  }

  /** Шпаргалка темы: [клавиши, что делают]. */
  function cheat(id) {
    const C = {
      'vim/basics': [['i a I A', L('вставка: перед курсором, после, в начале строки, в конце', 'insert: before the cursor, after, at line start, at line end', 'kiritish: kursordan oldin, keyin, qator boshida, oxirida')], ['o O', L('новая строка ниже / выше', 'new line below / above', 'pastga / yuqoriga yangi qator')], ['Esc', L('обратно в обычный режим', 'back to Normal mode', 'oddiy rejimga qaytish')], [':w :wq :x ZZ', L('записать; записать и выйти', 'write; write and quit', 'yozish; yozib chiqish')], [':q!', L('выйти без сохранения', 'quit without saving', 'saqlamasdan chiqish')], ['u Ctrl+R', L('отмена и повтор', 'undo and redo', 'bekor qilish va qaytarish')]],
      'vim/motions': [['h j k l', L('влево, вниз, вверх, вправо', 'left, down, up, right', 'chapga, pastga, yuqoriga, o‘ngga')], ['w b e  W B E', L('слова и СЛОВА (через пробелы)', 'words and WORDS (space-separated)', 'so‘zlar va SO‘ZLAR (bo‘sh joy bilan)')], ['0 ^ $', L('начало строки, первый непробельный, конец', 'line start, first non-blank, end', 'qator boshi, birinchi bo‘sh bo‘lmagan, oxiri')], ['gg G 42G :42', L('начало, конец файла, строка 42', 'file start, end, line 42', 'fayl boshi, oxiri, 42-qator')], ['f F t T ; ,', L('к символу в строке и повтор', 'to a character on the line and repeat', 'qatordagi belgiga va takror')], ['% { }', L('парная скобка; абзац назад и вперёд', 'matching bracket; paragraph back and forward', 'juft qavs; xatboshi orqaga va oldinga')]],
      'vim/edit': [['x r R', L('удалить символ, заменить символ, режим замены', 'delete a char, replace a char, Replace mode', 'belgini o‘chirish, almashtirish, almashtirish rejimi')], ['dd 3dd D', L('удалить строку, три строки, до конца строки', 'delete a line, three lines, to end of line', 'qatorni, uch qatorni, qator oxirigacha o‘chirish')], ['cw ciw C cc', L('изменить слово, до конца строки, строку', 'change a word, to end of line, the line', 'so‘zni, qator oxirigacha, qatorni o‘zgartirish')], ['J', L('склеить строки', 'join lines', 'qatorlarni birlashtirish')], ['~ gUiw guiw', L('сменить регистр', 'change case', 'harf registrini almashtirish')], ['Ctrl+A Ctrl+X', L('число +1 / −1 (со счётом: 5 Ctrl+A)', 'number +1 / −1 (with a count: 5 Ctrl+A)', 'son +1 / −1 (sanoq bilan: 5 Ctrl+A)')], ['.', L('повторить последнюю правку', 'repeat the last change', 'oxirgi o‘zgarishni takrorlash')]],
      'vim/yank': [['yy 3yy yiw', L('скопировать строку, три строки, слово', 'yank a line, three lines, a word', 'qatorni, uch qatorni, so‘zni nusxalash')], ['p P', L('вставить после / перед', 'put after / before', 'keyin / oldin qo‘yish')], ['ddp xp', L('поменять строки / символы местами', 'swap lines / characters', 'qatorlar / belgilar o‘rnini almashtirish')], ['"ayiw "ap', L('свой регистр a', 'your own register a', 'a registri')], ['"0p', L('последнее скопированное (не удалённое)', 'last yanked text (not deleted)', 'oxirgi nusxalangan (o‘chirilgan emas)')], [':reg', L('показать регистры', 'show registers', 'registrlarni ko‘rsatish')]],
      'vim/search': [['/шаблон ?шаблон', L('поиск вперёд / назад', 'search forward / backward', 'oldinga / orqaga qidirish')], ['n N *', L('следующее, предыдущее, слово под курсором', 'next, previous, word under cursor', 'keyingi, oldingi, kursor ostidagi so‘z')], [':%s/a/b/g', L('заменить во всём файле', 'replace in the whole file', 'butun faylda almashtirish')], [':5,10s/a/b/', L('только в строках 5–10', 'only in lines 5–10', 'faqat 5–10-qatorlarda')], ['/gc', L('с подтверждением: y, n, a, q', 'with confirmation: y, n, a, q', 'tasdiqlash bilan: y, n, a, q')], ['\\< \\>  \\( \\) \\1', L('границы слова; группы и ссылки на них', 'word boundaries; groups and back-references', 'so‘z chegaralari; guruhlar va havolalar')]],
      'vim/textobj': [['ciw caw', L('изменить слово (без пробела / с пробелом)', 'change a word (without / with the space)', 'so‘zni o‘zgartirish (bo‘sh joysiz / bilan)')], ['ci" ca"', L('внутри кавычек / вместе с кавычками', 'inside quotes / with the quotes', 'qo‘shtirnoq ichida / bilan')], ['ci( ci[ ci{', L('внутри скобок', 'inside brackets', 'qavslar ichida')], ['cit', L('содержимое тега XML/HTML', 'XML/HTML tag contents', 'XML/HTML teg ichi')], ['dap yip', L('абзац целиком / внутри', 'a whole paragraph / inner', 'xatboshi to‘liq / ichi')]],
      'vim/visual': [['v V', L('выделение символов / строк', 'select characters / lines', 'belgilar / qatorlarni belgilash')], ['Ctrl+V', L('прямоугольный блок', 'rectangular block', 'to‘rtburchak blok')], ['I A $A', L('в блоке: вставить слева, справа, в конец строк', 'in a block: insert left, right, at line ends', 'blokda: chapga, o‘ngga, qator oxirlariga kiritish')], ['> < d c', L('сдвиг, удаление, замена выделенного', 'shift, delete, change the selection', 'siljitish, o‘chirish, almashtirish')], [':\'<,\'>s', L('замена только в выделенных строках', 'substitute only in selected lines', 'faqat belgilangan qatorlarda almashtirish')], ['gv o', L('прежнее выделение; другой конец', 'previous selection; other end', 'oldingi belgilash; boshqa uchi')]],
      'vim/macro': [['qa … q', L('записать макрос в регистр a', 'record a macro into register a', 'makrosni a registriga yozish')], ['@a 5@a @@', L('выполнить; 5 раз; ещё раз', 'run; 5 times; again', 'bajarish; 5 marta; yana')], ['.', L('повтор последней правки', 'repeat the last change', 'oxirgi o‘zgarishni takrorlash')], [':%norm A;', L('команды обычного режима для каждой строки', 'Normal-mode keys on every line', 'har bir qatorga oddiy rejim buyruqlari')]],
      'vim/ex': [[':g/шаблон/d', L('удалить строки с шаблоном', 'delete lines matching a pattern', 'namunali qatorlarni o‘chirish')], [':v/шаблон/d', L('удалить строки без шаблона', 'delete lines NOT matching', 'namunasiz qatorlarni o‘chirish')], [':sort :sort u', L('сортировка; без повторов', 'sort; unique', 'saralash; takrorsiz')], [':5m0 :3t$', L('перенести строку 5 в начало; копию строки 3 — в конец', 'move line 5 to the top; copy line 3 to the end', '5-qatorni boshga ko‘chirish; 3-qator nusxasini oxirga')], [':10,$d', L('удалить с 10-й строки до конца', 'delete from line 10 to the end', '10-qatordan oxirigacha o‘chirish')], [':r !команда', L('вставить вывод команды', 'insert command output', 'buyruq natijasini qo‘yish')]],
      'vim/indent': [['>> << 3>>', L('сдвиг строки на shiftwidth', 'shift a line by shiftwidth', 'qatorni shiftwidth qadar siljitish')], [':set et sw=2 ts=2', L('пробелы вместо табов, шаг 2', 'spaces instead of tabs, width 2', 'tab o‘rniga bo‘sh joy, qadam 2')], [':retab', L('заменить табы пробелами', 'turn tabs into spaces', 'tablarni bo‘sh joyga almashtirish')], [':set list', L('показать табы (^I) и концы строк ($)', 'show tabs (^I) and line ends ($)', 'tablar (^I) va qator oxirlarini ($) ko‘rsatish')], [':%s/\\s\\+$//', L('убрать пробелы в конце строк', 'strip trailing spaces', 'qator oxiridagi bo‘sh joylarni olib tashlash')]],
      'vim/files': [[':w файл', L('записать копию в другой файл', 'write a copy to another file', 'boshqa faylga nusxa yozish')], [':5,9w файл', L('записать часть строк', 'write a range of lines', 'qatorlar qismini yozish')], [':r файл', L('вставить файл ниже курсора', 'read a file below the cursor', 'faylni kursor ostiga qo‘yish')], [':e файл', L('открыть другой файл', 'edit another file', 'boshqa faylni ochish')], [':set ff=unix', L('концы строк Unix (убрать CR из Windows)', 'Unix line endings (drop Windows CRs)', 'Unix qator oxirlari (Windows CR’ni olib tashlash)')], [':%s/\\r$//', L('убрать ^M, если строки смешанные', 'remove ^M when line endings are mixed', 'aralash qatorlarda ^M ni olib tashlash')]],
      'vim/config': [['set expandtab', L('Tab вставляет пробелы', 'Tab inserts spaces', 'Tab bo‘sh joy qo‘yadi')], ['set tabstop=2 shiftwidth=2', L('ширина таба и шаг сдвига', 'tab width and shift width', 'tab kengligi va siljish qadami')], ['set number', L('номера строк', 'line numbers', 'qator raqamlari')], ['set hlsearch incsearch', L('подсветка поиска', 'search highlighting', 'qidiruvni yoritish')], ['set autoindent', L('отступ новой строки как у предыдущей', 'new line keeps the previous indent', 'yangi qator oldingi chekinishni saqlaydi')]],
      'vim/cka': [['kubectl edit deploy web', L('объект в vim, :wq — применить', 'object in vim, :wq applies it', 'obyekt vim’da, :wq — qo‘llash')], ['/etc/kubernetes/manifests', L('static Pod: kubelet подхватит правку сам', 'static Pods: kubelet picks up the change', 'static Pod: kubelet o‘zgarishni o‘zi oladi')], ['kubectl … --dry-run=client -o yaml > f.yaml', L('заготовка манифеста', 'a manifest skeleton', 'manifest qoralamasi')], ['o O', L('в YAML новая строка берёт отступ соседней', 'in YAML a new line keeps the indent', 'YAML’da yangi qator qo‘shni chekinishni oladi')], ['>> <<', L('сдвиг на 2 пробела (в YAML sw=2)', 'shift by 2 spaces (YAML sets sw=2)', '2 bo‘sh joyga siljitish (YAML’da sw=2)')]],
      'vi/busybox': [['kubectl exec -it box -- vi f', L('vi внутри контейнера', 'vi inside a container', 'konteyner ichidagi vi')], ['i a o A', L('вставка, как в vim', 'insert, as in vim', 'kiritish, vim’dagidek')], ['dd p x cw', L('правка, как в vim', 'editing, as in vim', 'tahrirlash, vim’dagidek')], [':wq ZZ :q!', L('сохранить и выйти; без сохранения', 'save and quit; without saving', 'saqlab chiqish; saqlamasdan')], ['u', L('отмена (только последней правки)', 'undo (the last change only)', 'bekor qilish (faqat oxirgisi)')]],
      'vi/busyedit': [[':%s/a/b/g', L('замена во всём файле', 'replace in the whole file', 'butun faylda almashtirish')], [':5,8d', L('удалить строки 5–8', 'delete lines 5–8', '5–8-qatorlarni o‘chirish')], ['f t ct" D', L('движения и правка без ci"', 'motions and edits without ci"', 'ci" siz harakat va tahrir')], ['.', L('повтор последней правки', 'repeat the last change', 'oxirgi o‘zgarishni takrorlash')], [L('нет: ciw, Ctrl+V, :g, :sort', 'not here: ciw, Ctrl+V, :g, :sort', 'yo‘q: ciw, Ctrl+V, :g, :sort'), L('у BusyBox vi нет текстовых объектов, блоков и многих команд Ex', 'BusyBox vi has no text objects, blocks or many Ex commands', 'BusyBox vi’da matn obyektlari, bloklar va ko‘p Ex buyruqlari yo‘q')]],
    };
    const loc = (list) => list.map(([k, d]) => [k.replace(/шаблон|файл|команда/g, (w) => ({ шаблон: L(w, 'pattern', 'namuna'), файл: L(w, 'file', 'fayl'), команда: L(w, 'command', 'buyruq') })[w]), d]);
    if (C[id]) return loc(C[id]);
    if (BY[id] && BY[id].subs.length) return loc(BY[id].subs.flatMap((s) => (C[s] || []).slice(0, 2)));
    return [];
  }

  /* ------------------------------ генератор параметров ------------------------------ */
  function picker(seed) {
    const rnd = U.rng(seed >>> 0 || 1);
    const p = {
      rnd,
      int: (a, b) => a + Math.floor(rnd() * (b - a + 1)),
      pick: (arr) => arr[Math.floor(rnd() * arr.length)],
      shuffle: (arr) => {
        const a = arr.slice();
        for (let i = a.length - 1; i > 0; i--) {
          const j = Math.floor(rnd() * (i + 1));
          [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
      },
      take: (arr, n) => p.shuffle(arr).slice(0, n),
      app: () => p.pick(['web', 'api', 'cart', 'auth', 'pay', 'search', 'front', 'catalog', 'orders', 'report']),
      ns: () => p.pick(['shop', 'web', 'team-a', 'billing', 'dev', 'qa', 'ops', 'media']),
      user: () => p.pick(['jane', 'alex', 'maria', 'timur', 'olga', 'dmitry', 'aziz', 'nodira']),
    };
    return p;
  }

  /* ------------------------------ узел, контейнер, кластер ------------------------------ */
  const fsOf = (c) => c.hostFs('controlplane');
  function write(c, path, text) {
    const fs = fsOf(c);
    fs.mkdir(path.replace(/\/[^/]+$/, '') || '/');
    fs.write(path, text);
  }
  const read = (c, path) => fsOf(c).read(path);
  function kube(c, text, n) {
    for (const d of DV.yaml.parseAll(text)) {
      c.create(d, { namespace: n || (d.metadata && d.metadata.namespace) || 'default', noReconcile: true });
      if (d.kind === 'Namespace') c.reconcile();
    }
    c.reconcile();
  }
  function ns(c, n) {
    if (n !== 'default' && !c.get('Namespace', '', n)) kube(c, 'apiVersion: v1\nkind: Namespace\nmetadata: {name: ' + n + '}\n');
  }
  /** Под busybox с файлами в контейнере (для заданий BusyBox vi). */
  function box(c, n, name, files) {
    ns(c, n);
    kube(c, 'apiVersion: v1\nkind: Pod\nmetadata: {name: ' + name + ', namespace: ' + n + ', labels: {app: ' + name + '}}\nspec:\n  terminationGracePeriodSeconds: 0\n  containers:\n  - name: ' + name + '\n    image: busybox:1.36\n    command: ["sleep", "86400"]\n');
    c.tick(15);
    const pod = c.get('Pod', n, name);
    const fs = c.containerFs(pod, pod.spec.containers[0]);
    for (const [path, text] of Object.entries(files)) {
      if (fs.mkdir) fs.mkdir(path.replace(/\/[^/]+$/, '') || '/');
      fs.write(path, text);
    }
  }
  function ctrRead(c, n, name, path) {
    const pod = c.get('Pod', n, name);
    if (!pod) return null;
    try {
      return c.containerFs(pod, pod.spec.containers[0]).read(path);
    } catch (e) {
      return null;
    }
  }

  /* ------------------------------ проверки ------------------------------ */
  const yes = (cond, why) => (cond ? true : why);
  /** Невидимое — видимым: таб →, пробел в конце ·, CR ^M. */
  function vis(s) {
    return String(s).replace(/\r/g, '^M').replace(/\t/g, '→').replace(/ +$/, (m) => '·'.repeat(m.length));
  }
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  /** Сравнить текст файла с образцом: true или где первое расхождение. */
  function compare(got, want, file) {
    if (got === null || got === undefined) return L('файла ' + file + ' нет', 'file ' + file + ' does not exist', file + ' fayli yo‘q');
    if (got === want || got + '\n' === want || got === want + '\n') return true;
    const a = got.replace(/\n$/, '').split('\n');
    const b = want.replace(/\n$/, '').split('\n');
    const cr = a.findIndex((l) => l.endsWith('\r'));
    if (cr >= 0 && !b.some((l) => l.endsWith('\r'))) {
      return L('строка ' + (cr + 1) + ' кончается символом CR (^M) — так бывает с текстом из Windows. Уберите: :set ff=unix (если CR у всех строк) или :%s/\\r$//', 'line ' + (cr + 1) + ' ends with a CR (^M) — typical of text from Windows. Remove it: :set ff=unix (if every line has it) or :%s/\\r$//', (cr + 1) + '-qator CR (^M) belgisi bilan tugaydi — Windows matnida shunday bo‘ladi. Olib tashlang: :set ff=unix (hamma qatorda bo‘lsa) yoki :%s/\\r$//');
    }
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] === b[i]) continue;
      if (a[i] === undefined) return L('не хватает строки ' + (i + 1) + ': «' + clip(vis(b[i]), 70) + '» (в файле ' + a.length + ' стр., нужно ' + b.length + ')', 'line ' + (i + 1) + ' is missing: “' + clip(vis(b[i]), 70) + '” (the file has ' + a.length + ' lines, needs ' + b.length + ')', (i + 1) + '-qator yetishmaydi: «' + clip(vis(b[i]), 70) + '» (faylda ' + a.length + ' qator, kerak ' + b.length + ')');
      if (b[i] === undefined) return L('лишняя строка ' + (i + 1) + ': «' + clip(vis(a[i]), 70) + '» (в файле ' + a.length + ' стр., нужно ' + b.length + ')', 'extra line ' + (i + 1) + ': “' + clip(vis(a[i]), 70) + '” (the file has ' + a.length + ' lines, needs ' + b.length + ')', 'ortiqcha ' + (i + 1) + '-qator: «' + clip(vis(a[i]), 70) + '» (faylda ' + a.length + ' qator, kerak ' + b.length + ')');
      return L('строка ' + (i + 1) + ': в файле «' + clip(vis(a[i]), 70) + '», а нужно «' + clip(vis(b[i]), 70) + '»', 'line ' + (i + 1) + ': the file has “' + clip(vis(a[i]), 70) + '” but it should be “' + clip(vis(b[i]), 70) + '”', (i + 1) + '-qator: faylda «' + clip(vis(a[i]), 70) + '», kerak «' + clip(vis(b[i]), 70) + '»');
    }
    return L('отличается конец файла', 'the end of the file differs', 'fayl oxiri farq qiladi');
  }
  const same = (file, want) => (c) => compare(read(c, file), want, file);
  const sameIn = (n, pod, file, want) => (c) => compare(ctrRead(c, n, pod, file), want, file);
  const vimlog = (c) => (c.sim && c.sim.vimlog) || [];
  /** Файл записан из vim на узле. */
  const edited = (file, host) => (c) => yes(vimlog(c).some((e) => e.editor === 'vim' && e.path === file && (!host || e.host === host)), L('файл ' + file + ' не сохранялся из vim — откройте его в vim и запишите (:w, :wq, :x или ZZ)', 'file ' + file + ' was not saved from vim — open it in vim and write it (:w, :wq, :x or ZZ)', file + ' fayli vim’dan saqlanmagan — uni vim’da oching va yozing (:w, :wq, :x yoki ZZ)'));
  /** Файл в контейнере записан из BusyBox vi. */
  const viEdited = (n, pod, file) => (c) => yes(vimlog(c).some((e) => e.editor === 'vi' && e.pod === n + '/' + pod && e.path === file), L('файл ' + file + ' в контейнере не сохранялся из vi — kubectl exec -it ' + pod + ' -n ' + n + ' -- vi ' + file, 'file ' + file + ' in the container was not saved from vi — kubectl exec -it ' + pod + ' -n ' + n + ' -- vi ' + file, 'konteynerdagi ' + file + ' fayli vi’dan saqlanmagan — kubectl exec -it ' + pod + ' -n ' + n + ' -- vi ' + file));
  /** kubectl edit выполнен успешно (журнал kubectl.js). */
  const kedit = (c) => yes(((c.sim && c.sim.kclog) || []).some((e) => e.cmd === 'edit' && e.code === 0), L('kubectl edit не выполнялся (или завершился ошибкой)', 'kubectl edit was not run (or failed)', 'kubectl edit bajarilmagan (yoki xato bilan tugagan)'));
  const running = (c, n, name) => K.tasks.helpers.podRunning(c, n, name);
  /** Настройки, которые получит новый vim с ~/.vimrc ученика. */
  function vimrcOpts(c) {
    const term = new K.Term(c.clone());
    const r = term.exec('vim /tmp/.vimrc-check.txt');
    const q = r.interactive;
    if (!q || !K.Vim) return null;
    const v = new K.Vim({ path: q.name, text: '', isNew: true, io: q.io, rows: 10, cols: 60 });
    return v.opts;
  }

  /* ------------------------------ «Было → Стало» ------------------------------ */
  /** Построчная разница (LCS): [{k: ' '|'-'|'+', t}]. */
  function diffLines(a, b) {
    const n = a.length;
    const m = b.length;
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out = [];
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) {
        out.push({ k: ' ', t: a[i], n: i + 1 });
        i++;
        j++;
      } else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) {
        // в куске правки — сначала «было», потом «стало», как в diff -u
        out.push({ k: '-', t: a[i], n: i + 1 });
        i++;
      } else {
        out.push({ k: '+', t: b[j], n: null });
        j++;
      }
    }
    return out;
  }
  const visHtml = (s) => esc(s).replace(/\r/g, '<span class="vx">^M</span>').replace(/\t/g, '<span class="vx">→</span>').replace(/ +$/, (m) => '<span class="vx">' + '·'.repeat(m.length) + '</span>');
  /** HTML: файл и что в нём должно поменяться (строки с номерами, «−» было, «+» стало, контекст 2 строки). */
  function diffHtml(file, before, after) {
    const a = before === null ? [] : before.replace(/\n$/, '').split('\n');
    const b = after.replace(/\n$/, '').split('\n');
    const d = diffLines(a, b);
    const keep = d.map(() => false);
    d.forEach((x, i) => {
      if (x.k !== ' ') for (let k = Math.max(0, i - 2); k <= Math.min(d.length - 1, i + 2); k++) keep[k] = true;
    });
    const rows = [];
    let gap = false;
    d.forEach((x, i) => {
      if (!keep[i] && a.length + b.length > 14) {
        if (!gap) rows.push('<span class="gap">⋯</span>');
        gap = true;
        return;
      }
      gap = false;
      const cls = x.k === '-' ? 'del' : x.k === '+' ? 'add' : 'ctx';
      rows.push('<span class="' + cls + '"><i>' + (x.n || '') + '</i><b>' + (x.k === ' ' ? ' ' : x.k === '-' ? '−' : '+') + '</b>' + (visHtml(x.t) || ' ') + '</span>');
    });
    const head = before === null ? L('Файла пока нет — его нужно создать:', 'The file does not exist yet — create it:', 'Fayl hali yo‘q — uni yarating:') : L('Что должно измениться (− было, + стало; номера — строки сейчас):', 'What has to change (− before, + after; numbers are the current lines):', 'Nima o‘zgarishi kerak (− edi, + bo‘ladi; raqamlar — hozirgi qatorlar):');
    return '<div class="lab-vdiff"><p class="lab-vdiff-h">' + esc(head) + ' ' + code(file) + '</p><pre>' + rows.join('') + '</pre></div>';
  }

  /* ------------------------------ шаблоны ------------------------------ */
  const TPL = {};
  /**
   * Шаблон: fn(p) → задание. Для правки файла на узле: {title, story, file, before, after, steps:
   * [[клавиши, пояснение]], hint, explain, lvl}; в контейнере — ещё box: {ns, pod}. Иначе — свободная
   * форма {title, story, setup, checks: [[текст, fn]], sol, hint, explain, lvl}.
   */
  function T(target, fn) {
    (TPL[target] || (TPL[target] = [])).push(fn);
  }
  const lines = (arr) => arr.join('\n') + '\n';
  const S = {
    open: (f) => L('Откройте ' + code(f) + ' в vim', 'Open ' + code(f) + ' in vim', code(f) + ' faylini vim’da oching'),
    wq: () => L('записать и выйти', 'write and quit', 'yozib chiqish'),
  };

  /* ============================ основы ============================ */
  T('vim/basics', (p) => {
    const team = p.app();
    const [u1, u2, u3] = p.take(['jane', 'alex', 'maria', 'timur', 'olga', 'aziz', 'nodira'], 3);
    const file = '/root/oncall-' + team + '.txt';
    const before = lines(['# ' + team + ' on-call', 'monday: ' + u1, 'tuesday: ' + u2]);
    return {
      lvl: 1,
      title: L('Дописать строку в конец и сохранить', 'Append a line and save', 'Oxiriga qator qo‘shib saqlash'),
      story: '<p>' + S.open(file) + L(', допишите в конец строку ', ', add a line at the end: ', ', oxiriga qator qo‘shing: ') + code('wednesday: ' + u3) + L(' и сохраните файл. Первое задание — привыкнуть к режимам: обычный (Normal) для команд, вставка (Insert) для текста.', ' and save the file. The first task is about the modes: Normal mode for commands, Insert mode for text.', ' va faylni saqlang. Birinchi topshiriq — rejimlarga ko‘nikish: buyruqlar uchun oddiy (Normal), matn uchun kiritish (Insert).') + '</p>',
      file,
      before,
      after: before + 'wednesday: ' + u3 + '\n',
      steps: [['Go', L('G — к последней строке, o — открыть строку ниже и перейти во вставку', 'G — to the last line, o — open a line below in Insert mode', 'G — oxirgi qatorga, o — pastda qator ochib, kiritishga o‘tish')], ['wednesday: ' + u3 + '<Esc>', L('текст и Esc — обратно в обычный режим', 'the text, then Esc back to Normal mode', 'matn va Esc — oddiy rejimga qaytish')], [':wq<CR>', S.wq()]],
      hint: L('Курсор в начале файла. ' + kbd('G') + ' — к последней строке, ' + kbd('o') + ' — новая строка ниже. Текст пишите во вставке, затем ' + kbd('Esc') + ' и ' + kbd(':wq') + '.', 'The cursor starts at the top. ' + kbd('G') + ' jumps to the last line, ' + kbd('o') + ' opens a new line below. Type in Insert mode, then ' + kbd('Esc') + ' and ' + kbd(':wq') + '.', 'Kursor fayl boshida. ' + kbd('G') + ' — oxirgi qatorga, ' + kbd('o') + ' — pastda yangi qator. Matnni kiritish rejimida yozing, so‘ng ' + kbd('Esc') + ' va ' + kbd(':wq') + '.'),
      explain: L('<p><kbd>o</kbd> сразу создаёт строку и включает вставку — быстрее, чем <kbd>A</kbd> и Enter. <kbd>:wq</kbd> можно заменить на <kbd>:x</kbd> или <kbd>ZZ</kbd>: они записывают файл, только если он изменён.</p>', '<p><kbd>o</kbd> creates the line and enters Insert mode at once — faster than <kbd>A</kbd> plus Enter. Instead of <kbd>:wq</kbd> you can use <kbd>:x</kbd> or <kbd>ZZ</kbd>: they write the file only if it changed.</p>', '<p><kbd>o</kbd> qatorni yaratib, darhol kiritishga o‘tadi — <kbd>A</kbd> va Enter’dan tezroq. <kbd>:wq</kbd> o‘rniga <kbd>:x</kbd> yoki <kbd>ZZ</kbd> ishlatish mumkin: ular faylni faqat o‘zgargan bo‘lsa yozadi.</p>'),
    };
  });
  T('vim/basics', (p) => {
    const hosts = ['web-1', 'web-2', 'web-3', 'db-1', 'cache-1'];
    const rows = ['127.0.0.1 localhost'].concat(hosts.map((h, i) => '10.0.0.' + (11 + i) + ' ' + h));
    const k = p.int(2, 4);
    let m = p.int(2, 6);
    if (m === k) m = k === 6 ? 5 : k + 1;
    const after = rows.slice();
    after[k - 1] = '# ' + after[k - 1];
    after[m - 1] = after[m - 1] + ' # leader';
    const file = '/root/hosts.lab';
    return {
      lvl: 1,
      title: L('Вставка в начало и в конец строки: I и A', 'Insert at line start and end: I and A', 'Qator boshi va oxiriga kiritish: I va A'),
      story: '<p>' + S.open(file) + L('. Закомментируйте строку с ', '. Comment out the line with ', '. ') + code(rows[k - 1].split(' ')[1]) + L(' (в начало — ', ' (prefix ', ' qatorini izohga aylantiring (boshiga ') + code('# ') + L('), а в конец строки с ', '), and append ', ' qo‘shing), ') + code(rows[m - 1].split(' ')[1]) + L(' допишите ', ' to the line with ', ' qatori oxiriga ') + (lang() === 'en' ? code(rows[m - 1].split(' ')[1]) + ': ' : '') + code(' # leader') + L('.', '.', ' qo‘shing.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[k + 'G', L('к строке ' + k, 'to line ' + k, k + '-qatorga')], ['I# <Esc>', L('I — вставка перед первым непробельным символом', 'I — insert before the first non-blank', 'I — birinchi bo‘sh bo‘lmagan belgidan oldin kiritish')], [m + 'G', L('к строке ' + m, 'to line ' + m, m + '-qatorga')], ['A # leader<Esc>', L('A — вставка в конце строки', 'A — append at the end of the line', 'A — qator oxiriga kiritish')], [':wq<CR>', S.wq()]],
      hint: L('Номер строки — ' + kbd('N G') + ' (например, ' + kbd(k + 'G') + '). ' + kbd('I') + ' пишет в начало строки, ' + kbd('A') + ' — в конец, где бы ни стоял курсор.', 'Jump to a line with ' + kbd('N G') + ' (e.g. ' + kbd(k + 'G') + '). ' + kbd('I') + ' inserts at the line start and ' + kbd('A') + ' at the end, wherever the cursor is.', 'Qatorga ' + kbd('N G') + ' bilan o‘ting (masalan, ' + kbd(k + 'G') + '). ' + kbd('I') + ' qator boshiga, ' + kbd('A') + ' — oxiriga yozadi, kursor qayerda bo‘lishidan qat’i nazar.'),
      explain: L('<p>Не нужно ходить к краю строки стрелками: <kbd>I</kbd> и <kbd>A</kbd> сами переносят курсор и включают вставку. Строчные <kbd>i</kbd> и <kbd>a</kbd> пишут перед и после курсора.</p>', '<p>No need to walk to the edge of the line: <kbd>I</kbd> and <kbd>A</kbd> move the cursor and enter Insert mode. Lowercase <kbd>i</kbd> and <kbd>a</kbd> insert before and after the cursor.</p>', '<p>Qator chetiga strelkalar bilan borish shart emas: <kbd>I</kbd> va <kbd>A</kbd> kursorni o‘zi ko‘chiradi va kiritishni yoqadi. Kichik <kbd>i</kbd> va <kbd>a</kbd> kursordan oldin va keyin yozadi.</p>'),
    };
  });
  T('vim/basics', (p) => {
    const regs = p.take(['registry.k8s.io', 'docker.io', 'quay.io', 'ghcr.io', 'gcr.io', 'public.ecr.aws'], 4);
    const neu = 'harbor.lab.local';
    const after = ['# allowed registries'].concat(regs.slice(0, 2), [neu], regs.slice(2));
    const file = '/root/registries.txt';
    return {
      lvl: 1,
      title: L('Строка выше и ниже: O и o', 'A line above and below: O and o', 'Yuqori va pastki qator: O va o'),
      story: '<p>' + S.open(file) + L('. Добавьте первой строкой заголовок ', '. Add a header as the first line: ', '. Birinchi qator sifatida sarlavha qo‘shing: ') + code('# allowed registries') + L(', а сразу после ', ', and right after ', ', ') + code(regs[1]) + L(' — строку ', ' add the line ', ' dan keyin esa qator qo‘shing: ') + code(neu) + '.</p>',
      file,
      before: lines(regs),
      after: lines(after),
      steps: [['O# allowed registries<Esc>', L('O — новая строка выше текущей (курсор на первой строке)', 'O — a new line above the current one (the cursor is on line 1)', 'O — joriy qatordan yuqorida yangi qator (kursor 1-qatorda)')], ['/' + regs[1].replace(/\./g, '\\.') + '<CR>', L('поиск строки', 'find the line', 'qatorni qidirish')], ['o' + neu + '<Esc>', L('o — новая строка ниже', 'o — a new line below', 'o — pastda yangi qator')], [':wq<CR>', S.wq()]],
      hint: L(kbd('O') + ' открывает строку над курсором, ' + kbd('o') + ' — под ним. Нужную строку найдите поиском ' + kbd('/' + regs[1]) + ' и ' + kbd('Enter') + '.', kbd('O') + ' opens a line above the cursor, ' + kbd('o') + ' below it. Find the line with ' + kbd('/' + regs[1]) + ' and ' + kbd('Enter') + '.', kbd('O') + ' kursor ustida, ' + kbd('o') + ' — ostida qator ochadi. Kerakli qatorni ' + kbd('/' + regs[1]) + ' va ' + kbd('Enter') + ' bilan toping.'),
      explain: L('<p>В шаблоне поиска точка означает «любой символ», поэтому в эталоне она экранирована (<code>\\.</code>). Здесь сработало бы и без этого, но в заменах <code>:s</code> привычка экранировать точку спасает от ошибок.</p>', '<p>In a search pattern a dot means “any character”, so the reference escapes it (<code>\\.</code>). It would work here anyway, but in <code>:s</code> substitutions the habit saves you from mistakes.</p>', '<p>Qidiruv namunasida nuqta «istalgan belgi» degani, shuning uchun namunada u ekranlangan (<code>\\.</code>). Bu yerda busiz ham ishlardi, ammo <code>:s</code> almashtirishlarida bu odat xatolardan saqlaydi.</p>'),
    };
  });
  T('vim/basics', (p) => {
    const app = p.app();
    const port = p.pick([8080, 8443, 9000, 3000]);
    const file = '/root/' + app + '.env';
    const after = lines(['APP=' + app, 'PORT=' + port, 'DEBUG=false']);
    return {
      lvl: 1,
      title: L('Новый файл с нуля', 'A new file from scratch', 'Noldan yangi fayl'),
      story: '<p>' + L('Файла ', 'The file ', '') + code(file) + L(' ещё нет. Создайте его в vim (', ' does not exist yet. Create it in vim (', ' fayli hali yo‘q. Uni vim’da yarating (') + code('vim ' + file) + L(') с тремя строками и сохраните.', ') with three lines and save it.', ') va uch qator yozib saqlang.') + '</p>',
      file,
      before: null,
      after,
      steps: [['i', L('вставка', 'Insert mode', 'kiritish')], ['APP=' + app + '<CR>PORT=' + port + '<CR>DEBUG=false<Esc>', L('Enter во вставке — новая строка', 'Enter in Insert mode starts a new line', 'kiritishda Enter — yangi qator')], [':wq<CR>', L('vim создаст файл при записи', 'vim creates the file on write', 'vim faylni yozishda yaratadi')]],
      hint: L('vim открывает несуществующий файл как пустой буфер ' + code('[New]') + ' — файл появится после ' + kbd(':w') + '.', 'vim opens a missing file as an empty ' + code('[New]') + ' buffer — the file appears after ' + kbd(':w') + '.', 'vim mavjud bo‘lmagan faylni bo‘sh ' + code('[New]') + ' bufer sifatida ochadi — fayl ' + kbd(':w') + ' dan keyin paydo bo‘ladi.'),
      explain: L('<p>Если каталога нет, vim напишет <code>[New DIRECTORY]</code> и не сможет записать файл (E212) — каталог создают заранее: <code>mkdir -p</code>.</p>', '<p>If the directory is missing, vim shows <code>[New DIRECTORY]</code> and cannot write (E212) — create it first with <code>mkdir -p</code>.</p>', '<p>Agar katalog bo‘lmasa, vim <code>[New DIRECTORY]</code> deb yozadi va faylni yoza olmaydi (E212) — katalogni oldindan <code>mkdir -p</code> bilan yarating.</p>'),
    };
  });
  T('vim/basics', (p) => {
    const lvlOld = 'info';
    const lvlNew = p.pick(['debug', 'warn', 'error']);
    const app = p.app();
    const file = '/root/' + app + '.conf';
    const before = lines(['name=' + app, 'level=' + lvlOld, 'workers=4']);
    return {
      lvl: 2,
      title: L('Сначала копия, потом правка: :w файл', 'Backup first, then edit: :w file', 'Avval nusxa, keyin tahrir: :w fayl'),
      story: '<p>' + S.open(file) + L('. Прежде чем править, сохраните из vim копию как есть в ', '. Before editing, save an untouched copy from vim to ', '. Tahrirdan oldin vim’dan asl nusxani saqlang: ') + code(file + '.bak') + L('. Затем замените ', '. Then change ', '. So‘ng ') + code('level=' + lvlOld) + L(' на ', ' to ', ' ni ') + code('level=' + lvlNew) + L(' и сохраните основной файл.', ' and save the main file.', ' ga almashtiring va asosiy faylni saqlang.') + '</p>',
      file,
      before,
      after: before.replace('level=' + lvlOld, 'level=' + lvlNew),
      checks: [[L('Копия ' + file + '.bak — исходный файл', 'Backup ' + file + '.bak is the original file', file + '.bak nusxasi — asl fayl'), same(file + '.bak', before)], [L('Копия записана из vim', 'The backup was written from vim', 'Nusxa vim’dan yozilgan'), edited(file + '.bak')]],
      steps: [[':w ' + file + '.bak<CR>', L(':w с именем пишет буфер в другой файл, текущий остаётся открытым', ':w with a name writes the buffer to another file; the current one stays open', ':w nom bilan buferni boshqa faylga yozadi, joriy fayl ochiq qoladi')], ['/' + lvlOld + '<CR>ciw' + lvlNew + '<Esc>', L('найти и заменить слово', 'find and change the word', 'so‘zni topib almashtirish')], [':wq<CR>', S.wq()]],
      hint: L(kbd(':w ' + file + '.bak') + ' — копия до правки. Затем ' + kbd('/' + lvlOld) + ', ' + kbd('ciw') + ', новое слово.', kbd(':w ' + file + '.bak') + ' makes the copy before editing. Then ' + kbd('/' + lvlOld) + ', ' + kbd('ciw') + ', the new word.', kbd(':w ' + file + '.bak') + ' — tahrirdan oldingi nusxa. So‘ng ' + kbd('/' + lvlOld) + ', ' + kbd('ciw') + ', yangi so‘z.'),
      explain: L('<p>Так делают на экзамене перед правкой манифестов в <code>/etc/kubernetes/manifests</code>: копия рядом с оригиналом. Только кладите её <b>вне</b> этого каталога — kubelet читает все файлы в нём.</p>', '<p>This is what you do in the exam before touching manifests in <code>/etc/kubernetes/manifests</code>. Just keep the copy <b>outside</b> that directory — kubelet reads every file in it.</p>', '<p>Imtihonda <code>/etc/kubernetes/manifests</code> dagi manifestlarni tahrirlashdan oldin shunday qilinadi. Faqat nusxani bu katalogdan <b>tashqarida</b> saqlang — kubelet undagi barcha fayllarni o‘qiydi.</p>'),
    };
  });

  /* ============================ движения ============================ */
  T('vim/motions', (p) => {
    const n = p.int(12, 28);
    const rows = [];
    for (let i = 1; i <= 30; i++) rows.push('item-' + String(i).padStart(2, '0') + ' status=' + (i === n ? 'FAIL' : 'ok'));
    const after = rows.slice();
    after[n - 1] = after[n - 1].replace('FAIL', 'ok');
    const file = '/root/checks.txt';
    return {
      lvl: 1,
      title: L('Прыжок к строке: 17G и :17', 'Jump to a line: 17G and :17', 'Qatorga sakrash: 17G va :17'),
      story: '<p>' + S.open(file) + L('. В строке ', '. On line ', '. ') + n + L(' статус ', ' the status ', '-qatordagi ') + code('FAIL') + L(' — исправьте его на ', ' must become ', ' holatini ') + code('ok') + L('. Не листайте стрелками: прыгайте сразу к строке.', '. Do not scroll with arrows: jump straight to the line.', ' ga almashtiring. Strelkalar bilan aylantirmang: to‘g‘ri qatorga sakrang.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[n + 'G', L('к строке ' + n + ' (или :' + n + ' Enter)', 'to line ' + n + ' (or :' + n + ' Enter)', n + '-qatorga (yoki :' + n + ' Enter)')], ['$', L('в конец строки', 'to the end of the line', 'qator oxiriga')], ['ciwok<Esc>', L('заменить слово под курсором', 'change the word under the cursor', 'kursor ostidagi so‘zni almashtirish')], [':wq<CR>', S.wq()]],
      hint: L(kbd(n + 'G') + ' или ' + kbd(':' + n) + ' — к строке ' + n + '. ' + kbd(':set nu') + ' покажет номера строк.', kbd(n + 'G') + ' or ' + kbd(':' + n) + ' jumps to line ' + n + '. ' + kbd(':set nu') + ' shows line numbers.', kbd(n + 'G') + ' yoki ' + kbd(':' + n) + ' — ' + n + '-qatorga. ' + kbd(':set nu') + ' qator raqamlarini ko‘rsatadi.'),
      explain: L('<p>Ошибки kubectl и yamllint называют номер строки: «line 17». <kbd>17G</kbd> переносит туда за два нажатия. <kbd>gg</kbd> — в начало, <kbd>G</kbd> — в конец, <kbd>Ctrl+O</kbd> — обратно, откуда прыгнули.</p>', '<p>kubectl and yamllint errors name the line: “line 17”. <kbd>17G</kbd> gets you there in two keystrokes. <kbd>gg</kbd> is the top, <kbd>G</kbd> the bottom, <kbd>Ctrl+O</kbd> jumps back.</p>', '<p>kubectl va yamllint xatolari qator raqamini aytadi: «line 17». <kbd>17G</kbd> u yerga ikki tugmada olib boradi. <kbd>gg</kbd> — boshga, <kbd>G</kbd> — oxiriga, <kbd>Ctrl+O</kbd> — sakragan joyga qaytish.</p>'),
    };
  });
  T('vim/motions', (p) => {
    const gw = '10.1.1.' + p.int(1, 9);
    const ngw = '10.1.1.' + p.int(250, 254);
    const net = p.pick(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']);
    const file = '/root/routes.txt';
    const rows = ['default via 192.168.1.1 dev eth0', 'route ' + net + ' via ' + gw + ' dev eth1 metric 100', 'route 0.0.0.0/0 via 192.168.1.1'];
    const after = rows.slice();
    after[1] = after[1].replace(gw, ngw);
    return {
      lvl: 2,
      title: L('Слова и СЛОВА: w и W', 'words and WORDS: w and W', 'so‘zlar va SO‘ZLAR: w va W'),
      story: '<p>' + S.open(file) + L('. Во второй строке замените шлюз ', '. On line 2 change the gateway ', '. 2-qatorda shlyuz ') + code(gw) + L(' на ', ' to ', ' ni ') + code(ngw) + L('. Подумайте, сколько раз нажать ', '. Think how many times you would press ', ' ga almashtiring. IP-manzil nuqtalari tufayli ') + kbd('w') + L(', когда в IP-адресе точки, — и чем помогает ', ' with dots in the IP — and how ', ' necha marta bosish kerakligini va ') + kbd('W') + L('.', ' helps.', ' qanday yordam berishini o‘ylang.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['j', L('на вторую строку', 'to line 2', '2-qatorga')], ['3W', L('три СЛОВА вперёд: СЛОВО — всё до пробела', 'three WORDS forward: a WORD runs up to a space', 'uch SO‘Z oldinga: SO‘Z — bo‘sh joygacha hammasi')], ['cW' + ngw + '<Esc>', L('изменить СЛОВО целиком', 'change the whole WORD', 'SO‘ZNI to‘liq o‘zgartirish')], [':wq<CR>', S.wq()]],
      hint: L(kbd('w') + ' останавливается на каждой точке IP-адреса, ' + kbd('W') + ' — только на пробелах. ' + kbd('cW') + ' меняет СЛОВО до пробела.', kbd('w') + ' stops at every dot of an IP address, ' + kbd('W') + ' only at spaces. ' + kbd('cW') + ' changes a WORD up to the space.', kbd('w') + ' IP manzilning har bir nuqtasida to‘xtaydi, ' + kbd('W') + ' — faqat bo‘sh joylarda. ' + kbd('cW') + ' SO‘ZNI bo‘sh joygacha o‘zgartiradi.'),
      explain: L('<p>Для vim «слово» — буквы, цифры и <code>_</code>, а «СЛОВО» — всё между пробелами. В адресах, путях и образах (<code>nginx:1.27</code>) почти всегда нужны <kbd>W</kbd>, <kbd>B</kbd>, <kbd>E</kbd> и <kbd>cW</kbd>.</p>', '<p>To vim a “word” is letters, digits and <code>_</code>, while a “WORD” is anything between spaces. For addresses, paths and images (<code>nginx:1.27</code>) you almost always want <kbd>W</kbd>, <kbd>B</kbd>, <kbd>E</kbd> and <kbd>cW</kbd>.</p>', '<p>vim uchun «so‘z» — harflar, raqamlar va <code>_</code>, «SO‘Z» esa bo‘sh joylar orasidagi hamma narsa. Manzillar, yo‘llar va obrazlar (<code>nginx:1.27</code>) uchun deyarli doim <kbd>W</kbd>, <kbd>B</kbd>, <kbd>E</kbd> va <kbd>cW</kbd> kerak.</p>'),
    };
  });
  T('vim/motions', (p) => {
    const app = p.app();
    const [o, n] = p.pick([['1.27', '1.29'], ['1.28', '1.29'], ['2.4.1', '2.5.0'], ['v3.1', 'v3.2']]);
    const file = '/root/' + app + '-image.txt';
    const rows = ['# image for ' + app, 'image: registry.lab.local:5000/team/' + app + ':' + o, 'pullPolicy: IfNotPresent'];
    const after = rows.slice();
    after[1] = after[1].replace(new RegExp(':' + o.replace(/\./g, '\\.') + '$'), ':' + n);
    return {
      lvl: 2,
      title: L('Символ в строке: f, F, t, T', 'A character on the line: f, F, t, T', 'Qatordagi belgi: f, F, t, T'),
      story: '<p>' + S.open(file) + L('. Смените тег образа (после последнего двоеточия) с ', '. Change the image tag (after the last colon) from ', '. Obraz tegini (oxirgi ikki nuqtadan keyin) ') + code(o) + L(' на ', ' to ', ' dan ') + code(n) + L('. В строке три двоеточия — подойдите к нужному с конца строки.', '. The line has three colons — approach the right one from the end of the line.', ' ga o‘zgartiring. Qatorda uchta ikki nuqta bor — keraklisiga qator oxiridan yaqinlashing.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['j$', L('вторая строка, её конец', 'line 2, its end', '2-qator, uning oxiri')], ['T:', L('назад до символа после «:»', 'back to just after the “:”', '«:» dan keyingi belgigacha orqaga')], ['C' + n + '<Esc>', L('C — изменить до конца строки', 'C — change to the end of the line', 'C — qator oxirigacha o‘zgartirish')], [':wq<CR>', S.wq()]],
      hint: L(kbd('f:') + ' ищет «:» вперёд, ' + kbd('F:') + ' — назад, ' + kbd('t') + ' и ' + kbd('T') + ' останавливаются за шаг до символа. ' + kbd(';') + ' повторяет поиск.', kbd('f:') + ' finds “:” forward, ' + kbd('F:') + ' backward; ' + kbd('t') + ' and ' + kbd('T') + ' stop one step short. ' + kbd(';') + ' repeats the search.', kbd('f:') + ' «:» ni oldinga, ' + kbd('F:') + ' — orqaga qidiradi, ' + kbd('t') + ' va ' + kbd('T') + ' bir qadam oldin to‘xtaydi. ' + kbd(';') + ' qidiruvni takrorlaydi.'),
      explain: L('<p><kbd>$T:</kbd> ставит курсор на первый символ тега, <kbd>C</kbd> стирает до конца и включает вставку. С начала строки то же самое: <kbd>3f:</kbd> (третье двоеточие), затем <kbd>lC</kbd>.</p>', '<p><kbd>$T:</kbd> lands on the first character of the tag, <kbd>C</kbd> deletes to the end and enters Insert mode. From the line start the same is <kbd>3f:</kbd> (the third colon), then <kbd>lC</kbd>.</p>', '<p><kbd>$T:</kbd> kursorni tegning birinchi belgisiga qo‘yadi, <kbd>C</kbd> oxirigacha o‘chirib, kiritishni yoqadi. Qator boshidan xuddi shunday: <kbd>3f:</kbd> (uchinchi ikki nuqta), so‘ng <kbd>lC</kbd>.</p>'),
    };
  });
  T('vim/motions', (p) => {
    const app = p.app();
    const port = p.pick([8080, 9090, 3000, 5000]);
    const lvl = p.int(2, 5);
    const file = '/root/' + app + '.json';
    const rows = ['{', '  "name": "' + app + '",', '  "debug": {', '    "level": ' + lvl + ',', '    "trace": true', '  },', '  "port": ' + port, '}'];
    const after = ['{', '  "name": "' + app + '",', '  "debug": null,', '  "port": ' + port, '}'];
    return {
      lvl: 2,
      title: L('Парная скобка: %', 'The matching bracket: %', 'Juft qavs: %'),
      story: '<p>' + S.open(file) + L('. Замените весь объект ', '. Replace the whole ', '. ') + code('"debug": { … }') + L(' значением ', ' object with ', ' obyektini to‘liq ') + code('null') + L(' — так, чтобы осталось ', ' so that you get ', ' qiymatiga almashtiring — natijada ') + code('"debug": null,') + L('.', '.', ' qolsin.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['/debug<CR>', L('к ключу', 'to the key', 'kalitga')], ['f{', L('на открывающую скобку', 'onto the opening brace', 'ochuvchi qavsga')], ['c%null<Esc>', L('c% — изменить всё до парной скобки включительно', 'c% — change everything up to and including the matching brace', 'c% — juft qavsgacha (u ham) hammasini o‘zgartirish')], [':wq<CR>', S.wq()]],
      hint: L(kbd('%') + ' прыгает к парной скобке. С оператором — ' + kbd('d%') + ', ' + kbd('c%') + ', ' + kbd('y%') + ' — захватывает весь блок, сколько бы строк он ни занимал.', kbd('%') + ' jumps to the matching bracket. With an operator — ' + kbd('d%') + ', ' + kbd('c%') + ', ' + kbd('y%') + ' — it takes the whole block, however many lines.', kbd('%') + ' juft qavsga sakraydi. Operator bilan — ' + kbd('d%') + ', ' + kbd('c%') + ', ' + kbd('y%') + ' — blokni necha qator bo‘lmasin to‘liq oladi.'),
      explain: L('<p>Запятая после <code>}</code> осталась на месте: <kbd>%</kbd> захватывает ровно от скобки до скобки. Тот же приём работает для <code>( )</code> и <code>[ ]</code>.</p>', '<p>The comma after <code>}</code> stays: <kbd>%</kbd> covers exactly bracket to bracket. The same works for <code>( )</code> and <code>[ ]</code>.</p>', '<p><code>}</code> dan keyingi vergul joyida qoldi: <kbd>%</kbd> aynan qavsdan qavsgacha oladi. Xuddi shu usul <code>( )</code> va <code>[ ]</code> uchun ham ishlaydi.</p>'),
    };
  });
  T('vim/motions', (p) => {
    const names = p.take(['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'], 4);
    const para = (nm, k) => ['[' + nm + ']', 'host = ' + nm + '.lab.local', 'port = ' + (5432 + k)];
    const rows = [];
    names.forEach((nm, k) => rows.push(...(k ? [''] : []), ...para(nm, k)));
    const after = [];
    names.forEach((nm, k) => {
      if (k !== 2) after.push(...(after.length ? [''] : []), ...para(nm, k));
    });
    const file = '/root/databases.ini';
    return {
      lvl: 2,
      title: L('Абзацы: { и }', 'Paragraphs: { and }', 'Xatboshilar: { va }'),
      story: '<p>' + S.open(file) + L('. Секции разделены пустыми строками. Удалите третью секцию, ', '. Sections are separated by blank lines. Delete the third section, ', '. Bo‘limlar bo‘sh qatorlar bilan ajratilgan. Uchinchi bo‘limni — ') + code('[' + names[2] + ']') + L(', вместе с пустой строкой перед ней.', ', together with the blank line before it.', ' — oldidagi bo‘sh qator bilan birga o‘chiring.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['2}', L('через два абзаца — на пустую строку перед третьим', 'two paragraphs down — onto the blank line before the third', 'ikki xatboshi pastga — uchinchisidan oldingi bo‘sh qatorga')], ['d}', L('удалить до следующей пустой строки', 'delete up to the next blank line', 'keyingi bo‘sh qatorgacha o‘chirish')], [':wq<CR>', S.wq()]],
      hint: L(kbd('}') + ' — к следующей пустой строке, ' + kbd('{') + ' — к предыдущей. ' + kbd('d}') + ' удаляет от курсора до неё.', kbd('}') + ' goes to the next blank line, ' + kbd('{') + ' to the previous one. ' + kbd('d}') + ' deletes from the cursor to it.', kbd('}') + ' — keyingi bo‘sh qatorga, ' + kbd('{') + ' — oldingisiga. ' + kbd('d}') + ' kursordan unga qadar o‘chiradi.'),
      explain: L('<p>Ещё короче — текстовый объект: встаньте в секцию и нажмите <kbd>dap</kbd> («удалить абзац с пустой строкой»). Им займётся тема «Текстовые объекты».</p>', '<p>Even shorter is a text object: stand inside the section and press <kbd>dap</kbd> (“delete a paragraph with its blank line”). See the “Text objects” topic.</p>', '<p>Bundan ham qisqasi — matn obyekti: bo‘lim ichida turib <kbd>dap</kbd> ni bosing («xatboshini bo‘sh qatori bilan o‘chirish»). Bu «Matn obyektlari» mavzusida.</p>'),
    };
  });

  /* ============================ правка ============================ */
  T('vim/edit', (p) => {
    const app = p.app();
    const s = p.int(3, 5);
    const k = p.int(2, 4);
    const rows = ['apiVersion: v1', 'kind: ConfigMap', 'metadata:', '  name: ' + app, 'data:', '  MODE: prod', '  TIMEOUT: "30"', '  RETRIES: "3"', '  REGION: eu'];
    const body = rows.slice(0, s - 1).concat(Array.from({ length: k }, (_, i) => '# TODO(' + p.user() + '): remove ' + (i + 1)), rows.slice(s - 1));
    const file = '/root/' + app + '-cm.yaml';
    return {
      lvl: 1,
      title: L('Удалить несколько строк: 3dd', 'Delete several lines: 3dd', 'Bir necha qatorni o‘chirish: 3dd'),
      story: '<p>' + S.open(file) + L(' и удалите все строки-комментарии ', ' and delete all the ', ' va barcha ') + code('# TODO') + L(' — они идут подряд, начиная со строки ', ' comment lines — they are consecutive, starting at line ', ' izoh qatorlarini o‘chiring — ular ketma-ket, ') + s + L('.', '.', '-qatordan boshlanadi.') + '</p>',
      file,
      before: lines(body),
      after: lines(rows),
      steps: [[s + 'G', L('к первой из них', 'to the first one', 'birinchisiga')], [k + 'dd', L('удалить ' + k + ' строки', 'delete ' + k + ' lines', k + ' qatorni o‘chirish')], [':wq<CR>', S.wq()]],
      hint: L('Счёт перед командой повторяет её: ' + kbd(k + 'dd') + ' удаляет ' + k + ' строки начиная с текущей.', 'A count before a command repeats it: ' + kbd(k + 'dd') + ' deletes ' + k + ' lines starting at the current one.', 'Buyruq oldidagi son uni takrorlaydi: ' + kbd(k + 'dd') + ' joriy qatordan boshlab ' + k + ' qatorni o‘chiradi.'),
      explain: L('<p>Можно и <kbd>dd</kbd> несколько раз или <kbd>dd</kbd> и <kbd>.</kbd>, но счёт короче. Диапазоном Ex: <code>:' + s + ',' + (s + k - 1) + 'd</code>.</p>', '<p>You could press <kbd>dd</kbd> several times or <kbd>dd</kbd> then <kbd>.</kbd>, but a count is shorter. As an Ex range: <code>:' + s + ',' + (s + k - 1) + 'd</code>.</p>', '<p><kbd>dd</kbd> ni bir necha marta yoki <kbd>dd</kbd> va <kbd>.</kbd> ni bosish mumkin, ammo son qisqaroq. Ex diapazoni bilan: <code>:' + s + ',' + (s + k - 1) + 'd</code>.</p>'),
    };
  });
  T('vim/edit', (p) => {
    const app = p.app();
    const r = p.int(3, 6);
    const tag = p.pick(['1.27', '1.28', '1.29']);
    const file = '/root/' + app + '-deploy.yaml';
    const mk = (img, pol, rep) => ['apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: ' + app, 'spec:', '  replicas: ' + rep, '  selector:', '    matchLabels: {app: ' + app + '}', '  template:', '    metadata:', '      labels: {app: ' + app + '}', '    spec:', '      containers:', '      - name: ' + app, '        image: ' + img + ':' + tag, '        imagePullPolicy: ' + pol];
    return {
      lvl: 1,
      title: L('Опечатки: cw и r', 'Typos: cw and r', 'Xatolar: cw va r'),
      story: '<p>' + S.open(file) + L(' и исправьте три ошибки: образ ', ' and fix three mistakes: the image ', ' va uchta xatoni tuzating: obraz ') + code('ngnix') + L(' → ', ' → ', ' → ') + code('nginx') + ', ' + code('Alwyas') + ' → ' + code('Always') + L(', число реплик ', ', replicas ', ', replikalar soni ') + code('1') + ' → ' + code(String(r)) + '.</p>',
      file,
      before: lines(mk('ngnix', 'Alwyas', 1)),
      after: lines(mk('nginx', 'Always', r)),
      steps: [['/replicas<CR>$r' + r, L('r — заменить один символ, не входя во вставку', 'r replaces one character without entering Insert mode', 'r — kiritishga o‘tmasdan bitta belgini almashtiradi')], ['/ngnix<CR>cwnginx<Esc>', L('cw — изменить до конца слова (до «:»)', 'cw changes to the end of the word (up to “:”)', 'cw — so‘z oxirigacha («:» gacha) o‘zgartiradi')], ['/Alwyas<CR>cwAlways<Esc>', L('то же для второй опечатки', 'the same for the second typo', 'ikkinchi xato uchun ham shunday')], [':wq<CR>', S.wq()]],
      hint: L('Найдите слово поиском (' + kbd('/ngnix') + '), затем ' + kbd('cw') + ' и правильное слово. Одну цифру удобнее заменить ' + kbd('r') + '.', 'Find the word with search (' + kbd('/ngnix') + '), then ' + kbd('cw') + ' and the correct word. A single digit is easiest with ' + kbd('r') + '.', 'So‘zni qidiruv bilan toping (' + kbd('/ngnix') + '), so‘ng ' + kbd('cw') + ' va to‘g‘ri so‘z. Bitta raqamni ' + kbd('r') + ' bilan almashtirish qulay.'),
      explain: L('<p>После <kbd>r</kbd> vim остаётся в обычном режиме — не нужен <kbd>Esc</kbd>. <kbd>cw</kbd> меняет только слово: двоеточие и тег <code>:' + tag + '</code> остаются.</p>', '<p>After <kbd>r</kbd> vim stays in Normal mode — no <kbd>Esc</kbd> needed. <kbd>cw</kbd> changes only the word: the colon and the <code>:' + tag + '</code> tag stay.</p>', '<p><kbd>r</kbd> dan keyin vim oddiy rejimda qoladi — <kbd>Esc</kbd> kerak emas. <kbd>cw</kbd> faqat so‘zni o‘zgartiradi: ikki nuqta va <code>:' + tag + '</code> tegi qoladi.</p>'),
    };
  });
  T('vim/edit', (p) => {
    const app = p.app();
    const file = '/root/' + app + '-svc.yaml';
    const head = ['apiVersion: v1', 'kind: Service', 'metadata:', '  name: ' + app, '  annotations:'];
    const brk = ['    description: This service', '      handles ' + p.pick(['payments', 'orders', 'logins', 'reports']), '      for the shop'];
    const tail = ['spec:', '  selector: {app: ' + app + '}', '  ports:', '  - port: 80'];
    const joined = brk[0] + ' ' + brk[1].trim() + ' ' + brk[2].trim();
    return {
      lvl: 1,
      title: L('Склеить строки: J', 'Join lines: J', 'Qatorlarni birlashtirish: J'),
      story: '<p>' + S.open(file) + L('. Аннотация ', '. The ', '. ') + code('description') + L(' разорвалась на три строки — соберите её в одну.', ' annotation got split into three lines — join it back into one.', ' annotatsiyasi uch qatorga bo‘linib ketgan — uni bitta qatorga yig‘ing.') + '</p>',
      file,
      before: lines(head.concat(brk, tail)),
      after: lines(head.concat([joined], tail)),
      steps: [['/description<CR>', L('к первой строке', 'to the first line', 'birinchi qatorga')], ['3J', L('склеить три строки: J убирает отступ и ставит один пробел', 'join three lines: J drops the indent and puts one space', 'uch qatorni birlashtirish: J chekinishni olib, bitta bo‘sh joy qo‘yadi')], [':wq<CR>', S.wq()]],
      hint: L(kbd('J') + ' присоединяет следующую строку к текущей. Со счётом ' + kbd('3J') + ' склеивает три строки.', kbd('J') + ' joins the next line onto the current one. With a count, ' + kbd('3J') + ' joins three lines.', kbd('J') + ' keyingi qatorni joriysiga qo‘shadi. Son bilan ' + kbd('3J') + ' uch qatorni birlashtiradi.'),
      explain: L('<p><kbd>J</kbd> сам убирает начальные пробелы присоединяемой строки. <kbd>gJ</kbd> склеивает без пробела и без чистки отступа.</p>', '<p><kbd>J</kbd> strips the leading spaces of the joined line. <kbd>gJ</kbd> joins without a space and keeps the indent.</p>', '<p><kbd>J</kbd> qo‘shiladigan qatorning boshidagi bo‘sh joylarni o‘zi olib tashlaydi. <kbd>gJ</kbd> bo‘sh joysiz va chekinishni saqlab birlashtiradi.</p>'),
    };
  });
  T('vim/edit', (p) => {
    const db = p.pick(['shop', 'billing', 'auth', 'media']);
    const file = '/root/app.env';
    const rows = ['APP_ENV=production', 'DB_URL=postgres://old-db.internal:5432/' + db + '?sslmode=disable', 'CACHE_TTL=60 # temporary, remove after migration', 'LOG_LEVEL=info'];
    const after = ['APP_ENV=production', 'DB_URL=postgres://db.lab.local:5432/' + db, 'CACHE_TTL=60', 'LOG_LEVEL=info'];
    return {
      lvl: 1,
      title: L('До конца строки: C и D', 'To the end of the line: C and D', 'Qator oxirigacha: C va D'),
      story: '<p>' + S.open(file) + L('. Значение ', '. Set ', '. ') + code('DB_URL') + L(' замените целиком на ', ' to ', ' qiymatini to‘liq ') + code('postgres://db.lab.local:5432/' + db) + L(', а у ', ', and on ', ' ga almashtiring, ') + code('CACHE_TTL') + L(' удалите комментарий вместе с пробелом перед ним.', ' delete the comment together with the space before it.', ' qatoridagi izohni oldidagi bo‘sh joy bilan birga o‘chiring.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['j', L('строка DB_URL', 'the DB_URL line', 'DB_URL qatori')], ['f=lCpostgres://db.lab.local:5432/' + db + '<Esc>', L('после «=» — C: стереть до конца и писать', 'after “=”, C: delete to the end and type', '«=» dan keyin — C: oxirigacha o‘chirib yozish')], ['+f#hD', L('пробел перед # — D: удалить до конца', 'the space before # — D deletes to the end', '# oldidagi bo‘sh joy — D: oxirigacha o‘chirish')], [':wq<CR>', S.wq()]],
      hint: L(kbd('D') + ' = ' + kbd('d$') + ' (удалить до конца строки), ' + kbd('C') + ' = ' + kbd('c$') + ' (удалить и писать). Встать на место помогут ' + kbd('f=') + ' и ' + kbd('f#') + '.', kbd('D') + ' = ' + kbd('d$') + ' (delete to the end of the line), ' + kbd('C') + ' = ' + kbd('c$') + ' (delete and type). ' + kbd('f=') + ' and ' + kbd('f#') + ' get you to the right spot.', kbd('D') + ' = ' + kbd('d$') + ' (qator oxirigacha o‘chirish), ' + kbd('C') + ' = ' + kbd('c$') + ' (o‘chirib yozish). Joyga ' + kbd('f=') + ' va ' + kbd('f#') + ' bilan boring.'),
      explain: L('<p><kbd>f#</kbd> ставит курсор на решётку, <kbd>h</kbd> — на пробел перед ней, и <kbd>D</kbd> убирает « # temporary…» без лишнего пробела в конце строки. Хвостовые пробелы проверка видит: в YAML и .env они бывают причиной ошибок.</p>', '<p><kbd>f#</kbd> lands on the hash, <kbd>h</kbd> on the space before it, and <kbd>D</kbd> removes “ # temporary…” without leaving a trailing space. The check sees trailing spaces: in YAML and .env they cause bugs.</p>', '<p><kbd>f#</kbd> kursorni panjaraga, <kbd>h</kbd> — undan oldingi bo‘sh joyga qo‘yadi va <kbd>D</kbd> « # temporary…» ni qator oxirida ortiqcha bo‘sh joy qoldirmasdan o‘chiradi. Tekshiruv oxirgi bo‘sh joylarni ko‘radi: YAML va .env’da ular xatoga sabab bo‘ladi.</p>'),
    };
  });
  T('vim/edit', (p) => {
    const keys = p.take(['app_name', 'log_level', 'db_host', 'db_port', 'cache_size', 'region'], 3);
    const vals = ['web', 'info', 'db.local', '5432', '256', 'eu'];
    const rows = keys.map((k, i) => k + '=' + vals[i]);
    const after = keys.map((k, i) => k.toUpperCase() + '=' + vals[i]);
    const file = '/root/settings.env';
    return {
      lvl: 1,
      title: L('Регистр букв: gU и точка', 'Letter case: gU and dot', 'Harf registri: gU va nuqta'),
      story: '<p>' + S.open(file) + L('. Имена переменных должны быть ЗАГЛАВНЫМИ (', '. Variable names must be UPPERCASE (', '. O‘zgaruvchi nomlari KATTA harflarda bo‘lsin (') + code(keys[0].toUpperCase()) + L('), значения — как есть.', '), values stay as they are.', '), qiymatlar — o‘zgarmasin.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['gUiw', L('gU — в верхний регистр, iw — слово под курсором (до «=»)', 'gU uppercases, iw is the word under the cursor (up to “=”)', 'gU — katta harfga, iw — kursor ostidagi so‘z («=» gacha)')], ['j.', L('следующая строка и повтор точкой', 'next line and repeat with dot', 'keyingi qator va nuqta bilan takror')], ['j.', L('ещё раз', 'once more', 'yana bir marta')], [':wq<CR>', S.wq()]],
      hint: L(kbd('gU') + ' — оператор «в ЗАГЛАВНЫЕ», ' + kbd('gu') + ' — в строчные, ' + kbd('~') + ' — сменить регистр символа. ' + kbd('_') + ' входит в слово, ' + kbd('=') + ' — нет.', kbd('gU') + ' is the “UPPERCASE” operator, ' + kbd('gu') + ' lowercases, ' + kbd('~') + ' toggles one character. ' + kbd('_') + ' is part of a word, ' + kbd('=') + ' is not.', kbd('gU') + ' — «KATTA harf» operatori, ' + kbd('gu') + ' — kichik harf, ' + kbd('~') + ' — bitta belgi registrini almashtiradi. ' + kbd('_') + ' so‘zga kiradi, ' + kbd('=') + ' — yo‘q.'),
      explain: L('<p>Точка повторяет последнюю правку целиком — «gU + iw». Это главный способ не набирать одно и то же. Для всего файла сразу: <code>:%s/^\\w\\+/\\U&amp;/</code>.</p>', '<p>Dot repeats the whole last change — “gU + iw”. It is the main way to avoid retyping. For the whole file at once: <code>:%s/^\\w\\+/\\U&amp;/</code>.</p>', '<p>Nuqta oxirgi o‘zgarishni to‘liq takrorlaydi — «gU + iw». Bir xil narsani qayta yozmaslikning asosiy usuli. Butun fayl uchun birdan: <code>:%s/^\\w\\+/\\U&amp;/</code>.</p>'),
    };
  });
  T('vim/edit', (p) => {
    const app = p.app();
    const r0 = p.int(1, 3);
    const d = p.int(2, 5);
    const port = p.pick([8080, 8000, 9000]);
    const file = '/root/' + app + '-scale.yaml';
    const mk = (r, pt, mu) => ['spec:', '  replicas: ' + r, '  strategy:', '    rollingUpdate:', '      maxUnavailable: ' + mu, '  template:', '    spec:', '      containers:', '      - name: ' + app, '        ports:', '        - containerPort: ' + pt];
    return {
      lvl: 1,
      title: L('Числа: Ctrl+A и Ctrl+X', 'Numbers: Ctrl+A and Ctrl+X', 'Sonlar: Ctrl+A va Ctrl+X'),
      story: '<p>' + S.open(file) + L('. Увеличьте ', '. Increase ', '. ') + code('replicas') + L(' на ', ' by ', ' ni ') + d + L(' (до ', ' (to ', ' ga oshiring (') + (r0 + d) + L('), уменьшите ', '), decrease ', ' gacha), ') + code('maxUnavailable') + L(' с 3 до 1, а ', ' from 3 to 1, and set ', ' ni 3 dan 1 ga kamaytiring, ') + code('containerPort') + L(' сделайте ', ' to ', ' esa ') + (port + 1) + L('. Без набора цифр.', '. Without typing digits.', ' bo‘lsin. Raqam yozmasdan.') + '</p>',
      file,
      before: lines(mk(r0, port, 3)),
      after: lines(mk(r0 + d, port + 1, 1)),
      steps: [['/replicas<CR>' + d + '<C-a>', L('Ctrl+A ищет число справа от курсора и прибавляет счёт', 'Ctrl+A finds the number to the right and adds the count', 'Ctrl+A kursordan o‘ngdagi sonni topib, songa qo‘shadi')], ['/maxUnav<CR>2<C-x>', L('Ctrl+X вычитает', 'Ctrl+X subtracts', 'Ctrl+X ayiradi')], ['/containerPort<CR><C-a>', L('плюс один', 'plus one', 'bir qo‘shish')], [':wq<CR>', S.wq()]],
      hint: L(kbd('Ctrl+A') + ' прибавляет 1 к первому числу в строке справа от курсора, ' + kbd('Ctrl+X') + ' вычитает. Счёт перед ними — сколько прибавить: ' + kbd(d + ' Ctrl+A') + '.', kbd('Ctrl+A') + ' adds 1 to the first number on the line at or after the cursor, ' + kbd('Ctrl+X') + ' subtracts. A count says how much: ' + kbd(d + ' Ctrl+A') + '.', kbd('Ctrl+A') + ' kursordan o‘ngdagi birinchi songa 1 qo‘shadi, ' + kbd('Ctrl+X') + ' ayiradi. Oldidagi son — qanchaligi: ' + kbd(d + ' Ctrl+A') + '.'),
      explain: L('<p>Курсору не нужно стоять на числе: <kbd>Ctrl+A</kbd> сам найдёт ближайшее справа. На телефоне Ctrl — кнопка на панели клавиш под экраном vim.</p>', '<p>The cursor does not need to be on the number: <kbd>Ctrl+A</kbd> finds the nearest one to the right. On a phone, Ctrl is a button on the key bar under the vim screen.</p>', '<p>Kursor son ustida turishi shart emas: <kbd>Ctrl+A</kbd> o‘ngdagi eng yaqin sonni o‘zi topadi. Telefonda Ctrl — vim ekrani ostidagi tugmalar panelida.</p>'),
    };
  });
  T('vim/edit', (p) => {
    const flags = p.take(['metrics', 'tracing', 'profiling', 'audit', 'cache', 'debug', 'compression'], 5);
    const rows = ['features:'];
    flags.forEach((f, i) => rows.push('  ' + f + ':', '    enabled: false', '    level: ' + (i + 1)));
    const after = rows.map((l) => l.replace('enabled: false', 'enabled: true'));
    const file = '/root/features.yaml';
    return {
      lvl: 2,
      title: L('Повтор правки точкой: . и n', 'Repeat a change with dot: . and n', 'Nuqta bilan takrorlash: . va n'),
      story: '<p>' + S.open(file) + L(' и включите все ', ' and turn on all ', ' va barcha ') + flags.length + L(' функций: ', ' features: ', ' funksiyani yoqing: ') + code('enabled: false') + ' → ' + code('enabled: true') + L('. Измените первое значение руками, остальные — повтором.', '. Change the first value by hand and the rest with repeats.', '. Birinchisini qo‘lda, qolganini takror bilan o‘zgartiring.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['/false<CR>', L('первое «false»', 'the first “false”', 'birinchi «false»')], ['ciwtrue<Esc>', L('заменить слово', 'change the word', 'so‘zni almashtirish')], ['n.n.n.n.', L('n — к следующему, . — повторить замену', 'n — next match, . — repeat the change', 'n — keyingisiga, . — almashtirishni takrorlash')], [':wq<CR>', S.wq()]],
      hint: L('Сделайте одну правку (' + kbd('ciw') + 'true' + kbd('Esc') + '), затем чередуйте ' + kbd('n') + ' (следующее совпадение поиска) и ' + kbd('.') + ' (повтор правки).', 'Make one change (' + kbd('ciw') + 'true' + kbd('Esc') + '), then alternate ' + kbd('n') + ' (next search match) and ' + kbd('.') + ' (repeat the change).', 'Bitta o‘zgarish qiling (' + kbd('ciw') + 'true' + kbd('Esc') + '), so‘ng ' + kbd('n') + ' (keyingi moslik) va ' + kbd('.') + ' (takror) ni almashtirib bosing.'),
      explain: L('<p>Связка «<kbd>n</kbd> <kbd>.</kbd>» — замена с подтверждением глазами: можно пропустить совпадение, просто нажав <kbd>n</kbd> ещё раз. Без выбора всё делает <code>:%s/false/true/</code>.</p>', '<p>The “<kbd>n</kbd> <kbd>.</kbd>” pair is a replace you confirm with your eyes: skip a match by pressing <kbd>n</kbd> again. Without choosing, <code>:%s/false/true/</code> does it all.</p>', '<p>«<kbd>n</kbd> <kbd>.</kbd>» juftligi — ko‘z bilan tasdiqlanadigan almashtirish: moslikni o‘tkazib yuborish uchun yana <kbd>n</kbd> ni bosing. Tanlovsiz hammasini <code>:%s/false/true/</code> qiladi.</p>'),
    };
  });

  /* ============================ копирование и регистры ============================ */
  T('vim/yank', (p) => {
    const app = p.app();
    const port = p.pick([8080, 3000, 5000]);
    const mport = p.pick([9090, 9100, 9113]);
    const file = '/root/' + app + '-ports.yaml';
    const head = ['      containers:', '      - name: ' + app, '        image: nginx:1.29', '        ports:'];
    const blk = (pt, nm) => ['        - containerPort: ' + pt, '          name: ' + nm];
    return {
      lvl: 1,
      title: L('Скопировать блок строк и вставить: yy, p', 'Yank a block of lines and put it: yy, p', 'Qatorlar blokini nusxalash va qo‘yish: yy, p'),
      story: '<p>' + S.open(file) + L('. Добавьте второй порт по образцу первого: ', '. Add a second port shaped like the first: ', '. Birinchisiga o‘xshash ikkinchi port qo‘shing: ') + code('containerPort: ' + mport) + L(' с именем ', ' named ', ', nomi ') + code('metrics') + L('. Скопируйте две строки порта, вставьте ниже и поправьте значения.', '. Yank the two port lines, put them below and edit the values.', '. Port ikki qatorini nusxalab, pastga qo‘ying va qiymatlarni tuzating.') + '</p>',
      file,
      before: lines(head.concat(blk(port, 'http'))),
      after: lines(head.concat(blk(port, 'http'), blk(mport, 'metrics'))),
      steps: [['/containerPort<CR>', L('к первой строке порта', 'to the first port line', 'port birinchi qatoriga')], ['2yyjp', L('2yy — скопировать две строки, j — ко второй, p — вставить под ней', '2yy yanks two lines, j moves to the second, p puts below it', '2yy — ikki qatorni nusxalash, j — ikkinchisiga, p — ostiga qo‘yish')], ['$ciw' + mport + '<Esc>', L('номер порта', 'the port number', 'port raqami')], ['j$ciwmetrics<Esc>', L('имя порта', 'the port name', 'port nomi')], [':wq<CR>', S.wq()]],
      hint: L(kbd('2yy') + ' копирует две строки. ' + kbd('p') + ' вставляет строки под текущей, ' + kbd('P') + ' — над ней.', kbd('2yy') + ' yanks two lines. ' + kbd('p') + ' puts lines below the current one, ' + kbd('P') + ' above it.', kbd('2yy') + ' ikki qatorni nusxalaydi. ' + kbd('p') + ' qatorlarni joriysi ostiga, ' + kbd('P') + ' — ustiga qo‘yadi.'),
      explain: L('<p>Скопированные строками фрагменты vim вставляет строками — с отступами как были. Поэтому копирование блока по образцу — самый надёжный способ добавить в YAML ещё один элемент списка.</p>', '<p>Text yanked by lines is put back as lines, with the indent it had. That is why copying a block is the safest way to add another list item to YAML.</p>', '<p>Qatorlab nusxalangan matnni vim qatorlab, chekinishi bilan qo‘yadi. Shuning uchun blokni nusxalash YAML ro‘yxatiga yana bir element qo‘shishning eng ishonchli usuli.</p>'),
    };
  });
  T('vim/yank', (p) => {
    const steps = ['kubectl drain node01 --ignore-daemonsets', 'apt-mark unhold kubeadm', 'apt-get install -y kubeadm=1.37.1-1.1', 'kubeadm upgrade node', 'systemctl restart kubelet', 'kubectl uncordon node01'];
    const k = p.int(2, 4);
    const rows = steps.slice();
    [rows[k - 1], rows[k]] = [rows[k], rows[k - 1]];
    rows[rows.length - 1] = rows[rows.length - 1].replace('kubectl', 'kubeclt');
    const file = '/root/upgrade-steps.txt';
    return {
      lvl: 1,
      title: L('Поменять местами: ddp и xp', 'Swap places: ddp and xp', 'O‘rnini almashtirish: ddp va xp'),
      story: '<p>' + S.open(file) + L('. Строки ', '. Lines ', '. ') + k + L(' и ', ' and ', ' va ') + (k + 1) + L(' перепутаны местами, а в последней строке опечатка ', ' are swapped, and the last line has the typo ', '-qatorlar o‘rni almashgan, oxirgi qatorda esa xato bor: ') + code('kubeclt') + L('. Верните порядок и исправьте опечатку.', '. Restore the order and fix the typo.', '. Tartibni tiklang va xatoni tuzating.') + '</p>',
      file,
      before: lines(rows),
      after: lines(steps),
      steps: [[k + 'Gddp', L('dd вырезает строку, p вставляет её под следующей', 'dd cuts the line, p puts it below the next one', 'dd qatorni kesadi, p uni keyingisi ostiga qo‘yadi')], ['G0f' + 'l' + 'xp', L('на «l» в «kubeclt»: x вырезает символ, p вставляет после следующего', 'onto “l” in “kubeclt”: x cuts the character, p puts it after the next', '«kubeclt» dagi «l» ga: x belgini kesadi, p keyingisidan keyin qo‘yadi')], [':wq<CR>', S.wq()]],
      hint: L(kbd('ddp') + ' меняет местами текущую строку и следующую, ' + kbd('xp') + ' — символ под курсором и следующий.', kbd('ddp') + ' swaps the current line with the next one, ' + kbd('xp') + ' swaps the character under the cursor with the next.', kbd('ddp') + ' joriy qatorni keyingisi bilan, ' + kbd('xp') + ' — kursor ostidagi belgini keyingisi bilan almashtiradi.'),
      explain: L('<p>Удалённый текст попадает в регистр, поэтому «удалить и вставить» в vim — это «вырезать и вставить». Порядок обновления узла важен: drain → kubeadm → kubelet → uncordon.</p>', '<p>Deleted text goes into a register, so “delete and put” in vim is “cut and paste”. The node upgrade order matters: drain → kubeadm → kubelet → uncordon.</p>', '<p>O‘chirilgan matn registrga tushadi, shuning uchun vim’da «o‘chirib qo‘yish» — «kesib qo‘yish». Tugunni yangilash tartibi muhim: drain → kubeadm → kubelet → uncordon.</p>'),
    };
  });
  T('vim/yank', (p) => {
    const tok = p.pick(['k8s7f3a9c2e', 'tok9b1d4e7f', 'sa4c2e8a1b0', 'x7f9a3c5d2e']);
    const file = '/root/clients.yaml';
    const rows = ['token: ' + tok, 'clients:', '- name: ' + p.app(), '  auth: TOKEN_HERE', '- name: ' + p.user(), '  auth: TOKEN_HERE', '- name: backup', '  auth: none'];
    const after = rows.map((l) => l.replace('TOKEN_HERE', tok));
    return {
      lvl: 2,
      title: L('Свой регистр: "a', 'Your own register: "a', 'O‘z registringiz: "a'),
      story: '<p>' + S.open(file) + L('. Вставьте значение токена из первой строки вместо обоих ', '. Put the token value from line 1 in place of both ', '. Birinchi qatordagi token qiymatini ikkala ') + code('TOKEN_HERE') + L('. Скопируйте токен в именованный регистр ', '. Yank the token into the named register ', ' o‘rniga qo‘ying. Tokenni nomli ') + code('a') + L(' — так он не потеряется при удалениях.', ' — then deletions cannot overwrite it.', ' registriga nusxalang — shunda o‘chirishlarda yo‘qolmaydi.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['W"ayiw', L('"a — в регистр a, yiw — скопировать слово', '"a — into register a, yiw — yank the word', '"a — a registriga, yiw — so‘zni nusxalash')], ['/TOKEN_HERE<CR>ciw<C-r>a<Esc>', L('во вставке Ctrl+R a вставляет регистр a', 'in Insert mode Ctrl+R a inserts register a', 'kiritishda Ctrl+R a — a registrini qo‘yadi')], ['n.', L('следующий и повтор', 'next and repeat', 'keyingisi va takror')], [':wq<CR>', S.wq()]],
      hint: L(kbd('"ayiw') + ' копирует слово в регистр a. Вставка: ' + kbd('"ap') + ' в обычном режиме или ' + kbd('Ctrl+R a') + ' во вставке.', kbd('"ayiw') + ' yanks the word into register a. To put it: ' + kbd('"ap') + ' in Normal mode or ' + kbd('Ctrl+R a') + ' in Insert mode.', kbd('"ayiw') + ' so‘zni a registriga nusxalaydi. Qo‘yish: oddiy rejimda ' + kbd('"ap') + ' yoki kiritishda ' + kbd('Ctrl+R a') + '.'),
      explain: L('<p><kbd>ciw</kbd> сам кладёт удалённое «TOKEN_HERE» в безымянный регистр — простой <kbd>p</kbd> вставил бы уже его. Именованный регистр <code>a</code> держит токен, пока вы его не перезапишете, а правка с <kbd>Ctrl+R a</kbd> повторяется точкой.</p>', '<p><kbd>ciw</kbd> puts the deleted “TOKEN_HERE” into the unnamed register — a plain <kbd>p</kbd> would paste that instead. Named register <code>a</code> keeps the token until you overwrite it, and a change with <kbd>Ctrl+R a</kbd> repeats with dot.</p>', '<p><kbd>ciw</kbd> o‘chirilgan «TOKEN_HERE» ni nomsiz registrga qo‘yadi — oddiy <kbd>p</kbd> o‘shani qo‘yardi. Nomli <code>a</code> registri tokenni siz ustidan yozmaguningizcha saqlaydi, <kbd>Ctrl+R a</kbd> bilan o‘zgarish esa nuqta bilan takrorlanadi.</p>'),
    };
  });
  T('vim/yank', (p) => {
    const [o, n] = p.pick([['1.27', '1.29'], ['1.28', '1.29'], ['3.18', '3.21'], ['7.2', '7.4']]);
    const file = '/root/versions.txt';
    const rows = ['version: ' + n, '', 'release: ' + o, 'chart: ' + p.app(), 'tag: ' + o];
    const after = rows.map((l) => (l === 'release: ' + o ? 'release: ' + n : l === 'tag: ' + o ? 'tag: ' + n : l));
    return {
      lvl: 2,
      title: L('Регистр 0: последнее скопированное', 'Register 0: the last yank', '0 registri: oxirgi nusxalangan'),
      story: '<p>' + S.open(file) + L('. Замените оба старых значения ', '. Replace both old values ', '. Ikkala eski qiymat ') + code(o) + L(' на версию из первой строки (', ' with the version from line 1 (', ' ni birinchi qatordagi versiyaga (') + code(n) + L('). Скопируйте её один раз и вставляйте после удаления старого — подумайте, откуда вставлять.', '). Yank it once and put it after deleting the old one — think about which register to put from.', ') almashtiring. Uni bir marta nusxalab, eskisini o‘chirgandan keyin qo‘ying — qaysi registrdan qo‘yishni o‘ylang.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['WyiW', L('скопировать СЛОВО-версию', 'yank the version WORD', 'versiya SO‘ZINI nusxalash')], ['/' + o.replace(/\./g, '\\.') + '<CR>ciW<C-r>0<Esc>', L('ciW удалит старое (оно ляжет в безымянный регистр), Ctrl+R 0 вставит скопированное', 'ciW deletes the old one (it goes to the unnamed register), Ctrl+R 0 inserts the yank', 'ciW eskisini o‘chiradi (u nomsiz registrga tushadi), Ctrl+R 0 nusxalanganni qo‘yadi')], ['n.', L('следующее и повтор', 'next and repeat', 'keyingisi va takror')], [':wq<CR>', S.wq()]],
      hint: L('После ' + kbd('ciW') + ' безымянный регистр содержит удалённое «' + o + '». Скопированное остаётся в регистре ' + kbd('"0') + ': во вставке — ' + kbd('Ctrl+R 0') + ', в обычном режиме — ' + kbd('"0p') + '.', 'After ' + kbd('ciW') + ' the unnamed register holds the deleted “' + o + '”. The yank is still in register ' + kbd('"0') + ': in Insert mode ' + kbd('Ctrl+R 0') + ', in Normal mode ' + kbd('"0p') + '.', kbd('ciW') + ' dan keyin nomsiz registrda o‘chirilgan «' + o + '» bor. Nusxalangan esa ' + kbd('"0') + ' registrida: kiritishda ' + kbd('Ctrl+R 0') + ', oddiy rejimda ' + kbd('"0p') + '.'),
      explain: L('<p>Регистр <code>"0</code> меняется только от копирования (<kbd>y</kbd>), а не от удаления. Посмотреть все регистры — <code>:reg</code>. Версии с точкой — СЛОВА: <kbd>yiW</kbd>, <kbd>ciW</kbd>. Правка с <kbd>Ctrl+R 0</kbd> повторяется точкой.</p>', '<p>Register <code>"0</code> changes only on yank (<kbd>y</kbd>), not on delete. See all registers with <code>:reg</code>. Dotted versions are WORDS: <kbd>yiW</kbd>, <kbd>ciW</kbd>. A change with <kbd>Ctrl+R 0</kbd> repeats with dot.</p>', '<p><code>"0</code> registri faqat nusxalashdan (<kbd>y</kbd>) o‘zgaradi, o‘chirishdan emas. Barcha registrlar — <code>:reg</code>. Nuqtali versiyalar — SO‘ZLAR: <kbd>yiW</kbd>, <kbd>ciW</kbd>. <kbd>Ctrl+R 0</kbd> bilan o‘zgarish nuqta bilan takrorlanadi.</p>'),
    };
  });
  T('vim/yank', (p) => {
    const app = p.app();
    const file = '/root/' + app + '-pod.yaml';
    const head = ['apiVersion: v1', 'kind: Pod', 'metadata:', '  name: ' + app];
    const env = ['  env:', '  - name: MODE', '    value: prod'];
    const spec = ['spec:', '  containers:', '  - name: ' + app, '    image: nginx:1.29'];
    const fixed = env.map((l) => '    ' + l.trimStart().replace(/^/, l.startsWith('  - ') ? '' : '')).length ? ['    env:', '    - name: MODE', '      value: prod'] : [];
    return {
      lvl: 2,
      title: L('Перенести блок в другое место: dd и p', 'Move a block elsewhere: dd and p', 'Blokni boshqa joyga ko‘chirish: dd va p'),
      story: '<p>' + S.open(file) + L('. Блок ', '. The ', '. ') + code('env') + L(' по ошибке оказался в ', ' block ended up in ', ' bloki xato bilan ') + code('metadata') + L('. Перенесите три его строки в конец файла (под ', ' by mistake. Move its three lines to the end of the file (under ', ' ichida qolgan. Uning uch qatorini fayl oxiriga (') + code('image') + L(') и сдвиньте их на два пробела вправо, чтобы они стали полем контейнера.', ') and shift them two spaces right so they become a container field.', ' ostiga) ko‘chiring va konteyner maydoni bo‘lishi uchun ikki bo‘sh joy o‘ngga siljiting.') + '</p>',
      file,
      before: lines(head.concat(env, spec)),
      after: lines(head.concat(spec, fixed)),
      steps: [['/env<CR>3dd', L('вырезать три строки', 'cut three lines', 'uch qatorni kesish')], ['Gp', L('в конец файла и вставить ниже', 'to the end of the file and put below', 'fayl oxiriga va pastga qo‘yish')], ['3>>', L('сдвинуть три строки (в YAML shiftwidth=2)', 'shift three lines (YAML sets shiftwidth=2)', 'uch qatorni siljitish (YAML’da shiftwidth=2)')], [':wq<CR>', S.wq()]],
      hint: L(kbd('3dd') + ' вырезает, ' + kbd('G') + ' — в конец, ' + kbd('p') + ' — вставить. Сдвиг вправо — ' + kbd('>>') + ', со счётом ' + kbd('3>>') + '.', kbd('3dd') + ' cuts, ' + kbd('G') + ' goes to the end, ' + kbd('p') + ' puts. Shift right with ' + kbd('>>') + ', with a count ' + kbd('3>>') + '.', kbd('3dd') + ' kesadi, ' + kbd('G') + ' — oxiriga, ' + kbd('p') + ' — qo‘yish. O‘ngga siljitish — ' + kbd('>>') + ', son bilan ' + kbd('3>>') + '.'),
      explain: L('<p>У файлов <code>.yaml</code> vim сам включает <code>expandtab</code> и <code>shiftwidth=2</code> (ftplugin yaml), поэтому <kbd>&gt;&gt;</kbd> сдвигает ровно на один уровень YAML. После <kbd>p</kbd> курсор стоит на первой вставленной строке — счёт <kbd>3&gt;&gt;</kbd> берёт как раз блок.</p>', '<p>For <code>.yaml</code> files vim turns on <code>expandtab</code> and <code>shiftwidth=2</code> itself (the yaml ftplugin), so <kbd>&gt;&gt;</kbd> shifts exactly one YAML level. After <kbd>p</kbd> the cursor is on the first put line, so <kbd>3&gt;&gt;</kbd> takes exactly the block.</p>', '<p><code>.yaml</code> fayllarda vim <code>expandtab</code> va <code>shiftwidth=2</code> ni o‘zi yoqadi (yaml ftplugin), shuning uchun <kbd>&gt;&gt;</kbd> aynan bir YAML darajasiga siljitadi. <kbd>p</kbd> dan keyin kursor birinchi qo‘yilgan qatorda — <kbd>3&gt;&gt;</kbd> aynan blokni oladi.</p>'),
    };
  });

  /* ============================ поиск и замена ============================ */
  T('vim/search', (p) => {
    const [o, n] = p.pick([['1.27', '1.29'], ['1.28', '1.29'], ['1.26', '1.28']]);
    const app = p.app();
    const file = '/root/images.txt';
    const rows = ['frontend: nginx:' + o, app + ': nginx:' + o, 'cache: redis:' + o.replace('1.', '7.'), 'sidecar: nginx:' + o + '-alpine', 'proxy: envoy:' + o];
    const after = rows.map((l) => l.replace('nginx:' + o, 'nginx:' + n));
    return {
      lvl: 1,
      title: L('Заменить во всём файле: :%s', 'Replace in the whole file: :%s', 'Butun faylda almashtirish: :%s'),
      story: '<p>' + S.open(file) + L(' и обновите все образы ', ' and update every ', ' va barcha ') + code('nginx:' + o) + L(' до ', ' image to ', ' obrazlarini ') + code('nginx:' + n) + L(' (вариант ', ' (the ', ' gacha yangilang (') + code('-alpine') + L(' тоже). Остальные образы с тем же номером версии не трогайте.', ' variant too). Leave other images with the same version number alone.', ' varianti ham). Xuddi shu versiyali boshqa obrazlarga tegmang.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[':%s/nginx:' + o + '/nginx:' + n + '/<CR>', L('% — все строки; шаблон с именем образа не заденет envoy и redis', '% means every line; a pattern with the image name leaves envoy and redis alone', '% — barcha qatorlar; obraz nomli namuna envoy va redis ga tegmaydi')], [':wq<CR>', S.wq()]],
      hint: L(kbd(':%s/старое/новое/') + ' — замена в каждой строке. Включите в шаблон имя образа, иначе заменится и ' + code('envoy:' + o) + '.', kbd(':%s/old/new/') + ' replaces on every line. Put the image name in the pattern or ' + code('envoy:' + o) + ' changes too.', kbd(':%s/eski/yangi/') + ' — har bir qatorda almashtirish. Namunaga obraz nomini kiriting, aks holda ' + code('envoy:' + o) + ' ham o‘zgaradi.'),
      explain: L('<p>Флаг <code>g</code> нужен, только если в одной строке несколько совпадений. Точка в шаблоне — «любой символ»; здесь это не мешает, но строже — <code>nginx:1\\.27</code>.</p>', '<p>The <code>g</code> flag matters only with several matches per line. A dot in the pattern means “any character”; harmless here, but stricter is <code>nginx:1\\.27</code>.</p>', '<p><code>g</code> bayrog‘i bir qatorda bir necha moslik bo‘lgandagina kerak. Namunadagi nuqta — «istalgan belgi»; bu yerda xalaqit bermaydi, ammo qat’iyroq — <code>nginx:1\\.27</code>.</p>'),
    };
  });
  T('vim/search', (p) => {
    const host = p.pick(['db.local', 'pg.internal', 'mysql.svc']);
    const nh = p.pick(['db.prod.lab', 'pg.prod.lab']);
    const sec = (name, h) => ['[' + name + ']', 'host=' + h, 'port=5432', 'user=app', 'replica=' + h];
    const rows = sec('staging', host).concat([''], sec('production', host));
    const after = sec('staging', host).concat([''], sec('production', nh));
    const file = '/root/db.ini';
    return {
      lvl: 2,
      title: L('Замена в диапазоне строк: :7,11s', 'Replace in a line range: :7,11s', 'Qatorlar diapazonida almashtirish: :7,11s'),
      story: '<p>' + S.open(file) + L('. Только в секции ', '. Only in the ', '. Faqat ') + code('[production]') + L(' замените ', ' section replace ', ' bo‘limida ') + code(host) + L(' на ', ' with ', ' ni ') + code(nh) + L(' (обе строки). В ', ' (both lines). ', ' ga almashtiring (ikkala qator). ') + code('[staging]') + L(' всё остаётся как было.', ' stays as it is.', ' bo‘limi o‘zgarmasin.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[':7,11s/' + host.replace(/\./g, '\\.') + '/' + nh + '/<CR>', L('диапазон строк 7–11 — секция production (номера покажет :set nu)', 'lines 7–11 are the production section (:set nu shows numbers)', '7–11-qatorlar — production bo‘limi (raqamlarni :set nu ko‘rsatadi)')], [':wq<CR>', S.wq()]],
      hint: L('Перед ' + kbd('s') + ' можно указать строки: ' + kbd(':7,11s/…/…/') + '. Номера покажет ' + kbd(':set nu') + '. Или выделите строки ' + kbd('V') + ' и нажмите ' + kbd(':') + ' — vim подставит ' + code("'<,'>") + '.', 'Put the lines before ' + kbd('s') + ': ' + kbd(':7,11s/…/…/') + '. ' + kbd(':set nu') + ' shows numbers. Or select the lines with ' + kbd('V') + ' and press ' + kbd(':') + ' — vim fills in ' + code("'<,'>") + '.', kbd('s') + ' dan oldin qatorlarni ko‘rsating: ' + kbd(':7,11s/…/…/') + '. Raqamlarni ' + kbd(':set nu') + ' ko‘rsatadi. Yoki qatorlarni ' + kbd('V') + ' bilan belgilab, ' + kbd(':') + ' bosing — vim ' + code("'<,'>") + ' ni qo‘yadi.'),
      explain: L('<p>Диапазон можно задать и поиском: <code>:/production/,$s/…/…/</code> — от строки с «production» до конца файла. Так не нужно считать номера.</p>', '<p>A range can also be a search: <code>:/production/,$s/…/…/</code> — from the line with “production” to the end. No line counting needed.</p>', '<p>Diapazonni qidiruv bilan ham berish mumkin: <code>:/production/,$s/…/…/</code> — «production» qatoridan oxirigacha. Raqam sanash shart emas.</p>'),
    };
  });
  T('vim/search', (p) => {
    const nw = p.pick(['web', 'site', 'portal']);
    const file = '/root/labels.yaml';
    const rows = ['app: frontend', 'labels:', '  app: frontend', '  apps: shared', '  application: catalog', '  app_id: "42"', 'selector: {app: frontend}'];
    const after = rows.map((l) => l.replace(/\bapp(?=:)/g, nw).replace(/{app:/, '{' + nw + ':'));
    return {
      lvl: 2,
      title: L('Только целое слово: \\< и \\>', 'Whole words only: \\< and \\>', 'Faqat butun so‘z: \\< va \\>'),
      story: '<p>' + S.open(file) + L('. Переименуйте ключ ', '. Rename the key ', '. ') + code('app') + L(' в ', ' to ', ' kalitini ') + code(nw) + L(' везде, где он стоит отдельным словом. ', ' wherever it is a whole word. ', ' ga hamma joyda, alohida so‘z bo‘lgan joyda o‘zgartiring. ') + code('apps') + ', ' + code('application') + L(' и ', ' and ', ' va ') + code('app_id') + L(' трогать нельзя.', ' must not change.', ' ga tegmang.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[':%s/\\<app\\>/' + nw + '/g<CR>', L('\\< и \\> — начало и конец слова', '\\< and \\> mark the start and end of a word', '\\< va \\> — so‘z boshi va oxiri')], [':wq<CR>', S.wq()]],
      hint: L('В шаблонах vim ' + code('\\<') + ' — начало слова, ' + code('\\>') + ' — конец. ' + code('_') + ' — часть слова, поэтому ' + code('app_id') + ' не совпадёт.', 'In vim patterns ' + code('\\<') + ' is the start of a word and ' + code('\\>') + ' the end. ' + code('_') + ' is part of a word, so ' + code('app_id') + ' will not match.', 'vim namunalarida ' + code('\\<') + ' — so‘z boshi, ' + code('\\>') + ' — oxiri. ' + code('_') + ' so‘zning bir qismi, shuning uchun ' + code('app_id') + ' mos kelmaydi.'),
      explain: L('<p>Быстрый способ получить такой шаблон: встаньте на слово и нажмите <kbd>*</kbd> — vim ищет <code>\\&lt;app\\&gt;</code>. Затем <code>:%s//' + nw + '/g</code>: пустой шаблон берёт последний поиск.</p>', '<p>A quick way to get this pattern: put the cursor on the word and press <kbd>*</kbd> — vim searches for <code>\\&lt;app\\&gt;</code>. Then <code>:%s//' + nw + '/g</code>: an empty pattern reuses the last search.</p>', '<p>Bunday namunani tez olish: so‘z ustida <kbd>*</kbd> ni bosing — vim <code>\\&lt;app\\&gt;</code> ni qidiradi. So‘ng <code>:%s//' + nw + '/g</code>: bo‘sh namuna oxirgi qidiruvni oladi.</p>'),
    };
  });
  T('vim/search', (p) => {
    const ip = '10.0.0.' + p.int(2, 9);
    const nip = '10.0.0.' + p.int(20, 29);
    const file = '/root/peers.conf';
    const rows = ['peer ' + ip + ' weight 1', 'backup ' + ip, 'peer 10.0.0.1 weight 2', 'monitor ' + ip + ' interval 5', 'peer ' + ip + ' weight 3'];
    // заменить 1-е и 3-е вхождения (строки 1 и 4), а в 2-м и 4-м оставить
    const after = rows.slice();
    after[0] = after[0].replace(ip, nip);
    after[3] = after[3].replace(ip, nip);
    return {
      lvl: 2,
      title: L('Замена с подтверждением: флаг c', 'Replace with confirmation: the c flag', 'Tasdiqlash bilan almashtirish: c bayrog‘i'),
      story: '<p>' + S.open(file) + L('. Адрес ', '. Address ', '. ') + code(ip) + L(' встречается 4 раза. Замените на ', ' appears 4 times. Replace it with ', ' manzili 4 marta uchraydi. Uni ') + code(nip) + L(' только в строках ', ' only on the ', ' ga faqat ') + code('peer … weight 1') + L(' и ', ' and ', ' va ') + code('monitor') + L(': одной командой ', ' lines: with one ', ' qatorlarida almashtiring: bitta ') + code(':s') + L(', решая по каждому совпадению.', ' command, deciding on each match.', ' buyrug‘i bilan, har bir moslik bo‘yicha qaror qilib.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[':%s/' + ip.replace(/\./g, '\\.') + '\\>/' + nip + '/gc<CR>', L('c — спрашивать по каждому совпадению', 'c asks about every match', 'c — har bir moslik haqida so‘raydi')], ['ynyn', L('y — заменить, n — пропустить', 'y — replace, n — skip', 'y — almashtirish, n — o‘tkazib yuborish')], [':wq<CR>', S.wq()]],
      hint: L('С флагом ' + code('c') + ' vim спрашивает ' + code('replace with … (y/n/a/q/l/^E/^Y)?') + ': ' + kbd('y') + ' — да, ' + kbd('n') + ' — нет, ' + kbd('a') + ' — все оставшиеся, ' + kbd('q') + ' — хватит.', 'With the ' + code('c') + ' flag vim asks ' + code('replace with … (y/n/a/q/l/^E/^Y)?') + ': ' + kbd('y') + ' yes, ' + kbd('n') + ' no, ' + kbd('a') + ' all the rest, ' + kbd('q') + ' stop.', code('c') + ' bayrog‘i bilan vim ' + code('replace with … (y/n/a/q/l/^E/^Y)?') + ' deb so‘raydi: ' + kbd('y') + ' — ha, ' + kbd('n') + ' — yo‘q, ' + kbd('a') + ' — qolganlarning hammasi, ' + kbd('q') + ' — yetarli.'),
      explain: L('<p><code>\\.</code> — буквальная точка, <code>\\&gt;</code> — конец слова: без них шаблон <code>10.0.0.1</code> зацепил бы и <code>10.0.0.15</code>. Подтверждение — страховка, когда правило замены не сформулировать шаблоном.</p>', '<p><code>\\.</code> is a literal dot and <code>\\&gt;</code> the end of a word: without them <code>10.0.0.1</code> would also hit <code>10.0.0.15</code>. Confirmation is a safety net when a pattern cannot express the rule.</p>', '<p><code>\\.</code> — oddiy nuqta, <code>\\&gt;</code> — so‘z oxiri: ularsiz <code>10.0.0.1</code> namunasi <code>10.0.0.15</code> ni ham ilib olardi. Tasdiqlash — qoidani namuna bilan ifodalab bo‘lmaganda sug‘urta.</p>'),
    };
  });
  T('vim/search', (p) => {
    const k = p.int(2, 4);
    const rows = ['# service log, ' + p.app()];
    const mods = ['auth', 'db', 'cache', 'queue', 'http'];
    for (let i = 0; i < 5; i++) rows.push('12:0' + i + ' ERROR ' + mods[i] + ': ' + p.pick(['timeout', 'refused', 'reset', 'denied']), '12:0' + i + ' INFO ' + mods[i] + ': retry');
    const after = rows.slice();
    const idx = 1 + (k - 1) * 2;
    after[idx] = after[idx].replace('ERROR', 'WARN');
    const file = '/root/service.log';
    return {
      lvl: 1,
      title: L('Поиск и переход: /, n, N', 'Search and jump: /, n, N', 'Qidirish va o‘tish: /, n, N'),
      story: '<p>' + S.open(file) + L('. Запись с ', '. The entry for ', '. ') + code(mods[k - 1]) + L(' (', ' (', ' yozuvi (') + k + L('-я по счёту строка с ', ', the ' + ['', '', 'second', 'third', 'fourth'][k] + ' line with ', '-') + code('ERROR') + L(') — на самом деле предупреждение. Замените в ней ', ') is really a warning. Change its ', ' qatori) aslida ogohlantirish. Undagi ') + code('ERROR') + L(' на ', ' to ', ' ni ') + code('WARN') + L('.', '.', ' ga almashtiring.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['/ERROR<CR>', L('первое совпадение', 'the first match', 'birinchi moslik')], ['n'.repeat(k - 1), L('n — к следующему', 'n — to the next one', 'n — keyingisiga')], ['ciwWARN<Esc>', L('заменить слово', 'change the word', 'so‘zni almashtirish')], [':wq<CR>', S.wq()]],
      hint: L(kbd('/ERROR') + ' и ' + kbd('Enter') + ' — первое совпадение, ' + kbd('n') + ' — следующее, ' + kbd('N') + ' — предыдущее. Счёт тоже работает: ' + kbd((k - 1) + 'n') + '.', kbd('/ERROR') + ' and ' + kbd('Enter') + ' find the first match, ' + kbd('n') + ' the next, ' + kbd('N') + ' the previous. Counts work too: ' + kbd((k - 1) + 'n') + '.', kbd('/ERROR') + ' va ' + kbd('Enter') + ' — birinchi moslik, ' + kbd('n') + ' — keyingi, ' + kbd('N') + ' — oldingi. Son ham ishlaydi: ' + kbd((k - 1) + 'n') + '.'),
      explain: L('<p><kbd>?</kbd> ищет назад, и тогда <kbd>n</kbd> идёт вверх. Поиск без учёта регистра — <code>/error\\c</code> или <code>:set ic</code>.</p>', '<p><kbd>?</kbd> searches backward, and then <kbd>n</kbd> goes up. Case-insensitive search: <code>/error\\c</code> or <code>:set ic</code>.</p>', '<p><kbd>?</kbd> orqaga qidiradi, shunda <kbd>n</kbd> yuqoriga yuradi. Registrsiz qidiruv — <code>/error\\c</code> yoki <code>:set ic</code>.</p>'),
    };
  });
  T('vim/search', (p) => {
    const vars = p.take([['APP_MODE', 'production'], ['DB_HOST', 'db.lab.local'], ['WORKERS', '4'], ['LOG_LEVEL', 'info'], ['FEATURE_X', 'on'], ['REGION', 'eu-west']], 4);
    const rows = vars.map(([k, v]) => 'export ' + k + '=' + v);
    const after = vars.map(([k, v]) => k + ': "' + v + '"');
    const file = '/root/env-to-yaml.txt';
    return {
      lvl: 3,
      title: L('Группы в замене: \\( \\) и \\1', 'Groups in a substitution: \\( \\) and \\1', 'Almashtirishda guruhlar: \\( \\) va \\1'),
      story: '<p>' + S.open(file) + L('. Превратите строки вида ', '. Turn lines like ', '. ') + code('export KEY=value') + L(' в YAML ', ' into YAML ', ' ko‘rinishidagi qatorlarni YAML ') + code('KEY: "value"') + L(' для ConfigMap — одной командой замены для всех строк.', ' for a ConfigMap — with one substitution for all lines.', ' ga aylantiring (ConfigMap uchun) — barcha qatorlar uchun bitta almashtirish buyrug‘i bilan.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[':%s/^export \\(\\w\\+\\)=\\(.*\\)$/\\1: "\\2"/<CR>', L('\\(…\\) запоминает часть совпадения, \\1 и \\2 вставляют её', '\\(…\\) captures part of the match, \\1 and \\2 insert it', '\\(…\\) moslik qismini eslab qoladi, \\1 va \\2 uni qo‘yadi')], [':wq<CR>', S.wq()]],
      hint: L('Группа в шаблоне vim — ' + code('\\(…\\)') + ', в замене — ' + code('\\1') + ', ' + code('\\2') + '. ' + code('\\w\\+') + ' — одна или больше букв-цифр-подчёркиваний, ' + code('.*') + ' — остаток строки.', 'A group in a vim pattern is ' + code('\\(…\\)') + ', in the replacement ' + code('\\1') + ', ' + code('\\2') + '. ' + code('\\w\\+') + ' is one or more word characters, ' + code('.*') + ' the rest of the line.', 'vim namunasida guruh — ' + code('\\(…\\)') + ', almashtirishda — ' + code('\\1') + ', ' + code('\\2') + '. ' + code('\\w\\+') + ' — bir yoki undan ko‘p harf-raqam-pastki chiziq, ' + code('.*') + ' — qatorning qolgani.'),
      explain: L('<p>С «очень магическим» режимом <code>\\v</code> скобки и плюс пишутся без обратных слэшей: <code>:%s/\\v^export (\\w+)=(.*)$/\\1: "\\2"/</code>.</p>', '<p>With “very magic” <code>\\v</code>, parentheses and plus need no backslashes: <code>:%s/\\v^export (\\w+)=(.*)$/\\1: "\\2"/</code>.</p>', '<p>«Juda sehrli» <code>\\v</code> rejimida qavslar va plyus teskari chiziqsiz yoziladi: <code>:%s/\\v^export (\\w+)=(.*)$/\\1: "\\2"/</code>.</p>'),
    };
  });

  /* ============================ текстовые объекты ============================ */
  T('vim/textobj', (p) => {
    const app = p.app();
    const msg = p.pick(['Maintenance tonight at 23:00', 'Service is back to normal', 'New release 2.5 is live']);
    const file = '/root/' + app + '-banner.yaml';
    const rows = ['apiVersion: v1', 'kind: ConfigMap', 'metadata:', '  name: banner', 'data:', '  title: "' + app + '"', '  message: "Old text: please ignore"', '  color: "red"'];
    const after = rows.map((l) => (l.startsWith('  message:') ? '  message: "' + msg + '"' : l));
    return {
      lvl: 1,
      title: L('Внутри кавычек: ci"', 'Inside quotes: ci"', 'Qo‘shtirnoq ichida: ci"'),
      story: '<p>' + S.open(file) + L(' и замените текст ', ' and replace the ', ' va ') + code('message') + L(' внутри кавычек на ', ' text inside the quotes with ', ' qo‘shtirnoq ichidagi matnini ') + code(msg) + L('. Кавычки оставьте.', '. Keep the quotes.', ' ga almashtiring. Qo‘shtirnoqlar qolsin.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['/message<CR>', L('к строке', 'to the line', 'qatorga')], ['ci"' + msg + '<Esc>', L('ci" — изменить внутри кавычек; курсору не нужно стоять в них', 'ci" changes inside the quotes; the cursor need not be inside them', 'ci" — qo‘shtirnoq ichini o‘zgartirish; kursor ular ichida turishi shart emas')], [':wq<CR>', S.wq()]],
      hint: L(kbd('ci"') + ' стирает всё между кавычками и включает вставку. Если курсор левее кавычек, vim сам найдёт их в строке.', kbd('ci"') + ' clears everything between the quotes and enters Insert mode. If the cursor is left of the quotes, vim finds them on the line.', kbd('ci"') + ' qo‘shtirnoqlar orasini tozalab, kiritishni yoqadi. Kursor qo‘shtirnoqdan chapda bo‘lsa, vim ularni qatordan o‘zi topadi.'),
      explain: L('<p><code>i</code> — «внутри», <code>a</code> — «вместе с рамкой»: <kbd>da"</kbd> удалит и кавычки. Текст содержит двоеточие и пробелы — <kbd>cw</kbd> тут пришлось бы повторять, а <kbd>ci"</kbd> берёт всё сразу.</p>', '<p><code>i</code> is “inner”, <code>a</code> “with the delimiters”: <kbd>da"</kbd> deletes the quotes too. The text has a colon and spaces — <kbd>cw</kbd> would need repeating, while <kbd>ci"</kbd> takes it all.</p>', '<p><code>i</code> — «ichida», <code>a</code> — «chegarasi bilan»: <kbd>da"</kbd> qo‘shtirnoqlarni ham o‘chiradi. Matnda ikki nuqta va bo‘sh joylar bor — <kbd>cw</kbd> ni takrorlash kerak bo‘lardi, <kbd>ci"</kbd> esa hammasini birdan oladi.</p>'),
    };
  });
  T('vim/textobj', (p) => {
    const port = p.pick([9090, 8443, 7000]);
    const file = '/root/args.yaml';
    const rows = ['containers:', '- name: app', '  image: nginx:1.29', '  args: ["--port=8080", "--debug", "--log-level=trace"]', '  ports: [8080]'];
    const after = rows.slice();
    after[3] = '  args: ["--port=' + port + '"]';
    after[4] = '  ports: [' + port + ']';
    return {
      lvl: 2,
      title: L('Внутри скобок: ci[', 'Inside brackets: ci[', 'Qavslar ichida: ci['),
      story: '<p>' + S.open(file) + L('. Список ', '. Replace the whole ', '. ') + code('args') + L(' замените целиком на ', ' list with ', ' ro‘yxatini to‘liq ') + code('["--port=' + port + '"]') + L(', а в ', ', and in ', ' ga almashtiring, ') + code('ports') + L(' поставьте ', ' put ', ' da esa ') + code(String(port)) + L('.', '.', ' bo‘lsin.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['/args<CR>f[', L('к строке args и на скобку', 'to the args line and onto the bracket', 'args qatoriga va qavsga')], ['ci["--port=' + port + '"<Esc>', L('ci[ — изменить внутри квадратных скобок', 'ci[ changes inside square brackets', 'ci[ — kvadrat qavslar ichini o‘zgartirish')], ['+f[ci[' + port + '<Esc>', L('то же в следующей строке', 'the same on the next line', 'keyingi qatorda ham shunday')], [':wq<CR>', S.wq()]],
      hint: L('Текстовые объекты скобок: ' + kbd('ci[') + ' (или ' + kbd('ci]') + '), ' + kbd('ci(') + ', ' + kbd('ci{') + '. Курсор должен стоять внутри скобок или на скобке — туда ведёт ' + kbd('f[') + '.', 'Bracket text objects: ' + kbd('ci[') + ' (or ' + kbd('ci]') + '), ' + kbd('ci(') + ', ' + kbd('ci{') + '. The cursor must be inside the brackets or on one — ' + kbd('f[') + ' gets you there.', 'Qavs matn obyektlari: ' + kbd('ci[') + ' (yoki ' + kbd('ci]') + '), ' + kbd('ci(') + ', ' + kbd('ci{') + '. Kursor qavs ichida yoki qavs ustida turishi kerak — ' + kbd('f[') + ' olib boradi.'),
      explain: L('<p>Внутри скобок — кавычки и запятые, которые разрезали бы слово. Текстовый объект не зависит от содержимого: всё от <code>[</code> до <code>]</code>.</p>', '<p>Inside the brackets there are quotes and commas that would split words. A text object ignores the contents: everything from <code>[</code> to <code>]</code>.</p>', '<p>Qavslar ichida so‘zni bo‘ladigan qo‘shtirnoq va vergullar bor. Matn obyekti tarkibga qaramaydi: <code>[</code> dan <code>]</code> gacha hammasi.</p>'),
    };
  });
  T('vim/textobj', (p) => {
    const names = p.take(['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'], 4);
    const k = p.int(1, 2);
    const para = (nm, i) => ['[' + nm + ']', 'host = ' + nm + '.lab.local', 'port = ' + (6379 + i)];
    const rows = [];
    names.forEach((nm, i) => rows.push(...(i ? [''] : []), ...para(nm, i)));
    const after = [];
    names.forEach((nm, i) => {
      if (i !== k) after.push(...(after.length ? [''] : []), ...para(nm, i));
    });
    const file = '/root/redis.ini';
    return {
      lvl: 1,
      title: L('Абзац целиком: dap', 'A whole paragraph: dap', 'Xatboshi to‘liq: dap'),
      story: '<p>' + S.open(file) + L('. Удалите секцию ', '. Delete the section ', '. ') + code('[' + names[k] + ']') + L(' вместе с одной пустой строкой — чтобы между оставшимися секциями было по одной пустой строке.', ' with one blank line — so the remaining sections are separated by single blank lines.', ' bo‘limini bitta bo‘sh qator bilan birga o‘chiring — qolgan bo‘limlar orasida bittadan bo‘sh qator qolsin.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['/' + names[k] + '<CR>', L('встать в секцию', 'move into the section', 'bo‘limga kirish')], ['dap', L('dap — абзац и пустая строка после него', 'dap — the paragraph and the blank line after it', 'dap — xatboshi va undan keyingi bo‘sh qator')], [':wq<CR>', S.wq()]],
      hint: L(kbd('ap') + ' — «абзац с пустой строкой», ' + kbd('ip') + ' — «только абзац». С оператором: ' + kbd('dap') + ', ' + kbd('yap') + ', ' + kbd('>ip') + '.', kbd('ap') + ' is “a paragraph with its blank line”, ' + kbd('ip') + ' is “the paragraph only”. With operators: ' + kbd('dap') + ', ' + kbd('yap') + ', ' + kbd('>ip') + '.', kbd('ap') + ' — «bo‘sh qatorli xatboshi», ' + kbd('ip') + ' — «faqat xatboshi». Operator bilan: ' + kbd('dap') + ', ' + kbd('yap') + ', ' + kbd('>ip') + '.'),
      explain: L('<p>Текстовому объекту всё равно, где в абзаце курсор, — в отличие от движения <kbd>d}</kbd>, которое считает от курсора.</p>', '<p>A text object does not care where in the paragraph the cursor is — unlike the <kbd>d}</kbd> motion, which counts from the cursor.</p>', '<p>Matn obyekti uchun kursor xatboshining qayerida ekani farqsiz — kursordan sanaydigan <kbd>d}</kbd> harakatidan farqli.</p>'),
    };
  });
  T('vim/textobj', (p) => {
    const v = p.pick(['2.0.0', '3.1.4', '1.5.2']);
    const g = p.pick(['uz.javharbek', 'local.lab', 'org.example']);
    const file = '/root/pom.xml';
    const rows = ['<project>', '  <groupId>com.example</groupId>', '  <artifactId>' + p.app() + '</artifactId>', '  <version>1.0-SNAPSHOT</version>', '</project>'];
    const after = rows.map((l) => l.replace('<groupId>com.example<', '<groupId>' + g + '<').replace('<version>1.0-SNAPSHOT<', '<version>' + v + '<'));
    return {
      lvl: 2,
      title: L('Содержимое тега: cit', 'Tag contents: cit', 'Teg ichi: cit'),
      story: '<p>' + S.open(file) + L('. Поставьте ', '. Set ', '. ') + code('groupId') + ' = ' + code(g) + L(' и ', ' and ', ' va ') + code('version') + ' = ' + code(v) + L(', не трогая сами теги.', ' without touching the tags themselves.', ' qiling, teglarning o‘ziga tegmang.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['/groupId<CR>cit' + g + '<Esc>', L('cit — изменить содержимое XML-тега', 'cit changes the contents of an XML tag', 'cit — XML teg ichini o‘zgartirish')], ['/<version<CR>cit' + v + '<Esc>', L('то же для version', 'the same for version', 'version uchun ham shunday')], [':wq<CR>', S.wq()]],
      hint: L(kbd('it') + ' — «внутри тега», ' + kbd('at') + ' — «тег целиком». В ' + code('1.0-SNAPSHOT') + ' есть точка и дефис — ' + kbd('cw') + ' их не возьмёт, ' + kbd('cit') + ' возьмёт.', kbd('it') + ' is “inner tag”, ' + kbd('at') + ' “a whole tag”. ' + code('1.0-SNAPSHOT') + ' has a dot and a dash — ' + kbd('cw') + ' will not take them, ' + kbd('cit') + ' will.', kbd('it') + ' — «teg ichi», ' + kbd('at') + ' — «teg to‘liq». ' + code('1.0-SNAPSHOT') + ' da nuqta va chiziqcha bor — ' + kbd('cw') + ' ularni olmaydi, ' + kbd('cit') + ' oladi.'),
      explain: L('<p>Объекты тегов работают в XML, HTML и шаблонах Helm с тегами. Курсор достаточно поставить в строку с тегом — внутрь или на сам тег.</p>', '<p>Tag objects work in XML, HTML and templates with tags. Putting the cursor on the tag line is enough — inside or on the tag itself.</p>', '<p>Teg obyektlari XML, HTML va tegli shablonlarda ishlaydi. Kursorni teg qatoriga qo‘yish kifoya — ichiga yoki tegning o‘ziga.</p>'),
    };
  });

  /* ============================ визуальный режим ============================ */
  T('vim/visual', (p) => {
    const rows = ['listen: 0.0.0.0:8080', 'debug_port: 6060', 'pprof: true', 'trace: all', 'workers: 8', 'timeout: 30s'];
    const s = p.int(2, 3);
    const k = 3;
    const after = rows.map((l, i) => (i >= s - 1 && i < s - 1 + k ? '# ' + l : l));
    const file = '/root/server.yaml';
    return {
      lvl: 2,
      title: L('Закомментировать блок: Ctrl+V и I', 'Comment out a block: Ctrl+V and I', 'Blokni izohga aylantirish: Ctrl+V va I'),
      story: '<p>' + S.open(file) + L(' и закомментируйте строки ', ' and comment out lines ', ' va ') + s + '–' + (s + k - 1) + L(' (в начало каждой — ', ' (prefix each with ', '-qatorlarni izohga aylantiring (har biri boshiga ') + code('# ') + L(') одной вставкой в прямоугольный блок.', ') with a single insert into a rectangular block.', ' qo‘shing) — to‘rtburchak blokka bitta kiritish bilan.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[s + 'G', L('к первой строке', 'to the first line', 'birinchi qatorga')], ['<C-v>' + (k - 1) + 'j', L('Ctrl+V — блок, ' + (k - 1) + 'j — ещё ' + (k - 1) + ' строки вниз', 'Ctrl+V starts a block, ' + (k - 1) + 'j adds ' + (k - 1) + ' lines', 'Ctrl+V — blok, ' + (k - 1) + 'j — yana ' + (k - 1) + ' qator pastga')], ['I# <Esc>', L('I — вставка слева от блока; после Esc текст появится во всех строках', 'I inserts left of the block; after Esc the text appears on every line', 'I — blokdan chapga kiritish; Esc dan keyin matn barcha qatorlarda paydo bo‘ladi')], [':wq<CR>', S.wq()]],
      hint: L(kbd('Ctrl+V') + ', выделите строки вниз (' + kbd('j') + '), ' + kbd('I') + ', текст, ' + kbd('Esc') + '. Пока вы печатаете, текст виден в одной строке — остальные получат его после ' + kbd('Esc') + '.', kbd('Ctrl+V') + ', extend down (' + kbd('j') + '), ' + kbd('I') + ', the text, ' + kbd('Esc') + '. While you type, the text shows on one line — the others get it after ' + kbd('Esc') + '.', kbd('Ctrl+V') + ', pastga belgilang (' + kbd('j') + '), ' + kbd('I') + ', matn, ' + kbd('Esc') + '. Yozayotganda matn bitta qatorda ko‘rinadi — qolganlari ' + kbd('Esc') + ' dan keyin oladi.'),
      explain: L('<p>Без блоков то же делает <code>:' + s + ',' + (s + k - 1) + 's/^/# /</code> или <code>:' + s + ',' + (s + k - 1) + 'norm I# </code>.</p>', '<p>Without blocks the same is <code>:' + s + ',' + (s + k - 1) + 's/^/# /</code> or <code>:' + s + ',' + (s + k - 1) + 'norm I# </code>.</p>', '<p>Bloksiz xuddi shuni <code>:' + s + ',' + (s + k - 1) + 's/^/# /</code> yoki <code>:' + s + ',' + (s + k - 1) + 'norm I# </code> qiladi.</p>'),
    };
  });
  T('vim/visual', (p) => {
    const rows = ['port: 8080', '# tls: true', '# cert: /etc/tls/tls.crt', '# key: /etc/tls/tls.key', '# minVersion: "1.3"', 'workers: 4'];
    const k = p.int(3, 4);
    const after = rows.map((l, i) => (i >= 1 && i <= k ? l.slice(2) : l));
    const file = '/root/tls.yaml';
    return {
      lvl: 2,
      title: L('Раскомментировать: Ctrl+V и d', 'Uncomment: Ctrl+V and d', 'Izohdan chiqarish: Ctrl+V va d'),
      story: '<p>' + S.open(file) + L(' и раскомментируйте строки 2–', ' and uncomment lines 2–', ' va 2–') + (k + 1) + L(' — уберите в их начале ', ' — remove the leading ', '-qatorlarni izohdan chiqaring — boshidagi ') + code('# ') + L(' (два символа) одним удалением блока.', ' (two characters) with a single block delete.', ' (ikki belgi) ni bitta blok o‘chirish bilan olib tashlang.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['j<C-v>' + (k - 1) + 'jl', L('блок 2 столбца × ' + k + ' строки', 'a block 2 columns × ' + k + ' lines', '2 ustun × ' + k + ' qator blok')], ['d', L('удалить блок', 'delete the block', 'blokni o‘chirish')], [':wq<CR>', S.wq()]],
      hint: L('В блоке ' + kbd('Ctrl+V') + ' выделяется прямоугольник: ' + kbd('j') + ' добавляет строки, ' + kbd('l') + ' — столбцы. ' + kbd('d') + ' удаляет его.', 'In a ' + kbd('Ctrl+V') + ' block you select a rectangle: ' + kbd('j') + ' adds lines, ' + kbd('l') + ' columns. ' + kbd('d') + ' deletes it.', kbd('Ctrl+V') + ' blokida to‘rtburchak belgilanadi: ' + kbd('j') + ' qator, ' + kbd('l') + ' ustun qo‘shadi. ' + kbd('d') + ' uni o‘chiradi.'),
      explain: L('<p>Если ширина комментария разная (<code>#</code> и <code>## </code>), надёжнее замена: <code>:2,' + (k + 1) + 's/^# //</code>.</p>', '<p>If the comment width varies (<code>#</code> vs <code>## </code>), a substitution is safer: <code>:2,' + (k + 1) + 's/^# //</code>.</p>', '<p>Agar izoh kengligi har xil bo‘lsa (<code>#</code> va <code>## </code>), almashtirish ishonchliroq: <code>:2,' + (k + 1) + 's/^# //</code>.</p>'),
    };
  });
  T('vim/visual', (p) => {
    const items = p.take(['"get"', '"list"', '"watch"', '"create"', '"update"', '"patch"', '"delete"'], 4);
    const rows = ['verbs = [', ...items.map((x) => '  ' + x), ']'];
    const after = ['verbs = [', ...items.map((x) => '  ' + x + ','), ']'];
    const file = '/root/verbs.hcl';
    return {
      lvl: 2,
      title: L('В конец строк разной длины: Ctrl+V $ A', 'At the end of lines of different length: Ctrl+V $ A', 'Har xil uzunlikdagi qatorlar oxiriga: Ctrl+V $ A'),
      story: '<p>' + S.open(file) + L(' и поставьте запятую в конце каждого элемента списка (строки 2–', ' and put a comma at the end of every list item (lines 2–', ' va ro‘yxatning har bir elementi oxiriga vergul qo‘ying (2–') + (items.length + 1) + L('). Строки разной длины — блок должен «доставать» до конца каждой.', '). The lines differ in length — the block must reach the end of each one.', '-qatorlar). Qatorlar uzunligi har xil — blok har birining oxiriga yetishi kerak.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['j<C-v>' + (items.length - 1) + 'j', L('блок по строкам списка', 'a block over the list lines', 'ro‘yxat qatorlari bo‘yicha blok')], ['$A,<Esc>', L('$ — блок до конца каждой строки, A — дописать справа', '$ stretches the block to each line end, A appends on the right', '$ — blokni har bir qator oxirigacha cho‘zadi, A — o‘ngga qo‘shadi')], [':wq<CR>', S.wq()]],
      hint: L('В блоке ' + kbd('$') + ' растягивает выделение до конца каждой строки, даже если они разной длины. Затем ' + kbd('A') + ' дописывает текст после блока.', 'In a block, ' + kbd('$') + ' stretches the selection to the end of every line, even of different lengths. Then ' + kbd('A') + ' appends after the block.', 'Blokda ' + kbd('$') + ' belgilashni har bir qator oxirigacha cho‘zadi, uzunligi har xil bo‘lsa ham. So‘ng ' + kbd('A') + ' blokdan keyin yozadi.'),
      explain: L('<p>Тот же результат даёт <code>:2,' + (items.length + 1) + 'norm A,</code> или замена <code>:2,' + (items.length + 1) + 's/$/,/</code>.</p>', '<p>The same comes from <code>:2,' + (items.length + 1) + 'norm A,</code> or the substitution <code>:2,' + (items.length + 1) + 's/$/,/</code>.</p>', '<p>Xuddi shu natijani <code>:2,' + (items.length + 1) + 'norm A,</code> yoki <code>:2,' + (items.length + 1) + 's/$/,/</code> almashtirishi beradi.</p>'),
    };
  });
  T('vim/visual', (p) => {
    const app = p.app();
    const rows = ['spec:', '  containers:', '  - name: ' + app, '    image: nginx:1.29', '  resources:', '    limits:', '      memory: 128Mi'];
    const after = ['spec:', '  containers:', '  - name: ' + app, '    image: nginx:1.29', '    resources:', '      limits:', '        memory: 128Mi'];
    const file = '/root/' + app + '-res.yaml';
    return {
      lvl: 1,
      title: L('Сдвиг выделенных строк: V и >', 'Shift selected lines: V and >', 'Belgilangan qatorlarni siljitish: V va >'),
      story: '<p>' + S.open(file) + L('. Блок ', '. The ', '. ') + code('resources') + L(' (три последние строки) должен принадлежать контейнеру — сдвиньте его на один уровень YAML вправо.', ' block (the last three lines) must belong to the container — shift it one YAML level to the right.', ' bloki (oxirgi uch qator) konteynerga tegishli bo‘lishi kerak — uni bir YAML darajasi o‘ngga siljiting.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['/resources<CR>', L('к первой строке блока', 'to the first line of the block', 'blokning birinchi qatoriga')], ['Vjj>', L('V — выделить строки, > — сдвинуть на shiftwidth (в YAML 2)', 'V selects lines, > shifts by shiftwidth (2 in YAML)', 'V — qatorlarni belgilash, > — shiftwidth ga siljitish (YAML’da 2)')], [':wq<CR>', S.wq()]],
      hint: L(kbd('V') + ' выделяет строки целиком, ' + kbd('>') + ' сдвигает выделенное вправо, ' + kbd('<') + ' — влево. ' + kbd('.') + ' повторит сдвиг.', kbd('V') + ' selects whole lines, ' + kbd('>') + ' shifts the selection right, ' + kbd('<') + ' left. ' + kbd('.') + ' repeats the shift.', kbd('V') + ' qatorlarni to‘liq belgilaydi, ' + kbd('>') + ' o‘ngga, ' + kbd('<') + ' chapga siljitadi. ' + kbd('.') + ' siljitishni takrorlaydi.'),
      explain: L('<p>Если файл не <code>.yaml</code>, по умолчанию <code>shiftwidth=8</code> и табы — тогда сначала <code>:set et sw=2</code>. Проверить: <code>:set sw? et?</code>.</p>', '<p>If the file is not <code>.yaml</code>, the default is <code>shiftwidth=8</code> with tabs — then run <code>:set et sw=2</code> first. Check with <code>:set sw? et?</code>.</p>', '<p>Agar fayl <code>.yaml</code> bo‘lmasa, odatiy <code>shiftwidth=8</code> va tablar — u holda avval <code>:set et sw=2</code>. Tekshirish: <code>:set sw? et?</code>.</p>'),
    };
  });
  T('vim/visual', (p) => {
    const rows = ['[upstream]', 'server http://10.0.0.11:8080', 'server http://10.0.0.12:8080', 'server http://10.0.0.13:8080', '', '[health]', 'check http://10.0.0.11:8080/healthz'];
    const after = rows.map((l, i) => (i >= 1 && i <= 3 ? l.replace('http://', 'https://').replace(':8080', ':8443') : l));
    const file = '/root/upstream.ini';
    return {
      lvl: 2,
      title: L('Замена только в выделенном', 'Substitute only in the selection', 'Faqat belgilanganda almashtirish'),
      story: '<p>' + S.open(file) + L('. В трёх строках ', '. On the three ', '. Uchta ') + code('server') + L(' переведите адреса на ', ' lines switch the addresses to ', ' qatorida manzillarni ') + code('https') + L(' и порт ', ' and port ', ' va ') + code('8443') + L('. Строку ', '. The ', ' portiga o‘tkazing. ') + code('check') + L(' в секции [health] не меняйте.', ' line in [health] stays.', ' qatori ([health] bo‘limida) o‘zgarmasin.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['jVjj', L('выделить три строки', 'select three lines', 'uch qatorni belgilash')], [':s/http:/https:/<CR>', L('после : vim сам подставит диапазон \'<,\'>', 'after : vim fills in the \'<,\'> range', ': dan keyin vim \'<,\'> diapazonini o‘zi qo‘yadi')], [':\'<,\'>s/8080/8443/<CR>', L('то же выделение ещё раз — диапазон \'<,\'>', 'the same selection again — the \'<,\'> range', 'xuddi shu belgilash yana — \'<,\'> diapazoni')], [':wq<CR>', S.wq()]],
      hint: L('Выделите строки ' + kbd('V') + ' и нажмите ' + kbd(':') + ' — в строке команд появится ' + code(":'<,'>") + '. Допишите ' + code('s/…/…/') + '. ' + code("'<,'>") + ' работает и после выхода из выделения.', 'Select the lines with ' + kbd('V') + ' and press ' + kbd(':') + ' — the command line shows ' + code(":'<,'>") + '. Add ' + code('s/…/…/') + '. ' + code("'<,'>") + ' still works after the selection ends.', 'Qatorlarni ' + kbd('V') + ' bilan belgilab, ' + kbd(':') + ' bosing — buyruq qatorida ' + code(":'<,'>") + ' paydo bo‘ladi. ' + code('s/…/…/') + ' ni yozing. ' + code("'<,'>") + ' belgilashdan chiqqandan keyin ham ishlaydi."'),
      explain: L('<p><code>\'&lt;</code> и <code>\'&gt;</code> — метки начала и конца последнего выделения. <kbd>gv</kbd> восстанавливает выделение, если нужно сделать с ним что-то ещё.</p>', '<p><code>\'&lt;</code> and <code>\'&gt;</code> are marks for the start and end of the last selection. <kbd>gv</kbd> brings the selection back if you need it again.</p>', '<p><code>\'&lt;</code> va <code>\'&gt;</code> — oxirgi belgilash boshi va oxiri belgilari. <kbd>gv</kbd> belgilashni qayta tiklaydi.</p>'),
    };
  });

  /* ============================ макросы ============================ */
  T('vim/macro', (p) => {
    const names = p.take(['web', 'api', 'cart', 'auth', 'pay', 'search', 'front', 'orders'], p.int(5, 7));
    const rows = names;
    const after = names.map((n) => '"' + n + '",');
    const file = '/root/services.txt';
    return {
      lvl: 2,
      title: L('Макрос: записать и повторить', 'A macro: record and replay', 'Makros: yozish va takrorlash'),
      story: '<p>' + S.open(file) + L('. Превратите каждую строку ', '. Turn every line ', '. Har bir ') + code('name') + L(' в ', ' into ', ' qatorini ') + code('"name",') + L(' — запишите макрос на первой строке и повторите его для остальных.', ' — record a macro on the first line and replay it on the rest.', ' ga aylantiring — birinchi qatorda makros yozib, qolganlariga takrorlang.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['qa', L('начать запись в регистр a', 'start recording into register a', 'a registriga yozishni boshlash')], ['I"<Esc>A",<Esc>j', L('правка строки и переход на следующую', 'edit the line and move to the next', 'qatorni tahrirlash va keyingisiga o‘tish')], ['q', L('закончить запись', 'stop recording', 'yozishni tugatish')], [(names.length - 1) + '@a', L('выполнить макрос ещё ' + (names.length - 1) + ' раз', 'run the macro ' + (names.length - 1) + ' more times', 'makrosni yana ' + (names.length - 1) + ' marta bajarish')], [':wq<CR>', S.wq()]],
      hint: L(kbd('qa') + ' … ' + kbd('q') + ' записывает нажатия в регистр a. В конце макроса перейдите на следующую строку (' + kbd('j') + ') — тогда ' + kbd('5@a') + ' пройдёт по пяти строкам.', kbd('qa') + ' … ' + kbd('q') + ' records keystrokes into register a. End the macro by moving to the next line (' + kbd('j') + ') — then ' + kbd('5@a') + ' walks five lines.', kbd('qa') + ' … ' + kbd('q') + ' tugmalarni a registriga yozadi. Makros oxirida keyingi qatorga o‘ting (' + kbd('j') + ') — shunda ' + kbd('5@a') + ' besh qatordan o‘tadi.'),
      explain: L('<p>Макрос пишут так, чтобы он не зависел от положения курсора в строке: <kbd>I</kbd> и <kbd>A</kbd> сами идут к краям. <kbd>@@</kbd> повторяет последний макрос.</p>', '<p>Write macros so they do not depend on the cursor column: <kbd>I</kbd> and <kbd>A</kbd> go to the edges by themselves. <kbd>@@</kbd> repeats the last macro.</p>', '<p>Makrosni kursor ustuniga bog‘liq bo‘lmaydigan qilib yozing: <kbd>I</kbd> va <kbd>A</kbd> chetlarga o‘zi boradi. <kbd>@@</kbd> oxirgi makrosni takrorlaydi.</p>'),
    };
  });
  T('vim/macro', (p) => {
    const base = p.pick([8081, 9001, 30080]);
    const n = p.int(5, 8);
    const rows = ['ports:', '  - containerPort: ' + base];
    const after = ['ports:'].concat(Array.from({ length: n }, (_, i) => '  - containerPort: ' + (base + i)));
    const file = '/root/ports.yaml';
    return {
      lvl: 2,
      title: L('Макрос с Ctrl+A: нумерованный список', 'A macro with Ctrl+A: a numbered list', 'Ctrl+A bilan makros: raqamlangan ro‘yxat'),
      story: '<p>' + S.open(file) + L('. Получите ', '. Make ', '. ') + n + L(' портов подряд: от ', ' consecutive ports: from ', ' ta ketma-ket port hosil qiling: ') + base + L(' до ', ' to ', ' dan ') + (base + n - 1) + L('. Каждая строка — копия предыдущей с номером на единицу больше.', '. Each line is a copy of the previous one with the number plus one.', ' gacha. Har bir qator — oldingisining nusxasi, raqami bittaga katta.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['j', L('на строку с портом', 'to the port line', 'port qatoriga')], ['qayyp<C-a>q', L('макрос: копия строки ниже и +1', 'macro: copy the line below and +1', 'makros: qatorni pastga nusxalash va +1')], [(n - 2) + '@a', L('ещё ' + (n - 2) + ' раз', (n - 2) + ' more times', 'yana ' + (n - 2) + ' marta')], [':wq<CR>', S.wq()]],
      hint: L('Внутри макроса: ' + kbd('yyp') + ' (копия строки ниже, курсор переходит на неё) и ' + kbd('Ctrl+A') + '. Запустите его на ' + (n - 2) + ' раз — первую копию вы сделали при записи.', 'Inside the macro: ' + kbd('yyp') + ' (copy the line below; the cursor moves to it) and ' + kbd('Ctrl+A') + '. Run it ' + (n - 2) + ' times — the recording made the first copy.', 'Makros ichida: ' + kbd('yyp') + ' (qatorni pastga nusxalash, kursor unga o‘tadi) va ' + kbd('Ctrl+A') + '. Uni ' + (n - 2) + ' marta ishga tushiring — birinchi nusxani yozish paytida qildingiz.'),
      explain: L('<p>При записи макрос уже выполняется — поэтому счёт при запуске на один меньше. Если ошиблись, <kbd>u</kbd> отменяет весь запуск <kbd>@a</kbd> разом.</p>', '<p>A macro also runs while you record it — so the replay count is one less. If something goes wrong, <kbd>u</kbd> undoes a whole <kbd>@a</kbd> run at once.</p>', '<p>Makros yozilayotganda ham bajariladi — shuning uchun ishga tushirish soni bittaga kam. Xato bo‘lsa, <kbd>u</kbd> butun <kbd>@a</kbd> ni birdan bekor qiladi.</p>'),
    };
  });
  T('vim/macro', (p) => {
    const vars = p.take(['APP_MODE=prod', 'DB_HOST=db.lab.local', 'DB_PORT=5432', 'CACHE=on', 'REGION=eu', 'WORKERS=4'], p.int(4, 6));
    const file = '/root/vars.sh';
    return {
      lvl: 2,
      title: L(':normal для каждой строки', ':normal on every line', 'Har bir qator uchun :normal'),
      story: '<p>' + S.open(file) + L(' и допишите в начало каждой строки ', ' and prefix every line with ', ' va har bir qator boshiga ') + code('export ') + L(' — одной командой Ex, без макроса.', ' — with one Ex command, no macro.', ' qo‘shing — makrossiz, bitta Ex buyrug‘i bilan.') + '</p>',
      file,
      before: lines(vars),
      after: lines(vars.map((v) => 'export ' + v)),
      steps: [[':%norm Iexport <CR>', L(':norm выполняет клавиши обычного режима в каждой строке диапазона', ':norm runs Normal-mode keys on every line of the range', ':norm diapazonning har bir qatorida oddiy rejim tugmalarini bajaradi')], [':wq<CR>', S.wq()]],
      hint: L(kbd(':%norm') + ' + клавиши — как будто вы нажали их в каждой строке. ' + kbd('Esc') + ' в конце не нужен: vim выходит из вставки сам.', kbd(':%norm') + ' + keys — as if you pressed them on every line. No ' + kbd('Esc') + ' needed at the end: vim leaves Insert mode itself.', kbd(':%norm') + ' + tugmalar — go‘yo ularni har bir qatorda bosgansiz. Oxirida ' + kbd('Esc') + ' kerak emas: vim kiritishdan o‘zi chiqadi.'),
      explain: L('<p><code>:norm</code> умеет и запускать макрос: <code>:%norm @a</code> — макрос для каждой строки, без подсчёта строк. Диапазон может быть выделением: <code>:\'&lt;,\'&gt;norm A;</code>.</p>', '<p><code>:norm</code> can also run a macro: <code>:%norm @a</code> — the macro on every line, no counting. The range can be a selection: <code>:\'&lt;,\'&gt;norm A;</code>.</p>', '<p><code>:norm</code> makrosni ham ishga tushira oladi: <code>:%norm @a</code> — har bir qatorga makros, sanashsiz. Diapazon belgilash ham bo‘lishi mumkin: <code>:\'&lt;,\'&gt;norm A;</code>.</p>'),
    };
  });
  T('vim/macro', (p) => {
    const rows = p.take([['web', 'nginx:1.29', 3], ['api', 'httpd:2.4', 2], ['cache', 'redis:7.4', 1], ['queue', 'rabbitmq:4', 1], ['search', 'nginx:1.28', 2]], 3).map(([a, b, n]) => a + ',' + b + ',' + n);
    const after = rows.map((r) => {
      const [a, b, n] = r.split(',');
      return 'kubectl create deployment ' + a + ' --image=' + b + ' --replicas=' + n;
    });
    const file = '/root/deploys.csv';
    return {
      lvl: 3,
      title: L('Макрос: из CSV — в команды kubectl', 'A macro: from CSV to kubectl commands', 'Makros: CSV’dan kubectl buyruqlariga'),
      story: '<p>' + S.open(file) + L('. Каждую строку ', '. Turn each line ', '. Har bir ') + code('name,image,replicas') + L(' превратите в команду ', ' into the command ', ' qatorini ') + code('kubectl create deployment name --image=image --replicas=N') + L('. Запишите макрос, который справится со строкой любой длины.', '. Record a macro that copes with a line of any length.', ' buyrug‘iga aylantiring. Istalgan uzunlikdagi qatorni uddalaydigan makros yozing.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['qa0ikubectl create deployment <Esc>', L('запись; начало строки — текст команды', 'record; the command text at the line start', 'yozish; qator boshiga buyruq matni')], ['f,s --image=<Esc>', L('f, — к первой запятой, s — заменить её', 'f, — to the first comma, s replaces it', 'f, — birinchi vergulga, s — uni almashtirish')], ['f,s --replicas=<Esc>jq', L('вторая запятая, следующая строка, конец записи', 'the second comma, next line, stop recording', 'ikkinchi vergul, keyingi qator, yozishni tugatish')], [(rows.length - 1) + '@a', L('остальные строки', 'the remaining lines', 'qolgan qatorlar')], [':wq<CR>', S.wq()]],
      hint: L('Опирайтесь на запятые, а не на столбцы: ' + kbd('f,') + ' находит запятую в строке любой длины, ' + kbd('s') + ' заменяет один символ текстом.', 'Rely on commas, not columns: ' + kbd('f,') + ' finds the comma on a line of any length, ' + kbd('s') + ' replaces one character with text.', 'Ustunlarga emas, vergullarga tayaning: ' + kbd('f,') + ' istalgan uzunlikdagi qatorda vergulni topadi, ' + kbd('s') + ' bitta belgini matn bilan almashtiradi.'),
      explain: L('<p>Тот же результат одной заменой: <code>:%s/\\v^([^,]+),([^,]+),(\\d+)$/kubectl create deployment \\1 --image=\\2 --replicas=\\3/</code>. Макрос нагляднее, замена — короче; на экзамене выбирайте то, в чём меньше риск ошибиться.</p>', '<p>One substitution does the same: <code>:%s/\\v^([^,]+),([^,]+),(\\d+)$/kubectl create deployment \\1 --image=\\2 --replicas=\\3/</code>. A macro is easier to see, a substitution is shorter; in the exam pick whichever you are less likely to get wrong.</p>', '<p>Xuddi shuni bitta almashtirish qiladi: <code>:%s/\\v^([^,]+),([^,]+),(\\d+)$/kubectl create deployment \\1 --image=\\2 --replicas=\\3/</code>. Makros ko‘rinarliroq, almashtirish qisqaroq; imtihonda xato xavfi kamini tanlang.</p>'),
    };
  });

  /* ============================ команды Ex ============================ */
  T('vim/ex', (p) => {
    const keep = ['listen 80;', 'server_name ' + p.app() + '.lab.local;', 'root /usr/share/nginx/html;', 'index index.html;', 'access_log off;'];
    const rows = ['# generated, do not edit', keep[0], '', '# virtual host', keep[1], keep[2], '', '# defaults', keep[3], '# logging', keep[4]];
    const file = '/root/site.conf';
    return {
      lvl: 2,
      title: L(':g — удалить строки по шаблону', ':g — delete lines by pattern', ':g — namuna bo‘yicha qatorlarni o‘chirish'),
      story: '<p>' + S.open(file) + L(' и оставьте только директивы: удалите все комментарии (строки с ', ' and keep only directives: delete all comments (lines starting with ', ' va faqat direktivalarni qoldiring: barcha izohlarni (') + code('#') + L(' в начале) и все пустые строки.', ') and all blank lines.', ' bilan boshlanadigan qatorlar) va barcha bo‘sh qatorlarni o‘chiring.') + '</p>',
      file,
      before: lines(rows),
      after: lines(keep),
      steps: [[':g/^#/d<CR>', L(':g/шаблон/команда — команда для каждой подходящей строки', ':g/pattern/command runs a command on every matching line', ':g/namuna/buyruq — mos har bir qatorga buyruq')], [':g/^$/d<CR>', L('^$ — пустая строка', '^$ is an empty line', '^$ — bo‘sh qator')], [':wq<CR>', S.wq()]],
      hint: L(kbd(':g/^#/d') + ' удаляет строки, начинающиеся с ' + code('#') + '. Пустая строка — шаблон ' + code('^$') + '.', kbd(':g/^#/d') + ' deletes lines starting with ' + code('#') + '. An empty line is the pattern ' + code('^$') + '.', kbd(':g/^#/d') + ' ' + code('#') + ' bilan boshlanadigan qatorlarni o‘chiradi. Bo‘sh qator — ' + code('^$') + ' namunasi.'),
      explain: L('<p>Одной командой: <code>:g/^\\(#\\|$\\)/d</code> (<code>\\|</code> — «или»). Пробелы перед решёткой ловит <code>^\\s*#</code>.</p>', '<p>In one command: <code>:g/^\\(#\\|$\\)/d</code> (<code>\\|</code> means “or”). Spaces before the hash are caught by <code>^\\s*#</code>.</p>', '<p>Bitta buyruq bilan: <code>:g/^\\(#\\|$\\)/d</code> (<code>\\|</code> — «yoki»). Panjaradan oldingi bo‘sh joylarni <code>^\\s*#</code> ushlaydi.</p>'),
    };
  });
  T('vim/ex', (p) => {
    const rows = [];
    const keep = [];
    const comps = ['kubelet', 'etcd', 'apiserver', 'scheduler', 'proxy'];
    for (let i = 0; i < 9; i++) {
      const lvl = i % 3 === p.int(0, 2) ? 'ERROR' : p.pick(['INFO', 'WARN', 'INFO']);
      const l = '2026-12-13T1' + i + ':00:00Z ' + lvl + ' ' + comps[i % 5] + ' message ' + (i + 1);
      rows.push(l);
      if (lvl === 'ERROR') keep.push(l);
    }
    if (!keep.length) {
      rows[4] = rows[4].replace(/ (INFO|WARN) /, ' ERROR ');
      keep.push(rows[4]);
    }
    const file = '/root/errors.log';
    return {
      lvl: 1,
      title: L(':v — оставить только нужные строки', ':v — keep only the lines you need', ':v — faqat kerakli qatorlarni qoldirish'),
      story: '<p>' + S.open(file) + L(' и оставьте в нём только строки с ', ' and keep only the lines with ', ' va unda faqat ') + code('ERROR') + L(' — остальные удалите.', ' — delete the rest.', ' qatorlarini qoldiring — qolganini o‘chiring.') + '</p>',
      file,
      before: lines(rows),
      after: lines(keep),
      steps: [[':v/ERROR/d<CR>', L(':v (= :g!) — для строк, где шаблона НЕТ', ':v (= :g!) acts on lines WITHOUT the pattern', ':v (= :g!) — namunasi YO‘Q qatorlar uchun')], [':wq<CR>', S.wq()]],
      hint: L(kbd(':v/ERROR/d') + ' удаляет все строки, где нет ' + code('ERROR') + '. Это то же, что ' + kbd(':g!/ERROR/d') + '.', kbd(':v/ERROR/d') + ' deletes every line without ' + code('ERROR') + '. Same as ' + kbd(':g!/ERROR/d') + '.', kbd(':v/ERROR/d') + ' ' + code('ERROR') + ' yo‘q barcha qatorlarni o‘chiradi. Bu ' + kbd(':g!/ERROR/d') + ' bilan bir xil.'),
      explain: L('<p>Это аналог <code>grep ERROR</code> прямо в редакторе. Не понравилось — <kbd>u</kbd> вернёт все строки разом.</p>', '<p>It is <code>grep ERROR</code> inside the editor. Changed your mind? <kbd>u</kbd> brings every line back at once.</p>', '<p>Bu muharrir ichidagi <code>grep ERROR</code>. Fikringiz o‘zgarsa, <kbd>u</kbd> barcha qatorlarni birdan qaytaradi.</p>'),
    };
  });
  T('vim/ex', (p) => {
    const hosts = p.take(['web-01', 'web-02', 'db-01', 'cache-01', 'api-01', 'api-02', 'mq-01', 'log-01'], 6);
    const rows = p.shuffle(hosts.concat([hosts[1], hosts[3]]));
    const after = Array.from(new Set(rows)).sort();
    const file = '/root/inventory.txt';
    return {
      lvl: 1,
      title: L(':sort u — сортировка без повторов', ':sort u — sort and deduplicate', ':sort u — takrorsiz saralash'),
      story: '<p>' + S.open(file) + L('. Отсортируйте список узлов по алфавиту и уберите повторы.', '. Sort the host list alphabetically and drop duplicates.', '. Tugunlar ro‘yxatini alifbo bo‘yicha saralang va takrorlarni olib tashlang.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[':sort u<CR>', L('u — оставить по одной копии одинаковых строк', 'u keeps one copy of identical lines', 'u — bir xil qatorlardan bittasini qoldiradi')], [':wq<CR>', S.wq()]],
      hint: L(kbd(':sort') + ' сортирует строки (весь файл или диапазон), флаг ' + kbd('u') + ' убирает повторы, ' + kbd('n') + ' сортирует по числу, ' + kbd('!') + ' — в обратном порядке.', kbd(':sort') + ' sorts lines (the file or a range), the ' + kbd('u') + ' flag drops duplicates, ' + kbd('n') + ' sorts numerically, ' + kbd('!') + ' reverses.', kbd(':sort') + ' qatorlarni saralaydi (butun fayl yoki diapazon), ' + kbd('u') + ' bayrog‘i takrorlarni olib tashlaydi, ' + kbd('n') + ' — son bo‘yicha, ' + kbd('!') + ' — teskari tartibda.'),
      explain: L('<p>Через оболочку то же: <code>:%!sort -u</code> — фильтр пропускает строки через внешнюю команду и заменяет их её выводом.</p>', '<p>Through the shell: <code>:%!sort -u</code> — a filter pipes the lines through an external command and replaces them with its output.</p>', '<p>Qobiq orqali xuddi shu: <code>:%!sort -u</code> — filtr qatorlarni tashqi buyruqdan o‘tkazib, natijasi bilan almashtiradi.</p>'),
    };
  });
  T('vim/ex', (p) => {
    const app = p.app();
    const rows = ['b: 2', 'c: 3', 'apiVersion: v1', 'kind: ConfigMap', 'metadata: {name: ' + app + '}', 'data:', 'a: 1'];
    // apiVersion (3) — в начало; затем строку «data:» скопировать в конец
    const after = ['apiVersion: v1', 'b: 2', 'c: 3', 'kind: ConfigMap', 'metadata: {name: ' + app + '}', 'data:', 'a: 1', 'data:'];
    const file = '/root/order.yaml';
    return {
      lvl: 2,
      title: L(':m и :t — перенести и скопировать строку', ':m and :t — move and copy a line', ':m va :t — qatorni ko‘chirish va nusxalash'),
      story: '<p>' + S.open(file) + L('. Перенесите строку ', '. Move the line ', '. ') + code('apiVersion: v1') + L(' (сейчас 3-я) в самое начало файла, а затем скопируйте строку ', ' (now line 3) to the very top, then copy the line ', ' qatorini (hozir 3-qator) fayl boshiga ko‘chiring, so‘ng ') + code('data:') + L(' в конец файла — командами Ex, не перемещая курсор.', ' to the end of the file — with Ex commands, without moving the cursor.', ' qatorini fayl oxiriga nusxalang — kursorni siljitmasdan, Ex buyruqlari bilan.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[':3m0<CR>', L(':m — переместить; 0 — «перед первой строкой»', ':m moves; 0 means “before the first line”', ':m — ko‘chirish; 0 — «birinchi qatordan oldin»')], [':6t$<CR>', L(':t — копия; $ — после последней строки. Номера уже сдвинулись: data: теперь 6-я', ':t copies; $ is after the last line. Numbers shifted: data: is now line 6', ':t — nusxa; $ — oxirgi qatordan keyin. Raqamlar siljidi: data: endi 6-qator')], [':wq<CR>', S.wq()]],
      hint: L(kbd(':3m0') + ' переносит строку 3 в начало. ' + kbd(':N t$') + ' кладёт копию строки N в конец. После переноса проверьте номера (' + kbd(':set nu') + ').', kbd(':3m0') + ' moves line 3 to the top. ' + kbd(':N t$') + ' puts a copy of line N at the end. After moving, recheck the numbers (' + kbd(':set nu') + ').', kbd(':3m0') + ' 3-qatorni boshga ko‘chiradi. ' + kbd(':N t$') + ' N-qator nusxasini oxiriga qo‘yadi. Ko‘chirgandan keyin raqamlarni tekshiring (' + kbd(':set nu') + ').'),
      explain: L('<p>Адресом может быть шаблон: <code>:/^data:/t$</code> — не надо считать строки. <code>:t</code> — то же, что <code>:co</code> (copy).</p>', '<p>An address can be a pattern: <code>:/^data:/t$</code> — no line counting. <code>:t</code> is the same as <code>:co</code> (copy).</p>', '<p>Manzil namuna bo‘lishi mumkin: <code>:/^data:/t$</code> — qator sanash shart emas. <code>:t</code> — <code>:co</code> (copy) bilan bir xil.</p>'),
    };
  });
  T('vim/ex', () => {
    const file = '/root/nodes.txt';
    const before = lines(['# nodes of the lab cluster', '# end']);
    const after = lines(['# nodes of the lab cluster', 'node/controlplane', 'node/node01', 'node/node02', '# end']);
    return {
      lvl: 2,
      title: L(':r ! — вставить вывод команды', ':r ! — insert command output', ':r ! — buyruq natijasini qo‘yish'),
      story: '<p>' + S.open(file) + L(' и вставьте после первой строки список узлов кластера — вывод команды ', ' and insert the cluster node list after the first line — the output of ', ' va birinchi qatordan keyin klaster tugunlari ro‘yxatini qo‘ying — ') + code('kubectl get nodes -o name') + L(', не выходя из vim.', ', without leaving vim.', ' buyrug‘i natijasi, vim’dan chiqmasdan.') + '</p>',
      file,
      before,
      after,
      steps: [[':r !kubectl get nodes -o name<CR>', L(':r !команда вставляет вывод под текущей строкой', ':r !cmd inserts the output below the current line', ':r !buyruq natijani joriy qator ostiga qo‘yadi')], [':wq<CR>', S.wq()]],
      hint: L(kbd(':r !команда') + ' — вывод команды оболочки под курсором. Курсор и так на первой строке.', kbd(':r !command') + ' puts the shell output below the cursor. The cursor is already on line 1.', kbd(':r !buyruq') + ' — qobiq buyrug‘i natijasi kursor ostiga. Kursor allaqachon 1-qatorda.'),
      explain: L('<p>Так в манифест можно вставить, например, IP узла или вывод <code>kubectl create … --dry-run=client -o yaml</code>, не переключаясь в терминал. <code>:!команда</code> без <code>r</code> только покажет вывод.</p>', '<p>This way you can drop a node IP or the output of <code>kubectl create … --dry-run=client -o yaml</code> into a manifest without switching to the terminal. <code>:!cmd</code> without <code>r</code> only shows the output.</p>', '<p>Shu tarzda manifestga, masalan, tugun IP’si yoki <code>kubectl create … --dry-run=client -o yaml</code> natijasini terminalga o‘tmasdan qo‘yish mumkin. <code>r</code> siz <code>:!buyruq</code> natijani faqat ko‘rsatadi.</p>'),
    };
  });
  T('vim/ex', (p) => {
    const n = p.int(6, 9);
    const rows = [];
    for (let i = 1; i <= 14; i++) rows.push(i < n ? 'step ' + i + ': ok' : 'stale ' + i + ': remove me');
    const file = '/root/journal.txt';
    return {
      lvl: 1,
      title: L('Диапазон до конца файла: :N,$d', 'A range to the end: :N,$d', 'Fayl oxirigacha diapazon: :N,$d'),
      story: '<p>' + S.open(file) + L(' и удалите всё, начиная со строки ', ' and delete everything from line ', ' va ') + n + L(' и до конца файла.', ' to the end of the file.', '-qatordan fayl oxirigacha hammasini o‘chiring.') + '</p>',
      file,
      before: lines(rows),
      after: lines(rows.slice(0, n - 1)),
      steps: [[':' + n + ',$d<CR>', L('$ в адресе — последняя строка', '$ in an address is the last line', 'manzildagi $ — oxirgi qator')], [':wq<CR>', S.wq()]],
      hint: L('Диапазон Ex: ' + kbd(':' + n + ',$') + ' — от строки ' + n + ' до последней. Команда ' + kbd('d') + ' удаляет. Можно и ' + kbd(n + 'GdG') + '.', 'An Ex range: ' + kbd(':' + n + ',$') + ' — from line ' + n + ' to the last. ' + kbd('d') + ' deletes. ' + kbd(n + 'GdG') + ' works too.', 'Ex diapazoni: ' + kbd(':' + n + ',$') + ' — ' + n + '-qatordan oxirgigacha. ' + kbd('d') + ' o‘chiradi. ' + kbd(n + 'GdG') + ' ham bo‘ladi.'),
      explain: L('<p>Адреса Ex: <code>.</code> — текущая строка, <code>$</code> — последняя, <code>%</code> — весь файл, <code>.,+3</code> — текущая и три следующие.</p>', '<p>Ex addresses: <code>.</code> is the current line, <code>$</code> the last, <code>%</code> the whole file, <code>.,+3</code> the current and the next three.</p>', '<p>Ex manzillari: <code>.</code> — joriy qator, <code>$</code> — oxirgisi, <code>%</code> — butun fayl, <code>.,+3</code> — joriy va keyingi uchtasi.</p>'),
    };
  });

  /* ============================ отступы и YAML ============================ */
  T('vim/indent', (p) => {
    const app = p.app();
    const rows = ['apiVersion: v1', 'kind: Pod', 'metadata:', '\tname: ' + app, 'spec:', '\tcontainers:', '\t- name: ' + app, '\t  image: nginx:1.29', '\t  ports:', '\t  - containerPort: 80'];
    const after = rows.map((l) => l.replace(/\t/g, '  '));
    const file = '/root/' + app + '-tabs.yaml';
    return {
      lvl: 2,
      title: L('Табы в YAML: :set ts=2 и :retab', 'Tabs in YAML: :set ts=2 and :retab', 'YAML’dagi tablar: :set ts=2 va :retab'),
      story: '<p>' + S.open(file) + L('. YAML не допускает табов в отступах, а в этом манифесте каждый уровень — таб. Замените каждый таб двумя пробелами (', '. YAML forbids tabs in indentation, and in this manifest every level is a tab. Replace each tab with two spaces (', '. YAML chekinishlarda tabga ruxsat bermaydi, bu manifestda esa har bir daraja — tab. Har bir tabni ikki bo‘sh joy bilan almashtiring (') + code(':set list') + L(' покажет табы как ', ' shows tabs as ', ' tablarni ') + code('^I') + L(').', ').', ' ko‘rinishida ko‘rsatadi).') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[':set ts=2<CR>', L('ширина таба 2 — тогда :retab превратит таб в 2 пробела (expandtab в YAML уже включён)', 'tab width 2 — then :retab turns a tab into 2 spaces (YAML already has expandtab)', 'tab kengligi 2 — shunda :retab tabni 2 bo‘sh joyga aylantiradi (YAML’da expandtab yoqilgan)')], [':retab<CR>', L('заменить табы по текущим ts и expandtab', 'replace tabs using the current ts and expandtab', 'tablarni joriy ts va expandtab bo‘yicha almashtirish')], [':wq<CR>', S.wq()]],
      hint: L(kbd(':retab') + ' пересчитывает табы с учётом ' + code('tabstop') + '. По умолчанию ' + code('ts=8') + ' — получилось бы 8 пробелов. Или проще: ' + kbd(':%s/\\t/  /g') + '.', kbd(':retab') + ' recomputes tabs using ' + code('tabstop') + '. The default ' + code('ts=8') + ' would give 8 spaces. Or simply: ' + kbd(':%s/\\t/  /g') + '.', kbd(':retab') + ' tablarni ' + code('tabstop') + ' bo‘yicha qayta hisoblaydi. Odatiy ' + code('ts=8') + ' 8 bo‘sh joy berardi. Yoki oddiyroq: ' + kbd(':%s/\\t/  /g') + '.'),
      explain: L('<p><code>kubectl apply</code> на табах ругается «found character that cannot start any token». Чтобы табы не появлялись при наборе, в <code>~/.vimrc</code> держат <code>set expandtab</code> (тема «Настройка ~/.vimrc»).</p>', '<p><code>kubectl apply</code> rejects tabs with “found character that cannot start any token”. To keep tabs from appearing while typing, put <code>set expandtab</code> in <code>~/.vimrc</code> (see “Setting up ~/.vimrc”).</p>', '<p><code>kubectl apply</code> tablarda «found character that cannot start any token» deb xato beradi. Yozishda tablar paydo bo‘lmasligi uchun <code>~/.vimrc</code> da <code>set expandtab</code> saqlanadi («~/.vimrc sozlamasi» mavzusi).</p>'),
    };
  });
  T('vim/indent', (p) => {
    const app = p.app();
    const rows = ['spec:', '  containers:', '  - name: ' + app, '    image: nginx:1.29', '        env:', '        - name: MODE', '          value: prod'];
    const after = ['spec:', '  containers:', '  - name: ' + app, '    image: nginx:1.29', '    env:', '    - name: MODE', '      value: prod'];
    const file = '/root/' + app + '-env.yaml';
    return {
      lvl: 1,
      title: L('Сдвиг влево со счётом: 3<<', 'Shift left with a count: 3<<', 'Son bilan chapga siljitish: 3<<'),
      story: '<p>' + S.open(file) + L('. Блок ', '. The ', '. ') + code('env') + L(' (три последние строки) сдвинут на 4 пробела глубже, чем нужно: он должен стоять на одном уровне с ', ' block (the last three lines) is 4 spaces too deep: it must line up with ', ' bloki (oxirgi uch qator) keragidan 4 bo‘sh joy chuqurroq: u ') + code('image') + L('. Сдвиньте его влево.', '. Shift it left.', ' bilan bir darajada turishi kerak. Uni chapga siljiting.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['5G', L('к строке env', 'to the env line', 'env qatoriga')], ['3<<', L('три строки на shiftwidth влево (в YAML 2 пробела)', 'three lines left by shiftwidth (2 spaces in YAML)', 'uch qatorni shiftwidth qadar chapga (YAML’da 2 bo‘sh joy)')], ['.', L('повторить: ещё 2 пробела', 'repeat: 2 more spaces', 'takror: yana 2 bo‘sh joy')], [':wq<CR>', S.wq()]],
      hint: L(kbd('3<<') + ' сдвигает три строки влево на ' + code('shiftwidth') + ' (у YAML — 2). Нужно 4 пробела — повторите точкой.', kbd('3<<') + ' shifts three lines left by ' + code('shiftwidth') + ' (2 for YAML). You need 4 spaces — repeat with dot.', kbd('3<<') + ' uch qatorni ' + code('shiftwidth') + ' qadar (YAML’da 2) chapga siljitadi. 4 bo‘sh joy kerak — nuqta bilan takrorlang.'),
      explain: L('<p>Точка повторяет сдвиг с тем же счётом — тех же трёх строк. Счёт перед <kbd>&gt;&gt;</kbd> — число строк, а не ширина сдвига.</p>', '<p>Dot repeats the shift with the same count — the same three lines. The count before <kbd>&gt;&gt;</kbd> is the number of lines, not the width.</p>', '<p>Nuqta siljitishni xuddi shu son bilan — o‘sha uch qatorni takrorlaydi. <kbd>&gt;&gt;</kbd> oldidagi son — qatorlar soni, kenglik emas.</p>'),
    };
  });
  T('vim/indent', (p) => {
    const loc = p.pick(['/api', '/static', '/metrics']);
    const rows = ['server {', '    listen 80;', '    location ' + loc + ' {', 'proxy_pass http://127.0.0.1:8080;', 'proxy_set_header Host $host;', '    }', '}'];
    const after = rows.map((l, i) => (i === 3 || i === 4 ? '        ' + l : l));
    const file = '/root/nginx.conf';
    return {
      lvl: 2,
      title: L('Не YAML: :set et sw=4 перед сдвигом', 'Not YAML: :set et sw=4 before shifting', 'YAML emas: siljitishdan oldin :set et sw=4'),
      story: '<p>' + S.open(file) + L('. Две директивы внутри ', '. The two directives inside ', '. ') + code('location ' + loc) + L(' стоят без отступа. Сдвиньте их на 8 пробелов (два уровня по 4), как в остальном файле. Табы не нужны.', ' have no indent. Shift them by 8 spaces (two levels of 4), like the rest of the file. No tabs.', ' ichidagi ikki direktivada chekinish yo‘q. Ularni fayldagi qolgan qismdek 8 bo‘sh joyga (4 dan ikki daraja) siljiting. Tablar kerak emas.') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[':set et sw=4<CR>', L('у .conf нет YAML-настроек: по умолчанию sw=8 и табы', '.conf gets no YAML settings: the default is sw=8 with tabs', '.conf’da YAML sozlamalari yo‘q: odatiy sw=8 va tablar')], ['4G2>>.', L('две строки на уровень, точка — ещё уровень', 'two lines one level, dot — another level', 'ikki qator bir daraja, nuqta — yana bir daraja')], [':wq<CR>', S.wq()]],
      hint: L('Проверьте ' + kbd(':set sw? et?') + ': без настройки ' + kbd('>>') + ' вставит таб шириной 8. ' + kbd(':set et sw=4') + ' — пробелы по 4.', 'Check ' + kbd(':set sw? et?') + ': without setup ' + kbd('>>') + ' inserts an 8-wide tab. ' + kbd(':set et sw=4') + ' gives 4 spaces.', kbd(':set sw? et?') + ' ni tekshiring: sozlamasiz ' + kbd('>>') + ' 8 kenglikdagi tab qo‘yadi. ' + kbd(':set et sw=4') + ' — 4 tadan bo‘sh joy.'),
      explain: L('<p>Настройки <code>:set</code> живут до выхода из vim. Постоянные — в <code>~/.vimrc</code>; разные для разных типов файлов — <code>autocmd FileType</code> в реальном vim.</p>', '<p><code>:set</code> options last until you quit vim. Permanent ones go into <code>~/.vimrc</code>; per file type — <code>autocmd FileType</code> in real vim.</p>', '<p><code>:set</code> sozlamalari vim’dan chiqquncha yashaydi. Doimiylari — <code>~/.vimrc</code> da; fayl turiga qarab — haqiqiy vim’da <code>autocmd FileType</code>.</p>'),
    };
  });
  T('vim/indent', (p) => {
    const rows = ['data:  ', '  MODE: prod ', '  LEVEL: info', '  REGION: ' + p.pick(['eu', 'us', 'asia']) + '   ', '  TIMEOUT: "30"\t'];
    const after = rows.map((l) => l.replace(/\s+$/, ''));
    const file = '/root/trailing.yaml';
    return {
      lvl: 1,
      title: L('Пробелы в конце строк: :set list и :%s', 'Trailing whitespace: :set list and :%s', 'Qator oxiridagi bo‘sh joylar: :set list va :%s'),
      story: '<p>' + S.open(file) + L(' и уберите пробелы и табы в конце всех строк. Увидеть их помогает ', ' and remove spaces and tabs at the end of every line. ', ' va barcha qatorlar oxiridagi bo‘sh joy va tablarni olib tashlang. Ularni ') + code(':set list') + L(' (конец строки — ', ' shows them (line end is ', ' ko‘rsatadi (qator oxiri — ') + code('$') + L(').', ').', ').') + '</p>',
      file,
      before: lines(rows),
      after: lines(after),
      steps: [[':%s/\\s\\+$//<CR>', L('\\s\\+$ — один или больше пробельных символов перед концом строки', '\\s\\+$ — one or more whitespace characters before the line end', '\\s\\+$ — qator oxiridan oldingi bir yoki ko‘p bo‘sh belgi')], [':wq<CR>', S.wq()]],
      hint: L(code('\\s') + ' — пробел или таб, ' + code('\\+') + ' — «один или больше», ' + code('$') + ' — конец строки. Замените всё это на пустоту.', code('\\s') + ' is a space or tab, ' + code('\\+') + ' “one or more”, ' + code('$') + ' the end of the line. Replace it with nothing.', code('\\s') + ' — bo‘sh joy yoki tab, ' + code('\\+') + ' — «bir yoki ko‘p», ' + code('$') + ' — qator oxiri. Bularni bo‘shliq bilan almashtiring.'),
      explain: L('<p>Хвостовые пробелы ломают <code>diff</code>, многострочные значения YAML и строки-продолжения в shell (<code>\\</code> с пробелом после — уже не перенос).</p>', '<p>Trailing spaces break <code>diff</code>, multi-line YAML values and shell continuations (a <code>\\</code> followed by a space is no longer a line break).</p>', '<p>Oxirgi bo‘sh joylar <code>diff</code>, ko‘p qatorli YAML qiymatlari va shell davomini buzadi (<code>\\</code> dan keyin bo‘sh joy bo‘lsa — endi davom emas).</p>'),
    };
  });

  /* ============================ файлы ============================ */
  T('vim/files', (p) => {
    const app = p.app();
    const rows = ['apiVersion: v1', 'kind: Service', 'metadata:', '  name: ' + app, 'spec:', '  selector:', '    app: ' + app, '  ports:', '  - port: 80'];
    const file = '/root/' + app + '-win.yaml';
    return {
      lvl: 2,
      title: L('Файл из Windows: [dos] и :set ff=unix', 'A file from Windows: [dos] and :set ff=unix', 'Windows’dan kelgan fayl: [dos] va :set ff=unix'),
      story: '<p>' + L('Манифест ', 'The manifest ', '') + code(file) + L(' сохранили в Windows: каждая строка кончается на CR LF. vim распознаёт это и пишет ', ' was saved on Windows: every line ends with CR LF. vim notices and shows ', ' manifesti Windows’da saqlangan: har bir qator CR LF bilan tugaydi. vim buni taniydi va ochganda ') + code('[dos]') + L(' при открытии — символов ^M не видно, но они в файле. Переведите файл в формат Unix (только LF).', ' on opening — no ^M is visible, but the CRs are in the file. Convert the file to Unix format (LF only).', ' deb yozadi — ^M belgilari ko‘rinmaydi, lekin ular faylda bor. Faylni Unix formatiga (faqat LF) o‘tkazing.') + '</p>',
      file,
      before: rows.join('\r\n') + '\r\n',
      after: lines(rows),
      steps: [[':set ff=unix<CR>', L('fileformat: при записи — только LF', 'fileformat: write LF only', 'fileformat: yozishda — faqat LF')], [':wq<CR>', L('записать: смена формата — тоже изменение', 'write: a format change counts as a change', 'yozish: format o‘zgarishi ham o‘zgarish')]],
      hint: L(kbd(':set ff?') + ' покажет ' + code('fileformat=dos') + '. ' + kbd(':set ff=unix') + ' и запись уберут все CR. ' + code('cat -A') + ' в терминале показывает CR как ' + code('^M') + '.', kbd(':set ff?') + ' shows ' + code('fileformat=dos') + '. ' + kbd(':set ff=unix') + ' and a write drop every CR. ' + code('cat -A') + ' in the terminal shows CR as ' + code('^M') + '.', kbd(':set ff?') + ' ' + code('fileformat=dos') + ' ni ko‘rsatadi. ' + kbd(':set ff=unix') + ' va yozish barcha CR’ni olib tashlaydi. Terminalda ' + code('cat -A') + ' CR’ni ' + code('^M') + ' ko‘rinishida ko‘rsatadi.'),
      explain: L('<p>Если CR есть не во всех строках, vim открывает файл как Unix и показывает <code>^M</code> — тогда помогает <code>:%s/\\r$//</code>. В терминале то же делают <code>sed -i \'s/\\r$//\' файл</code> или <code>dos2unix</code>.</p>', '<p>If only some lines have a CR, vim opens the file as Unix and shows <code>^M</code> — then use <code>:%s/\\r$//</code>. In the terminal: <code>sed -i \'s/\\r$//\' file</code> or <code>dos2unix</code>.</p>', '<p>Agar CR hamma qatorda bo‘lmasa, vim faylni Unix sifatida ochib, <code>^M</code> ni ko‘rsatadi — u holda <code>:%s/\\r$//</code> yordam beradi. Terminalda: <code>sed -i \'s/\\r$//\' fayl</code> yoki <code>dos2unix</code>.</p>'),
    };
  });
  T('vim/files', (p) => {
    const app = p.app();
    const rows = ['#!/bin/sh', 'set -e', 'kubectl create namespace ' + app, 'kubectl -n ' + app + ' create deployment ' + app + ' --image=nginx:1.29', 'kubectl -n ' + app + ' expose deployment ' + app + ' --port=80', 'echo done'];
    const k = [2, 3, 4];
    const file = '/root/install-' + app + '.sh';
    return {
      lvl: 2,
      title: L('Вставка из Windows: ^M в части строк', 'Pasted from Windows: ^M on some lines', 'Windows’dan qo‘yilgan: ba’zi qatorlarda ^M'),
      story: '<p>' + S.open(file) + L('. Три строки в середине вставили из буфера Windows — они кончаются на ', '. Three lines in the middle were pasted from a Windows clipboard — they end with ', '. O‘rtadagi uch qator Windows buferidan qo‘yilgan — ular ') + code('^M') + L(' (CR), и скрипт падает с ', ' (CR), and the script fails with ', ' (CR) bilan tugaydi va skript ') + code("$'\\r': command not found") + L('. Уберите CR, ничего больше не меняя.', '. Remove the CRs and change nothing else.', ' xatosi bilan yiqiladi. Boshqa hech narsani o‘zgartirmasdan CR’ni olib tashlang.') + '</p>',
      file,
      before: rows.map((l, i) => (k.includes(i) ? l + '\r' : l)).join('\n') + '\n',
      after: lines(rows),
      steps: [[':%s/\\r$//<CR>', L('\\r — символ CR; $ — только в конце строки', '\\r is the CR character; $ means only at the line end', '\\r — CR belgisi; $ — faqat qator oxirida')], [':wq<CR>', S.wq()]],
      hint: L('Строки разные — vim открыл файл как Unix, и CR видны как ' + code('^M') + '. В шаблоне поиска CR — ' + code('\\r') + ' (или ' + kbd('Ctrl+V Ctrl+M') + ').', 'The lines differ, so vim opened the file as Unix and the CRs show as ' + code('^M') + '. In a pattern a CR is ' + code('\\r') + ' (or ' + kbd('Ctrl+V Ctrl+M') + ').', 'Qatorlar har xil — vim faylni Unix sifatida ochdi va CR ' + code('^M') + ' ko‘rinishida. Namunada CR — ' + code('\\r') + ' (yoki ' + kbd('Ctrl+V Ctrl+M') + ').'),
      explain: L('<p>Отсюда и ошибки при вставке команд из Windows в терминал. Эмулятор сам убирает CR из вставленных команд, но файл с CR, скопированный как есть, нужно чинить руками — как на настоящем сервере.</p>', '<p>This is also where errors come from when you paste commands from Windows into a terminal. The emulator strips CRs from pasted commands, but a file copied as is with CRs must be fixed by hand — just like on a real server.</p>', '<p>Windows’dan terminalga buyruq qo‘yganda xatolar shundan kelib chiqadi. Emulyator qo‘yilgan buyruqlardan CR’ni o‘zi olib tashlaydi, ammo CR bilan nusxalangan faylni qo‘lda tuzatish kerak — xuddi haqiqiy serverdagidek.</p>'),
    };
  });
  T('vim/files', (p) => {
    const app = p.app();
    const snip = ['        resources:', '          requests: {cpu: 100m, memory: 64Mi}', '          limits: {memory: 128Mi}'];
    const rows = ['spec:', '  template:', '    spec:', '      containers:', '      - name: ' + app, '        image: nginx:1.29', '      nodeSelector:', '        disk: ssd'];
    const after = rows.slice(0, 6).concat(snip, rows.slice(6));
    const file = '/root/' + app + '-deploy.yaml';
    return {
      lvl: 1,
      title: L(':r файл — вставить другой файл', ':r file — read another file in', ':r fayl — boshqa faylni qo‘yish'),
      story: '<p>' + S.open(file) + L(' и вставьте содержимое ', ' and insert the contents of ', ' va ') + code('/root/snippets/resources.yaml') + L(' сразу после строки ', ' right after the ', ' mazmunini ') + code('image') + L(' — без копирования через буфер обмена.', ' line — without the clipboard.', ' qatoridan keyin qo‘ying — almashinuv buferisiz.') + '</p>',
      file,
      setup: (c) => write(c, '/root/snippets/resources.yaml', lines(snip)),
      before: lines(rows),
      after: lines(after),
      steps: [['/image<CR>', L('к строке image', 'to the image line', 'image qatoriga')], [':r /root/snippets/resources.yaml<CR>', L(':r вставляет файл под текущей строкой', ':r reads the file in below the current line', ':r faylni joriy qator ostiga qo‘yadi')], [':wq<CR>', S.wq()]],
      hint: L(kbd(':r путь') + ' вставляет файл целиком под курсором. Tab дополняет путь в строке команд.', kbd(':r path') + ' reads the whole file in below the cursor. Tab completes the path on the command line.', kbd(':r yo‘l') + ' butun faylni kursor ostiga qo‘yadi. Buyruq qatorida Tab yo‘lni to‘ldiradi.'),
      explain: L('<p>Через буфер обмена браузера отступы могут «поехать», а <code>:r</code> вставляет байты файла как есть. <code>:0r файл</code> — в самое начало.</p>', '<p>Through the browser clipboard the indentation can drift, while <code>:r</code> inserts the file bytes as they are. <code>:0r file</code> puts it at the very top.</p>', '<p>Brauzer buferi orqali chekinishlar «siljishi» mumkin, <code>:r</code> esa fayl baytlarini qanday bo‘lsa shunday qo‘yadi. <code>:0r fayl</code> — eng boshiga.</p>'),
    };
  });
  T('vim/files', (p) => {
    const app = p.app();
    const rows = ['apiVersion: v1', 'kind: ConfigMap', 'metadata: {name: ' + app + '}', '---', 'apiVersion: v1', 'kind: Secret', 'metadata: {name: ' + app + '-db}', 'stringData: {password: s3cr3t}', '---', 'apiVersion: v1', 'kind: Service', 'metadata: {name: ' + app + '}'];
    const part = rows.slice(4, 8);
    const file = '/root/' + app + '-all.yaml';
    const out = '/root/' + app + '-secret.yaml';
    const before = lines(rows);
    return {
      lvl: 2,
      title: L('Записать часть файла: :5,8w', 'Write part of a file: :5,8w', 'Fayl qismini yozish: :5,8w'),
      story: '<p>' + S.open(file) + L(' и сохраните документ Secret (строки 5–8) в отдельный файл ', ' and save the Secret document (lines 5–8) to a separate file ', ' va Secret hujjatini (5–8-qatorlar) alohida ') + code(out) + L('. Исходный файл не меняйте.', '. Leave the original file unchanged.', ' fayliga saqlang. Asl fayl o‘zgarmasin.') + '</p>',
      file: out,
      openFile: file,
      before: null,
      after: lines(part),
      setup: (c) => write(c, file, before),
      checks: [[L('Исходный ' + file + ' не изменился', 'The original ' + file + ' is unchanged', 'Asl ' + file + ' o‘zgarmagan'), same(file, before)]],
      steps: [[':5,8w ' + out + '<CR>', L('диапазон + :w имя — записать только эти строки', 'range + :w name writes only those lines', 'diapazon + :w nom — faqat shu qatorlarni yozish')], [':q<CR>', L('выйти: сам файл не менялся', 'quit: the file itself did not change', 'chiqish: faylning o‘zi o‘zgarmadi')]],
      hint: L('Перед ' + kbd(':w') + ' можно указать строки: ' + kbd(':5,8w ' + out) + '. Или выделите их ' + kbd('V') + ' и нажмите ' + kbd(':w ' + out) + '.', 'You can give lines before ' + kbd(':w') + ': ' + kbd(':5,8w ' + out) + '. Or select them with ' + kbd('V') + ' and type ' + kbd(':w ' + out) + '.', kbd(':w') + ' oldidan qatorlarni ko‘rsatish mumkin: ' + kbd(':5,8w ' + out) + '. Yoki ularni ' + kbd('V') + ' bilan belgilab, ' + kbd(':w ' + out) + ' yozing.'),
      explain: L('<p>Если файл уже есть, vim откажет (E13) — нужен <code>:w!</code>. Дописать в конец существующего файла — <code>:5,8w &gt;&gt; файл</code>.</p>', '<p>If the file exists, vim refuses (E13) — use <code>:w!</code>. To append to an existing file: <code>:5,8w &gt;&gt; file</code>.</p>', '<p>Fayl mavjud bo‘lsa, vim rad etadi (E13) — <code>:w!</code> kerak. Mavjud fayl oxiriga qo‘shish — <code>:5,8w &gt;&gt; fayl</code>.</p>'),
    };
  });
  T('vim/files', (p) => {
    const app = p.app();
    const a = '/root/' + app + '-a.conf';
    const b = '/root/' + app + '-b.conf';
    const ra = ['mode=blue', 'weight=100'];
    const rb = ['mode=green', 'weight=0'];
    return {
      lvl: 2,
      title: L('Два файла за один сеанс: :w и :e', 'Two files in one session: :w and :e', 'Bir seansda ikki fayl: :w va :e'),
      story: '<p>' + L('Переключите трафик: в ', 'Switch the traffic: in ', 'Trafikni almashtiring: ') + code(a) + L(' поставьте ', ' set ', ' da ') + code('weight=0') + L(', а в ', ', and in ', ', ') + code(b) + ' — ' + code('weight=100') + L('. Откройте первый файл, сохраните его, откройте второй командой ', '. Open the first file, save it, open the second with ', ' da esa ' + code('weight=100') + ' qiling. Birinchi faylni oching, saqlang, ikkinchisini vim’dan chiqmasdan ') + code(':e') + L(' не выходя из vim.', ' without leaving vim.', ' buyrug‘i bilan oching.') + '</p>',
      file: b,
      openFile: a,
      before: lines(rb),
      after: lines(['mode=green', 'weight=100']),
      setup: (c) => write(c, a, lines(ra)),
      checks: [[L('Файл ' + a + ': weight=0', 'File ' + a + ': weight=0', a + ' fayli: weight=0'), same(a, lines(['mode=blue', 'weight=0']))], [L('Файл ' + a + ' сохранён в vim', 'File ' + a + ' saved in vim', a + ' fayli vim’da saqlangan'), edited(a)]],
      steps: [['/weight<CR>$ciw0<Esc>', L('weight первого файла', 'the weight of the first file', 'birinchi fayl weight’i')], [':w<CR>', L('записать (иначе :e откажет: E37)', 'write it (otherwise :e refuses: E37)', 'yozish (aks holda :e rad etadi: E37)')], [':e ' + b + '<CR>', L('открыть второй файл', 'open the second file', 'ikkinchi faylni ochish')], ['/weight<CR>$ciw100<Esc>', L('его weight', 'its weight', 'uning weight’i')], [':wq<CR>', S.wq()]],
      hint: L('Сначала ' + kbd(':w') + ', потом ' + kbd(':e ' + b) + '. ' + kbd(':e#') + ' — вернуться к предыдущему файлу.', 'First ' + kbd(':w') + ', then ' + kbd(':e ' + b) + '. ' + kbd(':e#') + ' returns to the previous file.', 'Avval ' + kbd(':w') + ', so‘ng ' + kbd(':e ' + b) + '. ' + kbd(':e#') + ' — oldingi faylga qaytish.'),
      explain: L('<p>Несохранённый буфер vim не бросит: <code>:e</code> выдаст E37. <code>:e!</code> откроет файл заново, выбросив правки, — удобно, если всё испортили.</p>', '<p>vim will not abandon an unsaved buffer: <code>:e</code> gives E37. <code>:e!</code> reloads the file and drops your changes — handy if you broke everything.</p>', '<p>vim saqlanmagan buferni tashlamaydi: <code>:e</code> E37 beradi. <code>:e!</code> faylni o‘zgarishlarsiz qayta ochadi — hammasini buzib qo‘ysangiz qulay.</p>'),
    };
  });

  /* ============================ ~/.vimrc ============================ */
  const vrcCheck = (need) => (c) => {
    const o = vimrcOpts(c);
    if (!o) return L('vim не запускается', 'vim does not start', 'vim ishga tushmaydi');
    const miss = need.filter(([k, v]) => o[k] !== v).map(([k, v]) => k + (typeof v === 'boolean' ? '' : '=' + v));
    return yes(!miss.length, L('новый vim запускается без: ', 'a new vim starts without: ', 'yangi vim quyidagilarsiz ishga tushadi: ') + miss.join(', '));
  };
  T('vim/config', () => ({
    lvl: 1,
    title: L('~/.vimrc для YAML на экзамене', '~/.vimrc for YAML in the exam', 'Imtihonda YAML uchun ~/.vimrc'),
    story: L('<p>На экзамене первым делом настраивают vim. Создайте <code>~/.vimrc</code> так, чтобы любой новый vim вставлял пробелы вместо табов, а таб и сдвиг <kbd>&gt;&gt;</kbd> были шириной 2: <code>expandtab</code>, <code>tabstop=2</code>, <code>shiftwidth=2</code>.</p>', '<p>In the exam you set up vim first. Create <code>~/.vimrc</code> so that every new vim inserts spaces instead of tabs, and a tab and the <kbd>&gt;&gt;</kbd> shift are 2 wide: <code>expandtab</code>, <code>tabstop=2</code>, <code>shiftwidth=2</code>.</p>', '<p>Imtihonda birinchi navbatda vim sozlanadi. <code>~/.vimrc</code> ni shunday yarating: har qanday yangi vim tab o‘rniga bo‘sh joy qo‘ysin, tab va <kbd>&gt;&gt;</kbd> siljishi 2 kenglikda bo‘lsin: <code>expandtab</code>, <code>tabstop=2</code>, <code>shiftwidth=2</code>.</p>'),
    setup() {},
    checks: [[L('Новый vim: expandtab, tabstop=2, shiftwidth=2', 'A new vim: expandtab, tabstop=2, shiftwidth=2', 'Yangi vim: expandtab, tabstop=2, shiftwidth=2'), vrcCheck([['expandtab', true], ['tabstop', 2], ['shiftwidth', 2]])], [L('~/.vimrc сохранён в vim', '~/.vimrc saved in vim', '~/.vimrc vim’da saqlangan'), edited('/root/.vimrc')]],
    sol: ['vim ~/.vimrc', '# vim: iset expandtab tabstop=2 shiftwidth=2<Esc> ## ' + L('одна строка set с тремя параметрами', 'one set line with three options', 'uch parametrli bitta set qatori'), '# vim: :wq<CR> ## ' + S.wq()],
    hint: L('В ' + code('~/.vimrc') + ' пишут те же команды, что после двоеточия, но без него: ' + code('set expandtab'), 'Put the same commands you type after a colon into ' + code('~/.vimrc') + ', without the colon: ' + code('set expandtab'), code('~/.vimrc') + ' ga ikki nuqtadan keyin yoziladigan buyruqlarni ikki nuqtasiz yozing: ' + code('set expandtab')),
    explain: L('<p>Сокращённо: <code>set et ts=2 sw=2</code>. Часто добавляют <code>sts=2</code> (Backspace стирает отступ целиком) и <code>ai</code> (autoindent). Проверка запускает новый vim и смотрит его настройки — запись не важна, важен результат.</p>', '<p>Short form: <code>set et ts=2 sw=2</code>. People often add <code>sts=2</code> (Backspace removes a whole indent) and <code>ai</code> (autoindent). The check starts a fresh vim and reads its options — the spelling does not matter, the result does.</p>', '<p>Qisqasi: <code>set et ts=2 sw=2</code>. Ko‘pincha <code>sts=2</code> (Backspace chekinishni to‘liq o‘chiradi) va <code>ai</code> (autoindent) qo‘shiladi. Tekshiruv yangi vim’ni ishga tushirib, sozlamalarini o‘qiydi — yozilishi emas, natija muhim.</p>'),
  }));
  T('vim/config', () => {
    const before = lines(['" my settings', 'set expandtab']);
    return {
      lvl: 1,
      title: L('Номера строк и подсветка поиска в ~/.vimrc', 'Line numbers and search highlight in ~/.vimrc', '~/.vimrc’da qator raqamlari va qidiruvni yoritish'),
      story: L('<p>В <code>~/.vimrc</code> уже есть строка <code>set expandtab</code>. Допишите туда настройки, чтобы vim всегда показывал номера строк (<code>number</code>) и подсвечивал найденное (<code>hlsearch</code>). Существующую строку оставьте.</p>', '<p><code>~/.vimrc</code> already has <code>set expandtab</code>. Add settings so vim always shows line numbers (<code>number</code>) and highlights matches (<code>hlsearch</code>). Keep the existing line.</p>', '<p><code>~/.vimrc</code> da <code>set expandtab</code> qatori bor. vim doim qator raqamlarini (<code>number</code>) ko‘rsatishi va topilganni yoritishi (<code>hlsearch</code>) uchun sozlamalar qo‘shing. Mavjud qator qolsin.</p>'),
      setup(c) {
        write(c, '/root/.vimrc', before);
      },
      checks: [[L('Новый vim: number, hlsearch, expandtab', 'A new vim: number, hlsearch, expandtab', 'Yangi vim: number, hlsearch, expandtab'), vrcCheck([['number', true], ['hlsearch', true], ['expandtab', true]])], [L('~/.vimrc сохранён в vim', '~/.vimrc saved in vim', '~/.vimrc vim’da saqlangan'), edited('/root/.vimrc')]],
      sol: ['vim ~/.vimrc', '# vim: Goset number<CR>set hlsearch<Esc> ## ' + L('две строки в конец файла', 'two lines at the end of the file', 'fayl oxiriga ikki qator'), '# vim: :wq<CR> ## ' + S.wq()],
      hint: L('Строки в ' + code('.vimrc') + ', начинающиеся с ' + code('"') + ', — комментарии. Добавьте ' + code('set number') + ' и ' + code('set hlsearch') + ' (можно одной строкой).', 'Lines in ' + code('.vimrc') + ' starting with ' + code('"') + ' are comments. Add ' + code('set number') + ' and ' + code('set hlsearch') + ' (one line is fine).', code('.vimrc') + ' da ' + code('"') + ' bilan boshlanadigan qatorlar — izoh. ' + code('set number') + ' va ' + code('set hlsearch') + ' qo‘shing (bitta qatorda ham bo‘ladi).'),
      explain: L('<p>Подсветку последнего поиска убирает <code>:noh</code>. Номера строк нужны, чтобы прыгать к строке из сообщения об ошибке (<kbd>17G</kbd>).</p>', '<p><code>:noh</code> clears the last search highlight. Line numbers help you jump to the line from an error message (<kbd>17G</kbd>).</p>', '<p>Oxirgi qidiruv yoritilishini <code>:noh</code> o‘chiradi. Qator raqamlari xato xabaridagi qatorga sakrash uchun kerak (<kbd>17G</kbd>).</p>'),
    };
  });

  /* ============================ сценарии CKA ============================ */
  T('vim/cka', (p) => {
    const n = p.ns();
    const a = p.app();
    const r = p.int(3, 5);
    return {
      lvl: 2,
      min: 5,
      title: L('kubectl edit: реплики и образ в vim', 'kubectl edit: replicas and image in vim', 'kubectl edit: vim’da replikalar va obraz'),
      story: '<p>' + L('В namespace ', 'In namespace ', '') + code(n) + L(' есть Deployment ', ' there is a Deployment ', ' namespace’ida ') + code(a) + L(' (2 реплики, ', ' (2 replicas, ', ' Deployment’i bor (2 replika, ') + code('nginx:1.28') + L('). С помощью ', '). Using ', '). ') + code('kubectl edit') + L(' (откроется vim) сделайте ', ' (it opens vim) set ', ' yordamida (vim ochiladi) ') + r + L(' реплик и образ ', ' replicas and the image ', ' replika va ') + code('nginx:1.29') + L(' — за одно редактирование.', ' — in one edit.', ' obrazini o‘rnating — bitta tahrirda.') + '</p>',
      setup(c) {
        ns(c, n);
        kube(c, 'apiVersion: apps/v1\nkind: Deployment\nmetadata: {name: ' + a + ', namespace: ' + n + '}\nspec:\n  replicas: 2\n  selector: {matchLabels: {app: ' + a + '}}\n  template:\n    metadata: {labels: {app: ' + a + '}}\n    spec:\n      containers:\n      - name: ' + a + '\n        image: nginx:1.28\n');
      },
      checks: [[L('Deployment: ' + r + ' реплик, nginx:1.29, все готовы', 'Deployment: ' + r + ' replicas, nginx:1.29, all ready', 'Deployment: ' + r + ' replika, nginx:1.29, hammasi tayyor'), (c) => {
        const d = c.get('Deployment', n, a);
        if (!d) return L('Deployment не найден', 'Deployment not found', 'Deployment topilmadi');
        const img = d.spec.template.spec.containers[0].image;
        if (img !== 'nginx:1.29') return L('образ ', 'image ', 'obraz ') + img;
        if (d.spec.replicas !== r) return 'replicas: ' + d.spec.replicas;
        return K.tasks.helpers.deployReady(c, n, a, r);
      }], [L('Изменено через kubectl edit', 'Changed with kubectl edit', 'kubectl edit orqali o‘zgartirilgan'), kedit]],
      sol: ['kubectl edit deployment ' + a + ' -n ' + n, '# vim: /^  replicas:<CR>$ciw' + r + '<Esc> ## ' + L('spec.replicas (поиск с отступом — не status.replicas)', 'spec.replicas (searching with the indent skips status.replicas)', 'spec.replicas (chekinish bilan qidiruv status.replicas’ni o‘tkazib yuboradi)'), '# vim: /image:<CR>$ciW' + 'nginx:1.29<Esc> ## ' + L('образ — СЛОВО целиком', 'the image is one WORD', 'obraz — to‘liq SO‘Z'), '# vim: :wq<CR> ## ' + L('kubectl применит изменения', 'kubectl applies the changes', 'kubectl o‘zgarishlarni qo‘llaydi'), 'sleep 20'],
      hint: L('В ' + code('kubectl edit') + ' объект содержит и ' + code('status') + ' — там тоже есть ' + code('replicas') + '. Ищите с отступом: ' + kbd('/^  replicas') + '.', 'In ' + code('kubectl edit') + ' the object also has ' + code('status') + ', with its own ' + code('replicas') + '. Search with the indent: ' + kbd('/^  replicas') + '.', code('kubectl edit') + ' da obyektda ' + code('status') + ' ham bor — unda ham ' + code('replicas') + '. Chekinish bilan qidiring: ' + kbd('/^  replicas') + '.'),
      explain: L('<p>Если сохранить объект с ошибкой, kubectl снова откроет vim с причиной в комментариях вверху. <kbd>:q!</kbd> отменяет правку целиком: «Edit cancelled, no changes made».</p>', '<p>If you save an invalid object, kubectl reopens vim with the reason in comments at the top. <kbd>:q!</kbd> cancels the whole edit: “Edit cancelled, no changes made”.</p>', '<p>Xato obyektni saqlasangiz, kubectl vim’ni sababi yuqoridagi izohlarda bo‘lgan holda qayta ochadi. <kbd>:q!</kbd> tahrirni to‘liq bekor qiladi: «Edit cancelled, no changes made».</p>'),
    };
  });
  T('vim/cka', (p) => {
    const name = p.pick(['web-static', 'probe-static', 'cache-static']);
    const file = '/etc/kubernetes/manifests/' + name + '.yaml';
    const mk = (img) => lines(['apiVersion: v1', 'kind: Pod', 'metadata:', '  name: ' + name, '  labels: {app: ' + name + '}', 'spec:', '  containers:', '  - name: ' + name, '    image: ' + img, '    ports:', '    - containerPort: 80']);
    return {
      lvl: 2,
      min: 5,
      title: L('Static Pod: исправить манифест на узле', 'Static Pod: fix the manifest on the node', 'Static Pod: tugundagi manifestni tuzatish'),
      story: '<p>' + L('На controlplane работает static Pod ', 'A static Pod ', 'controlplane’da static Pod ') + code(name) + L(' из ', ' from ', ' (') + code(file) + L('. Он не стартует: в образе опечатка ', ' runs on controlplane. It does not start: the image has a typo ', ') ishlayapti. U ishga tushmaydi: obrazda xato bor — ') + code('nginx:1.27-alpinee') + L('. Исправьте образ на ', '. Fix the image to ', '. Obrazni vim’da ') + code('nginx:1.27-alpine') + L(' в vim — kubelet пересоздаст под сам.', ' in vim — kubelet recreates the Pod by itself.', ' ga tuzating — kubelet podni o‘zi qayta yaratadi.') + '</p>',
      file,
      before: mk('nginx:1.27-alpinee'),
      after: mk('nginx:1.27-alpine'),
      noDiff: true,
      checks: [[L('Под ' + name + '-controlplane работает', 'Pod ' + name + '-controlplane is running', name + '-controlplane podi ishlayapti'), (c) => running(c, 'default', name + '-controlplane')]],
      steps: [['/alpinee<CR>$x', L('в конец строки и удалить лишнюю «e»', 'to the line end and delete the extra “e”', 'qator oxiriga va ortiqcha «e» ni o‘chirish')], [':wq<CR>', L('записать: kubelet заметит изменение файла', 'write: kubelet notices the file change', 'yozish: kubelet fayl o‘zgarishini sezadi')]],
      after2: ['sleep 30', 'kubectl get pod ' + name + '-controlplane'],
      hint: L('Static Pod не правится через ' + code('kubectl edit') + ' — только файлом в ' + code('/etc/kubernetes/manifests') + ' на узле. ' + kbd('$x') + ' удалит последний символ строки.', 'A static Pod is not edited with ' + code('kubectl edit') + ' — only through its file in ' + code('/etc/kubernetes/manifests') + ' on the node. ' + kbd('$x') + ' deletes the last character of the line.', 'Static Pod ' + code('kubectl edit') + ' bilan tahrirlanmaydi — faqat tugundagi ' + code('/etc/kubernetes/manifests') + ' faylida. ' + kbd('$x') + ' qatorning oxirgi belgisini o‘chiradi.'),
      explain: L('<p>kubelet следит за каталогом манифестов и пересоздаёт под после записи файла. В эмуляторе это занимает несколько секунд модельного времени — посмотрите <code>kubectl get pods</code>. Так же правят kube-apiserver и etcd: ошибка в их манифесте кладёт кластер, поэтому сначала копию (тема «Основы»).</p>', '<p>kubelet watches the manifest directory and recreates the Pod after the file is written. In the emulator this takes a few seconds of model time — check <code>kubectl get pods</code>. kube-apiserver and etcd are edited the same way: a mistake there takes the cluster down, so make a backup first (see “Basics”).</p>', '<p>kubelet manifestlar katalogini kuzatib, fayl yozilgach podni qayta yaratadi. Emulyatorda bu bir necha soniya model vaqtini oladi — <code>kubectl get pods</code> ni ko‘ring. kube-apiserver va etcd ham shunday tahrirlanadi: ulardagi xato klasterni yiqitadi, shuning uchun avval nusxa (mavzu «Asoslar»).</p>'),
    };
  });
  T('vim/cka', (p) => {
    const n = p.ns();
    const pod = p.pick(['sleeper', 'box', 'toolbox']);
    const file = '/root/' + pod + '.yaml';
    const before = lines(['apiVersion: v1', 'kind: Pod', 'metadata:', '  labels:', '    run: ' + pod, '  name: ' + pod, '  namespace: ' + n, 'spec:', '  containers:', '  - image: busybox:1.36', '    name: ' + pod, '    resources: {}', '  dnsPolicy: ClusterFirst', '  restartPolicy: Always', 'status: {}']);
    const after = before.replace('  - image: busybox:1.36\n', '  - image: busybox:1.36\n    command: ["sleep", "3600"]\n');
    return {
      lvl: 2,
      min: 5,
      title: L('Манифест из dry-run: дописать команду и применить', 'A dry-run manifest: add a command and apply', 'Dry-run manifesti: buyruq qo‘shib qo‘llash'),
      story: '<p>' + L('Заготовку ', 'The skeleton ', '') + code(file) + L(' сделали командой ', ' was made with ', ' qoralamasi ') + code('kubectl run ' + pod + ' --image=busybox:1.36 --dry-run=client -o yaml') + L('. Под из неё сразу завершится. В vim добавьте контейнеру строку ', '. A Pod from it exits immediately. In vim add the line ', ' buyrug‘i bilan yaratilgan. Undan yaratilgan pod darhol tugaydi. vim’da konteynerga ') + code('command: ["sleep", "3600"]') + L(' (под строкой ', ' to the container (under ', ' qatorini qo‘shing (') + code('image') + L('), затем создайте под из файла.', '), then create the Pod from the file.', ' ostiga), so‘ng fayldan pod yarating.') + '</p>',
      file,
      before,
      after,
      setup: (c) => ns(c, n),
      checks: [[L('Под ' + n + '/' + pod + ' работает', 'Pod ' + n + '/' + pod + ' is running', n + '/' + pod + ' podi ishlayapti'), (c) => {
        const o = c.get('Pod', n, pod);
        if (!o) return L('под не создан', 'the Pod was not created', 'pod yaratilmagan');
        if (JSON.stringify(o.spec.containers[0].command) !== '["sleep","3600"]') return 'command: ' + JSON.stringify(o.spec.containers[0].command);
        return running(c, n, pod);
      }]],
      steps: [['/image<CR>', L('строка image', 'the image line', 'image qatori')], ['ocommand: ["sleep", "3600"]<Esc>', L('o в YAML сохраняет отступ строки выше', 'in YAML, o keeps the indent of the line above', 'YAML’da o yuqoridagi qator chekinishini saqlaydi')], [':wq<CR>', S.wq()]],
      after2: ['kubectl apply -f ' + file, 'sleep 10'],
      hint: L('Новая строка после ' + kbd('o') + ' получит тот же отступ, что у ' + code('image') + ' в списке? Нет: у ' + code('- image') + ' отступ 2, а поле контейнера — 4. vim ставит отступ по тексту строки, без дефиса — проверьте результат глазами.', 'Will the new line after ' + kbd('o') + ' line up with ' + code('image') + '? The ' + code('- image') + ' line is indented 2 and container fields 4. vim indents after the text, past the dash — check it by eye.', kbd('o') + ' dan keyingi yangi qator ' + code('image') + ' bilan tekislanadimi? ' + code('- image') + ' chekinishi 2, konteyner maydonlari — 4. vim chiziqchadan keyingi matn bo‘yicha chekinish qo‘yadi — ko‘z bilan tekshiring.'),
      explain: L('<p>Короче — сразу <code>kubectl run ' + pod + ' --image=busybox:1.36 --dry-run=client -o yaml -- sleep 3600</code>: kubectl запишет <code>args</code>. Но на экзамене заготовку часто приходится дописывать руками: тома, пробы, securityContext.</p>', '<p>Shorter: <code>kubectl run ' + pod + ' --image=busybox:1.36 --dry-run=client -o yaml -- sleep 3600</code> — kubectl writes <code>args</code>. But in the exam you often finish a skeleton by hand: volumes, probes, securityContext.</p>', '<p>Qisqasi: <code>kubectl run ' + pod + ' --image=busybox:1.36 --dry-run=client -o yaml -- sleep 3600</code> — kubectl <code>args</code> ni yozadi. Ammo imtihonda qoralamani ko‘pincha qo‘lda to‘ldirish kerak: tomlar, proba, securityContext.</p>'),
    };
  });
  T('vim/cka', (p) => {
    const n = p.ns();
    const a = p.app();
    const file = '/root/' + a + '-broken.yaml';
    const mk = (ind) => lines(['apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: ' + a, '  namespace: ' + n, 'spec:', '  replicas: 2', '  selector:', '    matchLabels: {app: ' + a + '}', '  template:', '    metadata:', '      labels: {app: ' + a + '}', '    spec:', '      containers:', '      - name: ' + a, '        image: nginx:1.29', ind + 'ports:', ind + '- containerPort: 80', ind + '  name: http']);
    return {
      lvl: 3,
      min: 6,
      title: L('Сломанный отступ: найти, исправить, применить', 'Broken indentation: find, fix, apply', 'Buzilgan chekinish: topish, tuzatish, qo‘llash'),
      story: '<p>' + code('kubectl apply -f ' + file) + L(' падает с ошибкой разбора YAML: блок ', ' fails with a YAML parse error: the ', ' YAML tahlil xatosi bilan yiqiladi: ') + code('ports') + L(' в конце файла сдвинут не туда. Исправьте отступ в vim (', ' block at the end is indented wrong. Fix the indent in vim (', ' bloki fayl oxirida noto‘g‘ri siljigan. Chekinishni vim’da tuzating (') + code('ports') + L(' — поле контейнера, как ', ' is a container field, like ', ' — konteyner maydoni, ') + code('image') + L(') и создайте Deployment.', ') and create the Deployment.', ' kabi) va Deployment yarating.') + '</p>',
      file,
      before: mk('      '),
      after: mk('        '),
      noDiff: true,
      setup: (c) => ns(c, n),
      checks: [[L('Deployment ' + n + '/' + a + ': порт 80, 2 из 2 готовы', 'Deployment ' + n + '/' + a + ': port 80, 2 of 2 ready', 'Deployment ' + n + '/' + a + ': 80-port, 2 dan 2 tayyor'), (c) => {
        const d = c.get('Deployment', n, a);
        if (!d) return L('Deployment не создан', 'the Deployment was not created', 'Deployment yaratilmagan');
        const pt = (d.spec.template.spec.containers[0].ports || [])[0];
        if (!pt || pt.containerPort !== 80) return L('у контейнера нет порта 80', 'the container has no port 80', 'konteynerda 80-port yo‘q');
        return K.tasks.helpers.deployReady(c, n, a, 2);
      }]],
      before2: ['kubectl apply -f ' + file],
      steps: [['/^ *ports<CR>', L('к блоку ports', 'to the ports block', 'ports blokiga')], ['3>>', L('три строки на 2 пробела вправо (YAML: sw=2)', 'three lines 2 spaces right (YAML: sw=2)', 'uch qatorni 2 bo‘sh joy o‘ngga (YAML: sw=2)')], [':wq<CR>', S.wq()]],
      after2: ['kubectl apply -f ' + file, 'sleep 15'],
      hint: L('Сравните отступы ' + code('image') + ' и ' + code('ports') + ' (' + kbd(':set list') + ' или номера столбцов в строке состояния). Сдвинуть блок — ' + kbd('3>>') + '.', 'Compare the indents of ' + code('image') + ' and ' + code('ports') + ' (' + kbd(':set list') + ' or the column in the status line). Shift the block with ' + kbd('3>>') + '.', code('image') + ' va ' + code('ports') + ' chekinishlarini solishtiring (' + kbd(':set list') + ' yoki holat qatoridagi ustun). Blokni ' + kbd('3>>') + ' bilan siljiting.'),
      explain: L('<p>Ошибка YAML называет строку: «line 17: did not find expected key». В vim — <kbd>17G</kbd>. Поля одного объекта стоят строго на одном отступе; элемент списка <code>- </code> добавляет два столбца своим полям.</p>', '<p>The YAML error names a line: “line 17: did not find expected key”. In vim that is <kbd>17G</kbd>. Fields of one object share exactly one indent; a list item <code>- </code> adds two columns for its fields.</p>', '<p>YAML xatosi qatorni aytadi: «line 17: did not find expected key». vim’da — <kbd>17G</kbd>. Bitta obyekt maydonlari aynan bitta chekinishda turadi; <code>- </code> ro‘yxat elementi o‘z maydonlariga ikki ustun qo‘shadi.</p>'),
    };
  });

  /* ============================ BusyBox vi ============================ */
  const VIH = (n, pod, file) => code('kubectl exec -it ' + pod + ' -n ' + n + ' -- vi ' + file);
  T('vi/busybox', (p) => {
    const n = p.ns();
    const mode = p.pick(['prod', 'stage', 'canary']);
    const file = '/etc/app/app.conf';
    const before = lines(['name=' + p.app(), 'mode=test', 'workers=2']);
    return {
      lvl: 1,
      title: L('vi в контейнере: найти и заменить слово', 'vi in a container: find and change a word', 'Konteynerdagi vi: so‘zni topib almashtirish'),
      story: '<p>' + L('В поде ', 'In Pod ', '') + code('box') + L(' (namespace ', ' (namespace ', ' podida (namespace ') + code(n) + L(', образ busybox) лежит ', ', busybox image) there is ', ', busybox obrazi) ') + code(file) + L('. Откройте его в vi внутри контейнера (', '. Open it with vi inside the container (', ' bor. Uni konteyner ichida vi bilan oching (') + VIH(n, 'box', file) + L(') и замените ', ') and change ', ') va ') + code('mode=test') + L(' на ', ' to ', ' ni ') + code('mode=' + mode) + L('. vim в образе нет.', '. There is no vim in the image.', ' ga almashtiring. Obrazda vim yo‘q.') + '</p>',
      box: { ns: n, pod: 'box' },
      file,
      before,
      after: before.replace('mode=test', 'mode=' + mode),
      steps: [['/test<CR>', L('поиск, как в vim', 'search, as in vim', 'qidirish, vim’dagidek')], ['cw' + mode + '<Esc>', L('cw есть и в BusyBox vi', 'cw exists in BusyBox vi too', 'cw BusyBox vi’da ham bor')], [':wq<CR>', S.wq()]],
      hint: L('BusyBox vi понимает основные команды vim: ' + kbd('/') + ', ' + kbd('n') + ', ' + kbd('cw') + ', ' + kbd('dd') + ', ' + kbd(':wq') + '. Режим вставки видно по ' + code('I') + ' в начале строки состояния.', 'BusyBox vi knows the basic vim commands: ' + kbd('/') + ', ' + kbd('n') + ', ' + kbd('cw') + ', ' + kbd('dd') + ', ' + kbd(':wq') + '. Insert mode shows as ' + code('I') + ' at the start of the status line.', 'BusyBox vi asosiy vim buyruqlarini tushunadi: ' + kbd('/') + ', ' + kbd('n') + ', ' + kbd('cw') + ', ' + kbd('dd') + ', ' + kbd(':wq') + '. Kiritish rejimi holat qatori boshidagi ' + code('I') + ' bilan ko‘rinadi.'),
      explain: L('<p>В минимальных образах (busybox, alpine) вместо vim — апплет BusyBox vi. Он не подсвечивает синтаксис, не знает текстовых объектов и <code>Ctrl+V</code>, а <kbd>u</kbd> отменяет только последнюю правку. На экзамене правка файла в контейнере обычно и выглядит так.</p>', '<p>Minimal images (busybox, alpine) ship the BusyBox vi applet instead of vim. It has no syntax colours, no text objects or <code>Ctrl+V</code>, and <kbd>u</kbd> undoes only the last change. Editing a file in a container in the exam usually looks just like this.</p>', '<p>Minimal obrazlarda (busybox, alpine) vim o‘rniga BusyBox vi applet. Unda sintaksis ranglari, matn obyektlari va <code>Ctrl+V</code> yo‘q, <kbd>u</kbd> esa faqat oxirgi o‘zgarishni bekor qiladi. Imtihonda konteynerdagi faylni tahrirlash odatda shunday bo‘ladi.</p>'),
    };
  });
  T('vi/busybox', (p) => {
    const n = p.ns();
    const host = p.pick(['10.0.0.50 db.lab.local', '10.0.0.60 cache.lab.local', '10.0.0.70 mq.lab.local']);
    const file = '/etc/app/hosts';
    const before = lines(['127.0.0.1 localhost', '10.0.0.10 api.lab.local']);
    return {
      lvl: 1,
      title: L('vi: дописать строку в конец файла', 'vi: append a line to the file', 'vi: fayl oxiriga qator qo‘shish'),
      story: '<p>' + L('В поде ', 'In Pod ', '') + code('box') + L(' (namespace ', ' (namespace ', ' podida (namespace ') + code(n) + L(') допишите в конец ', ') append to ', ') ') + code(file) + L(' строку ', ' the line ', ' oxiriga qator qo‘shing: ') + code(host) + L(' с помощью vi: ', ' using vi: ', ', vi yordamida: ') + VIH(n, 'box', file) + '.</p>',
      box: { ns: n, pod: 'box' },
      file,
      before,
      after: before + host + '\n',
      steps: [['Go' + host + '<Esc>', L('G — последняя строка, o — новая строка ниже', 'G — the last line, o — a new line below', 'G — oxirgi qator, o — pastda yangi qator')], [':wq<CR>', S.wq()]],
      hint: L('Как в vim: ' + kbd('G') + ', ' + kbd('o') + ', текст, ' + kbd('Esc') + ', ' + kbd(':wq') + '.', 'Same as vim: ' + kbd('G') + ', ' + kbd('o') + ', the text, ' + kbd('Esc') + ', ' + kbd(':wq') + '.', 'vim’dagidek: ' + kbd('G') + ', ' + kbd('o') + ', matn, ' + kbd('Esc') + ', ' + kbd(':wq') + '.'),
      explain: L('<p>Правки в файловой системе контейнера живут, пока жив контейнер: после перезапуска пода они пропадут. Постоянную конфигурацию кладут в ConfigMap или том.</p>', '<p>Changes in a container filesystem live as long as the container: after a Pod restart they are gone. Permanent configuration goes into a ConfigMap or a volume.</p>', '<p>Konteyner fayl tizimidagi o‘zgarishlar konteyner yashaguncha yashaydi: pod qayta ishga tushsa, yo‘qoladi. Doimiy konfiguratsiya ConfigMap yoki tomga qo‘yiladi.</p>'),
    };
  });
  T('vi/busybox', (p) => {
    const n = p.ns();
    const s = p.int(2, 3);
    const k = p.int(2, 3);
    const base = ['[main]', 'port=8080', 'workers=4', 'timeout=30', 'log=info'];
    const rows = base.slice(0, s - 1).concat(Array.from({ length: k }, (_, i) => 'debug_' + (i + 1) + '=on'), base.slice(s - 1));
    const file = '/etc/app/main.ini';
    return {
      lvl: 1,
      title: L('vi: удалить строки со счётом', 'vi: delete lines with a count', 'vi: son bilan qatorlarni o‘chirish'),
      story: '<p>' + L('В поде ', 'In Pod ', '') + code('box') + L(' (namespace ', ' (namespace ', ' podida (namespace ') + code(n) + L(') удалите из ', ') remove from ', ') ') + code(file) + L(' все строки ', ' all the ', ' faylidan barcha ') + code('debug_*') + L(' (они идут подряд со строки ', ' lines (consecutive from line ', ' qatorlarini o‘chiring (ular ') + s + L(').', ').', '-qatordan ketma-ket).') + '</p>',
      box: { ns: n, pod: 'box' },
      file,
      before: lines(rows),
      after: lines(base),
      steps: [[s + 'G' + k + 'dd', L('к строке ' + s + ' и удалить ' + k, 'to line ' + s + ' and delete ' + k, s + '-qatorga va ' + k + ' tasini o‘chirish')], [':wq<CR>', S.wq()]],
      hint: L('Счёт работает и в BusyBox vi: ' + kbd(s + 'G') + ', затем ' + kbd(k + 'dd') + '. Или командой Ex: ' + kbd(':' + s + ',' + (s + k - 1) + 'd') + '.', 'Counts work in BusyBox vi too: ' + kbd(s + 'G') + ', then ' + kbd(k + 'dd') + '. Or an Ex command: ' + kbd(':' + s + ',' + (s + k - 1) + 'd') + '.', 'Son BusyBox vi’da ham ishlaydi: ' + kbd(s + 'G') + ', so‘ng ' + kbd(k + 'dd') + '. Yoki Ex buyrug‘i: ' + kbd(':' + s + ',' + (s + k - 1) + 'd') + '.'),
      explain: L('<p>BusyBox vi не показывает номера строк по умолчанию — <code>:set number</code> работает и в нём. Позиция видна в строке состояния: «строка/всего».</p>', '<p>BusyBox vi hides line numbers by default — <code>:set number</code> works there too. The position shows in the status line as “line/total”.</p>', '<p>BusyBox vi odatda qator raqamlarini ko‘rsatmaydi — <code>:set number</code> unda ham ishlaydi. Joylashuv holat qatorida «qator/jami» ko‘rinishida.</p>'),
    };
  });
  T('vi/busyedit', (p) => {
    const n = p.ns();
    const [o, nw] = p.pick([['http://old-api:8080', 'http://api.' + n + '.svc'], ['db-old.local:5432', 'db.' + n + '.svc:5432']]);
    const file = '/etc/app/endpoints.conf';
    const rows = ['primary=' + o, 'fallback=' + o, 'health=' + o + '/healthz', 'timeout=5'];
    return {
      lvl: 2,
      title: L('BusyBox vi: :%s во всём файле', 'BusyBox vi: :%s in the whole file', 'BusyBox vi: butun faylda :%s'),
      story: '<p>' + L('В поде ', 'In Pod ', '') + code('box') + L(' (namespace ', ' (namespace ', ' podida (namespace ') + code(n) + L(') замените в ', ') replace in ', ') ') + code(file) + L(' все ', ' every ', ' faylidagi barcha ') + code(o) + L(' на ', ' with ', ' ni ') + code(nw) + L(' — одной командой.', ' — with one command.', ' ga almashtiring — bitta buyruq bilan.') + '</p>',
      box: { ns: n, pod: 'box' },
      file,
      before: lines(rows),
      after: lines(rows.map((l) => l.split(o).join(nw))),
      steps: [[':%s#' + o + '#' + nw + '#g<CR>', L('разделитель — # (первый символ после s), поиск буквальный: точку и слэш экранировать не нужно', 'the delimiter is # (the first character after s); the search is literal: no escaping for dots and slashes', 'ajratuvchi — # (s dan keyingi birinchi belgi), qidiruv so‘zma-so‘z: nuqta va slashni ekranlash shart emas')], [':wq<CR>', S.wq()]],
      hint: L('Замена — ' + kbd(':%s/старое/новое/g') + '. В тексте есть «/», поэтому возьмите другой разделитель: ' + kbd(':%s#старое#новое#g') + '.', 'Substitute with ' + kbd(':%s/old/new/g') + '. The text contains “/”, so pick another delimiter: ' + kbd(':%s#old#new#g') + '.', 'Almashtirish — ' + kbd(':%s/eski/yangi/g') + '. Matnda «/» bor, shuning uchun boshqa ajratuvchi oling: ' + kbd(':%s#eski#yangi#g') + '.'),
      explain: L('<p>Обычная сборка BusyBox vi ищет и заменяет <b>буквально</b>: точка — это точка, а обратная косая черта — просто символ, поэтому <code>\\/</code> не сработает. Разделитель — любой символ после <code>s</code>. В vim шаблон — регулярное выражение: там <code>.</code> — любой символ, и для точного совпадения точку экранируют (<code>\\.</code>).</p>', '<p>The default BusyBox vi build searches and substitutes <b>literally</b>: a dot is a dot and a backslash is just a character, so <code>\\/</code> will not work. The delimiter is any character after <code>s</code>. In vim the pattern is a regular expression: <code>.</code> matches any character, so escape it (<code>\\.</code>) for an exact match.</p>', '<p>BusyBox vi’ning odatiy yig‘masi <b>so‘zma-so‘z</b> qidiradi va almashtiradi: nuqta — bu nuqta, teskari slash — oddiy belgi, shuning uchun <code>\\/</code> ishlamaydi. Ajratuvchi — <code>s</code> dan keyingi istalgan belgi. vim’da namuna — muntazam ifoda: <code>.</code> — istalgan belgi, aniq moslik uchun nuqtani ekranlang (<code>\\.</code>).</p>'),
    };
  });
  T('vi/busyedit', (p) => {
    const n = p.ns();
    const msg = p.pick(['ok', 'ready', 'maintenance']);
    const file = '/etc/app/status.json';
    const rows = ['{', '  "service": "' + p.app() + '",', '  "status": "starting up, please wait",', '  "version": 3', '}'];
    const after = rows.map((l) => (l.startsWith('  "status"') ? '  "status": "' + msg + '",' : l));
    return {
      lvl: 2,
      title: L('BusyBox vi: без ci" — через f и ct', 'BusyBox vi: no ci" — use f and ct', 'BusyBox vi: ci" siz — f va ct bilan'),
      story: '<p>' + L('В поде ', 'In Pod ', '') + code('box') + L(' (namespace ', ' (namespace ', ' podida (namespace ') + code(n) + L(') замените значение ', ') replace the ', ') ') + code('status') + L(' в ', ' value in ', ' qiymatini ') + code(file) + L(' на ', ' with ', ' da ') + code('"' + msg + '"') + L('. В BusyBox vi нет текстовых объектов (', '. BusyBox vi has no text objects (', ' ga almashtiring. BusyBox vi’da matn obyektlari yo‘q (') + code('ci"') + L(' не сработает) — обойдитесь движениями.', ' will not work) — make do with motions.', ' ishlamaydi) — harakatlar bilan bajaring.') + '</p>',
      box: { ns: n, pod: 'box' },
      file,
      before: lines(rows),
      after: lines(after),
      steps: [['/status<CR>', L('к строке', 'to the line', 'qatorga')], ['2f"l', L('курсор на слове status: вторая кавычка правее — перед значением', 'the cursor is on “status”: the second quote to the right is before the value', 'kursor status so‘zida: o‘ngdagi ikkinchi qo‘shtirnoq — qiymat oldida')], ['ct"' + msg + '<Esc>', L('ct" — изменить до кавычки', 'ct" — change up to the quote', 'ct" — qo‘shtirnoqqacha o‘zgartirish')], [':wq<CR>', S.wq()]],
      hint: L(kbd('f"') + ' — к кавычке (со счётом — ко второй: ' + kbd('2f"') + '), ' + kbd('ct"') + ' — изменить текст до следующей кавычки.', kbd('f"') + ' goes to a quote (with a count, to the second: ' + kbd('2f"') + '), ' + kbd('ct"') + ' changes the text up to the next quote.', kbd('f"') + ' — qo‘shtirnoqqa (son bilan — ikkinchisiga: ' + kbd('2f"') + '), ' + kbd('ct"') + ' — keyingi qo‘shtirnoqqacha matnni o‘zgartirish.'),
      explain: L('<p>Движения <kbd>f</kbd>/<kbd>t</kbd> с операторами есть и в самом старом vi — это универсальный приём, когда текстовых объектов нет. В vim то же короче: <kbd>ci"</kbd>.</p>', '<p><kbd>f</kbd>/<kbd>t</kbd> motions with operators exist even in the oldest vi — the universal trick when there are no text objects. In vim it is shorter: <kbd>ci"</kbd>.</p>', '<p>Operatorli <kbd>f</kbd>/<kbd>t</kbd> harakatlari eng eski vi’da ham bor — matn obyektlari bo‘lmaganda universal usul. vim’da qisqaroq: <kbd>ci"</kbd>.</p>'),
    };
  });
  T('vi/busyedit', (p) => {
    const n = p.ns();
    const k = p.int(3, 4);
    const rows = ['# feature flags'];
    for (let i = 1; i <= k; i++) rows.push('flag_' + i + '=false');
    rows.push('# end');
    const file = '/etc/app/flags.conf';
    return {
      lvl: 2,
      title: L('BusyBox vi: повтор правки точкой', 'BusyBox vi: repeat a change with dot', 'BusyBox vi: nuqta bilan takrorlash'),
      story: '<p>' + L('В поде ', 'In Pod ', '') + code('box') + L(' (namespace ', ' (namespace ', ' podida (namespace ') + code(n) + L(') включите все флаги в ', ') turn on every flag in ', ') ') + code(file) + ': ' + code('false') + ' → ' + code('true') + L(' — одну правку руками, остальные точкой.', ' — one change by hand, the rest with dot.', ' — bittasini qo‘lda, qolganini nuqta bilan.') + '</p>',
      box: { ns: n, pod: 'box' },
      file,
      before: lines(rows),
      after: lines(rows.map((l) => l.replace('=false', '=true'))),
      steps: [['/false<CR>cwtrue<Esc>', L('первая правка', 'the first change', 'birinchi o‘zgarish')], ['n.'.repeat(k - 1), L('n и . — следующее совпадение и повтор', 'n and . — next match and repeat', 'n va . — keyingi moslik va takror')], [':wq<CR>', S.wq()]],
      hint: L('Точка и ' + kbd('n') + ' работают в BusyBox vi так же, как в vim.', 'Dot and ' + kbd('n') + ' work in BusyBox vi just like in vim.', 'Nuqta va ' + kbd('n') + ' BusyBox vi’da vim’dagidek ishlaydi.'),
      explain: L('<p>Повтор точкой — из оригинального vi, поэтому он есть везде. А вот вернуть отменённое нельзя: <kbd>u</kbd> в BusyBox vi отменяет шаг за шагом, но <kbd>Ctrl+R</kbd> там лишь перерисовывает экран.</p>', '<p>Dot-repeat comes from the original vi, so it is everywhere. But you cannot redo: <kbd>u</kbd> in BusyBox vi undoes step by step, while <kbd>Ctrl+R</kbd> only redraws the screen.</p>', '<p>Nuqta bilan takrorlash asl vi’dan, shuning uchun hamma joyda bor. Ammo bekor qilinganni qaytarib bo‘lmaydi: BusyBox vi’da <kbd>u</kbd> qadamma-qadam bekor qiladi, <kbd>Ctrl+R</kbd> esa faqat ekranni qayta chizadi.</p>'),
    };
  });

  /* =================================================================================
   * Сборка задачи по id
   * ================================================================================= */
  const MIN = [0, 2, 4, 6];
  const CACHE = new Map();
  const golfOf = (sol) => sol.reduce((s, l) => {
    const m = /^# vim: (.*?)(?: ## .*)?$/.exec(l);
    return m && K.Vim ? s + K.Vim.parseKeys(m[1]).length : s;
  }, 0);
  /** Из описания шаблона — задача эмулятора. */
  function build(id, target, spec) {
    const lvl = spec.lvl || 1;
    const fileMode = spec.file !== undefined && spec.after !== undefined;
    const inBox = !!spec.box;
    const open = spec.openFile || spec.file;
    let story = spec.story;
    let setup = spec.setup || (() => {});
    let checks = (spec.checks || []).slice();
    let sol = spec.sol ? spec.sol.slice() : [];
    if (fileMode) {
      const f = spec.file;
      if (!spec.noDiff) story += diffHtml(f, spec.before, spec.after);
      const base = setup;
      if (inBox) {
        const b = spec.box;
        setup = (c) => {
          base(c);
          box(c, b.ns, b.pod, spec.before === null ? {} : { [f]: spec.before });
        };
        checks = [[L('Файл ' + f + ' в контейнере — как в задании', 'File ' + f + ' in the container matches the task', 'Konteynerdagi ' + f + ' fayli topshiriqdagidek'), sameIn(b.ns, b.pod, f, spec.after)], [L('Изменения сохранены в vi', 'Changes saved in vi', 'O‘zgarishlar vi’da saqlangan'), viEdited(b.ns, b.pod, f)]].concat(checks);
        sol = ['kubectl exec -it ' + b.pod + ' -n ' + b.ns + ' -- vi ' + f];
      } else {
        setup = (c) => {
          base(c);
          if (spec.before !== null) write(c, f, spec.before);
          else fsOf(c).mkdir(f.replace(/\/[^/]+$/, '') || '/');
        };
        checks = [[L('Файл ' + f + ' — как в задании', 'File ' + f + ' matches the task', f + ' fayli topshiriqdagidek'), same(f, spec.after)], [L('Изменения сохранены в vim', 'Changes saved in vim', 'O‘zgarishlar vim’da saqlangan'), edited(f)]].concat(checks);
        sol = (spec.before2 || []).concat(['vim ' + open]);
      }
      for (const [k, cm] of spec.steps) sol.push('# vim: ' + k + (cm ? ' ## ' + cm : ''));
      sol = sol.concat(spec.after2 || []);
    }
    const hints = [];
    if (fileMode) hints.push(inBox ? L('Откройте файл в контейнере: ', 'Open the file in the container: ', 'Faylni konteynerda oching: ') + VIH(spec.box.ns, spec.box.pod, spec.file) + '.' : L('Откройте файл: ', 'Open the file: ', 'Faylni oching: ') + code('vim ' + open) + L('. Справка в эмуляторе — кнопка «Шпаргалка» над экраном vim или ', '. In the emulator, help is the “Cheat sheet” button above the vim screen or ', '. Emulyatorda yordam — vim ekrani ustidagi «Shpargalka» tugmasi yoki ') + code(':help') + '.');
    else if (sol[0] && /^(vim|kubectl edit) /.test(sol[0])) hints.push(L('Начните с команды ', 'Start with ', 'Buyruqdan boshlang: ') + code(sol[0]) + '.');
    if (spec.hint) hints.push(spec.hint);
    const t = {
      id,
      track: 'vim',
      drill: target,
      path: short(target),
      vim: inBox ? 'vi' : 'vim',
      chapter: null,
      level: lvl,
      minutes: spec.min || MIN[lvl],
      title: spec.title,
      story,
      setup,
      checks: checks.map(([text, test]) => ({ text, src: text, test })),
      hints,
      solution: sol,
      explain: spec.explain || '',
      golf: golfOf(sol),
      // файл задания и его нужный вид — для пробы «Следующего шага» в редакторе
      vfile: fileMode ? { path: spec.file, after: spec.after, box: inBox ? spec.box : null } : null,
    };
    t._src = { title: t.title, story: t.story, hints: t.hints.slice() };
    return t;
  }
  /** Все шаблоны цели: свои и тем внутри неё. */
  function pool(id) {
    const t = BY[id];
    if (!t) return [];
    const ids = [id].concat(t.subs);
    return ids.flatMap((x) => (TPL[x] || []).map((fn, k) => ({ target: x, k })));
  }
  function task(id) {
    const key = lang() + '|' + id;
    if (CACHE.has(key)) return CACHE.get(key);
    const m = /^vd:([a-z]+(?:\/[a-z]+)?):(\d+):(\d+)$/.exec(String(id || ''));
    if (!m || !TPL[m[1]] || !TPL[m[1]][+m[2]]) return null;
    const spec = TPL[m[1]][+m[2]](picker(+m[3] * 7919 + +m[2] * 104729 + m[1].length));
    const t = build(id, m[1], spec);
    CACHE.set(key, t);
    if (CACHE.size > 400) CACHE.delete(CACHE.keys().next().value);
    return t;
  }

  /** Сеанс тренажёра: как в drills.js — по кругу между темами, проходной 80 %. */
  const PASS = 80;
  function session(id, seed, n) {
    const all = pool(id);
    if (!all.length) throw new Error('no tasks for ' + id);
    const p = picker(seed >>> 0 || 1);
    const size = n || (BY[id].subs.length ? 8 : 5);
    const groups = new Map();
    for (const x of p.shuffle(all)) (groups.get(x.target) || groups.set(x.target, []).get(x.target)).push(x);
    const order = [];
    const lists = p.shuffle([...groups.values()]);
    while (order.length < all.length) for (const g of lists) if (g.length) order.push(g.shift());
    const pick = [];
    for (let i = 0; pick.length < size; i++) {
      const x = order[i % order.length];
      pick.push('vd:' + x.target + ':' + x.k + ':' + p.int(1, 99999));
    }
    const minutes = Math.max(5, Math.ceil((pick.reduce((s, x) => s + task(x).minutes, 0) * 1.25) / 5) * 5);
    return { track: 'vim', drill: id, ids: pick, minutes, pass: PASS };
  }
  /** Подготовить кластер: журналы редакторов и kubectl — с чистого листа. */
  function prepare(t, seed) {
    const c = K.tasks.prepare(t, seed);
    if (c.sim) {
      c.sim.vimlog = [];
      c.sim.kclog = [];
    }
    return c;
  }
  /**
   * Выполнить решение (тесты, проверка заданий ИИ): строки — команды терминала,
   * «# vim: клавиши ## пояснение» — ввод в открытый редактор (vim, BusyBox vi, kubectl edit).
   */
  function solve(c, t) {
    const term = new K.Term(c);
    const log = [];
    let ed = null;
    const close = () => {
      if (ed && ed.q.type === 'edit') {
        const r = ed.q.save(ed.q.io.read(ed.q.path));
        log.push('[kubectl edit] ' + (r.done || r.reopen || ''));
      }
      ed = null;
    };
    for (const line of t.solution) {
      const m = /^# vim: (.*?)(?: ## .*)?$/.exec(line);
      if (m) {
        if (!ed) {
          log.push('! keys without an editor: ' + m[1]);
          continue;
        }
        ed.v.feed(m[1]);
        log.push('[' + (ed.v.kind === 'busybox' ? 'vi' : 'vim') + '] ' + m[1]);
        if (ed.v.closed) close();
        continue;
      }
      if (ed) close();
      const r = term.exec(line);
      log.push('$ ' + line + '\n' + r.chunks.map((x) => x.s).join(''));
      const q = r.interactive;
      if (q && q.type === 'edit') {
        q.io.write(q.path, q.text);
        ed = { q, v: new K.Vim({ path: q.path, text: q.text, io: q.io, rows: 30, cols: 100 }) };
      } else if (q && q.type === 'file' && q.editor === 'busybox' && K.BusyVi) {
        ed = { q, v: new K.BusyVi({ files: q.files, io: q.io, rows: 30, cols: 100, readonly: q.readonly, cmds: q.cmds, version: q.version }) };
      } else if (q && q.type === 'file') {
        const v = new K.Vim({ path: q.name != null ? q.name : q.path, text: q.text, isNew: q.isNew, io: q.io, rows: 30, cols: 100, line: q.line, readonly: q.readonly });
        for (const cmd of q.cmds || []) v.ex(cmd);
        ed = { q, v };
      } else if (q && (q.type === 'exec' || q.type === 'attach')) term.enterPod(q);
      c.tick(3);
    }
    if (ed) close();
    c.tick(30);
    return log;
  }

  /* =================================================================================
   * Задания от ИИ: «файл до, файл после, клавиши». Эмулятор открывает файл в настоящем
   * vim (BusyBox vi — для тем vi), нажимает клавиши ИИ и сверяет результат с «после»;
   * затем прогоняет готовую задачу в кластере. Не сошлось — ИИ получает разницу и исправляет.
   * ================================================================================= */
  const AI_SIZES = [3, 5, 8];
  const AI_LEVELS = [[0, L('Смешанная', 'Mixed', 'Aralash')], [1, L('★ базовая', '★ basic', '★ boshlang‘ich')], [2, L('★★ средняя', '★★ intermediate', '★★ o‘rta')], [3, L('★★★ сложная', '★★★ advanced', '★★★ murakkab')]];
  const AI_MAX_SETS = 40;
  const AI_PART = 4;
  const str = { type: 'string' };
  const VTASK = { type: 'object', properties: { title: str, level: { type: 'integer', enum: [1, 2, 3] }, minutes: { type: 'integer' }, topic: str, story: str, file: str, before: str, after: str, keys: str, hints: { type: 'array', items: str }, explain: str }, required: ['title', 'level', 'minutes', 'topic', 'story', 'file', 'before', 'after', 'keys', 'hints', 'explain'], additionalProperties: false };
  const VSCHEMA = { type: 'object', properties: { tasks: { type: 'array', items: VTASK } }, required: ['tasks'], additionalProperties: false };
  const LIM = { title: 120, story: 2500, file: 120, text: 60 * 120, keys: 800, hint: 600, explain: 2000, topic: 200 };
  const isVi = (id) => /^vi(\/|$)/.test(id);
  function aiLevels(count, level) {
    if (level) return new Array(count).fill(level);
    const hard = Math.max(1, Math.round(count * 0.2));
    const base = Math.max(1, Math.round(count * 0.4));
    return new Array(count).fill(2).map((x, i) => (i < base ? 1 : i >= count - hard ? 3 : 2));
  }
  const plain = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  function examplesText(id) {
    const out = [];
    const seen = new Set();
    for (const x of pool(id)) {
      if (out.length >= 3 || seen.has(x.target + x.k)) continue;
      seen.add(x.target + x.k);
      const spec = TPL[x.target][x.k](picker(7));
      if (spec.file === undefined || spec.after === undefined || spec.before === null || spec.noDiff || spec.checks || spec.setup) continue;
      out.push(JSON.stringify({ title: spec.title, level: spec.lvl || 1, minutes: spec.min || MIN[spec.lvl || 1], topic: title(x.target), story: plain(spec.story), file: spec.file, before: spec.before, after: spec.after, keys: spec.steps.map((s) => s[0]).join(''), hints: [plain(spec.hint || '')], explain: plain(spec.explain || '') }));
    }
    return out.join('\n');
  }
  const LANGNAME = () => L('по-русски', 'in English', 'o‘zbek tilida (lotin yozuvida, o‘ va g‘ — U+2018)');
  function aiSystem(id) {
    const vi = isVi(id);
    const topics = (BY[id].subs.length ? BY[id].subs : [id]).map((s) => '- ' + title(s) + ': ' + cheat(s).map(([k, d]) => k + ' (' + d + ')').join('; ')).join('\n');
    return [
      'Ты составляешь задания для тренажёра ' + (vi ? 'BusyBox vi в контейнере' : 'vim') + ' на сайте «DevOps по косточкам» (подготовка к CKA/CKS). Каждое задание — правка одного текстового файла: ученик открывает файл в редакторе и должен получить точно заданный результат. Проверяет программа: файл посимвольно сравнивается с полем after. Пиши тексты ' + LANGNAME() + '.',
      '',
      vi
        ? 'РЕДАКТОР — BusyBox vi 1.36 (образ busybox). Есть: i a o O I A, Esc, h j k l w b e W B E 0 ^ $ gg G NG f F t T ; , %, x X r R ~ J dd D C cw cc dw d$ yy p P ., u (отмена по шагам, повтора Ctrl+R нет), /шаблон ? n N, :N, :s и :%s/a/b/g, :N,Md, :w :wq :x :q! ZZ, счёт перед командами. Поиск и :s — БУКВАЛЬНЫЕ (сборка без регулярных выражений): точка — это точка, \\ — просто символ; разделитель в :s — любой символ после s (:%s#a/b#c#g). НЕТ: текстовых объектов (ciw, ci"), визуального режима и Ctrl+V, :g, :v, :sort, :norm, макросов q/@, Ctrl+A, регистров "a — не используй их.'
        : 'РЕДАКТОР — Vim 9.1 с defaults.vim (как на Ubuntu 24.04): все обычные команды, текстовые объекты, визуальный режим и Ctrl+V-блоки, регистры, макросы q/@, точка, Ctrl+A/Ctrl+X, :s с \\( \\) \\< \\> \\v, :g :v :sort :m :t :norm :r :w с диапазонами, :set. Для файлов .yaml/.yml включены expandtab и shiftwidth=2 (ftplugin), для остальных — shiftwidth=8 и табы. fileformats=unix,dos: файл, где все строки кончаются CR LF, открывается как [dos].',
      '',
      'ТЕМЫ И КОМАНДЫ ТРЕНАЖЁРА:',
      topics,
      '',
      'ФОРМАТ. Ответ — JSON по схеме, поле tasks — массив заданий. Поля задания:',
      '- title — короткое название (не «Задание 1»); level 1–3; minutes — честная оценка (обычно 2–6); topic — какая команда vim отрабатывается, например «ci\\" и точка».',
      '- story — условие: какой файл открыть, что именно должно получиться и, по желанию, какой приём отработать. Абзацы через пустую строку, имена и команды в `обратных кавычках`, **важное** выделяй. Не пиши готовую последовательность клавиш целиком.',
      '- file — абсолютный путь файла ' + (vi ? 'в контейнере (каталог /etc/app/ или /tmp/)' : 'на узле (каталог /root/)') + ', например ' + (vi ? '/etc/app/app.conf' : '/root/app.yaml') + '. Тема — DevOps: YAML-манифесты Kubernetes, конфиги, .env, логи, скрипты.',
      '- before — полный текст файла до правки (3–40 строк), after — полный текст после. Оба кончаются переводом строки. Разница должна требовать именно отрабатываемых команд.',
      '- keys — эталонные нажатия в нотации vim от момента открытия файла (курсор в строке 1, столбце 1, обычный режим) до выхода: <Esc>, <CR>, <C-v>, <C-a>, <C-x>, <C-r>, <Tab>, <BS>. Обязательно заканчивай записью и выходом (:wq<CR>). Эмулятор нажмёт эти клавиши в настоящем редакторе и сравнит файл с after — должно совпасть до символа, включая пробелы в конце строк.',
      '- hints — 1–3 подсказки по нарастающей (последняя может назвать команду); explain — разбор: почему эти команды, чем удобны на экзамене, альтернатива.',
      'Сложность: 1 — одна-две простые команды; 2 — комбинация (оператор + движение или объект, счёт, точка, диапазон); 3 — макрос, группы в :s, блоки, несколько шагов.',
      '',
      'ПРИМЕРЫ ЗАДАНИЙ ЭТОЙ ТЕМЫ (форма и уровень; не повторяй их):',
      examplesText(id),
    ].join('\n');
  }
  function aiRequest(id, order, recent) {
    const lv = aiLevels(order.count, order.level);
    const nm = title(id);
    const lines0 = [
      L('Составь ' + order.count + ' ' + K.gen.plural(order.count, 'задание', 'задания', 'заданий') + ' для тренажёра по теме «' + nm + '».', 'Make ' + order.count + ' ' + (order.count === 1 ? 'task' : 'tasks') + ' for the trainer on “' + nm + '”.', '«' + nm + '» mavzusi bo‘yicha trenajyor uchun ' + order.count + ' ta topshiriq tuzing.'),
      L('Сложность: ', 'Difficulty: ', 'Murakkablik: ') + (order.level ? order.level : L('смешанная — по порядку ', 'mixed — in order ', 'aralash — tartib bo‘yicha ') + lv.join(', ')) + '.',
      L('Каждое задание — свой приём: разные команды, файлы и ситуации из работы DevOps.', 'Each task practises its own technique: different commands, files and DevOps situations.', 'Har bir topshiriq — o‘z usuli: turli buyruqlar, fayllar va DevOps vaziyatlari.'),
    ];
    if (recent && recent.length) lines0.push(L('Не повторяй уже заказанные: ', 'Do not repeat earlier ones: ', 'Oldingilarni takrorlama: ') + recent.slice(-20).map((x) => '«' + x + '»').join(', ') + '.');
    if (order.note && order.note.trim()) lines0.push('', L('Пожелания ученика: ', 'Learner’s wishes: ', 'O‘quvchi istaklari: ') + order.note.trim());
    return lines0.join('\n');
  }
  function aiMessages(id, request, part) {
    let user = String(request || '').slice(0, 4000);
    if (part && part.of > 1) user += '\n\nЗаказ делится на части. Сейчас пришли только часть ' + (part.k + 1) + ' из ' + part.of + ': ' + part.levels.length + ' шт., сложность по порядку ' + part.levels.join(', ') + '. ' + (part.k === 0 ? 'В этой части — основные приёмы темы.' : 'В этой части — более редкие команды и ловушки; не повторяй основные.');
    else if (part) user += '\n\nСложность заданий по порядку: ' + part.levels.join(', ') + '.';
    return [{ role: 'system', content: aiSystem(id) }, { role: 'user', content: user }];
  }
  function aiFixMessages(id, request, raw, errors) {
    return [{ role: 'system', content: aiSystem(id) }, { role: 'user', content: String(request || '').slice(0, 2500) + '\n\nТы прислал задание, но эмулятор его не принял:\n' + JSON.stringify(raw).slice(0, 9000) + '\n\nЧто не так (результат прогона в настоящем редакторе):\n- ' + errors.slice(0, 10).map((e) => String(e).slice(0, 500)).join('\n- ') + '\n\nИсправь задание (before, after или keys) и пришли его одно в поле tasks.' }];
  }
  function aiParse(text) {
    const s = String(text || '').trim().replace(/^```(?:json)?\s*/, '').replace(/```\s*$/, '');
    const j = JSON.parse(s);
    const list = Array.isArray(j) ? j : j && Array.isArray(j.tasks) ? j.tasks : null;
    if (!list) throw new SyntaxError('no tasks field');
    return list;
  }
  const isStr = (x) => typeof x === 'string';
  /** Ответ модели → описание задания {spec, errors}. */
  function aiSanitize(raw, level, id) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const errors = [];
    const s = (x, n) => (isStr(x) ? x.slice(0, n) : '');
    const nl = (x) => (x && !x.endsWith('\n') ? x + '\n' : x);
    const spec = {
      title: s(r.title, LIM.title).trim(),
      level: [1, 2, 3].includes(r.level) ? r.level : level || 2,
      minutes: Math.max(2, Math.min(20, Math.round(Number(r.minutes) || 4))),
      topic: s(r.topic, LIM.topic).trim(),
      story: s(r.story, LIM.story).trim(),
      file: s(r.file, LIM.file).trim(),
      before: nl(s(r.before, LIM.text)),
      after: nl(s(r.after, LIM.text)),
      keys: s(r.keys, LIM.keys).replace(/\r?\n/g, ''),
      hints: (Array.isArray(r.hints) ? r.hints : []).filter(isStr).slice(0, 3).map((h) => h.slice(0, LIM.hint)),
      explain: s(r.explain, LIM.explain).trim(),
      vi: isVi(id || ''),
    };
    if (!spec.title) errors.push('title пустой');
    if (!spec.story) errors.push('story пустой');
    const dir = spec.vi ? /^\/(etc\/app|tmp)\/[\w.-]+$/ : /^\/root\/[\w.-]+$/;
    if (!dir.test(spec.file)) errors.push('file: нужен путь вида ' + (spec.vi ? '/etc/app/имя или /tmp/имя' : '/root/имя') + ' (буквы, цифры, точка, дефис)');
    if (!spec.before.trim()) errors.push('before пустой');
    if (spec.before === spec.after) errors.push('before и after совпадают — править нечего');
    if (spec.before.split('\n').length > 61 || spec.after.split('\n').length > 61) errors.push('файл длиннее 60 строк');
    if (!spec.keys) errors.push('keys пустой');
    return { spec, errors };
  }
  /** Нажать клавиши в редакторе на файле в памяти: {text, closed, msg}. */
  function runKeys(spec) {
    const files = { [spec.file]: spec.before };
    const io = {
      cwd: spec.vi ? '/' : '/root',
      home: '/root',
      env: {},
      read: (p) => (files[p] === undefined ? null : files[p]),
      exists: (p) => files[p] !== undefined,
      isDir: (p) => /^\/(root|tmp|etc\/app|etc)?$/.test(p.replace(/\/$/, '')),
      list: () => [],
      canWrite: () => null,
      write: (p, t) => {
        files[p] = t;
        return null;
      },
      shell: () => ({ out: '', code: 0 }),
    };
    let v;
    try {
      v = spec.vi ? new K.BusyVi({ files: [spec.file], io, rows: 30, cols: 100 }) : new K.Vim({ path: spec.file, text: spec.before, io, rows: 30, cols: 100 });
      v.feed(spec.keys);
    } catch (e) {
      return { text: files[spec.file], closed: false, err: String(e.message || e) };
    }
    return { text: files[spec.file], closed: !!v.closed };
  }
  /** Задача тренажёра из описания ИИ. */
  function aiCompile(spec, meta) {
    const steps = [[spec.keys, '']];
    const t = build(meta.id, meta.drill, {
      lvl: spec.level,
      min: spec.minutes,
      title: spec.title,
      story: K.gen.richHtml(spec.story),
      file: spec.file,
      before: spec.before,
      after: spec.after,
      steps,
      box: spec.vi ? { ns: 'default', pod: 'box' } : null,
      hint: '',
      explain: spec.explain ? K.gen.richHtml(spec.explain) : '',
    });
    t.hints = t.hints.concat(spec.hints.map(K.gen.richHtml));
    t._src.hints = t.hints.slice();
    t.ai = true;
    t.topic = spec.topic;
    t.set = meta.set || null;
    t.spec = spec;
    return t;
  }
  /** Проверить задание ИИ: клавиши в редакторе, затем вся задача в кластере. {ok, spec, errors, raw}. */
  function aiCheck(raw, id, level) {
    const z = aiSanitize(raw, level, id);
    if (z.errors.length) return { ok: false, spec: z.spec, errors: z.errors, raw };
    const spec = z.spec;
    const errors = [];
    const r = runKeys(spec);
    if (r.err) errors.push('редактор остановился с ошибкой: ' + r.err);
    else if (!r.closed) errors.push('после keys редактор не закрыт — в конце нужен :wq<CR> (и выход из вставки <Esc> перед ним)');
    const cmp = compare(r.text, spec.after, spec.file);
    if (cmp !== true) errors.push('после keys файл не совпадает с after: ' + cmp);
    if (!errors.length) {
      try {
        const t = aiCompile(spec, { id: 'check', drill: id });
        const c = prepare(t, 11);
        const before = K.tasks.runChecks(c, t);
        if (before.every((x) => x.ok)) errors.push('после подготовки все проверки уже проходят');
        solve(c, t);
        K.tasks.runChecks(c, t).forEach((x) => {
          if (!x.ok) errors.push('после решения в кластере не проходит «' + x.text + '»: ' + x.why);
        });
      } catch (e) {
        errors.push('прогон в эмуляторе: ' + (e.message || e));
      }
    }
    return { ok: !errors.length, spec, errors, raw };
  }
  function aiFill(id, levels, seed, not) {
    const p = picker(seed >>> 0 || 1);
    const all = p.shuffle(pool(id));
    const taken = new Set(not || []);
    const lvl = new Map(all.map((x) => [x, task('vd:' + x.target + ':' + x.k + ':1').level]));
    return levels.map((lv) => {
      const best = all.filter((x) => !taken.has(x.target + ':' + x.k)).sort((a, b) => Math.abs(lvl.get(a) - lv) - Math.abs(lvl.get(b) - lv))[0] || all[0];
      taken.add(best.target + ':' + best.k);
      return 'vd:' + best.target + ':' + best.k + ':' + p.int(1, 99999);
    });
  }
  function aiSession(set, byId) {
    const ids = set.items.map((x) => x.id).concat(set.fill || []);
    const minutes = Math.max(5, Math.ceil((ids.reduce((s, x) => s + ((byId(x) || {}).minutes || 4), 0) * 1.25) / 5) * 5);
    return { track: 'vim', drill: set.drill, ids, minutes, pass: PASS, order: set.id };
  }
  /** Наборы из хранилища — недоверенные данные. */
  function aiClean(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const s of raw) {
      if (!s || typeof s !== 'object' || !BY[s.drill] || typeof s.id !== 'string' || !/^vs[a-z0-9]+$/.test(s.id) || !Array.isArray(s.items)) continue;
      const items = [];
      for (const it of s.items) {
        if (!it || typeof it.id !== 'string' || !/^vai-[a-z0-9]+-\d+$/.test(it.id) || !it.spec) continue;
        const z = aiSanitize(it.spec, 2, s.drill);
        if (z.errors.length) continue;
        items.push({ id: it.id, spec: z.spec, fixed: !!it.fixed });
      }
      const fill = Array.isArray(s.fill) ? s.fill.filter((x) => typeof x === 'string' && task(x)) : [];
      if (!items.length) continue;
      out.push({ id: s.id, at: Number(s.at) || 0, drill: s.drill, level: [0, 1, 2, 3].includes(s.level) ? s.level : 0, count: Number(s.count) || items.length, note: typeof s.note === 'string' ? s.note.slice(0, 1500) : '', items, fill, dropped: Number(s.dropped) || 0 });
    }
    return out.slice(-AI_MAX_SETS);
  }

  K.vimdrills = {
    family: 'vim', prefix: 'vd', setPrefix: 'vs', itemPrefix: 'vai', TARGETS, BY, TPL, PASS, title, label, short, groups, cheat, pool, task, session, prepare, solve, compare, diffHtml,
    AI_SIZES, AI_LEVELS, AI_MAX_SETS, AI_PART, aiLevels, aiSystem, aiRequest, aiMessages, aiFixMessages, aiParse, SCHEMA: VSCHEMA, aiSanitize, aiCheck, aiCompile, aiFill, aiSession, aiClean, runKeys,
  };
})(typeof window !== 'undefined' ? window : globalThis);
