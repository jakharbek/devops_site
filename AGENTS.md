# AGENTS.md — руководство для ИИ-агентов и авторов сайта

Проект — сайт **«DevOps по косточкам»** (devops.javharbek.uz): DevOps от командной строки до Kubernetes.
Устройство и дизайн повторяют [«Математику по косточкам»](https://github.com/jakharbek/math_lessons) и блог
[javharbek.uz](https://javharbek.uz/): Manrope, STIX Two Text, JetBrains Mono, минимализм, светлая и тёмная тема.

Этот файл — **источник истины о правилах проекта**. `CLAUDE.md` импортирует его.

## 1. Золотые правила

1. **Три языка: русский (основной), английский, узбекский (латиница).** Русский текст пишут первым, переводы
   повторяют его полностью, с той же разметкой. Идентификаторы в коде — английские. Термин при первом упоминании —
   с английским оригиналом: «конвейер (pipeline)».
2. **По косточкам.** Зачем → как устроено → руками → проверка. Инструмент или понятие не используется раньше,
   чем объяснено, — или есть ссылка на урок, где оно объясняется (`<a data-lesson="1.2"></a>`).
3. **Точно и проверяемо.** Каждая команда и конфигурация в уроке запускалась; вывод в терминале — настоящий.
   Версии инструментов указываются, где от них зависит результат.
4. **Безопасно по умолчанию.** В примерах — без секретов и реальных адресов; опасные команды — в выноске
   `env danger`; образы и пакеты — с версией, не `latest`.
5. **Без сборщика.** Обычные скрипты (не ES-модули), глобальный объект `DV`; страницы работают и по `http://`,
   и с диска. Внешнее — только highlight.js с CDN и шрифты Google Fonts; без них сайт работает.
6. **Минимализм.** Монохром + один синий акцент, радиус 4px, без теней у карточек. Новые цвета — только токенами
   `:root` в `assets/css/site.css` (оба режима темы). Без значков волшебной палочки и искр.

## 2. Карта репозитория

```text
.
├── index.html, en/index.html, uz/index.html   # главная: герой, петля DevOps, программа, «как устроено», проекты автора
├── lessons/lesson_X_Y/index.html             # урок (ru): только содержание; en/lessons/…, uz/lessons/… — переводы
├── styleguide/index.html                     # «Образец оформления»: все компоненты (noindex) — и сценарий QA
├── 404.html                                  # одна страница на три языка (пути от корня)
├── assets/
│   ├── css/site.css                          # дизайн-система: токены, каркас, компоненты
│   ├── img/                                  # favicon.svg; og.png и значки — из tools/images.mjs
│   └── js/
│       ├── boot.js                           # единственный скрипт страницы: тема, CDN, модули по порядку
│       ├── core.js                           # DV.h/svg, bus, storage, progress, theme, ui; языки DV.lang, DV.i18n, DV.T
│       ├── course.js                         # ПРОГРАММА: части, уроки, переводы — источник истины
│       ├── page.js                           # каркас урока и документа: шапка, оглавление, код, вкладки, тест, конец урока
│       ├── home.js                           # главная: граф коммитов, петля DevOps, программа
│       └── analytics.js                      # GA4: GA_ID; только на devops.javharbek.uz, без рекламных cookie
├── sitemap.xml, robots.txt, site.webmanifest
├── tools/                                    # new_lesson.mjs, sitemap.mjs, images.mjs, qa.mjs, serve.py
├── tests/js/                                 # node --test: программа, переводы, ссылки, карта сайта, аналитика, главная
└── .github/workflows/                        # pages.yml — публикация из main; ci.yml — проверка pull request
```

## 3. Урок

Заготовка: `node tools/new_lesson.mjs 1.1 "Название"` — страница и запись в `course.js` (`status: 'draft'`,
`ruOnly: true`). Урок виден в программе как «скоро», пока не получит `status: 'ready'`.

Запись в `assets/js/course.js`:

```js
{ id: '1.1', part: 1, status: 'ready', title: '…', short: '…', subtitle: '…', summary: '…',
  minutes: 30, level: 1, objectives: ['…'], keywords: ['…'] }
```

Порядок разделов (`<section id><h2>`): **Зачем это нужно → Интуиция → Как устроено → Разбор по косточкам →
Руками → Частые ошибки → Задачи → Итоги → Проверь себя**. `class="unnumbered"` — без номера; `#summary` и `#quiz`
обязательны.

### Компоненты разметки

| Разметка | Что даёт |
|---|---|
| `<div class="env def\|example" data-name="…">` | «Определение N», «Пример N» — нумеруются сами |
| `<div class="env intuition\|tip\|note\|warn\|danger\|history">` | выноска; `data-label` — свой заголовок |
| `<pre data-title="Dockerfile"><code class="language-dockerfile">…</code></pre>` | код: шапка (файл или язык), «Копировать», подсветка |
| `<pre class="console" data-title="user@host"><code>$ команда\nвывод</code></pre>` | терминал: копируются только команды (`$ `, `# `, продолжение после `\`) |
| `<div class="tabs" data-group="os"><div class="tab" data-label="Ubuntu">…</div>…</div>` | вкладки; одна группа переключается вместе, выбор запоминается |
| `<pre class="tree">` (`<b>` — папка, `<i>` — комментарий) | дерево файлов |
| `<ol class="steps"><li><b>Шаг.</b>…</li></ol>` | пронумерованные шаги |
| `<div class="bones"><details class="bone"><summary>…</summary><div class="bone-body">…</div></details></div>` | «Разбор по косточкам», нумерация 1, 1.1 |
| `<details class="deeper"><summary>…</summary><div class="deeper-body">…</div></details>` | необязательный блок «Глубже» |
| `<div class="exercise" data-stars="1..3" data-name="…">…<details><summary>Решение</summary><div class="sol">…</div></details></div>` | «Задача N ★☆☆» |
| `<div class="quiz"><script type="application/json">[{"q","options","answer","explain"}]</script></div>` | тест; `answer` — индекс или массив |
| `.table-wrap > table.data`, `.takeaway`, `.lead`, `.term`, `kbd` | таблица, итоги, вводный абзац, термин, клавиши |
| `<a data-lesson="1.2"></a>` | ссылка на урок с названием; не готов — текст с меткой «скоро» |

Языки кода для подсветки: всё из стандартной сборки highlight.js (bash, yaml, json, ini, python, go, sql, diff,
makefile…) плюс `dockerfile` и `nginx` (подключает `boot.js`). Для HCL пишите `language-plaintext`.

## 4. Языки

* Перевод урока — `node tools/new_lesson.mjs 1.1 --translate`, затем перевести текст, не меняя разметку
  (тест `i18n.test.js` сверяет id, class и data-* с русской страницей и запрещает кириллицу), добавить
  `TR.en.lessons['1.1']` и `TR.uz.lessons['1.1']` в `course.js` (столько же целей) и снять `ruOnly`.
* Тексты каркаса — `STRINGS` в `core.js` (`DV.T`), подписи петли — `LOOP_TEXT` в `home.js`.
* Узбекский — латиница, ‘ (U+2018) в o‘, g‘ и ’ (U+2019) как тутук белгиси (ta’rif).

## 5. Команды и проверка

```bash
node --test "tests/js/*.test.js"    # обязательно перед коммитом
node tools/qa.mjs                   # браузер: ошибки JS, прокрутка на 390 px, каркас, код, вкладки, тест; обе темы
node tools/sitemap.mjs              # после публикации или перевода урока (тест сверяет sitemap.xml)
```

Чек-лист перед завершением: тесты зелёные; `qa.mjs` без проблем; страница просмотрена глазами в светлой и
тёмной теме и на 390 px (`--shots`); переводы обновлены вместе с русским текстом; `sitemap.xml` актуален;
каждая команда урока проверена запуском.

## 6. Частые ошибки

* `*/` внутри блочного комментария JS (например, путь `lessons/*/…`) закрывает комментарий.
* `data-scripts` в `boot.js` — список через запятую.
* В `pre` экранируйте `<`, `>` и `&` (`&lt;`…); в `{{ }}` шаблонов ничего экранировать не нужно.
* 404.html использует пути от корня (`/assets/…`): так он работает на любой глубине адреса.
* JetBrains Mono рисует лигатуры (`->`, `<!--`); в коде они выключены в `site.css` — не включайте обратно.
* Свой Chromium для `qa.mjs` и `images.mjs` — переменная `CHROMIUM_PATH`.
