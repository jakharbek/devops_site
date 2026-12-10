/* =====================================================================================
 * DV.k8s.i18n — переводы эмулятора. Источник истины — русский текст в коде: каждая строка,
 * которую видит ученик, обёрнута в RU('…'). На странице ru она возвращается как есть,
 * на en и uz — берётся из словаря lab/i18n/<язык>.js (ключ — русская строка целиком).
 * Нет перевода — остаётся русский текст (тест lab-i18n.test.js не даёт этого допустить).
 *
 * Язык — атрибут <html lang> страницы (en/lab/, uz/lab/); в Node — 'ru', тесты меняют
 * его через setLang. Словари грузятся до модулей движка: задачи и подписи переводятся при
 * загрузке, а K.tasks.localize() — по требованию.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const K = DV.k8s || (DV.k8s = {});

  const LANGS = ['ru', 'en', 'uz'];
  const LOCALE = { ru: 'ru-RU', en: 'en-GB', uz: 'uz-Latn-UZ' };
  const doc = root.document;
  const fromPage = doc && doc.documentElement && String(doc.documentElement.lang || '').slice(0, 2);
  const state = { lang: LANGS.includes(fromPage) ? fromPage : 'ru' };
  const dicts = { en: Object.create(null), uz: Object.create(null) };

  /** Перевод строки-источника. vars — подстановки {имя} (в русском тексте те же {имя}). */
  function t(s, vars) {
    let out = s;
    if (state.lang !== 'ru' && typeof s === 'string') {
      const d = dicts[state.lang];
      if (d && d[s] !== undefined) out = d[s];
    }
    if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
    return out;
  }
  /** Склонение по числу: в ru — три формы, в en — одна или много, в uz — одна форма. */
  function plural(n, one, few, many) {
    if (state.lang === 'en') return Math.abs(n) === 1 ? t(one) : t(many);
    if (state.lang === 'uz') return t(one);
    const m10 = n % 10;
    const m100 = n % 100;
    return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
  }

  K.i18n = {
    LANGS,
    dicts,
    t,
    plural,
    get lang() {
      return state.lang;
    },
    get locale() {
      return LOCALE[state.lang];
    },
    setLang(l) {
      state.lang = LANGS.includes(l) ? l : 'ru';
      if (K.tasks && K.tasks.localize) K.tasks.localize();
    },
    /** Добавить словарь языка: {русская строка: перевод}. */
    add(lang, map) {
      Object.assign(dicts[lang] || (dicts[lang] = Object.create(null)), map);
    },
    has: (lang, s) => !!(dicts[lang] && dicts[lang][s] !== undefined),
  };
  // короткое имя для кода эмулятора и интерфейса: RU(строка) — «это русский источник, переведи»
  K.RU = t;
})(typeof window !== 'undefined' ? window : globalThis);
