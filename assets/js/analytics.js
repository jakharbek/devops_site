/* =====================================================================================
 * analytics.js — Google Analytics 4 (gtag.js) для всех страниц сайта. Подключает boot.js.
 *
 * Счётчик включается только если:
 *   • задан идентификатор потока GA_ID (пустой — аналитика выключена);
 *   • страница открыта на сайте (HOSTS) по https, а не локально, не с диска и не в тестах;
 *   • посетитель не просил не отслеживать (Do Not Track, Global Privacy Control);
 *   • посетитель не отключил аналитику сам: адрес с ?analytics=off запоминает отказ
 *     (localStorage dv:analytics = 'off'), ?analytics=on — снимает его.
 *
 * Приватность: без рекламных cookie (Consent Mode: ad_storage и ad_user_data — denied),
 * без Google signals и персонализации рекламы. IP-адреса GA4 не хранит.
 * ===================================================================================== */
(function (root) {
  'use strict';
  var GA_ID = ''; // поток «devops.javharbek.uz» в Google Analytics: G-XXXXXXXXXX
  var HOSTS = ['devops.javharbek.uz'];
  var KEY = 'dv:analytics';

  function optedOut(loc, store) {
    try {
      var q = /[?&]analytics=(on|off)\b/.exec(loc.search);
      if (q) {
        if (q[1] === 'off') store.setItem(KEY, 'off');
        else store.removeItem(KEY);
      }
      return store.getItem(KEY) === 'off';
    } catch (e) {
      return false;
    }
  }

  /** Решение «считать или нет» — отдельной функцией, чтобы его проверяли тесты. */
  function enabled(id, loc, nav, win, store) {
    if (!/^G-[A-Z0-9]+$/.test(id)) return false;
    if (loc.protocol !== 'https:' || HOSTS.indexOf(loc.hostname) < 0) return false;
    if (nav.webdriver) return false;
    var dnt = nav.doNotTrack || win.doNotTrack || nav.msDoNotTrack;
    if (dnt === '1' || dnt === 'yes' || nav.globalPrivacyControl === true) return false;
    return !optedOut(loc, store);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { enabled: enabled, GA_ID: GA_ID, HOSTS: HOSTS };
    return;
  }
  var store;
  try {
    store = root.localStorage;
  } catch (e) {
    store = null;
  }
  if (root.DV_ANALYTICS || !enabled(GA_ID, root.location, root.navigator, root, store || { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} })) return;
  root.DV_ANALYTICS = GA_ID;

  root.dataLayer = root.dataLayer || [];
  function gtag() {
    root.dataLayer.push(arguments);
  }
  root.gtag = gtag;
  gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' });
  gtag('js', new Date());
  gtag('config', GA_ID, { allow_google_signals: false, allow_ad_personalization_signals: false });

  var s = root.document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA_ID);
  root.document.head.appendChild(s);
})(typeof window !== 'undefined' ? window : globalThis);
