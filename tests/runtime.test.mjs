import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULTS,
  INDEX_MARKER,
  createRuntime,
  formatHelp,
  parseCommand,
} from "../skill-router.js";

const fullPrompt = readFileSync(new URL("../fixtures/system-prompt-full.txt", import.meta.url), "utf8");
const deltaPrompt = readFileSync(new URL("../fixtures/system-prompt-delta.txt", import.meta.url), "utf8");

function makeRuntime(extraConfig = {}, opts = {}) {
  const root = mkdtempSync(join(tmpdir(), "sr-rt-"));
  const dataDir = join(root, "data");
  const homeDir = opts.homeDir ?? join(root, "home");
  const cwd = opts.cwd ?? join(root, "cwd");
  mkdirSync(homeDir, { recursive: true });
  mkdirSync(cwd, { recursive: true });
  const logs = [];
  const runtime = createRuntime({
    config: { ...DEFAULTS, ...extraConfig },
    dataDir,
    homeDir,
    cwd,
    onLog: (event, data) => logs.push([event, data]),
  });
  return { root, dataDir, homeDir, cwd, runtime, logs };
}

function readLedger(dataDir) {
  const path = join(dataDir, "ledger.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

test("createRuntime: создаёт dataDir и config.json, хуки не падают на мусоре", () => {
  const { dataDir, runtime } = makeRuntime();
  assert.equal(existsSync(join(dataDir, "config.json")), true);
  assert.doesNotThrow(() => runtime.handleContext(null));
  assert.doesNotThrow(() => runtime.handleContext({ system: "nope" }));
  assert.doesNotThrow(() => runtime.handleContext({ system: [null, 42, {}] }));
  assert.doesNotThrow(() => runtime.handleToolBefore({}));
  assert.doesNotThrow(() => runtime.handleToolBefore({ tool: "skill", input: null }));
  assert.equal(runtime.handleContext({ system: [{ text: "ordinary" }] }), undefined);
});

test("handleContext: сжимает промпт, кэширует скилы, пишет ledger и идемпотентен", () => {
  const { dataDir, runtime, logs } = makeRuntime();
  const ev = {
    system: [{ type: "text", text: fullPrompt }, { text: "UNRELATED" }],
    messages: [],
    sessionID: "s1",
    model: { providerID: "p", id: "m" },
  };
  runtime.handleContext(ev);
  const out = ev.system[0].text;
  assert.equal(out.includes(INDEX_MARKER), true);
  assert.equal(out.includes("<available_skills>"), false);
  assert.equal(ev.system[1].text, "UNRELATED");
  assert.equal(runtime.getState().latestSkills.length, 6);
  assert.equal(ev.messages.length, 0);

  const ledger = readLedger(dataDir);
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].type, "transform");
  assert.equal(ledger[0].sessionID, "s1");
  assert.equal(ledger[0].skills, 6);
  assert.equal(ledger[0].beforeChars > ledger[0].afterChars, true);
  assert.equal(ledger[0].savedChars, ledger[0].beforeChars - ledger[0].afterChars);
  assert.equal(ledger[0].savedChars > 0, true);
  assert.equal(logs.some(([e]) => e === "context" && e !== "context_error"), true);

  // повторный проход по уже сжатому промпту — без изменений и без новой записи
  runtime.handleContext(ev);
  assert.equal(readLedger(dataDir).filter((e) => e.type === "transform").length, 1);
  assert.equal(ev.system[0].text, out);
});

test("handleContext: строка как элемент system тоже поддерживается", () => {
  const { runtime } = makeRuntime();
  const ev = { system: [fullPrompt], sessionID: "s-str" };
  runtime.handleContext(ev);
  assert.equal(typeof ev.system[0], "string");
  assert.equal(ev.system[0].includes(INDEX_MARKER), true);
});

test("handleContext: дельта-обновление добавляет новые скилы к кэшу", () => {
  const { runtime } = makeRuntime();
  const ev = { system: [{ text: fullPrompt }], sessionID: "s1" };
  runtime.handleContext(ev);
  assert.equal(runtime.getState().latestSkills.length, 6);

  const delta = {
    system: [{ text: deltaPrompt }],
    sessionID: "s1",
  };
  runtime.handleContext(delta);
  assert.equal(delta.system[0].text.includes(INDEX_MARKER), true);
  assert.equal(delta.system[0].text.includes("<skill>"), false);
  const names = runtime.getState().latestSkills.map((s) => s.name);
  assert.equal(names.includes("brand-new"), true);
  assert.equal(names.includes("changed-one"), true);
  assert.equal(names.includes("design"), true);
  assert.equal(names.length, 8);
});

test("handleToolBefore: логирует только skill, поддерживает id/skill/name", () => {
  const { dataDir, runtime } = makeRuntime();
  runtime.handleToolBefore({ tool: "skill", input: { id: "design" }, sessionID: "s1" });
  runtime.handleToolBefore({ tool: "skill", input: { skill: "brand" }, sessionID: "s1" });
  runtime.handleToolBefore({ tool: "skill", input: { name: "slides" }, sessionID: "s2" });
  runtime.handleToolBefore({ tool: "skill", input: { id: "design" }, sessionID: "s1" });
  runtime.handleToolBefore({ tool: "shell", input: { id: "nope" }, sessionID: "s1" });
  runtime.handleToolBefore({ tool: "skill", input: {}, sessionID: "s1" });
  const loaded = readLedger(dataDir).filter((e) => e.type === "loaded");
  assert.deepEqual(
    loaded.map((e) => [e.skill, e.sessionID]),
    [
      ["design", "s1"],
      ["brand", "s1"],
      ["slides", "s2"],
      ["design", "s1"],
    ]
  );
});

test("search + stats + audit + groups + doctor на кэше из промпта", () => {
  const { dataDir, runtime } = makeRuntime();
  runtime.handleContext({
    system: [{ text: fullPrompt }],
    sessionID: "s1",
  });

  const found = runtime.search({ query: "сверстай лендинг для кофейни", limit: 2 }, "s1");
  assert.equal(found.includes('Found 2 skill(s) for "сверстай лендинг для кофейни":'), true);
  assert.equal(/1\. (design|brand) \(id: /.test(found), true);

  const one = runtime.search({ query: "design", limit: 1 }, "s1");
  assert.equal(one.includes("Found 1 skill(s)"), true);
  assert.equal(runtime.search({ query: "" }, "s1").includes("No matching skills"), true);
  const byGroup = runtime.search({ query: "", group: "Design & UI", limit: 10 }, "s1");
  assert.equal(byGroup.includes("Skills in group"), true);
  assert.equal(byGroup.includes("brand"), true);
  assert.equal(byGroup.includes("design"), true);

  runtime.handleToolBefore({ tool: "skill", input: { id: "design" }, sessionID: "s1" });
  runtime.handleToolBefore({ tool: "skill", input: { id: "design" }, sessionID: "s1" });
  runtime.handleToolBefore({ tool: "skill", input: { id: "brand" }, sessionID: "s2" });

  const ledger = readLedger(dataDir);
  assert.equal(ledger.filter((e) => e.type === "search").length, 4);
  assert.equal(ledger.filter((e) => e.type === "search")[0].top !== undefined, true);

  const st = runtime.stats("session", "s1");
  assert.equal(st.includes("SkillRouter — статистика (сессия)"), true);
  assert.equal(st.includes("Преобразований промпта: 1"), true);
  assert.equal(st.includes("Сэкономлено:"), true);
  assert.equal(st.includes("Поисков skill_search: 4"), true);
  assert.equal(st.includes("Загрузок скилов через skill: 2 (уникальных 1)"), true);
  assert.equal(st.includes("design (2)"), true);

  const all = runtime.stats("all");
  assert.equal(all.includes("все сессии"), true);
  assert.equal(all.includes("Загрузок скилов через skill: 3 (уникальных 2)"), true);

  const none = runtime.stats("session", "no-such-session");
  assert.equal(none.includes("Пока нет событий"), true);

  const au = runtime.audit();
  assert.equal(au.includes("SkillRouter — аудит каталога скилов"), true);
  assert.equal(au.includes("Скилов: 6"), true);
  assert.equal(au.includes("Группы:"), true);
  assert.equal(au.includes("Пересечения описаний"), true);
  assert.equal(au.includes("Ни разу не загружались (по ledger): 4 из 6"), true);
  assert.equal(au.includes("planning-and-task-breakdown"), true);

  const gr = runtime.groups();
  assert.equal(gr.includes("SkillRouter — группы (6 скилов"), true);
  assert.equal(gr.includes("- Design & UI (2): brand [voice, visual identity], design [brand, UI systems]"), true);

  const doc = runtime.doctor("s1");
  assert.equal(doc.includes("SkillRouter — диагностика"), true);
  assert.equal(doc.includes("Версия: 0.1.0; режим: compact"), true);
  assert.equal(doc.includes("Последнее преобразование:"), true);

  assert.equal(runtime.runCommand({ action: "version" }), "skill-router v0.1.0");
  assert.equal(runtime.runCommand({ action: "help" }), formatHelp());
  assert.equal(runtime.runCommand({ action: "stats", scope: "all" }).includes("все сессии"), true);
  assert.equal(runtime.runCommand({ action: "audit" }), runtime.audit());
  assert.equal(runtime.runCommand({ action: "groups" }), runtime.groups());
  assert.equal(runtime.runCommand({ action: "doctor" }, "s1").includes("диагностика"), true);
});

test("runtime: fallback-скан каталогов, если контекст ещё не приходил", () => {
  const root = mkdtempSync(join(tmpdir(), "sr-rt-scan-"));
  const homeDir = join(root, "home");
  const cwd = join(root, "cwd");
  const dataDir = join(root, "data");
  mkdirSync(join(homeDir, ".claude", "skills", "alpha-skill"), { recursive: true });
  writeFileSync(
    join(homeDir, ".claude", "skills", "alpha-skill", "SKILL.md"),
    "---\nname: alpha-skill\ndescription: Alpha skill for landing page design and UI\n---\n",
    "utf8"
  );
  mkdirSync(join(cwd, ".opencode", "skills", "beta-debug"), { recursive: true });
  writeFileSync(
    join(cwd, ".opencode", "skills", "beta-debug", "SKILL.md"),
    "---\nname: beta-debug\ndescription: Beta systematic debugging of failing tests\n---\n",
    "utf8"
  );
  const runtime = createRuntime({ config: DEFAULTS, dataDir, homeDir, cwd });
  const res = runtime.search({ query: "landing page design" }, "s1");
  assert.equal(res.includes("alpha-skill"), true);
  assert.equal(runtime.getState().latestSkills.length, 2);
  assert.equal(runtime.audit().includes("Скилов: 2"), true);
  assert.equal(runtime.groups().includes("alpha-skill"), true);
  assert.equal(runtime.doctor().includes("найдено скилов 2"), true);
});

test("runtime: режим off не трогает промпт и не пишет transform", () => {
  const { dataDir, runtime } = makeRuntime({ mode: "off" });
  const ev = { system: [{ text: fullPrompt }], sessionID: "s1" };
  runtime.handleContext(ev);
  assert.equal(ev.system[0].text, fullPrompt);
  assert.equal(readLedger(dataDir).filter((e) => e.type === "transform").length, 0);
});

test("runtime: ротация лога по logMaxBytes", () => {
  const { dataDir, runtime } = makeRuntime({ logMaxBytes: 4096 });
  for (let i = 0; i < 6; i++) runtime.log("pad", { payload: "x".repeat(1500) });
  assert.equal(existsSync(join(dataDir, "skill-router.log")), true);
  assert.equal(existsSync(join(dataDir, "skill-router.log.1")), true);
  const size = statSync(join(dataDir, "skill-router.log")).size;
  assert.equal(size < 6000, true);
});

test("parseCommand и formatHelp", () => {
  assert.deepEqual(parseCommand("/skillrouter stats"), { action: "stats", scope: "session" });
  assert.deepEqual(parseCommand("/skillrouter stats all"), { action: "stats", scope: "all" });
  assert.deepEqual(parseCommand("audit"), { action: "audit" });
  assert.deepEqual(parseCommand("/skillrouter groups"), { action: "groups" });
  assert.deepEqual(parseCommand("/skillrouter doctor"), { action: "doctor" });
  assert.deepEqual(parseCommand("/skillrouter version"), { action: "version" });
  assert.deepEqual(parseCommand("/skillrouter"), { action: "help" });
  assert.deepEqual(parseCommand("/skillrouter unknown"), { action: "help" });
  assert.deepEqual(parseCommand(undefined), { action: "help" });
  const help = formatHelp();
  assert.equal(help.includes("/skillrouter audit"), true);
  assert.equal(help.includes("/skillrouter doctor"), true);
});
