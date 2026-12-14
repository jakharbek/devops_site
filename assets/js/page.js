/* =====================================================================================
 * DV.page — каркас страниц сайта.
 *
 * В файле урока — только содержание: <main class="lesson"> с разделами <section id>.
 * Всё остальное строит DV.page.init() по записи урока в DV.course:
 *   ссылка «к содержанию», шапка, полоса прочтения, заголовок с целями, оглавление,
 *   нумерация разделов, выноски (определение, пример, совет…), задачи, блоки кода и
 *   терминала с кнопкой «Копировать», вкладки, тесты, ссылки на уроки, «урок пройден»,
 *   переходы к соседним урокам, подвал. В конце — событие 'pageready'.
 *
 * Страница-документ (data-page="doc", например «Образец оформления») устроена так же, но
 * заголовок берёт из <script type="application/json" id="dv-doc">{"kicker", "title", "subtitle"}</script>.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV;
  const H = DV.h;
  const icon = (n, c) => DV.ui.icon(n, c);
  const doc = root.document;
  const rootPath = () => (root.DV_BOOT && root.DV_BOOT.root) || './';
  const T = DV.T;

  /* --------------------------------- шапка и подвал -------------------------------- */
  /** Знак сайта: петля DevOps (∞) — разработка и эксплуатация как один непрерывный цикл. */
  function brandMark() {
    return DV.svg(
      'svg',
      { viewBox: '0 0 64 64', class: 'brand-mark', 'aria-hidden': 'true' },
      DV.svg('rect', { width: 64, height: 64, rx: 14, fill: 'var(--pb)' }),
      DV.svg('path', { d: 'M32 32C27 23.5 13.5 23.5 13.5 32C13.5 40.5 27 40.5 32 32C37 23.5 50.5 23.5 50.5 32C50.5 40.5 37 40.5 32 32z', fill: 'none', stroke: 'var(--pf)', 'stroke-width': 4.5, 'stroke-linejoin': 'round' }),
      DV.svg('circle', { cx: 50.5, cy: 32, r: 4.5, fill: 'var(--pf)' })
    );
  }

  function themeButton() {
    const b = H('button', { type: 'button', class: 'icon-btn theme-btn', id: 'theme-toggle' }, icon('sun', 'sun'), icon('moon', 'moon'));
    const relabel = () => {
      const label = DV.theme.current() === 'dark' ? T.themeLight : T.themeDark;
      b.setAttribute('aria-label', label);
      b.title = label;
    };
    relabel();
    b.addEventListener('click', () => {
      DV.theme.toggle();
      relabel();
    });
    return b;
  }

  /**
   * Переключатель RU / EN / UZ: та же страница на другом языке. Урок без перевода (ruOnly) и
   * страница без переводов (doc) ведут на главную выбранного языка. alt — свои адреса страницы на
   * каждом языке от корня сайта (эмулятор: {ru: 'lab/', en: 'en/lab/', uz: 'uz/lab/'}).
   * Выбор запоминается (dv:lang).
   */
  function langSwitch(lesson, alt) {
    const r = rootPath();
    const nav = H('nav', { class: 'langs', 'aria-label': T.language });
    for (const L of DV.LANGS) {
      const href = alt && alt[L] ? r + alt[L] : lesson && (!lesson.ruOnly || L === 'ru') ? DV.course.href(lesson.id, r, L) : DV.course.home(r, L);
      const a = H('a', { href, lang: L, hreflang: L, title: DV.i18n.names[L], 'aria-current': L === DV.lang ? 'true' : null }, DV.i18n.short[L]);
      a.addEventListener('click', () => DV.storage.set('lang', L));
      nav.appendChild(a);
    }
    return nav;
  }

  function header(lesson, opts) {
    const r = rootPath();
    const home = DV.course.home(r);
    const brand = H('a', { class: 'brand', href: home, 'aria-label': DV.course.title + ' — ' + T.toHome }, brandMark(), H('span', null, T.brand[0], H('span', { class: 'lite' }, T.brand[1])));
    const mid = lesson ? H('div', { class: 'header-lesson', 'aria-hidden': 'true' }, H('span', { class: 'num' }, lesson.id), H('b', null, lesson.title)) : null;
    // Эмулятор и его тренажёры (kubectl, vim и vi) — в шапке каждой страницы, на языке страницы.
    const lab = r + (DV.lang === 'ru' ? '' : DV.lang + '/') + 'lab/index.html';
    const onLab = /\/lab\//.test(root.location.pathname);
    const nav = H('nav', { class: 'nav', 'aria-label': T.mainNav },
      H('a', { href: home + '#program' }, T.program),
      H('a', { class: 'lab-nav', href: lab, 'aria-current': onLab ? 'page' : null }, T.lab),
      H('a', { class: 'opt', href: home + '#howto' }, T.about));
    // на телефоне меню скрыто — эмулятор остаётся под рукой значком в шапке
    const labIcon = H('a', { class: 'icon-btn lab-btn', href: lab, title: T.lab, 'aria-label': T.lab, 'aria-current': onLab ? 'page' : null }, icon('terminal'));
    const tools = H('div', { class: 'tools' }, nav, langSwitch(lesson, opts && opts.alt), labIcon, themeButton());
    return H('header', { class: 'site-header' }, H('div', { class: 'wrap' }, brand, mid, tools));
  }

  /** «Перейти к содержанию» — первая ссылка на странице для клавиатуры и экранных дикторов. */
  function skipLink(target) {
    if (!target.id) target.id = 'content';
    return H('a', { class: 'skip', href: '#' + target.id }, T.skip);
  }

  /** Граница у шапки при прокрутке; плавная смена темы — только после первой отрисовки. */
  function wireHeader(el) {
    const update = () => el.classList.toggle('scrolled', root.scrollY > 8);
    root.addEventListener('scroll', DV.util.rafThrottle(update), { passive: true });
    update();
    requestAnimationFrame(() => doc.body.classList.add('themed'));
  }

  function footer() {
    const L = DV.course.links;
    const P = {
      ru: { blog: 'Блог', math: 'Математика по косточкам', boosting: 'Градиентный бустинг' },
      en: { blog: 'Blog', math: 'Math, bone by bone', boosting: 'Gradient boosting' },
      uz: { blog: 'Blog', math: 'Matematika', boosting: 'Gradiyentli busting' },
    }[DV.lang];
    return H(
      'footer',
      { class: 'site-footer' },
      H(
        'div',
        { class: 'wrap-m' },
        H('span', null, '© ', new Date().getFullYear(), ' ', DV.course.author, ' · ', H('span', { class: 'sig' }, DV.course.title)),
        H(
          'nav',
          { 'aria-label': T.links },
          H('a', { href: L.blog }, P.blog),
          H('a', { href: L.math }, P.math),
          H('a', { href: L.boosting }, P.boosting),
          H('a', { href: L.repo, class: 'gh' }, icon('github'), 'GitHub')
        )
      )
    );
  }

  /* --------------------------------- заголовок страницы ---------------------------- */
  function lessonHero(lesson) {
    const part = DV.course.part(lesson.part);
    const r = rootPath();
    const lvl = H('span', { class: 'lvl', 'aria-hidden': 'true' }, [1, 2, 3, 4].map((i) => H('i', { class: i <= lesson.level ? 'on' : null })));
    const goals = (lesson.objectives || []).length
      ? H('div', { class: 'goals' }, H('span', null, T.goals), H('ol', null, lesson.objectives.map((o) => H('li', null, H('span', null, o)))))
      : null;
    return H(
      'section',
      { class: 'lesson-hero wrap-xs' },
      part ? H('span', { class: 'kicker rise' }, H('a', { href: DV.course.home(r) + '#part-' + part.id }, T.part(part.id)), H('i', null, '·'), H('span', null, part.title)) : null,
      H('h1', { class: 'rise' }, H('span', { class: 'n' }, T.lesson(lesson.id)), lesson.title),
      lesson.subtitle ? H('p', { class: 'dek rise' }, lesson.subtitle) : null,
      H('div', { class: 'lesson-meta rise' }, lesson.minutes ? H('span', null, icon('clock'), T.minutes(lesson.minutes)) : null, lesson.level ? H('span', null, lvl, T.level(T.levels[lesson.level])) : null),
      goals
    );
  }

  /**
   * Заголовок страницы-документа. meta.up = {href, text} — раздел, к которому относится страница
   * (ссылка в надзаголовке перед meta.kicker), например «Команды kubectl» у статьи справочника.
   */
  function docHero(meta) {
    const r = rootPath();
    const up = meta.up && meta.up.href ? H('a', { href: r + meta.up.href }, meta.up.text) : null;
    return H(
      'section',
      { class: 'lesson-hero wrap-xs' },
      up || meta.kicker ? H('span', { class: 'kicker rise' }, up, up && meta.kicker ? H('i', null, '·') : null, meta.kicker ? H('span', null, meta.kicker) : null) : null,
      H('h1', { class: 'rise' }, meta.title || doc.title),
      meta.subtitle ? H('p', { class: 'dek rise' }, meta.subtitle) : null
    );
  }

  /* --------------------------------- оглавление ------------------------------------ */
  function toc(main) {
    const items = Array.from(main.querySelectorAll(':scope > section[id] > h2')).map((h) => ({ id: h.parentElement.id, text: h.dataset.title || h.textContent.trim() }));
    const link = (it) => H('a', { href: '#' + it.id, 'data-id': it.id }, it.text);
    const aside = H('aside', { class: 'toc', 'aria-label': T.toc }, H('span', null, T.toc), H('nav', null, items.map(link)));
    const mobile = H('div', { class: 'toc-mobile' }, H('details', null, H('summary', null, T.tocPage), H('nav', null, items.map(link))));
    mobile.addEventListener('click', (e) => {
      if (e.target.closest('a')) mobile.querySelector('details').open = false;
    });
    return { aside, mobile, items };
  }

  function watchToc(aside, items) {
    const links = Array.from(aside.querySelectorAll('a'));
    const heads = items.map((it) => doc.getElementById(it.id)).filter(Boolean);
    if (!('IntersectionObserver' in root) || !heads.length) return;
    const visible = new Set();
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => (en.isIntersecting ? visible.add(en.target.id) : visible.delete(en.target.id)));
        let active = heads.find((h) => visible.has(h.id));
        if (!active) active = heads.filter((h) => h.getBoundingClientRect().top < root.innerHeight * 0.3).pop();
        links.forEach((a) => {
          const on = !!active && a.dataset.id === active.id;
          a.classList.toggle('active', on);
          if (on) a.setAttribute('aria-current', 'location');
          else a.removeAttribute('aria-current');
        });
      },
      { rootMargin: '-76px 0px -55% 0px' }
    );
    heads.forEach((h) => io.observe(h));
  }

  function readingProgress(main) {
    const bar = H('i');
    const wrap = H('div', { class: 'read-progress', 'aria-hidden': 'true' }, bar);
    const update = () => {
      const r = main.getBoundingClientRect();
      const total = r.height - root.innerHeight * 0.6;
      const p = total > 0 ? DV.util.clamp((root.innerHeight * 0.4 - r.top) / total, 0, 1) : 1;
      bar.style.transform = 'scaleX(' + p.toFixed(4) + ')';
    };
    root.addEventListener('scroll', DV.util.rafThrottle(update), { passive: true });
    root.addEventListener('resize', DV.util.rafThrottle(update));
    setTimeout(update, 0);
    return wrap;
  }

  /* --------------------------------- разметка содержания --------------------------- */
  function numberSections(main) {
    let n = 0;
    for (const sec of main.querySelectorAll(':scope > section[id]')) {
      const h = sec.querySelector(':scope > h2');
      if (!h) continue;
      h.dataset.title = h.textContent.trim();
      if (sec.classList.contains('unnumbered')) continue;
      n += 1;
      h.prepend(H('span', { class: 'h-num', 'aria-hidden': 'true' }, String(n)));
    }
  }

  /** Выноски: <div class="env tip">…</div> → «Совет» с телом; def и example нумеруются. */
  const ENV = {
    def: { numbered: true },
    example: { numbered: true },
    intuition: {},
    note: {},
    tip: {},
    warn: {},
    danger: {},
    history: {},
  };
  function environments(main) {
    const count = {};
    for (const el of main.querySelectorAll('.env')) {
      const type = Object.keys(ENV).find((k) => el.classList.contains(k));
      if (!type || el.querySelector(':scope > .env-head')) continue;
      let label = el.dataset.label || T.env[type];
      if (ENV[type].numbered && !el.dataset.label) {
        count[type] = (count[type] || 0) + 1;
        label = T.numbered(label, count[type]);
      }
      const body = H('div', { class: 'env-body' });
      while (el.firstChild) body.appendChild(el.firstChild);
      el.append(H('div', { class: 'env-head' }, H('span', null, label), el.dataset.name ? H('span', { class: 'nm' }, el.dataset.name) : null), body);
    }
  }

  function exercises(main) {
    let n = 0;
    for (const ex of main.querySelectorAll('.exercise')) {
      if (ex.querySelector(':scope > .env-head')) continue;
      n += 1;
      const stars = DV.util.clamp(Number(ex.dataset.stars) || 1, 1, 3);
      ex.prepend(
        H(
          'div',
          { class: 'env-head' },
          H('span', null, T.numbered(T.problem, n)),
          H('span', { class: 'stars', title: T.stars[stars], 'aria-label': T.difficulty(stars) }, H('b', null, '★'.repeat(stars)), '★'.repeat(3 - stars)),
          ex.dataset.name ? H('span', { class: 'nm' }, ex.dataset.name) : null
        )
      );
    }
  }

  /** <a data-lesson="1.2"></a> → «урок 1.2 «…»» (ссылка, если урок готов; иначе — текст с меткой «скоро»). */
  function lessonLinks(main) {
    for (const a of main.querySelectorAll('a[data-lesson]')) {
      const l = DV.course.byId(a.dataset.lesson);
      if (!l) {
        a.replaceWith(H('span', { class: 'soon-link', title: T.soonTitle }, a.textContent.trim() || T.lesson(a.dataset.lesson), ' ', H('span', { class: 'tag' }, T.soon)));
        continue;
      }
      if (!a.textContent.trim()) a.textContent = T.lessonLink(l, a.dataset.case);
      if (l.status === 'ready') a.href = DV.course.href(l.id, rootPath());
      else a.replaceWith(H('span', { class: 'soon-link', title: T.soonTitle }, a.textContent, ' ', H('span', { class: 'tag' }, T.soon)));
    }
  }

  /* --------------------------------- код и терминал -------------------------------- */
  const LANG_NAMES = { bash: 'Bash', sh: 'Shell', shell: 'Shell', yaml: 'YAML', yml: 'YAML', json: 'JSON', dockerfile: 'Dockerfile', nginx: 'nginx', ini: 'INI', toml: 'TOML', python: 'Python', go: 'Go', javascript: 'JavaScript', hcl: 'HCL', terraform: 'Terraform', sql: 'SQL', diff: 'diff', makefile: 'Makefile', plaintext: 'Текст' };
  const langOf = (code) => {
    const m = /(?:^|\s)language-([\w-]+)/.exec(code.className || '');
    return m ? m[1].toLowerCase() : '';
  };

  function copyButton(getText) {
    const b = H('button', { type: 'button', class: 'code-copy', 'aria-label': T.copy, title: T.copy }, icon('copy'), H('span', null, T.copy));
    b.addEventListener('click', async () => {
      const ok = await DV.ui.copyText(getText());
      const label = b.querySelector('span');
      label.textContent = ok ? T.copied : T.copyFail;
      b.classList.toggle('ok', ok);
      setTimeout(() => {
        label.textContent = T.copy;
        b.classList.remove('ok');
      }, 1600);
    });
    return b;
  }

  /**
   * Терминал: <pre class="console"><code>$ команда\nвывод</code></pre>.
   * Строка с «$ » или «# » в начале — команда (приглашение не выделяется и не копируется);
   * строка после команды, оканчивающейся на «\», — её продолжение; остальное — вывод.
   * «Копировать» берёт только команды.
   */
  function terminal(pre) {
    const code = pre.querySelector('code') || pre;
    const lines = code.textContent.replace(/\n$/, '').split('\n');
    const cmds = [];
    const out = [];
    let cont = false;
    for (const line of lines) {
      const m = /^([$#]) (.*)$/.exec(line);
      if (m || cont) {
        const text = m ? m[2] : line;
        cmds.push(text);
        out.push(H('span', { class: 'cmd' }, m ? H('span', { class: 'ps', 'aria-hidden': 'true' }, m[1] + ' ') : null, text));
        cont = /\\$/.test(text);
      } else {
        out.push(H('span', { class: 'out' }, line));
      }
    }
    const fresh = H('code', null);
    out.forEach((s, i) => {
      if (i) fresh.appendChild(doc.createTextNode('\n'));
      fresh.appendChild(s);
    });
    code.replaceWith(fresh);
    return cmds.join('\n');
  }

  function codeBlocks(main) {
    for (const pre of main.querySelectorAll('pre')) {
      if (pre.closest('figure.code') || pre.classList.contains('tree') || pre.dataset.plain !== undefined) continue;
      const isTerm = pre.classList.contains('console');
      const code = pre.querySelector('code');
      let copyText = () => (code || pre).textContent.replace(/\n$/, '');
      if (isTerm) {
        const text = terminal(pre);
        copyText = () => text;
      }
      const lang = code ? langOf(code) : '';
      const title = pre.dataset.title || (isTerm ? T.terminal : LANG_NAMES[lang] || (lang ? lang : T.code));
      const head = H('figcaption', { class: 'code-head' }, H('span', { class: 'code-title' }, icon(isTerm ? 'terminal' : 'file'), title), copyButton(copyText));
      const fig = H('figure', { class: 'code' + (isTerm ? ' is-term' : '') });
      pre.replaceWith(fig);
      fig.append(head, pre);
      pre.tabIndex = 0; // прокрутку длинных строк можно листать с клавиатуры
    }
  }

  /** Подсветка кода highlight.js (если загрузился); терминал не подсвечивается — там свой вид. */
  function highlight(scope) {
    const hljs = root.hljs;
    if (!hljs) return;
    for (const code of scope.querySelectorAll('figure.code:not(.is-term) pre code[class*="language-"]')) {
      if (code.dataset.highlighted) continue;
      const lang = langOf(code);
      if (lang === 'plaintext' || !hljs.getLanguage(lang)) continue;
      hljs.highlightElement(code);
    }
  }

  /* --------------------------------- вкладки --------------------------------------- */
  /**
   * <div class="tabs" data-group="os"><div class="tab" data-label="Ubuntu">…</div>…</div>.
   * Вкладки одной группы на странице переключаются вместе, выбор запоминается (dv:tabs:<группа>).
   */
  function tabs(main) {
    for (const box of main.querySelectorAll('.tabs')) {
      if (box.querySelector(':scope > [role="tablist"]')) continue;
      const panes = Array.from(box.querySelectorAll(':scope > .tab'));
      if (!panes.length) continue;
      const group = box.dataset.group || '';
      const list = H('div', { class: 'tab-list', role: 'tablist' });
      const btns = panes.map((p, i) => {
        const id = DV.util.uid('tab');
        p.id = p.id || id + '-panel';
        p.setAttribute('role', 'tabpanel');
        p.setAttribute('aria-labelledby', id);
        p.tabIndex = 0;
        const b = H('button', { type: 'button', role: 'tab', id, 'aria-controls': p.id, 'data-label': p.dataset.label }, p.dataset.label || String(i + 1));
        b.addEventListener('click', () => select(p.dataset.label, true));
        b.addEventListener('keydown', (e) => {
          const k = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
          if (!k) return;
          e.preventDefault();
          const next = btns[(i + k + btns.length) % btns.length];
          next.focus();
          next.click();
        });
        return b;
      });
      list.append(...btns);
      box.prepend(list);
      function select(label, user) {
        let idx = panes.findIndex((p) => p.dataset.label === label);
        if (idx < 0) idx = 0;
        panes.forEach((p, i) => (p.hidden = i !== idx));
        btns.forEach((b, i) => {
          b.setAttribute('aria-selected', String(i === idx));
          b.tabIndex = i === idx ? 0 : -1;
        });
        if (user && group) {
          DV.storage.set('tabs:' + group, panes[idx].dataset.label);
          DV.bus.emit('tabs', { group, label: panes[idx].dataset.label });
        }
      }
      if (group) DV.bus.on('tabs', (e) => e.group === group && select(e.label, false));
      select(group ? DV.storage.get('tabs:' + group, null) : null, false);
    }
  }

  /* --------------------------------- тест «Проверь себя» --------------------------- */
  /** <div class="quiz"><script type="application/json">[{"q", "options", "answer", "explain"}]</script></div> */
  function quiz(el) {
    let data = [];
    try {
      data = JSON.parse(el.querySelector('script[type="application/json"]').textContent);
    } catch (e) {
      el.textContent = T.quizBroken;
      return;
    }
    const answered = new Map();
    const score = H('b');
    const total = data.length;
    const again = DV.ui.button(T.again, { small: true, icon: 'reset' });
    const foot = H('div', { class: 'quiz-foot' }, H('span', null, T.right, score), again);
    const update = () => {
      const right = Array.from(answered.values()).filter(Boolean).length;
      score.textContent = T.of(right, total);
      foot.hidden = answered.size === 0;
    };
    const build = () => {
      answered.clear();
      const qs = data.map((q, qi) => {
        const right = Array.isArray(q.answer) ? q.answer : [q.answer];
        const explain = H('div', { class: 'quiz-explain', hidden: true, html: q.explain || '' });
        const opts = q.options.map((o, oi) => H('button', { type: 'button', class: 'quiz-opt' }, H('span', { class: 'mk' }, T.letters[oi] + ')'), H('span', { html: o })));
        opts.forEach((b, oi) =>
          b.addEventListener('click', () => {
            const ok = right.includes(oi);
            opts.forEach((x, xi) => {
              x.disabled = true;
              if (right.includes(xi)) x.classList.add('right');
            });
            if (!ok) b.classList.add('wrong');
            explain.hidden = false;
            answered.set(qi, ok);
            update();
          })
        );
        return H('div', { class: 'quiz-q' }, H('p', null, H('span', { class: 'qn' }, qi + 1 + '.'), H('span', { html: q.q })), H('div', { class: 'quiz-opts' }, opts), explain);
      });
      el.replaceChildren(...qs, foot);
      update();
    };
    again.addEventListener('click', build);
    build();
  }

  /* --------------------------------- конец урока ----------------------------------- */
  function lessonEnd(lesson) {
    const btn = DV.ui.button('', { kind: 'primary' });
    const note = H('p');
    const paint = () => {
      const done = DV.progress.isDone(lesson.id);
      btn.replaceChildren(icon('check'), done ? T.done : T.markDone);
      btn.classList.toggle('is-done', done);
      btn.setAttribute('aria-pressed', String(done));
      note.textContent = done ? T.doneNote : T.todoNote;
    };
    btn.addEventListener('click', () => {
      const done = !DV.progress.isDone(lesson.id);
      DV.progress.setDone(lesson.id, done);
      paint();
      if (done) DV.ui.toast(T.toastDone(lesson.id));
    });
    paint();
    const end = H('section', { class: 'lesson-done' }, H('div', { class: 'wrap-xs' }, H('span', { class: 'kicker' }, T.endKicker(lesson.id)), H('h2', null, T.endTitle), note, btn));

    const nb = DV.course.neighbours(lesson.id);
    const r = rootPath();
    const card = (l, dir) =>
      H('a', { class: dir, href: DV.course.href(l.id, r), rel: dir }, H('span', { class: 'kicker' }, dir === 'prev' ? T.prev : T.next), H('span', { class: 'big' }, H('span', { class: 'n' }, l.id), l.title));
    const home = H('a', { class: 'next', href: DV.course.home(r) + '#program' }, H('span', { class: 'kicker' }, T.further), H('span', { class: 'big' }, T.allProgram));
    const nav = H('nav', { class: 'lesson-nav', 'aria-label': T.neighbours }, H('div', { class: 'wrap-m' }, nb.prev ? card(nb.prev, 'prev') : null, nb.next ? card(nb.next, 'next') : home));
    return [end, nav];
  }

  /**
   * Соседние страницы документа: meta.nav = {prev: {href, n, title}, next: {…}, label} — пути от корня сайта.
   * Так связаны статьи справочника «Команды kubectl».
   */
  function docNav(nav) {
    const r = rootPath();
    const card = (p, dir) =>
      H('a', { class: dir, href: r + p.href, rel: dir }, H('span', { class: 'kicker' }, dir === 'prev' ? T.prevPage : T.nextPage), H('span', { class: 'big' }, p.n ? H('span', { class: 'n' }, p.n) : null, p.title));
    return H('nav', { class: 'lesson-nav', 'aria-label': nav.label || T.neighbours }, H('div', { class: 'wrap-m' }, nav.prev ? card(nav.prev, 'prev') : null, nav.next ? card(nav.next, 'next') : null));
  }

  /* --------------------------------- инициализация --------------------------------- */
  /** Разметка содержания, общая для урока и документа. */
  function enhance(main) {
    numberSections(main);
    environments(main);
    exercises(main);
    lessonLinks(main);
    codeBlocks(main);
    tabs(main);
    main.querySelectorAll('.quiz').forEach(quiz);
    highlight(main);
    DV.bus.on('hljsready', () => highlight(main));
  }

  function init() {
    const mode = (root.DV_BOOT && root.DV_BOOT.page) || 'lesson';
    const main = doc.querySelector('main.lesson');
    if (!main) return console.error('[DV] на странице нет <main class="lesson">');
    DV.storage.set('lang', DV.lang); // корневая главная перенаправит на этот язык

    let lesson = null;
    let top;
    let meta = {};
    if (mode === 'doc') {
      try {
        meta = JSON.parse((doc.getElementById('dv-doc') || {}).textContent || '{}');
      } catch (e) {
        console.warn('[DV] #dv-doc — не JSON');
      }
      top = docHero(meta);
    } else {
      lesson = DV.course.byId(doc.documentElement.dataset.lesson);
      if (!lesson) return console.error('[DV] урок', doc.documentElement.dataset.lesson, 'не найден в DV.course');
      DV.progress.visit(lesson.id);
      top = lessonHero(lesson);
    }

    enhance(main);
    const head = header(lesson);
    const t = toc(main);
    const layout = H('div', { class: 'lesson-layout wrap-m' }, t.aside);
    main.replaceWith(layout);
    layout.appendChild(main);
    top.appendChild(t.mobile);
    doc.body.prepend(skipLink(main), head, readingProgress(main), top);
    if (lesson) layout.after(...lessonEnd(lesson), footer());
    else if (meta.nav && (meta.nav.prev || meta.nav.next)) layout.after(docNav(meta.nav), footer());
    else layout.after(footer());
    wireHeader(head);
    if (lesson) head.querySelector('.header-lesson').classList.add('on');
    watchToc(t.aside, t.items);

    if (root.location.hash) {
      const target = doc.getElementById(decodeURIComponent(root.location.hash.slice(1)));
      if (target) setTimeout(() => target.scrollIntoView(), 50);
    }
    DV.bus.emit('pageready', { lesson, main });
  }

  DV.page = { init, header, footer, skipLink, wireHeader, brandMark, themeButton, langSwitch, enhance, rootPath };
})(typeof window !== 'undefined' ? window : globalThis);
