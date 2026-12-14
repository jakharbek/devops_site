/* =====================================================================================
 * DV — «DevOps по косточкам»: ядро веб-части сайта.
 *
 * Все модули — обычные (не ES-модули) скрипты, которые добавляют свои части в глобальный
 * объект DV. Так страницы работают и по http://, и при открытии файла с диска (file://).
 * В Node.js тот же код подключается через require() для тестов (объект — globalThis.DV).
 *
 * Здесь: языки и тексты интерфейса, утилиты, построитель DOM, событийная шина, хранилище,
 * прогресс, тема, иконки, всплывающие сообщения, копирование в буфер.
 * ===================================================================================== */
(function (root) {
  'use strict';

  const DV = root.DV || (root.DV = {});
  DV.version = '0.1.0';

  /* ------------------------------------ языки --------------------------------------- *
   * Сайт на трёх языках: ru (основной, страницы в корне), en и uz (страницы в en/ и uz/).
   * Язык страницы — из <html lang>; в Node.js (тесты) — ru.                              */
  const LANGS = ['ru', 'en', 'uz'];
  const htmlLang = root.document && root.document.documentElement ? String(root.document.documentElement.lang || '').slice(0, 2).toLowerCase() : '';
  DV.LANGS = LANGS;
  DV.lang = LANGS.includes(htmlLang) ? htmlLang : 'ru';
  DV.i18n = {
    names: { ru: 'Русский', en: 'English', uz: 'O‘zbekcha' },
    short: { ru: 'RU', en: 'EN', uz: 'UZ' },
    /** pick({ru: …, en: …, uz: …}) — значение для языка страницы; перевода нет — русское. */
    pick(dict, lang = DV.lang) {
      if (!dict || typeof dict !== 'object') return dict;
      return dict[lang] !== undefined ? dict[lang] : dict.ru;
    },
    /** Число со словом: count(3, {ru: ['урок', 'урока', 'уроков'], en: ['lesson', 'lessons'], uz: 'dars'}). */
    count(n, forms, lang = DV.lang) {
      const f = forms[lang] !== undefined ? forms[lang] : forms.ru;
      if (lang === 'ru') return DV.util.plural(n, f[0], f[1], f[2]);
      if (lang === 'en') return n + ' ' + (Math.abs(n) === 1 ? f[0] : f[1]);
      return n + ' ' + (Array.isArray(f) ? f[0] : f);
    },
    /** Префикс страниц языка относительно корня сайта: '' для ru, 'en/', 'uz/'. */
    prefix: (lang = DV.lang) => (lang === 'ru' ? '' : lang + '/'),
  };

  /* Тексты интерфейса каркаса — на языке страницы. Тест i18n проверяет, что ключи совпадают. */
  const STRINGS = {
    ru: {
      brand: ['DevOps ', 'по косточкам'], toHome: 'на главную', mainNav: 'Основная навигация', program: 'Программа', lab: 'Эмулятор', about: 'Как устроено',
      language: 'Язык', themeLight: 'Светлая тема', themeDark: 'Тёмная тема', links: 'Ссылки', skip: 'Перейти к содержанию',
      levels: ['', 'начальный', 'средний', 'продвинутый', 'экспертный'], level: (s) => 'Уровень: ' + s, minutes: (m) => m + ' мин',
      part: (id) => 'Часть ' + id, lesson: (id) => 'Урок ' + id, goals: 'После урока вы сможете',
      toc: 'Содержание', tocPage: 'Содержание страницы',
      env: { def: 'Определение', example: 'Пример', intuition: 'Интуиция', note: 'Замечание', tip: 'Совет', warn: 'Частая ошибка', danger: 'Осторожно', history: 'Из истории' },
      numbered: (label, n) => label + ' ' + n, problem: 'Задача',
      stars: ['', 'Разминка', 'Нужно подумать', 'Со звёздочкой'], difficulty: (s) => 'сложность ' + s + ' из 3',
      lessonLink: (l, kase) => ({ prep: 'уроке', gen: 'урока' }[kase] || 'урок') + ' ' + l.id + ' «' + l.title + '»',
      soon: 'скоро', soonTitle: 'Урок готовится', partSoon: 'Уроки этой части готовятся.',
      copy: 'Копировать', copied: 'Скопировано', copyFail: 'Не удалось скопировать', terminal: 'Терминал', code: 'Код',
      quizBroken: 'Тест не удалось прочитать.', again: 'Пройти заново', right: 'Верно: ', of: (a, b) => a + ' из ' + b, letters: 'абвгде',
      done: 'Урок пройден', markDone: 'Отметить урок пройденным',
      doneNote: 'Отметка хранится в этом браузере. Нажмите ещё раз, чтобы снять её.', todoNote: 'Отметка появится в программе на главной странице.',
      toastDone: (id) => 'Урок ' + id + ' отмечен как пройденный', endKicker: (id) => 'Урок ' + id + ' · конец', endTitle: 'Разобрались?',
      prev: '← Предыдущий урок', next: 'Следующий урок →', prevPage: '← Назад', nextPage: 'Дальше →', further: 'Дальше →', allProgram: 'Вся программа', neighbours: 'Соседние уроки',
      passed: 'пройден', openLesson: 'Открыть урок',
      stat: (ready, total, done) => (total ? 'Готово ' + DV.i18n.count(ready, { ru: ['урок', 'урока', 'уроков'] }, 'ru') + ' из ' + total + ' · пройдено ' + done : 'Первые уроки готовятся'),
      continue: 'Продолжить: ', start: 'Начать: ', toProgram: 'Смотреть программу',
      filters: { all: 'Все', ready: 'Готовые', done: 'Пройденные' }, search: 'Поиск по урокам', searchPh: 'Найти тему: Docker, CI/CD, Kubernetes…', empty: 'Ничего не нашлось. Попробуйте другое слово.',
      notFound: 'Страница не найдена',
    },
    en: {
      brand: ['DevOps', ', bone by bone'], toHome: 'home', mainNav: 'Main navigation', program: 'Curriculum', lab: 'Emulator', about: 'How it works',
      language: 'Language', themeLight: 'Light theme', themeDark: 'Dark theme', links: 'Links', skip: 'Skip to content',
      levels: ['', 'beginner', 'intermediate', 'advanced', 'expert'], level: (s) => 'Level: ' + s, minutes: (m) => m + ' min',
      part: (id) => 'Part ' + id, lesson: (id) => 'Lesson ' + id, goals: 'After this lesson you will be able to',
      toc: 'Contents', tocPage: 'Page contents',
      env: { def: 'Definition', example: 'Example', intuition: 'Intuition', note: 'Note', tip: 'Tip', warn: 'Common mistake', danger: 'Caution', history: 'From history' },
      numbered: (label, n) => label + ' ' + n, problem: 'Problem',
      stars: ['', 'Warm-up', 'Needs some thought', 'Challenging'], difficulty: (s) => 'difficulty ' + s + ' of 3',
      lessonLink: (l) => 'lesson ' + l.id + ' “' + l.title + '”',
      soon: 'soon', soonTitle: 'This lesson is in preparation', partSoon: 'Lessons of this part are in preparation.',
      copy: 'Copy', copied: 'Copied', copyFail: 'Could not copy', terminal: 'Terminal', code: 'Code',
      quizBroken: 'Could not read the quiz.', again: 'Try again', right: 'Correct: ', of: (a, b) => a + ' of ' + b, letters: 'abcdef',
      done: 'Lesson completed', markDone: 'Mark the lesson as completed',
      doneNote: 'The mark is stored in this browser. Click again to remove it.', todoNote: 'The mark will appear in the curriculum on the home page.',
      toastDone: (id) => 'Lesson ' + id + ' marked as completed', endKicker: (id) => 'Lesson ' + id + ' · end', endTitle: 'Got it?',
      prev: '← Previous lesson', next: 'Next lesson →', prevPage: '← Previous', nextPage: 'Next →', further: 'Next →', allProgram: 'The full curriculum', neighbours: 'Adjacent lessons',
      passed: 'completed', openLesson: 'Open the lesson',
      stat: (ready, total, done) => (total ? DV.i18n.count(ready, { en: ['lesson', 'lessons'] }, 'en') + ' of ' + total + ' ready · ' + done + ' completed' : 'The first lessons are in preparation'),
      continue: 'Continue: ', start: 'Start: ', toProgram: 'See the curriculum',
      filters: { all: 'All', ready: 'Ready', done: 'Completed' }, search: 'Search lessons', searchPh: 'Find a topic: Docker, CI/CD, Kubernetes…', empty: 'Nothing found. Try another word.',
      notFound: 'Page not found',
    },
    uz: {
      brand: ['DevOps', ': mayda detallarigacha'], toHome: 'bosh sahifaga', mainNav: 'Asosiy navigatsiya', program: 'Dastur', lab: 'Emulyator', about: 'Qanday tuzilgan',
      language: 'Til', themeLight: 'Yorug‘ mavzu', themeDark: 'Qorong‘i mavzu', links: 'Havolalar', skip: 'Mazmunga o‘tish',
      levels: ['', 'boshlang‘ich', 'o‘rta', 'yuqori', 'ekspert'], level: (s) => 'Daraja: ' + s, minutes: (m) => m + ' daqiqa',
      part: (id) => id + '-qism', lesson: (id) => id + '-dars', goals: 'Darsdan keyin siz quyidagilarni qila olasiz',
      toc: 'Mundarija', tocPage: 'Sahifa mundarijasi',
      env: { def: 'ta’rif', example: 'misol', intuition: 'Intuitsiya', note: 'Izoh', tip: 'Maslahat', warn: 'Ko‘p uchraydigan xato', danger: 'Ehtiyot bo‘ling', history: 'Tarixdan' },
      numbered: (label, n) => n + '-' + label, problem: 'masala',
      stars: ['', 'Isinish mashqi', 'O‘ylash kerak', 'Yulduzchali'], difficulty: (s) => 'qiyinlik: 3 dan ' + s,
      lessonLink: (l) => l.id + '-dars «' + l.title + '»',
      soon: 'tez orada', soonTitle: 'Dars tayyorlanmoqda', partSoon: 'Bu qism darslari tayyorlanmoqda.',
      copy: 'Nusxalash', copied: 'Nusxalandi', copyFail: 'Nusxalab bo‘lmadi', terminal: 'Terminal', code: 'Kod',
      quizBroken: 'Testni o‘qib bo‘lmadi.', again: 'Qaytadan o‘tish', right: 'To‘g‘ri: ', of: (a, b) => b + ' tadan ' + a, letters: 'abcdef',
      done: 'Dars o‘tildi', markDone: 'Darsni o‘tilgan deb belgilash',
      doneNote: 'Belgi shu brauzerda saqlanadi. Olib tashlash uchun yana bosing.', todoNote: 'Belgi bosh sahifadagi dasturda paydo bo‘ladi.',
      toastDone: (id) => id + '-dars o‘tilgan deb belgilandi', endKicker: (id) => id + '-dars · yakun', endTitle: 'Tushunarlimi?',
      prev: '← Oldingi dars', next: 'Keyingi dars →', prevPage: '← Orqaga', nextPage: 'Keyingisi →', further: 'Davomi →', allProgram: 'To‘liq dastur', neighbours: 'Qo‘shni darslar',
      passed: 'o‘tilgan', openLesson: 'Darsni ochish',
      stat: (ready, total, done) => (total ? total + ' tadan ' + ready + ' ta dars tayyor · ' + done + ' tasi o‘tilgan' : 'Birinchi darslar tayyorlanmoqda'),
      continue: 'Davom ettirish: ', start: 'Boshlash: ', toProgram: 'Dasturni ko‘rish',
      filters: { all: 'Hammasi', ready: 'Tayyor', done: 'O‘tilgan' }, search: 'Darslardan qidirish', searchPh: 'Mavzuni toping: Docker, CI/CD, Kubernetes…', empty: 'Hech narsa topilmadi. Boshqa so‘zni sinab ko‘ring.',
      notFound: 'Sahifa topilmadi',
    },
  };
  /** Тексты интерфейса на языке страницы: DV.T.program, DV.T.lesson('1.2')… */
  DV.T = STRINGS[DV.lang];
  DV.i18n.strings = STRINGS;

  /* ------------------------------------ утилиты ------------------------------------ */
  DV.util = {
    clamp: (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x),
    rafThrottle(fn) {
      let queued = false;
      let lastArgs = null;
      return function (...args) {
        lastArgs = args;
        if (queued) return;
        queued = true;
        (root.requestAnimationFrame || ((cb) => setTimeout(cb, 16)))(() => {
          queued = false;
          fn.apply(this, lastArgs);
        });
      };
    },
    debounce(fn, ms = 120) {
      let t = null;
      return function (...args) {
        clearTimeout(t);
        t = setTimeout(() => fn.apply(this, args), ms);
      };
    },
    /** «3 урока», «5 шагов»: plural(n, 'шаг', 'шага', 'шагов'). */
    plural(n, one, few, many) {
      const a = n % 10;
      const b = n % 100;
      return n + ' ' + (a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? few : many);
    },
    uid(prefix = 'dv') {
      DV.util._uid = (DV.util._uid || 0) + 1;
      return prefix + '-' + DV.util._uid;
    },
    /** Строка для поиска: строчные, ё → е, o‘/o' → o. */
    norm: (s) => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[‘’ʻʼ']/g, ''),
  };

  /* ---------------------------------------------------------------------------------
   * Построитель DOM: h('div', {class: 'x', onclick: fn}, 'текст', child).
   * Текст вставляется через textContent — безопасно для данных.
   * --------------------------------------------------------------------------------- */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function build(ns, tag, attrs, children) {
    const el = ns ? root.document.createElementNS(ns, tag) : root.document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k === 'dataset' && typeof v === 'object') Object.assign(el.dataset, v);
        else if (k === 'html') el.innerHTML = v; // только для доверенной разметки сайта
        else if (k === 'text') el.textContent = v;
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, String(v));
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.appendChild(typeof c === 'object' ? c : root.document.createTextNode(String(c)));
    }
    return el;
  }
  DV.h = (tag, attrs, ...children) => build(null, tag, attrs, children);
  DV.svg = (tag, attrs, ...children) => build(SVG_NS, tag, attrs, children);
  DV.SVG_NS = SVG_NS;

  /* ------------------------------------ шина событий ------------------------------- */
  const listeners = {};
  DV.bus = {
    on(evt, fn) {
      (listeners[evt] || (listeners[evt] = [])).push(fn);
      return () => DV.bus.off(evt, fn);
    },
    off(evt, fn) {
      if (listeners[evt]) listeners[evt] = listeners[evt].filter((f) => f !== fn);
    },
    emit(evt, payload) {
      for (const fn of listeners[evt] || []) {
        try {
          fn(payload);
        } catch (e) {
          console.error('[DV] обработчик события', evt, e);
        }
      }
    },
  };

  /* ---------------------------------------------------------------------------------
   * Хранилище (ключи с префиксом dv:). localStorage может быть недоступен
   * (приватный режим, file://) — тогда сайт просто работает без сохранения.
   * --------------------------------------------------------------------------------- */
  DV.storage = {
    get(key, fallback = null) {
      try {
        const raw = root.localStorage.getItem('dv:' + key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (e) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        root.localStorage.setItem('dv:' + key, JSON.stringify(value));
        return true;
      } catch (e) {
        return false;
      }
    },
  };

  /** Прогресс: {id урока: {done: true, at: метка времени}}; последний открытый урок. */
  DV.progress = {
    all: () => DV.storage.get('progress', {}) || {},
    isDone: (id) => !!(DV.progress.all()[id] || {}).done,
    setDone(id, done) {
      const all = DV.progress.all();
      if (done) all[id] = { done: true, at: Date.now() };
      else delete all[id];
      DV.storage.set('progress', all);
      DV.bus.emit('progress', { id, done });
    },
    visit: (id) => DV.storage.set('last-lesson', id),
    last: () => DV.storage.get('last-lesson', null),
  };

  /* ------------------------------------ тема ---------------------------------------- */
  DV.theme = {
    current() {
      const t = root.document.documentElement.getAttribute('data-theme');
      if (t === 'dark' || t === 'light') return t;
      return root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    },
    set(t) {
      root.document.documentElement.setAttribute('data-theme', t);
      DV.storage.set('theme', t);
      DV.bus.emit('themechange', t);
    },
    toggle() {
      DV.theme.set(DV.theme.current() === 'dark' ? 'light' : 'dark');
    },
  };

  /* ------------------------------------ интерфейс ----------------------------------- */
  const ICONS = {
    sun: '<circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
    search: '<circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M20 20l-4-4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    clock: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 7v5l3 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    history: '<path d="M4 12a8 8 0 1 0 2.4-5.7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M4 5v4h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 8v4.5l3 1.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="1.6"/>',
    reset: '<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>',
    terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7 9.5l3 2.5-3 2.5M12.5 15H17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
    file: '<path d="M6 3h8l4 4v14H6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M14 3v4h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
    order: '<rect x="5" y="4" width="14" height="17" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M9 4V3h6v1M8.5 10h7M8.5 13.5h7M8.5 17h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
    github: '<path d="M12 2.5a9.5 9.5 0 0 0-3 18.5c.5.1.7-.2.7-.5v-1.7c-2.6.6-3.2-1.2-3.2-1.2-.4-1.1-1-1.4-1-1.4-.9-.6 0-.6 0-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1 2.9.8.1-.6.3-1 .6-1.3-2.1-.2-4.3-1-4.3-4.7 0-1 .4-1.9 1-2.6-.1-.3-.4-1.2.1-2.5 0 0 .8-.3 2.6 1a9 9 0 0 1 4.8 0c1.8-1.3 2.6-1 2.6-1 .5 1.3.2 2.2.1 2.5.6.7 1 1.5 1 2.6 0 3.7-2.2 4.5-4.3 4.7.3.3.6.9.6 1.8v2.7c0 .3.2.6.7.5A9.5 9.5 0 0 0 12 2.5z" fill="currentColor"/>',
  };
  function icon(name, cls) {
    const s = root.document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('class', 'ic' + (cls ? ' ' + cls : ''));
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = ICONS[name] || '';
    return s;
  }

  let toastEl = null;
  let toastTimer = null;
  function toast(text) {
    if (!toastEl) {
      toastEl = DV.h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' });
      root.document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  /** Кнопка в стиле сайта: kind — 'primary' (b1) или 'secondary' (b2). */
  function button(label, o = {}) {
    const b = DV.h('button', { type: 'button', class: (o.kind === 'primary' ? 'b1' : 'b2') + (o.small ? ' small' : ''), title: o.title || null }, o.icon ? icon(o.icon) : null, label);
    if (o.onclick) b.addEventListener('click', o.onclick);
    return b;
  }

  /** Текст в буфер обмена: Clipboard API, а где его нет (http://, старые браузеры) — execCommand. */
  async function copyText(text) {
    try {
      if (root.navigator.clipboard && root.isSecureContext) {
        await root.navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {
      /* попробуем запасной способ */
    }
    try {
      const ta = DV.h('textarea', { readonly: true, style: { position: 'fixed', left: '-9999px', top: '0' } });
      ta.value = text;
      root.document.body.appendChild(ta);
      ta.select();
      const ok = root.document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  DV.ui = { icon, toast, button, copyText, ICONS };
})(typeof window !== 'undefined' ? window : globalThis);
