# opencode-skill-router

[![Tests](https://github.com/LongerTM/opencode-skill-router/actions/workflows/tests.yml/badge.svg)](https://github.com/LongerTM/opencode-skill-router/actions/workflows/tests.yml)
[![OpenCode 2.6+](https://img.shields.io/badge/OpenCode-2.6%2B-blue)](https://opencode.ai)
[![Node 20+](https://img.shields.io/badge/Node-20%2B-339933)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

[English](README.md) | **Русский**

Плагин для OpenCode: заменяет многословный каталог установленных скилов в системном промпте компактным сгруппированным индексом и добавляет инструмент `skill_search` для получения полных описаний по запросу.

Один файл (`skill-router.js`), ноль runtime-зависимостей, без сети, MIT.

## Проблема

OpenCode 2.6+ вставляет все установленные скилы (имя + полное описание) в системный промпт на каждый запрос. С 87 скилами (superpowers, caveman, ponytail, understand и т.д.) это примерно **20 200 символов (~5,6k токенов) на каждый запрос** и плоский список из 87 строк с сильными пересечениями: 9 скилов `understand-*`, 12 — `caveman-*`, 6 — `ponytail-*`, шесть скилов со словом review в имени. Модель выбирает из длинного списка почти одинаковых соседей, и каждый новый скил утяжеляет промпт.

## Что делает

- **Сжимает блок скилов.** В `ctx.session.hook("context", ev)` плагин переписывает элементы `ev.system`: `<available_skills>…</available_skills>` превращается в компактный детерминированный `<skill_catalog>`, сгруппированный по назначению — 10 групп, каждый скил в виде `имя [короткий тег]`. Для 87 скилов: ~20 200 → ~4 000 символов (примерно −80%).
- **Не ломает промпт-кэш.** Одинаковый вход → байт-в-байт одинаковый выход; маркер `<!-- skill-router:catalog:v1 -->` делает преобразование идемпотентным (повторный проход ничего не меняет).
- **Добавляет `skill_search`.** Поиск BM25 по установленным скилам (имя — вес 4, тег — 3, группа — 1, описание — 1). Русские запросы разворачиваются в английские термины: «сверстай лендинг для кофейни» находит дизайн/UI-скилы, «систематическая отладка упавших тестов» — `systematic-debugging`. В ответе — полное оригинальное описание, группа, тег и id; затем модель загружает выбранный скил встроенным инструментом `skill` по этому id.
- **Динамическая таксономия.** Встроенные подсказки для ~90 известных скилов (10 групп); незнакомые скилы группируются автоматически: семейства по префиксу (`foo-*` → `Foo Family`), классификация по ключевым словам, fallback `Other`. Группу и тег любого скила можно переопределить в конфиге.
- **Обрабатывает дельты OpenCode.** Блоки «New skills are available…», «The following skills have changed…» тоже сжимаются.
- **Аудит каталога.** `/skillrouter audit` показывает размеры групп, пересекающиеся описания и скилы, которые ни разу не загружались.
- **Не ломает сессию.** Все хуки обёрнуты в `try/catch`; при незнакомом формате промпта исходный текст остаётся нетронутым.

## До / после

До (системный промпт, каждый запрос):

```xml
<available_skills>
  <skill>
    <id>design</id>
    <name>design</name>
    <description>Comprehensive design skill: brand identity, design tokens, UI styling…</description>
  </skill>
  <!-- … ещё 86 скилов с полными описаниями … -->
</available_skills>
```

После:

```text
<!-- skill-router:catalog:v1 -->
<skill_catalog>
Skills are grouped by purpose with short tags. Before non-trivial work, call skill_search({query:"..."}) to get full skill descriptions, then load the chosen skill with the skill tool using its id.
- Design & UI: accessibility-engineering [WCAG, screen readers]; banner-design [social ads, banners]; brand [voice, visual identity]; …; slides [presentations, charts]
- Caveman Family: caveman [terse mode, efficiency]; caveman-commit [Conventional Commits]; …
- Ponytail Family: ponytail [minimal solutions]; ponytail-audit [codebase analysis]; …
- … (всего 10 строк-групп)
</skill_catalog>
```

`skill_search` по запросу отдаёт полные описания:

```text
Found 3 skill(s) for "landing page design":
1. design (id: design) — Design & UI — brand, UI systems
   Comprehensive design skill: brand identity, design tokens, UI styling…
   Load: call the skill tool with this skill's id.
```

## Как это работает

1. `ctx.session.hook("context", …)` — получает `ev.system` (массив элементов `{ text }`) до вызова модели; подходящие элементы заменяются на `{ ...item, text }`.
2. `ctx.tool.transform` — регистрирует инструмент `search` в namespace `skill` (→ `skill_search`) со входом `{ query, group?, limit? }`.
3. `ctx.tool.hook("execute.before", …)` — наблюдает вызовы встроенного инструмента `skill`, чтобы считать загруженные скилы.
4. `ctx.command.transform` — регистрирует `/skillrouter`.

Локальные данные лежат в `~/.config/opencode/skill-router/`: `config.json`, `ledger.jsonl` (события `transform`, `search`, `loaded`), `skill-router.log` (JSONL, ротация в `.log.1`).

## Установка

Скопируйте `skill-router.js` в `~/.config/opencode/plugins/skill-router.js` и перезапустите OpenCode.

Или установите последнюю версию с GitHub одной командой:

**PowerShell (Windows):**

```powershell
irm https://raw.githubusercontent.com/LongerTM/opencode-skill-router/main/scripts/install-remote.ps1 | iex
```

**bash (macOS/Linux):**

```bash
curl -fsSL https://raw.githubusercontent.com/LongerTM/opencode-skill-router/main/scripts/install-remote.sh | bash
```

Или скриптами из репозитория:

- **PowerShell:** `scripts\install.ps1` (локальная копия), `scripts\install-remote.ps1` (с GitHub); удаление — `scripts\uninstall.ps1`.
- **bash:** `scripts/install.sh`, `scripts/install-remote.sh`; удаление — `scripts/uninstall.sh`.

Удаление плагина не удаляет каталог `~/.config/opencode/skill-router/` (конфиг, ledger, лог).

## Использование

Команды `/skillrouter`:

| Команда | Описание |
| --- | --- |
| `stats [session\|all]` | Число преобразований, сэкономленные символы / ~токены, поиски, загруженные скилы, топ загружаемых |
| `audit` | Размер каталога, группы, семейства, пересечения описаний, ни разу не загруженные скилы (по ledger) |
| `groups` | Группы и теги текущего каталога |
| `doctor` | Диагностика: конфиг, каталог данных, скан скилов, последнее преобразование |
| `version` | Версия плагина |
| `help` | Справка |

Аргументы `skill_search`: `query` (обязателен), `group` (опционально: id/название группы или подстрока), `limit` (1..15, опционально, по умолчанию `maxResults`).

## Конфигурация

`~/.config/opencode/skill-router/config.json` создаётся с дефолтами при первом запуске.

| Поле | Тип | По умолчанию | Описание |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | Включить/выключить плагин |
| `mode` | string | `"compact"` | `"compact"` (сгруппированный индекс), `"search-only"` (без списка, только `skill_search`), `"off"` |
| `maxResults` | integer | `5` | Лимит результатов `skill_search` по умолчанию (клэмп 1..15) |
| `taxonomyHints` | boolean | `true` | Использовать встроенные подсказки групп/тегов для известных скилов |
| `overrides` | object | `{}` | Переопределения для скила: `{ "my-skill": { "group": "Design & UI", "tag": "my tag" } }` |
| `logMaxBytes` | integer | `524288` | Максимальный размер лога до ротации в `skill-router.log.1` (минимум 4096) |

## Приватность

- Без телеметрии и сетевых запросов. Встроенные подсказки таксономии зашиты в файл.
- Локальные файлы только в `~/.config/opencode/skill-router/`: `config.json`, `ledger.jsonl`, `skill-router.log`.
- Как и любое изменение контекста OpenCode, сжатый каталог и результаты поиска уходят в контекст той модели, с которой работает OpenCode.

## Разработка

Нужен Node 20+.

```bash
node --check skill-router.js
node --test
```

48 тестов (`node:test` + `assert/strict`), без внешних зависимостей; CI на Node 20 и 22. Структура репозитория: `skill-router.js`, `tests/`, `fixtures/` (реальные форматы промпта OpenCode 2.6.4), `bench/eval-tasks.json` (40 задач бенчмарка выбора скилов), `bench/taxonomy.json` (выверенные подсказки).

## Лицензия

MIT
