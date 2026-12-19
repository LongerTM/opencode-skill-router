# opencode-skill-router

[![Tests](https://github.com/LongerTM/opencode-skill-router/actions/workflows/tests.yml/badge.svg)](https://github.com/LongerTM/opencode-skill-router/actions/workflows/tests.yml)
[![OpenCode 2.6+](https://img.shields.io/badge/OpenCode-2.6%2B-blue)](https://opencode.ai)
[![Node 20+](https://img.shields.io/badge/Node-20%2B-339933)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**English** | [Русский](README.ru.md)

OpenCode plugin that replaces the verbose skill catalog in the system prompt with a compact grouped index and adds a `skill_search` tool for on-demand full descriptions.

One file (`skill-router.js`), zero runtime dependencies, no network, MIT.

## The problem

OpenCode 2.6+ injects every installed skill (name + full description) into the system prompt on every request. With 87 skills installed (superpowers, caveman, ponytail, understand packs, etc.) that is about **20,200 characters (~5.6k tokens) per request** and a flat list of 87 lines with heavy overlap: 9 `understand-*` skills, 12 `caveman-*` skills, 6 `ponytail-*` skills, six skills with `review` in the name. The model has to pick from a long list of near-duplicates, and every extra skill makes the prompt heavier.

## What it does

- **Compacts the skill block.** In `ctx.session.hook("context", ev)` the plugin rewrites `ev.system` entries: `<available_skills>…</available_skills>` becomes a compact deterministic `<skill_catalog>` grouped by purpose — 10 groups, each skill as `name [short tag]`. For 87 skills: ~20,200 → ~4,000 characters (~80% smaller).
- **Keeps prompt caching intact.** Same input → byte-identical output; the marker `<!-- skill-router:catalog:v1 -->` makes rewrites idempotent (a second pass changes nothing).
- **Adds `skill_search`.** BM25 search over installed skills (name weight 4, tag 3, group 1, description 1). Russian queries are expanded into English terms, so «сверстай лендинг для кофейни» finds design/UI skills and «систематическая отладка упавших тестов» finds `systematic-debugging`. Results include the full original description, group, tag and id; the model then loads the chosen skill with the built-in `skill` tool using that id.
- **Dynamic taxonomy.** Built-in hints for ~90 known skills (10 groups); unknown skills are grouped automatically by family prefix (`foo-*` → `Foo Family`), keyword classification, or fallback `Other`. Any skill can be overridden in config.
- **Handles OpenCode skill deltas.** "New skills are available…", "The following skills have changed…" blocks are compacted too.
- **Audits the catalog.** `/skillrouter audit` shows group sizes, overlapping skill descriptions and skills that were never loaded.
- **Never breaks a session.** All hooks are wrapped in `try/catch`; on an unknown prompt format the original text is left untouched.

## Before / after

Before (system prompt, per request):

```xml
<available_skills>
  <skill>
    <id>design</id>
    <name>design</name>
    <description>Comprehensive design skill: brand identity, design tokens, UI styling…</description>
  </skill>
  <!-- … 86 more skills with full descriptions … -->
</available_skills>
```

After:

```text
<!-- skill-router:catalog:v1 -->
<skill_catalog>
Skills are grouped by purpose with short tags. Before non-trivial work, call skill_search({query:"..."}) to get full skill descriptions, then load the chosen skill with the skill tool using its id.
- Design & UI: accessibility-engineering [WCAG, screen readers]; banner-design [social ads, banners]; brand [voice, visual identity]; …; slides [presentations, charts]
- Caveman Family: caveman [terse mode, efficiency]; caveman-commit [Conventional Commits]; …
- Ponytail Family: ponytail [minimal solutions]; ponytail-audit [codebase analysis]; …
- … (10 group lines in total)
</skill_catalog>
```

`skill_search` returns the full descriptions on demand:

```text
Found 3 skill(s) for "landing page design":
1. design (id: design) — Design & UI — brand, UI systems
   Comprehensive design skill: brand identity, design tokens, UI styling…
   Load: call the skill tool with this skill's id.
```

## How it works

1. `ctx.session.hook("context", …)` — receives `ev.system` (array of `{ text }` entries) before the model call; matching entries are replaced with `{ ...item, text }`.
2. `ctx.tool.transform` — registers tool `search` in namespace `skill` (→ `skill_search`) with input `{ query, group?, limit? }`.
3. `ctx.tool.hook("execute.before", …)` — observes built-in `skill` tool calls to count loaded skills.
4. `ctx.command.transform` — registers `/skillrouter`.

Local data lives in `~/.config/opencode/skill-router/`: `config.json`, `ledger.jsonl` (events: `transform`, `search`, `loaded`), `skill-router.log` (JSONL, rotates to `.log.1`).

## Installation

Copy `skill-router.js` to `~/.config/opencode/plugins/skill-router.js` and restart OpenCode.

Or install the latest version from GitHub with one command:

**PowerShell (Windows):**

```powershell
irm https://raw.githubusercontent.com/LongerTM/opencode-skill-router/main/scripts/install-remote.ps1 | iex
```

**bash (macOS/Linux):**

```bash
curl -fsSL https://raw.githubusercontent.com/LongerTM/opencode-skill-router/main/scripts/install-remote.sh | bash
```

Or use the scripts from this repository:

- **PowerShell:** `scripts\install.ps1` (local copy), `scripts\install-remote.ps1` (from GitHub); remove with `scripts\uninstall.ps1`.
- **bash:** `scripts/install.sh`, `scripts/install-remote.sh`; remove with `scripts/uninstall.sh`.

Uninstalling the plugin does not delete `~/.config/opencode/skill-router/` (config, ledger, log).

## Usage

`/skillrouter` commands:

| Command | Description |
| --- | --- |
| `stats [session\|all]` | Transform count, saved chars / ~tokens, searches, loaded skills, most loaded skills |
| `audit` | Catalog size, groups, families, overlapping descriptions, never-loaded skills (from ledger) |
| `groups` | Groups and tags of the current catalog |
| `doctor` | Diagnostics: config, data dir, scanned skills, last transform |
| `version` | Plugin version |
| `help` | Help |

`skill_search` arguments: `query` (required), `group` (optional, group id/title or substring), `limit` (1..15, optional, default `maxResults`).

## Configuration

`~/.config/opencode/skill-router/config.json` is created with defaults on first launch.

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `enabled` | boolean | `true` | Enable/disable the plugin |
| `mode` | string | `"compact"` | `"compact"` (grouped index), `"search-only"` (no list, only `skill_search`), `"off"` |
| `maxResults` | integer | `5` | Default `skill_search` result limit (clamped 1..15) |
| `taxonomyHints` | boolean | `true` | Use built-in group/tag hints for known skills |
| `overrides` | object | `{}` | Per-skill overrides: `{ "my-skill": { "group": "Design & UI", "tag": "my tag" } }` |
| `logMaxBytes` | integer | `524288` | Max log size before rotating to `skill-router.log.1` (min 4096) |

## Privacy

- No telemetry and no network requests. Built-in taxonomy hints are embedded in the file.
- Local files only: `config.json`, `ledger.jsonl`, `skill-router.log` in `~/.config/opencode/skill-router/`.
- As with any OpenCode context change, the compact catalog and search results are sent to the model OpenCode is using.

## Development

Requires Node 20+.

```bash
node --check skill-router.js
node --test
```

48 tests (`node:test` + `assert/strict`), no external dependencies; CI runs on Node 20 and 22. Repository layout: `skill-router.js`, `tests/`, `fixtures/` (real OpenCode 2.6.4 prompt shapes), `bench/eval-tasks.json` (40 skill-selection benchmark tasks), `bench/taxonomy.json` (curated hints).

## License

MIT
