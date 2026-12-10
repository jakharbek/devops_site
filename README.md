# DevOps по косточкам — devops.javharbek.uz

DevOps на трёх языках (русский, английский, узбекский), по порядку и без магии: Linux, сети, Git, контейнеры,
CI/CD, инфраструктура как код, Kubernetes, наблюдаемость. Каждая тема — от смысла к устройству и к командам,
которые можно повторить у себя.

Сайт — младший брат [«Математики по косточкам»](https://math.javharbek.uz/) (тот же дизайн и устройство) и часть
проектов автора вместе с блогом [javharbek.uz](https://javharbek.uz/).

> Сейчас это каркас: главная, программа из девяти частей (черновик), шаблон урока, «Образец оформления», 404,
> карта сайта, тесты и публикация. Уроков пока нет — их добавляет `tools/new_lesson.mjs`.

## Что внутри

- **Статический сайт без сборщика.** Обычные скрипты и глобальный объект `DV`; страницы работают по `http://` и с диска.
- **Три языка:** `ru` в корне, `en/` и `uz/` — переводы с той же разметкой; переключатель RU / EN / UZ запоминает выбор.
- **Светлая и тёмная тема:** по системе, переключатель в шапке.
- **Компоненты урока:** код с подсветкой и кнопкой «Копировать», терминал (копируются только команды), вкладки
  для разных ОС, дерево файлов, шаги, выноски, «Разбор по косточкам», задачи, тест, «урок пройден».
  Все они — на странице [`styleguide/`](styleguide/index.html) (не индексируется).
- **Эмулятор Kubernetes** ([`lab/`](lab/index.html)): кластер из трёх узлов в браузере — kubectl (с `diff` и
  Kustomize), Helm 4, Gateway API, CRD, ssh, systemctl, crictl, etcdctl, jq/yq, vim — 52 задачи по главам CKA и CKS
  с автоматической проверкой и пробный экзамен с таймером и итогом в процентах. Без сервера.
- **ИИ-наставник** на каждой странице: выделите команду или абзац → «Спросить ИИ» (или Alt+I, или кнопка в шапке) →
  панель чата справа. Отвечает Claude через локальный [`claude-server`](https://github.com/jakharbek/ml_gradient_boosting/tree/main/claude-server)
  на компьютере читателя (или приложение Claude Server на Android) — ключ API не нужен. В эмуляторе наставник видит
  задачу, проверки и вывод терминала; на пробном экзамене даёт только общие подсказки.
- **SEO и превью:** `canonical`, `hreflang`, Open Graph с картинкой, `sitemap.xml`, `robots.txt`, манифест и значки.
- **Аналитика:** Google Analytics 4 с Consent Mode, без рекламных cookie, не считает при DNT/GPC и локально.
  Включается, когда в `assets/js/analytics.js` задан ID потока.

## Команды

```bash
python3 tools/serve.py                        # сайт на http://127.0.0.1:8010
node --test "tests/js/*.test.js"              # тесты: программа, переводы, ссылки, карта сайта, аналитика
npm i && npx playwright install chromium      # один раз — для проверок в браузере
node tools/qa.mjs [--only home] [--lang en] [--shots out/]   # страницы в браузере: обе темы, 1440 и 390 px
node tools/qa_assistant.mjs [--shots out/]    # ИИ-наставник: сквозной сценарий с подставным сервером
node tools/new_lesson.mjs 1.1 "Название"      # заготовка урока + запись в программе
node tools/new_lesson.mjs 1.1 --translate     # копии en/ и uz/ для перевода
node tools/sitemap.mjs                        # обновить sitemap.xml (после публикации урока)
node tools/images.mjs                         # пересобрать og.png и значки
```

## Домен и публикация

Публикует `.github/workflows/pages.yml` при каждом изменении `main` (сначала тесты). Pull request проверяет
`.github/workflows/ci.yml` (тесты и браузер).

Один раз:

1. **GitHub → Settings → Pages → Build and deployment → Source: GitHub Actions.**
2. **DNS у регистратора `javharbek.uz`:** запись `CNAME` — имя `devops`, значение `jakharbek.github.io.`
   (TTL — по умолчанию). Так же устроен `math.javharbek.uz`.
3. **Settings → Pages → Custom domain:** `devops.javharbek.uz` → Save. Когда проверка DNS пройдёт и выпустится
   сертификат (обычно до часа), включите **Enforce HTTPS**.
4. Рекомендуется подтвердить домен в **GitHub → Settings (профиля) → Pages → Add a domain** — тогда никто
   другой не сможет привязать поддомены `javharbek.uz` к своему репозиторию.

## Правила

Все правила проекта — в [AGENTS.md](AGENTS.md).
