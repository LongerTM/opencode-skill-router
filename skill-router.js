// skill-router.js — OpenCode plugin: compact grouped skill catalog + skill_search tool.
// Single file, zero runtime dependencies, no network. Node 20+ / ESM.
//
// What it does:
//  - Hook "session.context": replaces the bulky <available_skills>...</available_skills> block
//    in the system prompt with a compact deterministic <skill_catalog> (groups + short tags).
//  - Registers tool `skill_search` (namespace "skill", name "search"): BM25 search over the
//    installed skills, returns full original descriptions + ids for the built-in `skill` tool.
//  - Registers command `/skillrouter` (stats | audit | groups | doctor | version | help).
//  - Everything degrades to a no-op on errors and never breaks the host session.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

export const PLUGIN_ID = "skill-router";
export const VERSION = "0.1.0";
export const INDEX_MARKER = "<!-- skill-router:catalog:v1 -->";
export const CATALOG_OPEN = "<skill_catalog>";
export const CATALOG_CLOSE = "</skill_catalog>";

// ---------- Built-in taxonomy hints ----------
// Generated from the curated taxonomy (87 local skills + 3 well-known extras).
// Skills missing from the hints are grouped dynamically at runtime.

export const BUILTIN_TAXONOMY = {
  groups: [
    {"id":"design-ui","title":"Design & UI","titleRu":"Дизайн и UI","skills":{"design":"brand, UI systems","brand":"voice, visual identity","design-system":"tokens, components","banner-design":"social ads, banners","ui-styling":"shadcn, Tailwind","ui-ux-pro-max":"interfaces, responsive","frontend-ui-engineering":"production UI, a11y","impeccable":"interfaces, polish","accessibility-engineering":"WCAG, screen readers","slides":"presentations, charts"}},
    {"id":"caveman-family","title":"Caveman Family","titleRu":"Семейство Caveman","skills":{"caveman":"terse mode, efficiency","caveman-commit":"Conventional Commits","caveman-compress":"memory compression","caveman-discover":"workflow analysis","caveman-evidence-review":"cost optimization","caveman-explore":"repo scanning","caveman-help":"quick reference","caveman-learn":"token optimization","caveman-manage":"experiment control","caveman-optimize":"performance tuning","caveman-review":"code review","caveman-setup":"observability setup","caveman-stats":"usage tracking","megacave":"advanced features","ultracave":"premium features"}},
    {"id":"ponytail-family","title":"Ponytail Family","titleRu":"Семейство Ponytail","skills":{"ponytail":"minimal solutions","ponytail-audit":"codebase analysis","ponytail-debt":"technical debt","ponytail-gain":"savings measurement","ponytail-help":"quick reference","ponytail-review":"quality review","ponytail-task-to-pr":"pull requests"}},
    {"id":"understand-family","title":"Understand Family","titleRu":"Семейство Understand","skills":{"understand":"codebase analysis","understand-chat":"knowledge queries","understand-dashboard":"visualization","understand-diff":"change analysis","understand-domain":"business knowledge","understand-explain":"deep analysis","understand-figma":"design analysis","understand-knowledge":"wiki analysis","understand-onboard":"team onboarding","understand-publish":"knowledge sharing"}},
    {"id":"debugging-quality","title":"Debugging & Quality","titleRu":"Отладка и Качество","skills":{"debugging-and-error-recovery":"root cause analysis","investigate-first":"failure diagnosis","systematic-debugging":"bug investigation","surgical-patch":"precise fixes","security-and-hardening":"vulnerability protection","browser-testing-with-devtools":"DOM inspection","verification-before-completion":"validation checks","verify-and-stop":"focused verification"}},
    {"id":"code-review-safety","title":"Code Review & Safety","titleRu":"Ревью и Безопасность","skills":{"code-review-and-quality":"multi-axis review","code-simplification":"code clarity","receiving-code-review":"feedback handling","requesting-code-review":"review requests","safe-refactor":"structural changes","test-driven-development":"test-first approach"}},
    {"id":"development-process","title":"Development Process","titleRu":"Процесс Разработки","skills":{"planning-and-task-breakdown":"task decomposition","spec-driven-development":"requirements specification","writing-plans":"implementation planning","writing-skills":"skill creation","incremental-implementation":"step-by-step delivery","finishing-a-development-branch":"branch completion","git-workflow-and-versioning":"version control","ci-cd-and-automation":"build automation","shipping-and-launch":"production deployment"}},
    {"id":"documentation-release","title":"Documentation & Release","titleRu":"Документация и Релиз","skills":{"documentation-and-adrs":"architecture decisions","deprecation-and-migration":"system transitions","migration":"compatibility migrations","graphify":"knowledge graphs","constraint-driven-development":"quality standards","source-driven-development":"documentation-based"}},
    {"id":"agents-orchestration","title":"Agents & Orchestration","titleRu":"Агенты и Оркестрация","skills":{"using-agent-skills":"skill discovery","using-superpowers":"session setup","using-git-worktrees":"workspace isolation","dispatching-parallel-agents":"parallel execution","subagent-driven-development":"implementation plans","executing-plans":"task execution","context-engineering":"context optimization","idea-refine":"idea development","brainstorming":"creative sessions","interview-me":"requirement extraction","doubt-driven-development":"assumption testing"}},
    {"id":"tools-engineering","title":"Tools & Engineering","titleRu":"Инструменты и Инженерия","skills":{"api-and-interface-design":"API contracts","observability-and-instrumentation":"monitoring setup","performance-optimization":"speed optimization","opencode":"OpenCode platform","report":"issue reporting","cavecrew":"code assistance","lean-build":"minimal implementation","diagnosing-superpowers":"session debugging"}},
  ],
};

// ---------- Config ----------

export const DEFAULTS = Object.freeze({
  enabled: true,
  mode: "compact", // "compact" | "search-only" | "off"
  maxResults: 5, // 1..15
  taxonomyHints: true,
  overrides: {}, // { "<skill name>": { group?: "<group id or title>", tag?: "..." } }
  logMaxBytes: 524288,
});

const VALID_MODES = new Set(["compact", "search-only", "off"]);

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function sanitizeOverrides(input) {
  const out = {};
  if (!isPlainObject(input)) return out;
  for (const [name, raw] of Object.entries(input)) {
    if (typeof name !== "string" || !name.trim() || !isPlainObject(raw)) continue;
    const entry = {};
    if (typeof raw.group === "string" && raw.group.trim()) entry.group = raw.group.trim().slice(0, 80);
    if (typeof raw.tag === "string" && raw.tag.trim()) entry.tag = raw.tag.trim().slice(0, 80);
    if (Object.keys(entry).length) out[name.trim()] = entry;
  }
  return out;
}

export function mergeConfig(overrides) {
  const src = isPlainObject(overrides) ? overrides : {};
  const out = { ...DEFAULTS, overrides: {} };
  if (typeof src.enabled === "boolean") out.enabled = src.enabled;
  if (typeof src.mode === "string" && VALID_MODES.has(src.mode)) out.mode = src.mode;
  if (typeof src.maxResults === "number" && Number.isFinite(src.maxResults)) {
    out.maxResults = Math.min(15, Math.max(1, Math.trunc(src.maxResults)));
  }
  if (typeof src.taxonomyHints === "boolean") out.taxonomyHints = src.taxonomyHints;
  if (typeof src.logMaxBytes === "number" && Number.isFinite(src.logMaxBytes)) {
    out.logMaxBytes = Math.max(4096, Math.trunc(src.logMaxBytes));
  }
  out.overrides = sanitizeOverrides(src.overrides);
  return out;
}

export function loadConfigFile(path) {
  try {
    if (!existsSync(path)) {
      try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, JSON.stringify(DEFAULTS, null, 2), "utf8");
      } catch {}
      return {};
    }
    const raw = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// ---------- Skill prompt parsing (OpenCode 2.6.x format) ----------

const XML_ENTITIES = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#39;": "'",
  "&#x27;": "'",
};

export function decodeXml(s) {
  return String(s ?? "").replace(/&(?:amp|lt|gt|quot|apos|#39|#x27);/gi, (m) => XML_ENTITIES[m.toLowerCase()] ?? m);
}

const SKILL_BLOCK_RE =
  /<skill\b[^>]*>\s*<id>([\s\S]*?)<\/id>\s*<name>([\s\S]*?)<\/name>\s*<description>([\s\S]*?)<\/description>\s*<\/skill>/g;

export function parseSkillEntries(text) {
  const entries = [];
  if (typeof text !== "string" || !text) return entries;
  SKILL_BLOCK_RE.lastIndex = 0;
  let match;
  while ((match = SKILL_BLOCK_RE.exec(text)) !== null) {
    const name = decodeXml(match[2]).trim();
    if (!name) continue;
    entries.push({
      id: decodeXml(match[1]).trim() || name,
      name,
      description: decodeXml(match[3]).trim(),
    });
  }
  return entries;
}

const PREAMBLE_START = "Skills provide specialized instructions and workflows for specific tasks.";
const SUPERSEDE_LINE = "The available skills have changed. This list supersedes the previous available skills list.";
const DELTA_HEADINGS = [
  "The available skills have changed. This list supersedes the previous available skills list.",
  "New skills are available in addition to those previously listed:",
  "The following skills have changed. Each entry replaces the previously listed skill with the same ID:",
  "The following skill IDs are no longer available and must not be used:",
];
const REMOVED_RE = /The following skill IDs are no longer available and must not be used:[^\n]*/g;

export function findSkillSection(text) {
  if (typeof text !== "string" || !text) return null;

  // 1) Full block: <available_skills>...</available_skills> (with or without preamble / supersede line).
  const closeIdx = text.indexOf("</available_skills>");
  if (closeIdx !== -1) {
    let start = -1;
    let openIdx = text.lastIndexOf("<available_skills>", closeIdx);
    if (openIdx !== -1) {
      start = openIdx;
      const preIdx = text.lastIndexOf(PREAMBLE_START, openIdx);
      if (preIdx !== -1 && preIdx < openIdx && text.slice(preIdx, openIdx).length < 2000) {
        // Only adopt the preamble when nothing but whitespace separates it from the block.
        const between = text.slice(preIdx + PREAMBLE_START.length, openIdx);
        if (!between.trim() || between.trim().startsWith("The user may") || between.includes("<skill_content>") || between.includes("Use the skill tool")) {
          start = preIdx;
        }
      }
      if (start !== -1) {
        const before = text.slice(0, start);
        const supIdx = before.lastIndexOf(SUPERSEDE_LINE);
        if (supIdx !== -1 && !before.slice(supIdx + SUPERSEDE_LINE.length).trim()) start = supIdx;
      }
    }
    if (start !== -1) {
      const end = closeIdx + "</available_skills>".length;
      const entries = parseSkillEntries(text.slice(start, end));
      return { kind: "full", start, end, entries };
    }
  }

  // 2) Delta sections (skills changed mid-session) — blocks may appear without <available_skills> wrapper.
  let deltaStart = -1;
  for (const h of DELTA_HEADINGS) {
    const idx = text.indexOf(h);
    if (idx !== -1 && (deltaStart === -1 || idx < deltaStart)) deltaStart = idx;
  }
  if (deltaStart !== -1) {
    let end = deltaStart;
    // End after the last </skill> that follows the first delta heading.
    let lastSkillEnd = -1;
    let searchFrom = deltaStart;
    while (searchFrom < text.length) {
      const idx = text.indexOf("</skill>", searchFrom);
      if (idx === -1) break;
      lastSkillEnd = idx + "</skill>".length;
      searchFrom = lastSkillEnd;
    }
    // Also cover a "removed" line following the heading (or following the blocks).
    let removedEnd = -1;
    REMOVED_RE.lastIndex = 0;
    let rm;
    while ((rm = REMOVED_RE.exec(text)) !== null) {
      if (rm.index >= deltaStart) removedEnd = rm.index + rm[0].length;
    }
    const firstLineEnd = text.indexOf("\n", deltaStart);
    end = Math.max(lastSkillEnd, removedEnd, firstLineEnd === -1 ? text.length : firstLineEnd);
    if (end <= deltaStart) end = text.length;
    const entries = parseSkillEntries(text.slice(deltaStart, end));
    return { kind: "delta", start: deltaStart, end, entries };
  }

  // 3) Empty skills message.
  const emptyIdx = text.indexOf("No skills are currently available.");
  if (emptyIdx !== -1) {
    return { kind: "empty", start: emptyIdx, end: emptyIdx + "No skills are currently available.".length, entries: [] };
  }
  return null;
}

// ---------- Text utilities / search ----------

export const STOPWORDS = new Set(
  (
    "the a an and or of to for in on with when that this is are be by use used using from as at it its your you not do does any all can will should if then than their them they has have no without instead before after each other same such more most via per e g about into over under while where which who whom what how why also only just like make makes made get gets got let lets " +
    "для без при как это эти этот эта того том чем что чтобы или либо если когда где куда от до по за над под про через после перед между можно нужно надо есть был была было были будет будут его её ее их нам вам нас вас мы вы они оно он она"
  ).split(/\s+/)
);

export function tokenize(text) {
  const raw = String(text ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const out = [];
  for (const t of raw) {
    if (t.length < 2) continue;
    if (STOPWORDS.has(t)) continue;
    out.push(t);
  }
  return out;
}

export function lightStem(token) {
  let t = String(token ?? "").toLowerCase();
  if (t.length <= 3) return t;
  if (t.endsWith("ies") && t.length > 4) return t.slice(0, -3) + "y";
  for (const suf of ["ing", "ed", "es", "s"]) {
    if (!t.endsWith(suf)) continue;
    if (suf === "s" && t.endsWith("ss")) continue;
    if (t.length - suf.length < 3) continue;
    return t.slice(0, -suf.length);
  }
  return t;
}

const RU_ENDINGS = [
  "иями", "ями", "ами", "ости", "ение", "ания", "ения", "ать", "ять", "ить", "еть", "ыть",
  "ого", "его", "ому", "ему", "ыми", "ими", "ых", "их", "ние", "ия", "ий", "ый", "ой", "ей", "ая", "яя",
  "ое", "ее", "ые", "ие", "ов", "ев", "ах", "ях", "ам", "ям", "ом", "ем", "ую", "юю", "ию",
  "у", "ю", "ы", "и", "а", "я", "о", "е", "ь",
];

export function ruStem(word) {
  const w = String(word ?? "").toLowerCase();
  if (w.length <= 4) return w;
  for (const end of RU_ENDINGS) {
    if (w.length - end.length >= 3 && w.endsWith(end)) return w.slice(0, -end.length);
  }
  return w;
}

// Russian (surface + stemmed) → English query terms. Keys include both common raw forms and stems.
export const RU_EN_SYNONYMS = Object.freeze({
  "дизайн": ["design", "ui", "visual"],
  "систематическ": ["systematic"],
  "код": ["code", "codebase", "review"],
  "кода": ["code", "review"],
  "упавш": ["failing", "failure", "debugging"],
  "график": ["charts", "presentation", "slides"],
  "верстк": ["layout", "css", "frontend", "ui"],
  "верст": ["layout", "css", "frontend", "ui"],
  "сверстай": ["layout", "design", "frontend", "ui"],
  "интерфейс": ["interface", "ui", "ux"],
  "лендинг": ["landing", "design", "ui", "page"],
  "страниц": ["page", "frontend", "ui"],
  "презентац": ["slides", "presentation", "charts"],
  "слайд": ["slides", "presentation"],
  "баннер": ["banner", "design", "ads"],
  "бренд": ["brand", "identity"],
  "токен": ["token", "tokens", "design", "optimization"],
  "компонент": ["components", "design", "ui"],
  "доступн": ["accessibility", "wcag", "a11y"],
  "тест": ["test", "testing", "tdd"],
  "тестирован": ["test", "testing"],
  "отлад": ["debug", "debugging"],
  "отладк": ["debug", "debugging"],
  "дебаг": ["debug", "debugging"],
  "баг": ["bug", "debugging", "error"],
  "ошибк": ["error", "debugging", "failure"],
  "падает": ["failing", "failure", "debugging", "error"],
  "ревью": ["review"],
  "проверк": ["review", "verification", "check"],
  "провер": ["verify", "review", "check"],
  "безопасн": ["security", "hardening"],
  "уязвим": ["vulnerability", "security"],
  "рефактор": ["refactor", "simplification"],
  "упрощ": ["simplify", "simplification", "clarity"],
  "план": ["plan", "planning"],
  "планир": ["planning", "plan"],
  "планирован": ["planning", "plan"],
  "спецификац": ["spec", "specification", "requirements"],
  "требован": ["requirements", "spec"],
  "архитектур": ["architecture", "design", "adr"],
  "документац": ["documentation", "docs", "adr"],
  "миграц": ["migration", "migrate"],
  "релиз": ["release", "shipping", "launch"],
  "деплой": ["deploy", "shipping", "launch"],
  "коммит": ["commit", "git"],
  "ветк": ["branch", "git", "worktree"],
  "git": ["git", "commit", "branch", "worktree"],
  "агент": ["agent", "subagent", "orchestration"],
  "субагент": ["subagent", "agent", "parallel"],
  "оркестр": ["orchestration", "agent", "parallel"],
  "контекст": ["context", "engineering"],
  "параллель": ["parallel", "dispatch", "agent"],
  "производительн": ["performance", "optimization", "speed"],
  "скорост": ["performance", "speed", "optimization"],
  "наблюдаем": ["observability", "monitoring", "instrumentation"],
  "метрик": ["metrics", "observability", "monitoring", "logging"],
  "лог": ["logging", "observability", "instrumentation"],
  "иде": ["idea", "brainstorm"],
  "идея": ["idea", "brainstorm"],
  "брейнсторм": ["brainstorm", "idea"],
  "интервью": ["interview", "requirements"],
  "исследован": ["research", "investigate", "explore"],
  "расследован": ["investigate", "diagnosing", "explore"],
  "диагност": ["diagnosing", "debugging", "debug"],
  "память": ["memory", "compress", "compression"],
  "сжат": ["compress", "compression"],
  "сжати": ["compress", "compression"],
  "статистик": ["stats", "statistics", "tracking"],
  "счет": ["stats", "tracking"],
  "пониман": ["understand", "knowledge", "analysis"],
  "граф": ["graph", "knowledge", "graphify"],
  "кодбейз": ["codebase", "analysis", "understand"],
  "кодбейса": ["codebase", "analysis", "understand"],
  "онбординг": ["onboarding", "understand", "guide"],
  "фигм": ["figma", "design"],
  "секрет": ["secret", "security"],
  "навык": ["skill", "skills"],
  "скил": ["skill", "skills"],
  "промпт": ["prompt", "context"],
  "конфиг": ["config", "context", "setup"],
  "установ": ["setup", "install"],
  "чистк": ["cleanup", "simplification", "debt"],
  "долг": ["debt", "technical"],
  "аудит": ["audit", "review", "analysis"],
  "отчет": ["report", "evidence"],
});

export function expandQueryTokens(query) {
  const out = [];
  const seen = new Set();
  const add = (t) => {
    if (!t || seen.has(t)) return;
    seen.add(t);
    out.push(t);
  };
  const toks = tokenize(query);
  for (const raw of toks) {
    add(raw);
    const ls = lightStem(raw);
    add(ls);
    let candidates = [raw];
    if (/[а-яё]/i.test(raw)) {
      const rs = ruStem(raw);
      if (rs !== raw) candidates.push(rs);
    }
    for (const key of candidates) {
      const syn = RU_EN_SYNONYMS[key];
      if (!Array.isArray(syn)) continue;
      for (const phrase of syn) {
        for (const st of tokenize(phrase)) {
          add(st);
          add(lightStem(st));
        }
      }
    }
  }
  return out;
}

// ---------- Grouping / catalog ----------

const KEYWORD_GROUPS = [
  {
    id: "design-ui",
    title: "Design & UI",
    titleRu: "Дизайн и UI",
    words: ["design", "ui", "ux", "css", "html", "tailwind", "shadcn", "figma", "brand", "banner", "slide", "presentation", "layout", "frontend", "accessibility", "wcag", "visual", "style", "styling", "landing", "responsive", "component"],
  },
  {
    id: "debugging-quality",
    title: "Debugging & Quality",
    titleRu: "Отладка и Качество",
    words: ["debug", "debugging", "bug", "error", "failure", "failing", "troubleshoot", "investigate", "diagnos", "fix", "regression", "root", "cause", "verification", "verify", "testing", "test", "quality", "investigation"],
  },
  {
    id: "code-review-safety",
    title: "Code Review & Safety",
    titleRu: "Ревью и Безопасность",
    words: ["review", "refactor", "simplif", "security", "vulnerab", "hardening", "audit", "safety", "secure", "owasp", "secret", "patch", "simplify", "feedback"],
  },
  {
    id: "development-process",
    title: "Development Process",
    titleRu: "Процесс Разработки",
    words: ["plan", "planning", "spec", "requirement", "roadmap", "task", "breakdown", "implement", "incremental", "workflow", "milestone", "tdd", "branch", "pull", "commit", "ship", "shipping", "launch", "git", "versioning"],
  },
  {
    id: "documentation-release",
    title: "Documentation & Release",
    titleRu: "Документация и Релиз",
    words: ["documentation", "docs", "doc", "adr", "migration", "migrate", "deprecat", "release", "changelog", "readme", "comment", "guide", "manual"],
  },
  {
    id: "agents-orchestration",
    title: "Agents & Orchestration",
    titleRu: "Агенты и Оркестрация",
    words: ["agent", "subagent", "orchestrat", "parallel", "dispatch", "context", "memory", "worktree", "session", "brainstorm", "idea", "interview", "prompt", "skill"],
  },
  {
    id: "tools-engineering",
    title: "Tools & Engineering",
    titleRu: "Инструменты и Инженерия",
    words: ["api", "interface", "contract", "ci", "cd", "automation", "pipeline", "observability", "metric", "telemetry", "log", "logging", "monitor", "performance", "optimiz", "speed", "latency", "profiler", "browser", "devtools", "instrument", "lint", "build"],
  },
];

const COMPACT_INSTRUCTION =
  'Skills are grouped by purpose with short tags. Before non-trivial work, call skill_search({query:"..."}) to get full skill descriptions, then load the chosen skill with the skill tool using its id.';
const SEARCH_ONLY_INSTRUCTION =
  "Before non-trivial work, call skill_search({query:\"...\"}) to find and load installed skills. It returns full descriptions and ids for the skill tool.";

function cmpStr(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function slugify(text) {
  return String(text ?? "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function docTokenSet(text) {
  const set = new Set();
  for (const raw of tokenize(text)) {
    set.add(raw);
    set.add(lightStem(raw));
  }
  return set;
}

export function classifySkill(entry) {
  const tokens = docTokenSet(`${entry?.name ?? ""} ${entry?.description ?? ""} ${entry?.tag ?? ""}`);
  let best = null;
  let bestScore = 0;
  for (const group of KEYWORD_GROUPS) {
    let score = 0;
    for (const w of group.words) {
      let hit = false;
      for (const t of tokens) {
        if (t === w || (w.length >= 4 && t.startsWith(w))) {
          hit = true;
          break;
        }
      }
      if (hit) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      best = group;
    }
  }
  return bestScore > 0 ? best : null;
}

function fallbackTag(entry) {
  const text = String(entry?.description ?? "").replace(/[`*_>#\[\]()]/g, " ");
  const words = text.match(/[A-Za-z][A-Za-z0-9+#.-]*/g) || [];
  const picked = [];
  const lowerName = String(entry?.name ?? "").toLowerCase();
  for (const w of words) {
    const lw = w.toLowerCase();
    if (lw.length < 3 || STOPWORDS.has(lw) || lw === lowerName) continue;
    if (picked.some((p) => p.toLowerCase() === lw)) continue;
    picked.push(w);
    if (picked.length >= 4) break;
  }
  let tag = picked.join(" ");
  if (!tag) tag = "general helper";
  if (tag.toLowerCase() === lowerName) tag = "helper";
  if (tag.length > 36) {
    const cut = tag.slice(0, 36);
    const lastSpace = cut.lastIndexOf(" ");
    tag = (lastSpace > 8 ? cut.slice(0, lastSpace) : cut).trim();
  }
  return tag || "general helper";
}

export function buildCatalog(entries, { config = DEFAULTS, taxonomy = BUILTIN_TAXONOMY } = {}) {
  const cfg = mergeConfig(config);
  const empty = { text: null, indexText: "", groups: [], skills: [], chars: 0 };
  if (!cfg.enabled || cfg.mode === "off") return empty;

  const list = [];
  const seen = new Set();
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e.name !== "string") continue;
    const name = e.name.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    list.push({
      id: String(e.id ?? name).trim() || name,
      name,
      description: String(e.description ?? "").trim(),
    });
  }
  if (!list.length) return empty;

  const taxGroups = Array.isArray(taxonomy?.groups) ? taxonomy.groups : [];
  const taxBySkill = new Map();
  const builtinGroupOrder = new Map();
  const builtinGroupById = new Map();
  taxGroups.forEach((g, i) => {
    if (!g || typeof g.id !== "string") return;
    builtinGroupOrder.set(g.id, i);
    builtinGroupById.set(g.id, g);
    for (const [n, tag] of Object.entries(g.skills || {})) {
      if (!taxBySkill.has(n)) taxBySkill.set(n, { group: g, tag: String(tag || "") });
    }
  });

  // Unknown "family" prefixes (shared prefix before "-", at least 2 skills).
  const prefixCount = new Map();
  for (const e of list) {
    const m = /^([A-Za-z][A-Za-z0-9]{2,})[-_]/.exec(e.name);
    if (m) {
      const p = m[1].toLowerCase();
      prefixCount.set(p, (prefixCount.get(p) || 0) + 1);
    }
  }
  const familyPrefixes = [...prefixCount.entries()].filter(([, c]) => c >= 2).map(([p]) => p).sort(cmpStr);
  const familyOrder = new Map(familyPrefixes.map((p, i) => [p, 1000 + i]));

  const customOrders = new Map();
  let customCounter = 0;
  const groups = new Map();

  const resolveGroup = (entry) => {
    const ov = cfg.overrides[entry.name];
    if (ov && typeof ov.group === "string" && ov.group.trim()) {
      const want = ov.group.trim();
      const lower = want.toLowerCase();
      const taxG = taxGroups.find(
        (g) =>
          g &&
          (g.id === lower ||
            String(g.title || "").toLowerCase() === lower ||
            String(g.titleRu || "").toLowerCase() === lower)
      );
      if (taxG) {
        return {
          id: taxG.id,
          title: taxG.title || taxG.id,
          titleRu: taxG.titleRu || taxG.title || taxG.id,
          order: builtinGroupOrder.has(taxG.id) ? builtinGroupOrder.get(taxG.id) : 5000,
        };
      }
      const kwIdx = KEYWORD_GROUPS.findIndex((k) => k.id === lower || k.title.toLowerCase() === lower);
      if (kwIdx !== -1) {
        const kw = KEYWORD_GROUPS[kwIdx];
        return { id: kw.id, title: kw.title, titleRu: kw.titleRu, order: 2000 + kwIdx };
      }
      if (!customOrders.has(lower)) customOrders.set(lower, 3000 + customCounter++);
      return {
        id: slugify(want) || `custom-${customOrders.get(lower)}`,
        title: want,
        titleRu: want,
        order: customOrders.get(lower),
      };
    }
    if (cfg.taxonomyHints !== false) {
      const hint = taxBySkill.get(entry.name);
      if (hint) {
        return {
          id: hint.group.id,
          title: hint.group.title || hint.group.id,
          titleRu: hint.group.titleRu || hint.group.title || hint.group.id,
          order: builtinGroupOrder.has(hint.group.id) ? builtinGroupOrder.get(hint.group.id) : 5000,
        };
      }
    }
    const fm = /^([A-Za-z][A-Za-z0-9]{2,})[-_]/.exec(entry.name);
    if (fm) {
      const p = fm[1].toLowerCase();
      if (familyPrefixes.includes(p)) {
        const id = `${p}-family`;
        const bg = builtinGroupById.get(id);
        return {
          id,
          title: bg?.title || `${p.charAt(0).toUpperCase()}${p.slice(1)} Family`,
          titleRu: bg?.titleRu || bg?.title || `${p.charAt(0).toUpperCase()}${p.slice(1)} Family`,
          order: familyOrder.has(p) ? familyOrder.get(p) : 1500,
        };
      }
    }
    const kw = classifySkill(entry);
    if (kw) return { id: kw.id, title: kw.title, titleRu: kw.titleRu, order: 2000 + KEYWORD_GROUPS.indexOf(kw) };
    return { id: "other", title: "Other", titleRu: "Прочее", order: 4000 };
  };

  const resolveTag = (entry) => {
    const ov = cfg.overrides[entry.name];
    if (ov && typeof ov.tag === "string" && ov.tag.trim()) return ov.tag.trim();
    if (cfg.taxonomyHints !== false) {
      const hint = taxBySkill.get(entry.name);
      if (hint && hint.tag) return hint.tag;
    }
    return fallbackTag(entry);
  };

  // Process in name order so custom group creation is deterministic.
  const ordered = [...list].sort((a, b) => cmpStr(a.name, b.name));
  for (const entry of ordered) {
    const g = resolveGroup(entry);
    let grp = groups.get(g.id);
    if (!grp) {
      grp = { id: g.id, title: g.title, titleRu: g.titleRu, order: g.order, skills: [] };
      groups.set(g.id, grp);
    }
    grp.skills.push({
      id: entry.id,
      name: entry.name,
      description: entry.description,
      tag: resolveTag(entry),
      group: g.id,
      groupTitle: grp.title,
    });
  }

  const groupList = [...groups.values()].sort((a, b) => a.order - b.order || cmpStr(a.title, b.title));
  const flat = [];
  for (const g of groupList) {
    g.skills.sort((a, b) => cmpStr(a.name, b.name));
    flat.push(...g.skills);
  }

  const indexText = groupList
    .map((g) => `- ${g.title}: ` + g.skills.map((s) => `${s.name} [${s.tag}]`).join("; "))
    .join("\n");

  let text;
  if (cfg.mode === "search-only") {
    text = `${INDEX_MARKER}\n${CATALOG_OPEN}\n${SEARCH_ONLY_INSTRUCTION}\n${CATALOG_CLOSE}`;
  } else {
    text = `${INDEX_MARKER}\n${CATALOG_OPEN}\n${COMPACT_INSTRUCTION}\n${indexText}\n${CATALOG_CLOSE}`;
  }

  return {
    text,
    indexText,
    groups: groupList.map((g) => ({
      id: g.id,
      title: g.title,
      titleRu: g.titleRu,
      skills: g.skills.map((s) => ({ ...s })),
    })),
    skills: flat.map((s) => ({ ...s })),
    chars: text.length,
  };
}

export function rewriteSystemText(text, config = DEFAULTS, state = null) {
  const cfg = mergeConfig(config);
  const src = typeof text === "string" ? text : "";
  const unchanged = { changed: false, text: src, kind: "none", beforeChars: src.length, afterChars: src.length, skills: [] };
  if (!src || !cfg.enabled || cfg.mode === "off") return unchanged;
  if (src.includes(INDEX_MARKER)) return { ...unchanged, kind: "already_compacted" };

  const section = findSkillSection(src);
  if (!section) return unchanged;
  if (section.kind === "empty") return { ...unchanged, kind: "empty" };

  if (section.kind === "full") {
    const cat = buildCatalog(section.entries, { config: cfg });
    if (!cat.text) return unchanged;
    const next = src.slice(0, section.start) + cat.text + src.slice(section.end);
    return {
      changed: next !== src,
      text: next,
      kind: "full",
      beforeChars: src.length,
      afterChars: next.length,
      skills: section.entries,
    };
  }

  if (section.kind === "delta") {
    if (!section.entries.length) return { ...unchanged, kind: "delta" };
    const cat = buildCatalog(section.entries, { config: cfg });
    const byName = new Map(cat.skills.map((s) => [s.name, s]));
    const slice = src.slice(section.start, section.end);
    const compacted = slice.replace(SKILL_BLOCK_RE, (m, _id, name) => {
      const n = decodeXml(name).trim();
      const meta = byName.get(n);
      return meta ? `- ${meta.name} [${meta.tag}]` : m;
    });
    if (compacted === slice) return { ...unchanged, kind: "delta" };
    const next = src.slice(0, section.start) + INDEX_MARKER + "\n" + compacted + src.slice(section.end);
    return {
      changed: true,
      text: next,
      kind: "delta",
      beforeChars: src.length,
      afterChars: next.length,
      skills: section.entries,
    };
  }
  return unchanged;
}

// ---------- Search (BM25 + RU→EN synonyms) ----------

function weightedTerms(skill) {
  const map = new Map();
  const addField = (text, weight) => {
    const toks = tokenize(text);
    for (const raw of toks) {
      for (const t of new Set([raw, lightStem(raw)])) {
        const prev = map.get(t) || 0;
        if (weight > prev) map.set(t, weight);
      }
    }
  };
  addField(skill.name, 4);
  addField(skill.tag || "", 3);
  addField(skill.groupTitle || skill.group || "", 1);
  addField(skill.description, 1);
  return map;
}

export function searchSkills(
  skills,
  query,
  { limit = DEFAULTS.maxResults, group = null, taxonomy = BUILTIN_TAXONOMY, overrides = {}, taxonomyHints = true } = {}
) {
  const lim = Math.min(15, Math.max(1, Number.isFinite(Number(limit)) ? Math.trunc(Number(limit)) : DEFAULTS.maxResults));
  const cfg = { ...DEFAULTS, overrides: sanitizeOverrides(overrides), taxonomyHints: taxonomyHints !== false };
  const cat = buildCatalog(Array.isArray(skills) ? skills : [], { config: cfg, taxonomy });
  let pool = cat.skills;

  if (group != null && String(group).trim()) {
    const g = String(group).trim().toLowerCase();
    pool = pool.filter((s) => s.group.toLowerCase() === g || s.groupTitle.toLowerCase().includes(g));
  }

  const q = String(query ?? "").trim();
  if (!q) {
    if (group != null && String(group).trim()) {
      return pool.slice(0, lim).map((skill) => ({ skill, score: 0, reason: "group" }));
    }
    return [];
  }
  if (!pool.length) return [];

  const docs = pool.map((skill) => {
    const terms = weightedTerms(skill);
    let dl = 0;
    for (const w of terms.values()) dl += w;
    return { skill, terms, dl };
  });
  const N = docs.length;
  const avgdl = docs.reduce((n, d) => n + d.dl, 0) / N || 1;
  const k1 = 1.2;
  const b = 0.75;

  const qRaw = tokenize(q);
  const qSet = new Set(qRaw);
  const qTerms = expandQueryTokens(q);
  const qNorm = q.toLowerCase();

  const df = new Map();
  for (const t of qTerms) {
    let n = 0;
    for (const d of docs) if (d.terms.has(t)) n++;
    if (n > 0) df.set(t, n);
  }

  const results = [];
  for (const d of docs) {
    let score = 0;
    let tagHit = false;
    let descHit = false;
    for (const t of qTerms) {
      const tf = d.terms.get(t);
      if (!tf) continue;
      const dfi = df.get(t) || 0;
      if (!dfi) continue;
      const idf = Math.log(1 + (N - dfi + 0.5) / (dfi + 0.5));
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * d.dl) / avgdl)));
      if (d.terms.has(t) && /[a-z]/.test(t)) {
        // Classification of hit source (tag/description/name) is refined below.
        descHit = true;
      }
    }
    const nameLower = d.skill.name.toLowerCase();
    const nameTokens = tokenize(d.skill.name);
    let nameBoost = 0;
    if (qNorm === nameLower || qNorm === d.skill.id.toLowerCase()) nameBoost += 10;
    if (nameLower.length >= 3 && qNorm.includes(nameLower)) nameBoost += 4;
    if (nameTokens.length && nameTokens.every((t) => qSet.has(t) || qSet.has(lightStem(t)))) nameBoost += 3;

    const tagSet = new Set();
    for (const t of tokenize(d.skill.tag || "")) {
      tagSet.add(t);
      tagSet.add(lightStem(t));
    }
    if (qTerms.some((t) => tagSet.has(t))) tagHit = true;

    score += nameBoost;
    if (score <= 0) continue;
    const reason = nameBoost > 0 ? "name" : tagHit ? "tag" : "description";
    results.push({ skill: d.skill, score: Number(score.toFixed(4)), reason });
  }

  results.sort((a, b2) => b2.score - a.score || cmpStr(a.skill.name, b2.skill.name));
  return results.slice(0, lim);
}

export function formatSearchResults(query, results, { group = null } = {}) {
  const q = String(query ?? "").trim();
  const list = Array.isArray(results) ? results : [];
  if (!list.length) {
    if (!q && group) return `No skills found in group "${group}".`;
    return `No matching skills for "${q}". Try another query or a group name.`;
  }
  const header = q ? `Found ${list.length} skill(s) for "${q}":` : `Skills in group "${group}":`;
  const lines = [header];
  list.forEach((r, i) => {
    const s = r.skill;
    const grp = s.groupTitle || "";
    lines.push(`${i + 1}. ${s.name} (id: ${s.id})${grp ? ` — ${grp}` : ""}${s.tag ? ` — ${s.tag}` : ""}`);
    if (s.description) lines.push(`   ${s.description.replace(/\s+/g, " ").trim()}`);
    lines.push(`   Load: call the skill tool with this skill's id.`);
  });
  return lines.join("\n");
}

// ---------- Skill discovery (filesystem fallback) ----------

export function defaultSkillRoots(homeDir = homedir(), cwd = process.cwd()) {
  return [
    join(homeDir, ".claude", "skills"),
    join(homeDir, ".config", "opencode", "skills"),
    join(cwd, ".claude", "skills"),
    join(cwd, ".opencode", "skills"),
  ];
}

function unquoteYaml(value) {
  let v = String(value ?? "").trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1);
  }
  return v.replace(/\\n/g, " ").replace(/\\"/g, '"').replace(/\\\\/g, "\\").trim();
}

export function parseFrontmatter(text) {
  const out = { name: "", description: "" };
  if (typeof text !== "string") return out;
  const m = text.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return out;
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    if (key !== "name" && key !== "description") continue;
    let value = kv[2].trim();
    if (/^[>|][+-]?$/.test(value)) {
      const parts = [];
      let j = i + 1;
      while (j < lines.length && (/^\s+/.test(lines[j]) || lines[j].trim() === "")) {
        if (lines[j].trim() !== "") parts.push(lines[j].trim());
        j++;
      }
      value = parts.join(" ");
      i = j - 1;
    } else if (/^[>|][+-]?\s+/.test(value)) {
      value = value.replace(/^[>|][+-]?\s+/, "");
    } else {
      value = unquoteYaml(value);
    }
    out[key] = String(value).trim();
  }
  return out;
}

export function discoverSkills(roots = defaultSkillRoots(), { maxDepth = 6 } = {}) {
  const byId = new Map();
  const walk = (dir, depth) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const name = ent.name;
      const full = join(dir, name);
      let isDir = ent.isDirectory();
      let isFile = ent.isFile();
      if (ent.isSymbolicLink()) {
        try {
          const st = statSync(full);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }
      if (isDir) {
        if (name === "node_modules" || name === ".git") continue;
        walk(full, depth + 1);
      } else if (isFile && name === "SKILL.md") {
        try {
          const text = readFileSync(full, "utf8");
          const fm = parseFrontmatter(text);
          const id = (fm.name || basename(dir)).trim();
          if (!id || byId.has(id)) continue;
          byId.set(id, { id, name: (fm.name || basename(dir)).trim(), description: fm.description || "" });
        } catch {}
      }
    }
  };
  for (const root of Array.isArray(roots) ? roots : []) {
    try {
      if (root && existsSync(root)) walk(root, 0);
    } catch {}
  }
  return [...byId.values()].sort((a, b) => cmpStr(a.name, b.name));
}

// ---------- Runtime: hooks, ledger, stats, audit, UI ----------

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function descriptionTokenSet(description) {
  const out = new Set();
  const words = String(description ?? "").toLowerCase().match(/[a-z0-9]{4,}/g) || [];
  for (const w of words) if (!STOPWORDS.has(w)) out.add(w);
  return out;
}

export function createRuntime({ config, dataDir, homeDir = homedir(), cwd = process.cwd(), onLog = () => {} } = {}) {
  const cfg = mergeConfig(config || {});
  mkdirSync(dataDir, { recursive: true });
  const configPath = join(dataDir, "config.json");
  if (!existsSync(configPath)) {
    try {
      writeFileSync(configPath, JSON.stringify(DEFAULTS, null, 2), "utf8");
    } catch {}
  }
  const logPath = join(dataDir, "skill-router.log");
  const ledgerPath = join(dataDir, "ledger.jsonl");

  const log = (event, data = {}) => {
    try {
      onLog(event, data);
      try {
        if (existsSync(logPath) && statSync(logPath).size >= cfg.logMaxBytes) {
          try {
            renameSync(logPath, `${logPath}.1`);
          } catch {}
        }
      } catch {}
      appendFileSync(logPath, JSON.stringify({ t: new Date().toISOString(), event, ...data }) + "\n", "utf8");
    } catch {}
  };

  const ledger = {
    append(obj) {
      try {
        appendFileSync(ledgerPath, JSON.stringify({ t: new Date().toISOString(), ...obj }) + "\n", "utf8");
      } catch {}
    },
    readAll() {
      const out = [];
      try {
        const raw = readFileSync(ledgerPath, "utf8");
        for (const line of raw.split(/\r?\n/)) {
          if (!line.trim()) continue;
          try {
            const o = JSON.parse(line);
            if (o && typeof o === "object") out.push(o);
          } catch {}
        }
      } catch {}
      return out;
    },
  };

  let latestSkills = [];
  let lastTransform = null;

  const getAllSkills = () => {
    if (latestSkills.length) return latestSkills;
    const found = discoverSkills(defaultSkillRoots(homeDir, cwd));
    if (found.length) latestSkills = found;
    return found;
  };

  const handleContext = (ev) => {
    const started = Date.now();
    try {
      if (!cfg.enabled || cfg.mode === "off") return;
      const sys = ev?.system;
      if (!Array.isArray(sys)) return;
      let changed = 0;
      let before = 0;
      let after = 0;
      let fullEntries = null;
      let saw = false;
      const merged = new Map((latestSkills || []).map((s) => [s.name, s]));
      for (let i = 0; i < sys.length; i++) {
        const item = sys[i];
        const text = typeof item === "string" ? item : item && typeof item.text === "string" ? item.text : null;
        if (!text) continue;
        const res = rewriteSystemText(text, cfg);
        if (res.kind === "full" || res.kind === "delta") {
          saw = true;
          if (res.changed) {
            if (res.kind === "full") {
              fullEntries = res.skills;
              merged.clear();
              for (const e of res.skills) merged.set(e.name, e);
            } else {
              for (const e of res.skills) merged.set(e.name, e);
            }
            if (typeof item === "string") sys[i] = res.text;
            else sys[i] = { ...item, text: res.text };
            changed++;
            before += res.beforeChars;
            after += res.afterChars;
          }
        }
      }
      if (fullEntries) latestSkills = fullEntries.map((e) => ({ ...e }));
      else if (merged.size) latestSkills = [...merged.values()];
      if (changed > 0) {
        lastTransform = {
          t: new Date().toISOString(),
          changes: changed,
          skills: latestSkills.length,
          beforeChars: before,
          afterChars: after,
          savedChars: before - after,
          mode: cfg.mode,
        };
        ledger.append({
          type: "transform",
          sessionID: ev?.sessionID ?? null,
          mode: cfg.mode,
          changes: changed,
          skills: latestSkills.length,
          beforeChars: before,
          afterChars: after,
          savedChars: before - after,
        });
      }
      log("context", {
        changed,
        beforeChars: before,
        afterChars: after,
        skills: latestSkills.length,
        saw,
        hook_ms: Date.now() - started,
      });
    } catch (err) {
      log("context_error", { err: String(err) });
    }
  };

  const handleToolBefore = (ev) => {
    try {
      const tool = ev?.tool;
      if (typeof tool !== "string" || tool !== "skill") return;
      const input = ev?.input || {};
      const name = input.id ?? input.skill ?? input.name ?? null;
      if (name == null || String(name).trim() === "") return;
      ledger.append({ type: "loaded", skill: String(name).trim(), sessionID: ev?.sessionID ?? null });
      log("skill_loaded", { skill: String(name).trim() });
    } catch (err) {
      log("tool_error", { err: String(err) });
    }
  };

  const search = (input, sessionID = null) => {
    try {
      const query = typeof input?.query === "string" ? input.query : "";
      const group = typeof input?.group === "string" && input.group.trim() ? input.group.trim() : null;
      const rawLimit = input?.limit;
      const limit = Number.isFinite(Number(rawLimit)) ? Math.min(15, Math.max(1, Math.trunc(Number(rawLimit)))) : cfg.maxResults;
      const skills = getAllSkills();
      const results = searchSkills(skills, query, {
        limit,
        group,
        overrides: cfg.overrides,
        taxonomyHints: cfg.taxonomyHints,
      });
      ledger.append({
        type: "search",
        sessionID,
        query: query.slice(0, 200),
        group,
        results: results.length,
        top: results[0]?.skill?.name ?? null,
      });
      return formatSearchResults(query, results, { group });
    } catch (err) {
      log("search_error", { err: String(err) });
      return `skill_search error: ${String(err)}`;
    }
  };

  const stats = (scope = "session", sessionID = null) => {
    const all = ledger.readAll();
    const rows = scope === "all" ? all : all.filter((e) => (e.sessionID ?? null) === (sessionID ?? null));
    let transforms = 0;
    let before = 0;
    let after = 0;
    let saved = 0;
    let searches = 0;
    let loaded = 0;
    const loadedCounts = new Map();
    for (const e of rows) {
      if (e.type === "transform") {
        transforms++;
        before += num(e.beforeChars);
        after += num(e.afterChars);
        saved += num(e.savedChars) || num(e.beforeChars) - num(e.afterChars);
      } else if (e.type === "search") {
        searches++;
      } else if (e.type === "loaded") {
        loaded++;
        const s = String(e.skill || "?");
        loadedCounts.set(s, (loadedCounts.get(s) || 0) + 1);
      }
    }
    const top = [...loadedCounts.entries()]
      .sort((a, b) => b[1] - a[1] || cmpStr(a[0], b[0]))
      .slice(0, 5);
    const lines = [];
    lines.push(`SkillRouter — статистика (${scope === "all" ? "все сессии" : "сессия"})`);
    lines.push(`Преобразований промпта: ${transforms}`);
    lines.push(
      `Сэкономлено: ${saved} симв. (~${Math.round(saved / 3.6)} токенов)` +
        (transforms ? ` [было ${before} → стало ${after}]` : "")
    );
    lines.push(`Поисков skill_search: ${searches}`);
    lines.push(`Загрузок скилов через skill: ${loaded}${loaded ? ` (уникальных ${loadedCounts.size})` : ""}`);
    if (top.length) lines.push("Чаще всего загружались: " + top.map(([n, c]) => `${n} (${c})`).join(", "));
    if (!transforms && !searches && !loaded) {
      lines.push("Пока нет событий — отправьте сообщение и вызовите /skillrouter stats снова.");
    }
    return lines.join("\n");
  };

  const audit = () => {
    const skills = getAllSkills();
    if (!skills.length) {
      return "SkillRouter: не удалось найти установленные скилы (ни в промпте, ни в ~/.claude/skills, ~/.config/opencode/skills, .claude/skills, .opencode/skills).";
    }
    const cat = buildCatalog(skills, { config: { ...cfg, enabled: true, mode: "compact" } });
    const fullChars = skills.reduce((n, s) => n + s.name.length + s.description.length, 0);
    const savedPct = fullChars > 0 ? Math.round((1 - cat.chars / fullChars) * 100) : 0;
    const lines = [];
    lines.push("SkillRouter — аудит каталога скилов");
    lines.push(
      `Скилов: ${skills.length}, полных описаний: ${fullChars} симв., компактный индекс: ${cat.chars} симв. (−${savedPct}%)`
    );
    lines.push(
      "Группы: " + cat.groups.map((g) => `${g.title} (${g.skills.length})`).join(", ")
    );

    const prefixCount = new Map();
    for (const s of skills) {
      const m = /^([A-Za-z][A-Za-z0-9]{2,})[-_]/.exec(s.name);
      if (m) prefixCount.set(m[1].toLowerCase(), (prefixCount.get(m[1].toLowerCase()) || 0) + 1);
    }
    const families = [...prefixCount.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1] || cmpStr(a[0], b[0]));
    if (families.length) lines.push("Семейства: " + families.map(([p, c]) => `${p} ${c}`).join(", "));

    const tokenized = skills.map((s) => ({ name: s.name, set: descriptionTokenSet(s.description) }));
    const pairs = [];
    for (let i = 0; i < tokenized.length; i++) {
      for (let j = i + 1; j < tokenized.length; j++) {
        let inter = 0;
        const shared = [];
        for (const w of tokenized[i].set) {
          if (tokenized[j].set.has(w)) {
            inter++;
            if (shared.length < 5) shared.push(w);
          }
        }
        if (inter >= 3) {
          const union = tokenized[i].set.size + tokenized[j].set.size - inter;
          pairs.push({ a: tokenized[i].name, b: tokenized[j].name, jac: inter / union, inter, shared });
        }
      }
    }
    pairs.sort((x, y) => y.jac - x.jac || y.inter - x.inter || cmpStr(x.a, y.a) || cmpStr(x.b, y.b));
    lines.push(`Пересечения описаний (пар с ≥3 общими словами: ${pairs.length}; топ-8):`);
    for (const p of pairs.slice(0, 8)) {
      lines.push(`- ${p.a} ↔ ${p.b} (${p.jac.toFixed(2)}; общие: ${p.shared.join(", ")})`);
    }

    const loadedSet = new Set(
      ledger
        .readAll()
        .filter((e) => e.type === "loaded")
        .map((e) => String(e.skill))
    );
    const unused = skills.filter((s) => !loadedSet.has(s.name) && !loadedSet.has(s.id));
    lines.push(`Ни разу не загружались (по ledger): ${unused.length} из ${skills.length}`);
    if (unused.length) {
      const shown = unused.slice(0, 25).map((s) => s.name).join(", ");
      lines.push("  " + shown + (unused.length > 25 ? " …" : ""));
    }
    return lines.join("\n");
  };

  const groups = () => {
    const skills = getAllSkills();
    if (!skills.length) return "SkillRouter: скилы не найдены.";
    const cat = buildCatalog(skills, { config: cfg });
    const lines = [`SkillRouter — группы (${skills.length} скилов, ${cat.groups.length} групп)`];
    for (const g of cat.groups) {
      lines.push(`- ${g.title} (${g.skills.length}): ` + g.skills.map((s) => `${s.name} [${s.tag}]`).join(", "));
    }
    return lines.join("\n");
  };

  const doctor = (sessionID = null) => {
    const ledgerLines = ledger.readAll().length;
    let logSize = 0;
    try {
      logSize = existsSync(logPath) ? statSync(logPath).size : 0;
    } catch {}
    const scanned = discoverSkills(defaultSkillRoots(homeDir, cwd)).length;
    const lines = [];
    lines.push("SkillRouter — диагностика");
    lines.push(`Версия: ${VERSION}; режим: ${cfg.mode}; taxonomyHints: ${cfg.taxonomyHints}; overrides: ${Object.keys(cfg.overrides).length}`);
    lines.push(`Конфиг: ${configPath} (${existsSync(configPath) ? "есть" : "нет"})`);
    lines.push(`Данные: ${dataDir}; ledger: ${ledgerLines} строк; log: ${logSize} байт`);
    lines.push(`Сканирование каталогов: найдено скилов ${scanned}`);
    lines.push(`В промпте увидено скилов: ${latestSkills.length}${sessionID ? ` (сессия ${sessionID})` : ""}`);
    if (lastTransform) {
      lines.push(
        `Последнее преобразование: ${lastTransform.t}, изменено вхождений ${lastTransform.changes}, скилов ${lastTransform.skills}, ${lastTransform.beforeChars} → ${lastTransform.afterChars} симв.`
      );
    } else {
      lines.push("Хук ещё не видел блок скилов — отправьте любое сообщение и повторите /skillrouter doctor.");
    }
    return lines.join("\n");
  };

  const runCommand = (cmd, sessionID = null) => {
    const action = cmd?.action || "help";
    if (action === "stats") return stats(cmd?.scope === "all" ? "all" : "session", sessionID);
    if (action === "audit") return audit();
    if (action === "groups") return groups();
    if (action === "doctor") return doctor(sessionID);
    if (action === "version") return `skill-router v${VERSION}`;
    return formatHelp();
  };

  const dispose = () => {};

  return {
    config: cfg,
    log,
    handleContext,
    handleToolBefore,
    search,
    stats,
    audit,
    groups,
    doctor,
    runCommand,
    dispose,
    getState: () => ({ latestSkills, lastTransform }),
  };
}

// ---------- Commands ----------

export function parseCommand(text) {
  const raw = String(text ?? "").trim();
  const tokens = raw.split(/\s+/).filter(Boolean);
  if (tokens.length && /^\/?skillrouter$/i.test(tokens[0])) tokens.shift();
  const action = (tokens[0] || "help").toLowerCase();
  if (action === "stats") {
    const scope = (tokens[1] || "").toLowerCase() === "all" ? "all" : "session";
    return { action: "stats", scope };
  }
  if (["audit", "groups", "doctor", "version", "help"].includes(action)) return { action };
  return { action: "help" };
}

export function formatHelp() {
  return [
    "/skillrouter stats [session|all] — статистика экономии, поисков и загрузок скилов",
    "/skillrouter audit — пересечения описаний, семейства и неиспользуемые скилы",
    "/skillrouter groups — группы и теги каталога",
    "/skillrouter doctor — диагностика плагина",
    "/skillrouter version — версия",
    "/skillrouter help — эта справка",
  ].join("\n");
}

// ---------- OpenCode UI registration ----------

export async function registerUi(ctx, runtime, { log = () => {} } = {}) {
  try {
    if (ctx?.tool?.transform) {
      await ctx.tool.transform((editor) =>
        editor.add({
          name: "search",
          description:
            "Search installed agent skills by keywords. Returns the best matching skills with full descriptions, group, tag and id. Call it before non-trivial tasks to find the right skill, then load that skill with the skill tool using its id.",
          input: {
            type: "object",
            properties: {
              query: { type: "string", description: "What you are trying to do, in English or Russian" },
              group: { type: "string", description: "Optional group id or title to browse" },
              limit: { type: "integer", minimum: 1, maximum: 15, description: "How many skills to return" },
            },
            required: ["query"],
          },
          options: { namespace: "skill", codemode: false },
          execute: async (input, tctx) => ({
            content: runtime.search(input, tctx?.sessionID ?? null),
          }),
        })
      );
    }
  } catch (err) {
    log("ui_error", { err: String(err) });
  }

  try {
    if (ctx?.command?.transform) {
      await ctx.command.transform(({ add }) =>
        add({
          name: "skillrouter",
          description: "SkillRouter: stats, audit, groups, doctor",
          execute: async (arg) => {
            try {
              const cmd = parseCommand(arg?.prompt?.text ?? "");
              const text = runtime.runCommand(cmd, arg?.sessionID ?? null);
              await ctx.session.synthetic({
                sessionID: arg?.sessionID,
                text,
                description: "SkillRouter",
              });
            } catch (err) {
              log("ui_error", { err: String(err) });
            }
          },
        })
      );
    }
  } catch (err) {
    log("ui_error", { err: String(err) });
  }
}

// ---------- Plugin entry ----------

export default {
  id: PLUGIN_ID,
  async setup(ctx) {
    try {
      const dataDir = join(homedir(), ".config", "opencode", "skill-router");
      const configPath = join(dataDir, "config.json");
      const config = mergeConfig(loadConfigFile(configPath));
      const runtime = createRuntime({ config, dataDir });
      runtime.log("setup", { version: VERSION, mode: config.mode, dataDir });
      if (ctx?.session?.hook) {
        await ctx.session.hook("context", (ev) => runtime.handleContext(ev));
      }
      try {
        if (ctx?.tool?.hook) {
          await ctx.tool.hook("execute.before", (ev) => runtime.handleToolBefore(ev));
        }
      } catch (err) {
        runtime.log("hook_error", { hook: "tool.execute.before", err: String(err) });
      }
      await registerUi(ctx, runtime, { log: runtime.log });
      return () => {
        try {
          runtime.dispose();
        } catch {}
      };
    } catch {
      return () => {};
    }
  },
};
