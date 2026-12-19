import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULTS,
  INDEX_MARKER,
  decodeXml,
  parseSkillEntries,
  findSkillSection,
  rewriteSystemText,
} from "../skill-router.js";

const fullPrompt = readFileSync(new URL("../fixtures/system-prompt-full.txt", import.meta.url), "utf8");
const deltaPrompt = readFileSync(new URL("../fixtures/system-prompt-delta.txt", import.meta.url), "utf8");

test("decodeXml: декодирует пять сущностей и не портит порядок", () => {
  assert.equal(decodeXml("a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos;"), `a & b <c> "d" 'e'`);
  assert.equal(decodeXml("&amp;lt;"), "&lt;");
  assert.equal(decodeXml("plain"), "plain");
});

test("parseSkillEntries: парсит скилы, пробелы/переводы строк и сущности", () => {
  const text = [
    "  <skill>",
    "    <id>alpha</id>",
    "    <name>alpha</name>",
    "    <description>Does A &amp; B</description>",
    "  </skill>",
    "<skill><id>beta</id><name>beta</name>",
    "  <description>Second &lt;one&gt;</description></skill>",
    "<skill><id>broken</id></skill>",
  ].join("\n");
  const entries = parseSkillEntries(text);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], { id: "alpha", name: "alpha", description: "Does A & B" });
  assert.deepEqual(entries[1], { id: "beta", name: "beta", description: "Second <one>" });
});

test("parseSkillEntries: пустой/нестроковый вход", () => {
  assert.deepEqual(parseSkillEntries(""), []);
  assert.deepEqual(parseSkillEntries(null), []);
  assert.deepEqual(parseSkillEntries("no skills here"), []);
});

test("findSkillSection: полный блок из фикстуры", () => {
  const s = findSkillSection(fullPrompt);
  assert.equal(s.kind, "full");
  assert.equal(s.start, 0);
  assert.equal(fullPrompt.slice(s.start, s.end).endsWith("</available_skills>"), true);
  assert.equal(s.entries.length, 6);
  const names = s.entries.map((e) => e.name);
  assert.deepEqual(names, [
    "design",
    "brand",
    "debugging-and-error-recovery",
    "code-review-and-quality",
    "planning-and-task-breakdown",
    "test-driven-development",
  ]);
  assert.equal(s.entries[0].id, "design");
});

test("findSkillSection: преамбула и суперсид-строка перед блоком, окружение сохраняется", () => {
  const text = `BEFORE\n${"The available skills have changed. This list supersedes the previous available skills list.\n"}${fullPrompt}\nAFTER`;
  const s = findSkillSection(text);
  assert.equal(s.kind, "full");
  assert.equal(text.slice(s.start, s.start + 20), "The available skills");
  assert.equal(s.entries.length, 6);

  const r = rewriteSystemText(text, DEFAULTS);
  assert.equal(r.changed, true);
  assert.equal(r.text.startsWith("BEFORE\n" + INDEX_MARKER), true);
  assert.equal(r.text.endsWith("\nAFTER"), true);
  assert.equal(r.text.includes("<available_skills>"), false);
  assert.equal(r.text.includes("The available skills have changed."), false);
});

test("findSkillSection: блок без преамбулы и пустой блок", () => {
  const bare = "intro\n<available_skills>\n  <skill>\n    <id>x</id>\n    <name>x</name>\n    <description>d</description>\n  </skill>\n</available_skills>\nend";
  const s = findSkillSection(bare);
  assert.equal(s.kind, "full");
  assert.equal(s.start, 6);
  assert.equal(s.entries.length, 1);

  const empty = "top\nNo skills are currently available.\nbottom";
  const e = findSkillSection(empty);
  assert.equal(e.kind, "empty");
  assert.equal(rewriteSystemText(empty, DEFAULTS).changed, false);
});

test("findSkillSection: дельта added/changed/removed", () => {
  const s = findSkillSection(deltaPrompt);
  assert.equal(s.kind, "delta");
  assert.deepEqual(s.entries.map((e) => e.name), ["brand-new", "changed-one"]);
  assert.equal(deltaPrompt.slice(s.start, s.end).includes("The following skill IDs are no longer available"), true);

  const r = rewriteSystemText(deltaPrompt, DEFAULTS);
  assert.equal(r.changed, true);
  assert.equal(r.kind, "delta");
  assert.equal(r.text.includes("<skill>"), false);
  assert.equal(r.text.includes("</skill>"), false);
  assert.equal(r.text.includes(INDEX_MARKER), true);
  assert.equal(r.text.includes("New skills are available in addition to those previously listed:"), true);
  assert.equal(r.text.includes("removed-skill"), true);
  assert.equal(r.text.includes("- brand-new ["), true);
  assert.equal(r.text.includes("- changed-one ["), true);
  // окружающий текст не тронут
  assert.equal(r.text.startsWith("SYSTEM HEADER\n"), true);
  assert.equal(r.text.endsWith("\nSYSTEM FOOTER"), true);
});

test("findSkillSection: removed-only дельта не меняет текст; чистый текст → null", () => {
  const removed = "intro\nThe following skill IDs are no longer available and must not be used: a, b.\noutro";
  const s = findSkillSection(removed);
  assert.equal(s.kind, "delta");
  assert.deepEqual(s.entries, []);
  const r = rewriteSystemText(removed, DEFAULTS);
  assert.equal(r.changed, false);
  assert.equal(r.text, removed);

  assert.equal(findSkillSection("just a normal prompt"), null);
  const none = rewriteSystemText("just a normal prompt", DEFAULTS);
  assert.equal(none.changed, false);
  assert.equal(none.kind, "none");
    assert.equal(none.text, "just a normal prompt");
});

test("rewriteSystemText: полный блок сжимается, маркер ставится, повтор идемпотентен", () => {
  const wrapped = `HEADER LINE\n${fullPrompt}\nFOOTER LINE`;
  const before = wrapped.length;
  const r = rewriteSystemText(wrapped, DEFAULTS);
  assert.equal(r.changed, true);
  assert.equal(r.kind, "full");
  assert.equal(r.beforeChars, before);
  assert.equal(r.afterChars, r.text.length);
  assert.equal(r.afterChars < r.beforeChars, true);
  assert.equal(r.text.includes(INDEX_MARKER), true);
  assert.equal(r.text.includes("<skill_catalog>"), true);
  assert.equal(r.text.includes("</skill_catalog>"), true);
  assert.equal(r.text.includes("<available_skills>"), false);
  assert.equal(r.text.includes("Skills provide specialized instructions and workflows"), false);
  assert.equal(r.text.startsWith("HEADER LINE\n"), true);
  assert.equal(r.text.endsWith("\nFOOTER LINE"), true);
  // теги и группы из встроенной таксономии
  assert.equal(r.text.includes("- Design & UI: brand [voice, visual identity]; design [brand, UI systems]"), true);
  assert.equal(r.text.includes("- Debugging & Quality: debugging-and-error-recovery [root cause analysis]"), true);

  const again = rewriteSystemText(r.text, DEFAULTS);
  assert.equal(again.changed, false);
  assert.equal(again.kind, "already_compacted");
  assert.equal(again.text, r.text);
});

test("rewriteSystemText: режимы off и поиск-онли", () => {
  const off = rewriteSystemText(fullPrompt, { ...DEFAULTS, mode: "off" });
  assert.equal(off.changed, false);
  assert.equal(off.text, fullPrompt);

  const disabled = rewriteSystemText(fullPrompt, { ...DEFAULTS, enabled: false });
  assert.equal(disabled.changed, false);

  const so = rewriteSystemText(fullPrompt, { ...DEFAULTS, mode: "search-only" });
  assert.equal(so.changed, true);
  assert.equal(so.text.includes(INDEX_MARKER), true);
  assert.equal(so.text.includes("skill_search"), true);
  assert.equal(so.text.includes("design [brand, UI systems]"), false);
  // в search-only в каталоге нет списка скилов, только инструкция
  assert.equal(so.text.includes("<skill_catalog>\nBefore non-trivial work"), true);
});

test("rewriteSystemText: пустой вход не падает", () => {
  const r = rewriteSystemText("", DEFAULTS);
  assert.equal(r.changed, false);
  assert.equal(r.text, "");
});
