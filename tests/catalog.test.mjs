import test from "node:test";
import assert from "node:assert/strict";
import {
  BUILTIN_TAXONOMY,
  DEFAULTS,
  INDEX_MARKER,
  buildCatalog,
  classifySkill,
} from "../skill-router.js";

const sample = [
  { id: "design", name: "design", description: "Comprehensive design skill: brand identity, design tokens, UI styling, banners." },
  { id: "brand", name: "brand", description: "Brand voice, visual identity, messaging frameworks." },
  { id: "systematic-debugging", name: "systematic-debugging", description: "Systematic bug investigation and root cause analysis." },
  { id: "custom-alpha", name: "custom-alpha", description: "First custom widget helper." },
  { id: "custom-beta", name: "custom-beta", description: "Second custom widget helper." },
  { id: "mystery-thing", name: "mystery-thing", description: "Zebra quantum banana." },
];

test("BUILTIN_TAXONOMY: 10 групп, 90 подсказок, ожидаемые семейства", () => {
  assert.equal(BUILTIN_TAXONOMY.groups.length, 10);
  const total = BUILTIN_TAXONOMY.groups.reduce((n, g) => n + Object.keys(g.skills).length, 0);
  assert.equal(total, 90);
  const design = BUILTIN_TAXONOMY.groups.find((g) => g.id === "design-ui");
  assert.equal(design.skills.design, "brand, UI systems");
  assert.equal(design.titleRu, "Дизайн и UI");
});

test("buildCatalog: базовые группы, семья по префиксу, other, детерминизм", () => {
  const cat = buildCatalog(sample, { config: DEFAULTS });
  const ids = cat.groups.map((g) => g.id);
  assert.deepEqual(ids, ["design-ui", "debugging-quality", "custom-family", "other"]);
  assert.deepEqual(
    cat.groups[0].skills.map((s) => [s.name, s.tag]),
    [
      ["brand", "voice, visual identity"],
      ["design", "brand, UI systems"],
    ]
  );
  assert.deepEqual(cat.groups[2].skills.map((s) => s.name), ["custom-alpha", "custom-beta"]);
  assert.deepEqual(cat.groups[3].skills.map((s) => s.name), ["mystery-thing"]);
  assert.equal(cat.skills.length, sample.length);
  assert.equal(cat.chars, cat.text.length);
  assert.equal(cat.text.startsWith(`${INDEX_MARKER}\n<skill_catalog>\n`), true);
  assert.equal(cat.text.endsWith("\n</skill_catalog>"), true);
  assert.equal(cat.indexText.includes("- Design & UI: brand [voice, visual identity]; design [brand, UI systems]"), true);
  assert.equal(cat.indexText.includes("- Custom Family: custom-alpha ["), true);

  // тег неизвестного скила — не имя, не пустой, ≤ 36 символов
  const mystery = cat.skills.find((s) => s.name === "mystery-thing");
  assert.equal(mystery.tag.length > 0, true);
  assert.equal(mystery.tag.length <= 36, true);
  assert.notEqual(mystery.tag.toLowerCase(), "mystery-thing");

  // порядок входа не влияет на результат
  const shuffled = [sample[4], sample[2], sample[5], sample[0], sample[3], sample[1]];
  const cat2 = buildCatalog(shuffled, { config: DEFAULTS });
  assert.equal(cat2.text, cat.text);
  assert.equal(cat2.indexText, cat.indexText);
});

test("buildCatalog: hints выключаются → динамическая группировка", () => {
  const noHints = buildCatalog(sample, { config: { ...DEFAULTS, taxonomyHints: false } });
  // design попадает в design-ui по ключевым словам, но тег становится fallback-ом
  const design = noHints.skills.find((s) => s.name === "design");
  assert.notEqual(design.tag, "brand, UI systems");
  assert.equal(design.group, "design-ui");
  const debug = noHints.skills.find((s) => s.name === "systematic-debugging");
  assert.equal(debug.group, "debugging-quality");
  // brand без hints уходит в keyword-группу (brand есть в словаре design-ui)
  assert.equal(noHints.skills.find((s) => s.name === "brand").group, "design-ui");
});

test("buildCatalog: overrides (существующая группа, тег, новая группа)", () => {
  const config = {
    ...DEFAULTS,
    overrides: {
      design: { group: "Custom Stuff", tag: "my design tag" },
      "custom-alpha": { group: "development-process" },
      "mystery-thing": { group: "design-ui", tag: "custom tag" },
    },
  };
  const cat = buildCatalog(sample, { config });
  const design = cat.skills.find((s) => s.name === "design");
  assert.equal(design.groupTitle, "Custom Stuff");
  assert.equal(design.tag, "my design tag");
  assert.equal(cat.skills.find((s) => s.name === "custom-alpha").group, "development-process");
  assert.equal(cat.skills.find((s) => s.name === "mystery-thing").group, "design-ui");
  assert.equal(cat.skills.find((s) => s.name === "mystery-thing").tag, "custom tag");
  // custom-группа рендерится
  assert.equal(cat.groups.some((g) => g.title === "Custom Stuff"), true);
  // порядок групп детерминирован: taxonomy → family → keyword → custom → other
  const ids = cat.groups.map((g) => g.id);
  assert.equal(ids.indexOf("design-ui") < ids.indexOf("debugging-quality"), true);
  assert.equal(ids.indexOf("development-process") < ids.indexOf("custom-stuff"), true);
});

test("buildCatalog: режимы search-only / off / disabled и пустой вход", () => {
  const so = buildCatalog(sample, { config: { ...DEFAULTS, mode: "search-only" } });
  assert.equal(so.text.includes("skill_search"), true);
  assert.equal(so.text.includes("design ["), false);
  assert.deepEqual(so.groups.length > 0, true);

  assert.equal(buildCatalog(sample, { config: { ...DEFAULTS, mode: "off" } }).text, null);
  assert.equal(buildCatalog(sample, { config: { ...DEFAULTS, enabled: false } }).text, null);
  const empty = buildCatalog([], { config: DEFAULTS });
  assert.equal(empty.text, null);
  assert.deepEqual(empty.groups, []);
  assert.equal(empty.chars, 0);

  // дубликаты по имени схлопываются
  const dup = buildCatalog([sample[0], { ...sample[0], description: "dup" }], { config: DEFAULTS });
  assert.equal(dup.skills.length, 1);
  assert.equal(dup.skills[0].description.includes("Comprehensive"), true);
});

test("classifySkill: ключевые слова и fallback", () => {
  assert.equal(classifySkill({ name: "x", description: "Design UI components with Tailwind CSS" }).id, "design-ui");
  assert.equal(classifySkill({ name: "x", description: "Debug failing tests and root cause" }).id, "debugging-quality");
  assert.equal(classifySkill({ name: "x", description: "Vulnerability hardening security audit" }).id, "code-review-safety");
  assert.equal(classifySkill({ name: "x", description: "Write ADR documentation and changelog for release" }).id, "documentation-release");
  assert.equal(classifySkill({ name: "x", description: "Zebra quantum banana" }), null);
});
