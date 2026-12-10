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
├── cka/index.html, cks/index.html            # книги подготовки к CKA и CKS (пока оглавления, ru) — собирает tools/cert.mjs
├── lab/                                      # эмулятор Kubernetes (ru): index.html, lab.js (интерфейс), lab.css, engine/*.js (движок)
├── 404.html                                  # одна страница на три языка (пути от корня)
├── assets/
│   ├── css/site.css                          # дизайн-система: токены, каркас, компоненты
│   ├── img/                                  # favicon.svg; og.png и значки — из tools/images.mjs
│   └── js/
│       ├── boot.js                           # единственный скрипт страницы: тема, CDN, модули по порядку; data-page: lesson | home | doc | app
│       ├── core.js                           # DV.h/svg, bus, storage, progress, theme, ui; языки DV.lang, DV.i18n, DV.T
│       ├── course.js                         # ПРОГРАММА: части, уроки, переводы — источник истины
│       ├── page.js                           # каркас урока и документа: шапка, оглавление, код, вкладки, тест, конец урока
│       ├── home.js                           # главная: граф коммитов, петля DevOps, программа
│       ├── markdown.js, assistant.js         # ИИ-наставник (DV.md, DV.assistant): на каждой странице, стили — css/assistant.css
│       └── analytics.js                      # GA4: GA_ID; только на devops.javharbek.uz, без рекламных cookie
├── sitemap.xml, robots.txt, site.webmanifest
├── tools/                                    # new_lesson.mjs, sitemap.mjs, images.mjs, qa.mjs, qa_assistant.mjs, serve.py, cert.mjs + cert/*.mjs
├── tests/js/                                 # node --test: программа, переводы, ссылки, карта сайта, аналитика, главная, эмулятор (lab.test.js), наставник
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

## 3а. Книги подготовки к сертификации (CKA, CKS)

* Источник — `tools/cert/cka.mjs` и `tools/cert/cks.mjs`: факты об экзамене (сверены по официальным страницам, дата в
  `checked`), домены CNCF с весами и компетенциями, части → главы → параграфы `[название, 'материалы', [пункты]]`,
  приложения. Материалы — коды с числом: `e` примеры, `r` рецепты, `t` советы, `p` ловушки, `l` лабораторные,
  `k` задачи в формате экзамена, `q` контрольные вопросы. Глава: `domain`, `cover` (номера компетенций домена), `goal`,
  `test: [задач, минут]`; часть — `mock: [задач, минут]` (промежуточный экзамен). Пробный экзамен — параграф,
  название которого начинается с «Пробный экзамен».
* `node tools/cert.mjs` собирает `cka/index.html` и `cks/index.html`: нумерацию, «Книгу в цифрах», время, долю доменов,
  план по неделям (`weeks`) и полное содержание в конце. Страницы руками не правьте.
* Тест `cert.test.js`: страницы актуальны, веса дают 100 %, каждая компетенция покрыта главой, якоря целы, число глав
  на карточках главной совпадает. Книги пока только на русском; при изменении программы CNCF обновите домены и `checked`.

## 3б. Эмулятор Kubernetes (`lab/`)

Тренажёр в браузере: кластер Kubernetes v1.37 из трёх узлов (`controlplane` 172.30.1.2, `node01`, `node02`), терминал
и задачи с автоматической проверкой. Сервер не нужен — всё моделирует JavaScript, детерминированно (зерно `seed`).

* **Движок** — `lab/engine/*.js`, обычные скрипты на `DV.k8s`, работают и в браузере, и в Node (тесты). Порядок:
  `util` (Mulberry32, количества, время, `udiff`/`ndiff`) → `yaml` → `jq` (подмножество jq 1.7 и yq v4: фильтры,
  интерполяция, присваивания, `-r -c -n -s -e --arg`, `yq -i`) → `schema` (поля ресурсов для проверки и `kubectl explain`)
  → `sh` (разбор bash: конвейеры, перенаправления, heredoc, `&&`, циклы) → `cluster` (хранилище объектов, допуск, RBAC,
  контроллеры: Deployment/ReplicaSet/DaemonSet/StatefulSet/Job/CronJob/HPA, планировщик, Endpoints и EndpointSlice,
  PV/PVC; CRD — `syncCrds` регистрирует виды, схема OpenAPI проверяется и отсекает лишние поля, `additionalPrinterColumns`)
  → `runtime` (kubelet и контейнеры: образы, пробы, OOM, CrashLoopBackOff с задержками, нативные sidecar, журналы, сеть
  и DNS, NetworkPolicy, Ingress, статические поды и control plane из манифестов, etcd и снимки, файловые системы узлов,
  утилиты coreutils, `K.Cluster.fresh(seed)`) → `gateway` (Gateway API v1.4: CRD и контроллер NGINX Gateway Fabric —
  статусы Gateway/HTTPRoute с причинами, `allowedRoutes`, ReferenceGrant, маршрутизация по хосту, пути, заголовкам,
  перенаправления, переписывание, веса) → `printers` (таблицы, describe, jsonpath — как у kubectl 1.37) → `kustomize`
  (`kubectl kustomize`, `apply/get/delete -k`: базы и оверлеи, префиксы, метки, образы, генераторы с хешем, патчи SMP и
  JSON6902) → `helm` (Helm v4.2: учебный репозиторий `https://charts.lab.local` с чартами nginx и redis, релизы в
  Secret `sh.helm.release.v1.*`, install/upgrade/rollback/uninstall, template, pull, values) → `kubectl` (в том числе
  `diff` с кодом выхода 1 при отличиях) → `term` (оболочка узла, ssh, systemctl, journalctl, crictl, etcdctl, kubeadm с
  токенами, helm, jq/yq, diff, vim/nano, оболочка в контейнере, Tab) → `tasks`. Новый модуль — в этот порядок, в
  `lab/index.html`, `tests/js/lab.test.js` и `tools/cert.mjs`.
* **Время модельное:** `c.tick(сек)`. Команды, которые ждут (`rollout status`, `wait`, `delete`, `sleep`, `drain`),
  двигают часы сами; страница тикает раз в секунду, пока вкладка видна.
* **Вывод — как у настоящих программ** (сверено с kubectl 1.37, crictl, systemd): формулировки ошибок, столбцы, describe.
  Если команды нет — честное сообщение эмулятора по-русски, а не выдуманный вывод.
* **Задача** (`tasks.js`): `{id, track: 'cka'|'cks'|'practice', chapter, level 1–3, minutes, title, story (HTML),
  setup(c), checks: [{text, test(c) → true | 'почему нет'}], hints: [HTML], solution: [строки терминала]}`. Проверки
  смотрят на результат (под готов, запрос проходит, флаг в манифесте), а не на способ решения. Помощники: `kube(c, yaml)`,
  `deployReady`, `podRunning`, `http(c, ns, url)` (временный под-клиент), `can`, `manifestFlags`, `nodeReady`.
  `chapter` — номер главы книги `cka/` или `cks/`: `tools/cert.mjs` ставит в главу ссылки «В эмуляторе», после правки
  задач пересоберите книги.
* **Тест `lab.test.js`** для каждой задачи: после `prepare` хотя бы одна проверка не проходит, а после команд из
  `solution` (через терминал) проходят все. Новая задача без такого решения не принимается.
* **Интерфейс** (`lab.js`, `DV.app`; `boot.js` с `data-page="app"`): слева — задачи (условие, критерии, «Проверить»,
  подсказки по одной, решение с кнопкой «В терминал») и карта кластера (то, что видит kubectl), справа — терминал
  (история, Tab, Ctrl+C/L/U/D, вставка нескольких строк, heredoc, цвета ANSI), редактор для vim/nano/kubectl edit
  (`:w`, `:wq`, `:q!`, Ctrl+S; nano — Ctrl+O, Ctrl+X). Узкий экран — «Задача | Терминал | Кластер» и клавиши терминала.
  Ctrl+R — обратный поиск по истории, как в bash (Enter — выполнить, Esc и стрелки — оставить в строке, Ctrl+C/G — отмена).
  Состояние — `dv:lab:state` (кластер, терминал, экран), решённые — `dv:lab:done`. Ссылка на задачу — `lab/#<id>`.
* **Пробный экзамен** (`lab.js`, `examStart/examGo/examFinish`): набор — `K.tasks.exam(track, seed)` (CKA — 8 задач,
  CKS — 6; разные главы, хотя бы одна сложная; время — сумма оценок × 1,25, кратно 5 мин), у каждого вопроса свой
  кластер (переход сохраняет его, как смена контекста). Подсказок, решений, «Проверить» и карты кластера нет; итог —
  `K.tasks.examScore`: доля критериев задачи × её вес (минуты), проходной — 66 % / 67 %. Идущий экзамен — `dv:lab:exam`
  (кластеры вопросов), история — `dv:lab:exams` (10 последних); обычный сеанс после экзамена возвращается из `dv:lab:state`.
* **Проверка:** `node --test tests/js/lab.test.js`, затем `node tools/qa.mjs --only lab` (решает задачу через интерфейс,
  проверяет vim, Ctrl+R и пробный экзамен).

## 3в. ИИ-наставник (`assistant.js`, `markdown.js`, `css/assistant.css`)

Выделил текст → «Спросить ИИ» (или `Alt+I`, или кнопка в шапке рядом с темой) → панель чата справа. Перенесён из
блога javharbek.uz (а туда — из курсов): тот же бэкенд `claude-server` (порт 8137, OpenAI-совместимый
`/v1/chat/completions` с SSE поверх `claude -p`, вход — `claude login`), те же настройки, скриншот, лимиты.

* **Подключение.** `boot.js` грузит `markdown.js` и `assistant.js` на всех страницах, запуск — по `DV.bus 'pageready'`
  (его шлют `page.js`, `home.js`, `lab.js` с главным элементом). `site.css` подключает `assistant.css` через `@import`.
  В разметку страниц ничего добавлять не нужно.
* **Промпт и тексты** — `I18N` в `assistant.js` на трёх языках с одинаковыми ключами (тест `assistant.test.js`): наставник
  DevOps-сайта, Kubernetes v1.37, команды в блоках `bash`/`yaml`, образы с версией, сначала подсказка, а не решение.
* **Контекст:** страница (заголовок `.lesson-hero`, разделы `section > h2`, адрес), выделенный фрагмент, раздел и его текст
  (`textOf`: код и терминал — блоками, тест — пометкой). В эмуляторе раздел заменяет `DV.app.context()` (`lab.js`):
  задача, проверки с результатами, открытые подсказки, эталонное решение и последние 3500 символов терминала; во время
  пробного экзамена эталона и подсказок нет, а промпт разрешает только общие подсказки.
* **Формул нет:** в `markdown.js` `MATH = false` — `$HOME`, `$(…)` в ответах остаются текстом. Код подсвечивает
  highlight.js; на главной и в эмуляторе (где `boot.js` его не грузит) — подгружается при открытии панели.
* **Безопасность:** запрос без `allow_tools`, `permission_mode`, `cwd`; ответ — недоверенные данные, только через
  `DV.h`/textContent, ссылки только http/https. Лимит запроса — 22 000 символов (командная строка Windows).
* **Сервер.** `https://devops.javharbek.uz` разрешён в `SITE_ORIGINS` claude-server обоих курсов (math_lessons и
  ml_gradient_boosting; APK собирается из math_lessons). Для старой копии сервера панель предлагает команду с
  `CLAUDE_SERVER_ALLOWED_ORIGINS=<адрес страницы>`. Правки сервера — в оба репозитория курсов.
* **Хранение:** настройки — `dv:assistant:settings`, диалоги — `dv:assistant:chat:<путь страницы>`, в эмуляторе — ещё `#<задача>` (у пробного экзамена — `#exam-<время начала>`; `lab.js` шлёт `DV.bus` `appcontext` при смене задачи); скриншоты не сохраняются.
* **Проверка:** `node --test tests/js/assistant.test.js`, затем `node tools/qa_assistant.mjs` (подставной сервер: выделение →
  вопрос → ответ потоком, контекст эмулятора и экзамена, три языка, 390 px, тёмная тема).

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
node tools/cert.mjs                 # после правки tools/cert/*.mjs или задач эмулятора — пересобрать cka/ и cks/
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
