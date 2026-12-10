/* =====================================================================================
 * boot.js — единственный скрипт, который подключает страница сайта.
 *
 *   <script src="../../assets/js/boot.js" data-root="../../" data-scripts="lesson.js"></script>
 *
 * data-root    — путь к корню сайта от страницы;
 * data-page    — 'lesson' (по умолчанию), 'home', 'doc' (страница-документ без записи в программе)
 *                или 'app' (страница-приложение, например эмулятор: после модулей вызывается DV.app.init());
 * data-scripts — скрипты страницы через запятую (подключаются после модулей сайта).
 *
 * Порядок: тема до первой отрисовки → аналитика и highlight.js с CDN (не блокируют сайт) →
 * модули сайта строго по порядку (в конце — ИИ-наставник: markdown.js, assistant.js) →
 * DV.page.init() / DV.home.init() / DV.app.init().
 * Без CDN сайт работает: код остаётся без подсветки.
 * ===================================================================================== */
(function () {
  'use strict';
  var me = document.currentScript;
  var root = (me && me.getAttribute('data-root')) || './';
  var page = (me && me.getAttribute('data-page')) || 'lesson';
  var extra = (me && me.getAttribute('data-scripts')) || '';
  window.DV_BOOT = { root: root, page: page };

  var HLJS = '11.11.1';
  var HLJS_EXTRA = ['dockerfile', 'nginx']; // языки, которых нет в стандартной сборке highlight.js

  // 1) Тема до первой отрисовки: явный выбор посетителя, иначе — системная
  try {
    var theme = JSON.parse(localStorage.getItem('dv:theme'));
    if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  } catch (e) {
    /* без сохранения */
  }

  function script(src, onload, ordered) {
    var s = document.createElement('script');
    s.src = src;
    s.async = !ordered;
    s.onload = function () {
      if (onload) onload(true);
    };
    s.onerror = function () {
      console.warn('[DV] не удалось загрузить', src);
      if (onload) onload(false);
    };
    document.head.appendChild(s);
  }

  // 2) Аналитика (analytics.js сам решает, включаться ли) и подсветка кода с CDN
  script(root + 'assets/js/analytics.js');
  if (page !== 'home' && page !== 'app') {
    var cdn = 'https://cdnjs.cloudflare.com/ajax/libs/highlight.js/' + HLJS + '/';
    script(cdn + 'highlight.min.js', function (ok) {
      if (!ok) return;
      var left = HLJS_EXTRA.length;
      var done = function () {
        left -= 1;
        if (left === 0 && window.DV && window.DV.bus) window.DV.bus.emit('hljsready');
      };
      HLJS_EXTRA.forEach(function (l) {
        script(cdn + 'languages/' + l + '.min.js', done);
      });
    });
  }

  // 3) Модули сайта — строго по порядку
  var base = root + 'assets/js/';
  // markdown.js и assistant.js — ИИ-наставник: на каждой странице, запускается по событию 'pageready'
  var modules = ['core.js', 'course.js', 'page.js'].concat(page === 'home' ? ['home.js'] : [], ['markdown.js', 'assistant.js']);
  var list = modules.map(function (m) {
    return base + m;
  });
  extra.split(',').map(function (s) {
    return s.trim();
  }).filter(Boolean).forEach(function (s) {
    list.push(s);
  });

  var remaining = list.length;
  list.forEach(function (src) {
    script(src, function () {
      remaining -= 1;
      if (remaining === 0) start();
    }, true);
  });

  function start() {
    var go = function () {
      if (!window.DV || !window.DV.page) {
        console.error('[DV] модули сайта не загрузились — проверьте data-root у boot.js');
        return;
      }
      if (page === 'home') window.DV.home.init();
      else if (page === 'app') {
        if (window.DV.app) window.DV.app.init();
        else console.error('[DV] страница-приложение не задала DV.app');
      } else window.DV.page.init();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go);
    else go();
  }
})();
