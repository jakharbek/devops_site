# CLAUDE.md

Все правила проекта — в AGENTS.md (импортируется ниже). Здесь — только то, что специфично для Claude Code.

@AGENTS.md

## Специфика Claude Code

- **После любой правки** — `node --test "tests/js/*.test.js"`, затем `node tools/qa.mjs --only <id>`.
- **Визуальная проверка:** `node tools/qa.mjs --only <id> --shots <scratchpad>` и откройте PNG инструментом Read.
  Смотрите обе темы и 390 px. В облачной сессии без скачанного браузера — `CHROMIUM_PATH=/opt/pw-browsers/chromium`.
- **Большие уроки** пишите целиком за один вызов Write, затем проверяйте.
- **Коммиты** — только по просьбе пользователя; вливание PR — только после явного «да».
