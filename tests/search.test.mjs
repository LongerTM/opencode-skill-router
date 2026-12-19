import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULTS,
  expandQueryTokens,
  formatSearchResults,
  lightStem,
  ruStem,
  searchSkills,
  tokenize,
} from "../skill-router.js";

const skills = [
  { id: "design", name: "design", description: "Comprehensive design skill: brand identity, design tokens, UI styling, banners, landing pages." },
  { id: "ui-styling", name: "ui-styling", description: "Style interfaces with shadcn/ui and Tailwind CSS: components, themes, responsive layouts, landing pages." },
  { id: "systematic-debugging", name: "systematic-debugging", description: "Systematic bug investigation and root cause analysis for failing tests and errors." },
  { id: "code-review-and-quality", name: "code-review-and-quality", description: "Conducts multi-axis code review before merging a change or pull request." },
  { id: "slides", name: "slides", description: "Create strategic HTML presentations with charts and data visualization." },
  { id: "security-and-hardening", name: "security-and-hardening", description: "Harden code against vulnerabilities, secrets, and OWASP issues." },
  { id: "migration", name: "migration", description: "Compatibility-safe migrations for data, schema and APIs." },
  { id: "caveman-review", name: "caveman-review", description: "Compressed code review: one line per finding." },
];

test("tokenize/lightStem/ruStem: базовая нормализация", () => {
  assert.deepEqual(tokenize("The Quick, testing_123!"), ["quick", "testing", "123"]);
  assert.deepEqual(tokenize("для сверстай лендинг"), ["сверстай", "лендинг"]);
  assert.equal(lightStem("testing"), "test");
  assert.equal(lightStem("tokens"), "token");
  assert.equal(lightStem("stories"), "story");
  assert.equal(lightStem("classes"), "class");
  assert.equal(lightStem("class"), "class");
  assert.equal(lightStem("is"), "is");
  assert.equal(ruStem("презентацию"), "презентац");
  assert.equal(ruStem("презентация"), "презентац");
  assert.equal(ruStem("отладка"), "отладк");
  assert.equal(ruStem("ошибки"), "ошибк");
  assert.equal(ruStem("код"), "код");
});

test("expandQueryTokens: русские запросы разворачиваются в английские термины", () => {
  const terms = expandQueryTokens("сверстай лендинг");
  assert.equal(terms.includes("layout"), true);
  assert.equal(terms.includes("landing"), true);
  assert.equal(terms.includes("design"), true);
  const dbg = expandQueryTokens("систематическая отладка упавших тестов");
  assert.equal(dbg.includes("systematic"), true);
  assert.equal(dbg.includes("debug"), true);
  assert.equal(dbg.includes("failing"), true);
  assert.equal(dbg.includes("test"), true);
  const pres = expandQueryTokens("презентацию с графиками");
  assert.equal(pres.includes("slides"), true);
  assert.equal(pres.includes("charts"), true);
});

test("searchSkills: русский запрос про лендинг → дизайн/UI скилы", () => {
  const res = searchSkills(skills, "сверстай лендинг для кофейни", { limit: 3 });
  assert.equal(res.length > 0, true);
  assert.equal(["design", "ui-styling"].includes(res[0].skill.name), true);
  assert.equal(res[0].skill.group, "design-ui");
  assert.equal(res[0].score > 0, true);
  assert.equal(res[0].skill.description.length > 30, true);
  // детерминизм
  const res2 = searchSkills(skills, "сверстай лендинг для кофейни", { limit: 3 });
  assert.deepEqual(res2, res);
});

test("searchSkills: отладка, презентация, безопасность, миграция", () => {
  assert.equal(searchSkills(skills, "систематическая отладка упавших тестов")[0].skill.name, "systematic-debugging");
  assert.equal(searchSkills(skills, "подготовь презентацию с графиками")[0].skill.name, "slides");
  assert.equal(searchSkills(skills, "безопасность и уязвимости")[0].skill.name, "security-and-hardening");
  assert.equal(searchSkills(skills, "миграция базы без простоя")[0].skill.name, "migration");
});

test("searchSkills: английские запросы, буст имени, reason", () => {
  const res = searchSkills(skills, "systematic debugging", { limit: 3 });
  assert.equal(res[0].skill.name, "systematic-debugging");
  assert.equal(res[0].reason, "name");

  const exact = searchSkills(skills, "design");
  assert.equal(exact[0].skill.name, "design");
  assert.equal(exact[0].reason, "name");

  const rev = searchSkills(skills, "сделай ревью кода", { limit: 3 });
  assert.equal(["code-review-and-quality", "caveman-review"].includes(rev[0].skill.name), true);
  assert.equal(rev.some((r) => r.skill.name === "code-review-and-quality"), true);
});

test("searchSkills: фильтр по группе, limit, пустые query, отсутствие совпадений", () => {
  const byGroup = searchSkills(skills, "design", { group: "Design & UI", limit: 2 });
  assert.equal(byGroup.length, 2);
  assert.equal(byGroup.every((r) => r.skill.group === "design-ui"), true);

  const byId = searchSkills(skills, "design", { group: "design-ui" });
  assert.equal(byId.length > 0, true);
  assert.equal(byId.every((r) => r.skill.group === "design-ui"), true);

  const browse = searchSkills(skills, "", { group: "design-ui", limit: 10 });
  assert.deepEqual(browse.map((r) => r.skill.name), ["design", "slides", "ui-styling"]);
  assert.equal(browse.every((r) => r.reason === "group" && r.score === 0), true);

  assert.deepEqual(searchSkills(skills, "", {}), []);
  assert.deepEqual(searchSkills(skills, "zebra quantum banana"), []);
  assert.deepEqual(searchSkills(skills, "design", { group: "no-such-group" }), []);

  const limited = searchSkills(skills, "design review code", { limit: 1 });
  assert.equal(limited.length, 1);
  const defaultLimit = searchSkills(skills, "design ui code");
  assert.equal(defaultLimit.length <= DEFAULTS.maxResults, true);
});

test("formatSearchResults: формат ответа и пустые случаи", () => {
  const res = searchSkills(skills, "design", { limit: 1 });
  const text = formatSearchResults("design", res);
  assert.equal(text.includes('Found 1 skill(s) for "design":'), true);
  assert.equal(text.includes("1. design (id: design) — Design & UI — brand, UI systems"), true);
  assert.equal(text.includes("Load: call the skill tool with this skill's id."), true);
  assert.equal(text.includes(res[0].skill.description), true);

  assert.equal(formatSearchResults("zzz", []).includes('No matching skills for "zzz"'), true);
  assert.equal(formatSearchResults("", [], { group: "design-ui" }).includes('No skills found in group "design-ui"'), true);
});
