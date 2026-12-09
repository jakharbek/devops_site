/* =====================================================================================
 * ПРОГРАММА — источник истины о частях и уроках сайта.
 *
 * Части (PARTS) — разделы программы; уроки (LESSONS) — записи вида
 *   {
 *     id: '1.1', part: 1, status: 'ready',            // 'ready' — опубликован, иначе показан как «скоро»
 *     title: 'Файлы и процессы', short: 'Файлы и процессы',
 *     subtitle: '…', summary: '…',                    // подзаголовок урока и фраза для программы
 *     minutes: 30, level: 1,                          // уровень 1–4: начальный … экспертный
 *     objectives: ['…'], keywords: ['…'],
 *     ruOnly: true,                                   // необязательно: урок пока только на русском
 *   }
 * Папка урока — lessons/lesson_1_1/ (и en/lessons/…, uz/lessons/… для переводов).
 * Переводы частей и уроков — в TR (en, uz). Заготовку урока делает tools/new_lesson.mjs.
 *
 * Скрипт работает и в браузере (window.DV), и в Node.js (globalThis.DV) — для тестов.
 * ===================================================================================== */
(function (root) {
  'use strict';
  const DV = root.DV || (root.DV = {});
  const LANG = DV.lang || 'ru';

  /* ---------------------------------- части ---------------------------------------- *
   * Черновик дорожной карты: части видны на главной как «скоро», пока в них нет уроков.
   * Название, описание и порядок частей можно свободно менять.                          */
  const PARTS = [
    { id: 1, title: 'Linux и командная строка', summary: 'Файлы, процессы, права, пакеты и systemd. Bash как рабочий инструмент: конвейеры, переменные, скрипты.' },
    { id: 2, title: 'Сети', summary: 'Как пакет доходит до сервера: IP, TCP и UDP, DNS, HTTP и TLS, порты, прокси и балансировщики.' },
    { id: 3, title: 'Git и совместная работа', summary: 'Коммиты, ветки и слияния изнутри; pull request, ревью и правила ветвления в команде.' },
    { id: 4, title: 'Контейнеры', summary: 'Что такое контейнер на самом деле: пространства имён и cgroups, образы и слои, Dockerfile, Compose, реестры.' },
    { id: 5, title: 'CI/CD', summary: 'Конвейер от коммита до продакшена: сборка, тесты, артефакты, окружения, стратегии выкладки и откат.' },
    { id: 6, title: 'Инфраструктура как код', summary: 'Серверы и сети, описанные кодом: Terraform, состояние и модули; настройка машин через Ansible.' },
    { id: 7, title: 'Kubernetes', summary: 'Поды, деплойменты, сервисы и Ingress; конфигурация и секреты, Helm, как кластер чинит сам себя.' },
    { id: 8, title: 'Наблюдаемость', summary: 'Метрики, логи и трейсы; Prometheus и Grafana, алерты, SLO и бюджет ошибок.' },
    { id: 9, title: 'Надёжность и безопасность', summary: 'Секреты, резервные копии, обновления без простоя, разбор инцидентов и культура SRE.' },
  ];

  /* ---------------------------------- уроки ---------------------------------------- */
  const LESSONS = [];

  /* ---------------------------------- переводы ------------------------------------- */
  const TR = {
    en: {
      site: { title: 'DevOps, bone by bone', subtitle: 'DevOps from the command line to Kubernetes — piece by piece' },
      parts: {
        1: { title: 'Linux and the command line', summary: 'Files, processes, permissions, packages and systemd. Bash as a working tool: pipelines, variables, scripts.' },
        2: { title: 'Networking', summary: 'How a packet reaches a server: IP, TCP and UDP, DNS, HTTP and TLS, ports, proxies and load balancers.' },
        3: { title: 'Git and teamwork', summary: 'Commits, branches and merges from the inside; pull requests, review and branching rules in a team.' },
        4: { title: 'Containers', summary: 'What a container really is: namespaces and cgroups, images and layers, Dockerfile, Compose, registries.' },
        5: { title: 'CI/CD', summary: 'The pipeline from commit to production: build, tests, artifacts, environments, release strategies and rollback.' },
        6: { title: 'Infrastructure as code', summary: 'Servers and networks described as code: Terraform, state and modules; configuring machines with Ansible.' },
        7: { title: 'Kubernetes', summary: 'Pods, deployments, services and Ingress; configuration and secrets, Helm, how a cluster heals itself.' },
        8: { title: 'Observability', summary: 'Metrics, logs and traces; Prometheus and Grafana, alerts, SLOs and the error budget.' },
        9: { title: 'Reliability and security', summary: 'Secrets, backups, zero-downtime updates, incident reviews and the SRE culture.' },
      },
      lessons: {},
    },
    uz: {
      site: { title: 'DevOps: mayda detallarigacha', subtitle: 'Buyruq satridan Kubernetesgacha — DevOps qismma-qism' },
      parts: {
        1: { title: 'Linux va buyruq satri', summary: 'Fayllar, jarayonlar, huquqlar, paketlar va systemd. Bash — ish quroli: konveyerlar, o‘zgaruvchilar, skriptlar.' },
        2: { title: 'Tarmoqlar', summary: 'Paket serverga qanday yetib boradi: IP, TCP va UDP, DNS, HTTP va TLS, portlar, proksi va balansirovkachilar.' },
        3: { title: 'Git va jamoaviy ish', summary: 'Kommitlar, tarmoqlar va birlashtirish ichkaridan; pull request, ko‘rib chiqish va jamoada tarmoqlash qoidalari.' },
        4: { title: 'Konteynerlar', summary: 'Konteyner aslida nima: nomlar fazosi va cgroups, obrazlar va qatlamlar, Dockerfile, Compose, reyestrlar.' },
        5: { title: 'CI/CD', summary: 'Kommitdan prodakshengacha konveyer: yig‘ish, testlar, artefaktlar, muhitlar, chiqarish strategiyalari va orqaga qaytarish.' },
        6: { title: 'Infratuzilma kod sifatida', summary: 'Kod bilan tasvirlangan serverlar va tarmoqlar: Terraform, holat va modullar; Ansible bilan mashinalarni sozlash.' },
        7: { title: 'Kubernetes', summary: 'Podlar, deploymentlar, servislar va Ingress; konfiguratsiya va sirlar, Helm, klaster o‘zini qanday tiklaydi.' },
        8: { title: 'Kuzatuvchanlik', summary: 'Metrikalar, loglar va treyslar; Prometheus va Grafana, ogohlantirishlar, SLO va xatolar byudjeti.' },
        9: { title: 'Ishonchlilik va xavfsizlik', summary: 'Sirlar, zaxira nusxalar, to‘xtalishsiz yangilash, insidentlar tahlili va SRE madaniyati.' },
      },
      lessons: {},
    },
  };

  /* ---------------------------------- сборка --------------------------------------- */
  const tr = LANG === 'ru' ? null : TR[LANG];
  const LESSON_FIELDS = ['title', 'short', 'subtitle', 'summary', 'objectives', 'keywords'];
  const langPrefix = (lang = LANG) => (lang === 'ru' ? '' : lang + '/');

  const parts = PARTS.map((p) => Object.assign({}, p, tr && tr.parts[p.id] ? tr.parts[p.id] : {}));
  const lessons = LESSONS.map((l) => {
    const out = Object.assign({ folder: 'lesson_' + l.id.replace('.', '_') }, l);
    const t = tr && tr.lessons[l.id];
    if (t) for (const k of LESSON_FIELDS) if (t[k] !== undefined) out[k] = t[k];
    // урок без перевода на языке страницы показывается как «скоро»
    if (tr && (l.ruOnly || !t)) out.status = 'soon';
    return out;
  });
  const byId = (id) => lessons.find((l) => l.id === id) || null;
  const ready = () => lessons.filter((l) => l.status === 'ready');

  DV.course = {
    title: tr ? tr.site.title : 'DevOps по косточкам',
    subtitle: tr ? tr.site.subtitle : 'DevOps от командной строки до Kubernetes — по косточкам',
    author: 'Javharbek Abdulatipov',
    url: 'https://devops.javharbek.uz/',
    links: {
      blog: 'https://javharbek.uz/' + LANG + '/',
      math: 'https://math.javharbek.uz/' + langPrefix(),
      boosting: 'https://jakharbek.github.io/ml_gradient_boosting/',
      repo: 'https://github.com/jakharbek/devops_site',
    },
    parts,
    lessons,
    byId,
    ready,
    part: (id) => parts.find((p) => p.id === id) || null,
    lessonsOf: (partId) => lessons.filter((l) => l.part === partId),
    /** Ссылка на урок относительно корня сайта; lang — язык (по умолчанию — язык страницы). */
    href: (id, rootPath = '', lang) => rootPath + langPrefix(lang) + 'lessons/lesson_' + id.replace('.', '_') + '/index.html',
    /** Главная на языке lang. */
    home: (rootPath = '', lang) => rootPath + langPrefix(lang) + 'index.html',
    /** Соседние готовые уроки. */
    neighbours(id) {
      const list = ready();
      const i = list.findIndex((l) => l.id === id);
      return { prev: i > 0 ? list[i - 1] : null, next: i >= 0 && i < list.length - 1 ? list[i + 1] : null };
    },
    /** Исходные данные (для тестов полноты переводов). */
    source: { PARTS, LESSONS, TR },
  };
})(typeof window !== 'undefined' ? window : globalThis);
