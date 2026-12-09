/* =====================================================================================
 * DV.home — главная страница: фон героя (граф коммитов), петля DevOps, программа.
 *
 * Тексты главной лежат в самой странице (index.html, en/index.html, uz/index.html);
 * здесь — только то, что строится из программы (DV.course) и подписи петли на трёх языках.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV;
  const H = DV.h;
  const S = DV.svg;
  const T = DV.T;
  const doc = root.document;
  const r = () => DV.page.rootPath();
  const reduced = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* --------------------------- фон героя: граф коммитов ---------------------------- *
   * Главная ветка посередине и несколько веток, которые отходят от неё и вливаются обратно.
   * Всё детерминировано (без случайных чисел) — картинка одна и та же при каждом открытии.  */
  function heroArt(svg) {
    if (!svg) return;
    const W = 1200;
    const MID = 280;
    const lanes = [-150, -75, 75, 150];
    const branches = [
      { from: 60, to: 330, lane: 0 },
      { from: 200, to: 520, lane: 2 },
      { from: 420, to: 700, lane: 1 },
      { from: 560, to: 900, lane: 3 },
      { from: 760, to: 1010, lane: 0 },
      { from: 880, to: 1150, lane: 2 },
    ];
    const g = S('g');
    const main = S('path', { class: 'main', d: 'M-20 ' + MID + 'H' + (W + 20) });
    g.appendChild(main);
    const commits = [];
    for (let x = 30; x < W; x += 70) commits.push([x, MID, 'm']);
    branches.forEach((b, i) => {
      const y = MID + lanes[b.lane];
      const c = 60;
      const d = 'M' + b.from + ' ' + MID + 'C' + (b.from + c) + ' ' + MID + ' ' + (b.from + c) + ' ' + y + ' ' + (b.from + 2 * c) + ' ' + y + 'H' + (b.to - 2 * c) + 'C' + (b.to - c) + ' ' + y + ' ' + (b.to - c) + ' ' + MID + ' ' + b.to + ' ' + MID;
      const p = S('path', { class: 'branch', d });
      p.style.animationDelay = (0.25 + i * 0.18).toFixed(2) + 's';
      g.appendChild(p);
      for (let x = b.from + 2 * c + 10; x < b.to - 2 * c; x += 64) commits.push([x, y, 'b']);
    });
    commits.forEach(([x, y, k], i) => {
      const dot = S('circle', { class: 'commit ' + k, cx: x, cy: y, r: k === 'm' ? 5 : 4 });
      dot.style.animationDelay = (0.6 + i * 0.025).toFixed(3) + 's';
      g.appendChild(dot);
    });
    svg.appendChild(g);
    for (const p of g.querySelectorAll('path')) {
      try {
        p.style.setProperty('--len', Math.ceil(p.getTotalLength()));
      } catch (e) {
        /* без длины — без анимации прорисовки */
      }
    }
  }

  /* --------------------------------- петля DevOps ---------------------------------- */
  const STAGES = [
    { key: 'plan', part: 3, t: 0.62 },
    { key: 'code', part: 3, t: 0.88 },
    { key: 'build', part: 4, t: 1.12 },
    { key: 'test', part: 5, t: 1.38 },
    { key: 'release', part: 5, t: 0.62 },
    { key: 'deploy', part: 7, t: 0.88 },
    { key: 'operate', part: 1, t: 1.12 },
    { key: 'monitor', part: 8, t: 1.38 },
  ];
  const LOOP_TEXT = {
    ru: {
      names: { plan: 'План', code: 'Код', build: 'Сборка', test: 'Тесты', release: 'Релиз', deploy: 'Выкладка', operate: 'Эксплуатация', monitor: 'Мониторинг' },
      about: {
        plan: 'задачи и договорённости команды: что делаем и как будем ветвиться',
        code: 'изменения в Git: коммиты, ветки, pull request и ревью',
        build: 'код превращается в артефакт — образ контейнера или пакет',
        test: 'конвейер сам проверяет каждое изменение',
        release: 'проверенный артефакт получает версию и готов к выкладке',
        deploy: 'новая версия выкатывается без простоя, и её можно откатить',
        operate: 'серверы, сети и конфигурация живут и обновляются',
        monitor: 'метрики, логи и алерты говорят, что пора чинить или улучшать',
      },
      where: (p) => 'Объясняется в части ' + p.id + ' «' + p.title + '».',
      hint: 'Наведите на этап или нажмите на него — покажу, в какой части он объясняется.',
      dev: 'Разработка', ops: 'Эксплуатация',
    },
    en: {
      names: { plan: 'Plan', code: 'Code', build: 'Build', test: 'Test', release: 'Release', deploy: 'Deploy', operate: 'Operate', monitor: 'Monitor' },
      about: {
        plan: 'tasks and team agreements: what we build and how we branch',
        code: 'changes in Git: commits, branches, pull requests and review',
        build: 'code becomes an artifact — a container image or a package',
        test: 'the pipeline checks every change by itself',
        release: 'a verified artifact gets a version and is ready to ship',
        deploy: 'the new version rolls out without downtime and can be rolled back',
        operate: 'servers, networks and configuration keep running and get updated',
        monitor: 'metrics, logs and alerts tell when to fix or improve',
      },
      where: (p) => 'Explained in part ' + p.id + ' “' + p.title + '”.',
      hint: 'Hover over a stage or tap it — I will show which part explains it.',
      dev: 'Development', ops: 'Operations',
    },
    uz: {
      names: { plan: 'Reja', code: 'Kod', build: 'Yig‘ish', test: 'Test', release: 'Reliz', deploy: 'Joylash', operate: 'Ekspluatatsiya', monitor: 'Monitoring' },
      about: {
        plan: 'vazifalar va jamoa kelishuvlari: nima qilamiz va qanday tarmoqlaymiz',
        code: 'Gitdagi o‘zgarishlar: kommitlar, tarmoqlar, pull request va ko‘rib chiqish',
        build: 'kod artefaktga aylanadi — konteyner obrazi yoki paket',
        test: 'konveyer har bir o‘zgarishni o‘zi tekshiradi',
        release: 'tekshirilgan artefakt versiya oladi va joylashga tayyor bo‘ladi',
        deploy: 'yangi versiya to‘xtalishsiz chiqariladi va uni orqaga qaytarish mumkin',
        operate: 'serverlar, tarmoqlar va konfiguratsiya ishlaydi va yangilanadi',
        monitor: 'metrikalar, loglar va ogohlantirishlar nimani tuzatish kerakligini aytadi',
      },
      where: (p) => p.id + '-qism «' + p.title + '»da tushuntiriladi.',
      hint: 'Bosqich ustiga olib boring yoki bosing — u qaysi qismda tushuntirilishini ko‘rsataman.',
      dev: 'Ishlab chiqish', ops: 'Ekspluatatsiya',
    },
  }[DV.lang];

  /** Лемниската Бернулли: t ∈ [0; 2π), левая петля — t ∈ (π/2; 3π/2). Возвращает точку в рамке 1000 × 400. */
  function lemniscate(t) {
    const a = 430;
    const s = Math.sin(t);
    const c = Math.cos(t);
    const k = 1 + s * s;
    return [500 + (a * c) / k, 200 + (a * s * c) / k];
  }

  function loop(box, caption) {
    if (!box) return;
    const pts = [];
    for (let i = 0; i <= 240; i++) pts.push(lemniscate((i / 240) * 2 * Math.PI));
    const d = 'M' + pts.map((p) => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('L') + 'Z';
    const svg = S('svg', { class: 'loop-art', viewBox: '0 0 1000 400', 'aria-hidden': 'true' },
      S('path', { class: 'loop-path', d }),
      S('text', { class: 'loop-side', x: 270, y: 206, 'text-anchor': 'middle' }, LOOP_TEXT.dev),
      S('text', { class: 'loop-side', x: 730, y: 206, 'text-anchor': 'middle' }, LOOP_TEXT.ops));
    const runner = S('circle', { class: 'loop-dot', r: 7, cx: 930, cy: 200 });
    svg.appendChild(runner);
    const stages = H('div', { class: 'loop-stages', role: 'group', 'aria-label': caption.dataset.label || '' });
    const btns = STAGES.map((st, i) => {
      // левая петля (t от π/2 до 3π/2) — разработка, правая — эксплуатация: тот же шаг, сдвинутый на π
      const [x, y] = lemniscate(Math.PI * (i < 4 ? st.t : st.t + 1));
      const b = H('button', { type: 'button', class: 'stage', 'data-key': st.key, 'aria-pressed': 'false', style: { left: (x / 10).toFixed(2) + '%', top: (y / 4).toFixed(2) + '%' } }, H('span', { class: 'n' }, String(i + 1)), LOOP_TEXT.names[st.key]);
      const show = () => {
        btns.forEach((o) => {
          o.classList.toggle('on', o === b);
          o.setAttribute('aria-pressed', String(o === b));
        });
        const part = DV.course.part(st.part);
        caption.replaceChildren(H('b', null, LOOP_TEXT.names[st.key]), ' — ', LOOP_TEXT.about[st.key] + '. ', part ? H('a', { href: '#part-' + part.id, 'data-part': part.id }, LOOP_TEXT.where(part)) : null);
      };
      b.addEventListener('mouseenter', show);
      b.addEventListener('focus', show);
      b.addEventListener('click', show);
      return b;
    });
    stages.append(...btns);
    box.replaceChildren(svg, stages);
    caption.textContent = LOOP_TEXT.hint;
    caption.addEventListener('click', (e) => {
      const a = e.target.closest('a[data-part]');
      if (a) highlightPart(Number(a.dataset.part));
    });

    // точка бежит по петле: один круг за 14 секунд; без анимации — стоит на месте
    if (reduced()) return;
    let start = null;
    const tick = (now) => {
      if (start === null) start = now;
      if (!doc.hidden) {
        const t = (((now - start) / 14000) % 1) * 2 * Math.PI;
        const [x, y] = lemniscate(t);
        runner.setAttribute('cx', x.toFixed(1));
        runner.setAttribute('cy', y.toFixed(1));
      }
      root.requestAnimationFrame(tick);
    };
    root.requestAnimationFrame(tick);
  }

  function highlightPart(id) {
    const el = doc.getElementById('part-' + id);
    if (!el) return;
    el.classList.remove('hl');
    void el.offsetWidth;
    el.classList.add('hl');
    setTimeout(() => el.classList.remove('hl'), 2400);
  }

  /* ----------------------------------- программа ----------------------------------- */
  function lessonRow(l) {
    const ready = l.status === 'ready';
    const done = ready && DV.progress.isDone(l.id);
    const meta = H('span', { class: 'lm' }, ready ? (l.minutes ? T.minutes(l.minutes) : null) : H('span', { class: 'tag' }, T.soon), done ? H('span', { class: 'tag done' }, DV.ui.icon('check'), T.passed) : null, ready ? DV.ui.icon('arrow', 'go') : null);
    const body = [H('span', { class: 'ln' }, l.id), H('span', { class: 'lt' }, H('b', null, l.title), l.summary ? H('span', null, l.summary) : null), meta];
    return ready ? H('a', { class: 'lrow', href: DV.course.href(l.id, r()) }, body) : H('div', { class: 'lrow soon', title: T.soonTitle }, body);
  }

  function program() {
    const box = doc.getElementById('parts');
    if (!box) return;
    const input = doc.getElementById('q');
    const empty = doc.getElementById('empty');
    const filters = Array.from(doc.querySelectorAll('#filters [data-filter]'));
    let filter = 'all';

    const all = DV.course.lessons;
    const counts = { all: all.length, ready: all.filter((l) => l.status === 'ready').length, done: all.filter((l) => l.status === 'ready' && DV.progress.isDone(l.id)).length };
    filters.forEach((b) => {
      const small = b.querySelector('small');
      if (small) small.textContent = counts[b.dataset.filter];
    });
    const stat = doc.getElementById('stat');
    if (stat) {
      stat.querySelector('.t').textContent = T.stat(counts.ready, counts.all, counts.done);
      const bar = stat.querySelector('.meter i');
      if (bar) bar.style.transform = 'scaleX(' + (counts.all ? counts.done / counts.all : 0) + ')';
      stat.querySelector('.meter').hidden = !counts.all;
    }
    // пока уроков нет, фильтры «Готовые / Пройденные» ни к чему — остаётся поиск по частям
    const chips = doc.getElementById('filters');
    if (chips && !counts.all) {
      chips.hidden = true;
      chips.parentElement.classList.add('no-lessons');
    }

    const render = () => {
      const q = DV.util.norm(input ? input.value.trim() : '');
      const match = (l) => !q || DV.util.norm([l.id, l.title, l.summary, (l.keywords || []).join(' ')].join(' ')).includes(q);
      const pass = (l) => filter === 'all' || (filter === 'ready' && l.status === 'ready') || (filter === 'done' && l.status === 'ready' && DV.progress.isDone(l.id));
      let shown = 0;
      const nodes = DV.course.parts.map((p) => {
        const partHit = q && DV.util.norm(p.title + ' ' + p.summary).includes(q);
        const list = DV.course.lessonsOf(p.id).filter((l) => pass(l) && (partHit || match(l)));
        const hasLessons = DV.course.lessonsOf(p.id).length > 0;
        if (q && !partHit && !list.length) return null;
        if (filter !== 'all' && !list.length) return null;
        shown += 1;
        return H(
          'article',
          { class: 'part', id: 'part-' + p.id },
          H('div', { class: 'part-num', 'aria-hidden': 'true' }, String(p.id).padStart(2, '0')),
          H(
            'div',
            { class: 'part-body' },
            H('span', { class: 'kicker' }, T.part(p.id)),
            H('h3', null, p.title),
            H('p', { class: 'desc' }, p.summary),
            list.length ? H('ul', { class: 'lessons' }, list.map((l) => H('li', null, lessonRow(l)))) : !hasLessons ? H('p', { class: 'part-soon' }, H('span', { class: 'tag' }, T.soon), T.partSoon) : null
          )
        );
      });
      box.replaceChildren(...nodes.filter(Boolean));
      if (empty) empty.hidden = shown > 0;
    };
    filters.forEach((b) =>
      b.addEventListener('click', () => {
        filter = b.dataset.filter;
        filters.forEach((o) => o.setAttribute('aria-pressed', String(o === b)));
        render();
      })
    );
    if (input) input.addEventListener('input', DV.util.debounce(render, 80));
    render();
  }

  /** Главная кнопка героя: «Продолжить» последний урок, «Начать» первый — или «Смотреть программу». */
  function startButton() {
    const a = doc.getElementById('start');
    if (!a) return;
    const label = a.querySelector('span') || a;
    const last = DV.course.byId(DV.progress.last());
    const first = DV.course.ready()[0];
    if (last && last.status === 'ready') {
      a.href = DV.course.href(last.id, r());
      label.textContent = T.continue + last.title;
    } else if (first) {
      a.href = DV.course.href(first.id, r());
      label.textContent = T.start + first.title;
    } else {
      a.href = '#program';
      label.textContent = T.toProgram;
    }
  }

  function init() {
    DV.storage.set('lang', DV.lang);
    const main = doc.querySelector('main');
    const head = DV.page.header(null);
    doc.body.prepend(DV.page.skipLink(main), head);
    main.after(DV.page.footer());
    DV.page.wireHeader(head);
    heroArt(doc.getElementById('hero-art'));
    loop(doc.getElementById('loop'), doc.getElementById('loop-caption'));
    program();
    startButton();
    if (root.location.hash) {
      const target = doc.getElementById(decodeURIComponent(root.location.hash.slice(1)));
      if (target) setTimeout(() => target.scrollIntoView(), 50);
    }
    DV.bus.emit('pageready', { lesson: null, main });
  }

  DV.home = { init, lemniscate, STAGES, LOOP_TEXT };
})(typeof window !== 'undefined' ? window : globalThis);
