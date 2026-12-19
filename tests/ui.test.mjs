import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import skillRouter, { DEFAULTS, createRuntime, registerUi } from "../skill-router.js";

function setupFake() {
  const root = mkdtempSync(join(tmpdir(), "sr-ui-"));
  const dataDir = join(root, "data");
  const homeDir = join(root, "home");
  const cwd = join(root, "cwd");
  mkdirSync(join(homeDir, ".claude", "skills", "design", ""), { recursive: true });
  writeFileSync(
    join(homeDir, ".claude", "skills", "design", "SKILL.md"),
    "---\nname: design\ndescription: Comprehensive design skill for UI, landing pages and brand identity.\n---\n",
    "utf8"
  );
  mkdirSync(cwd, { recursive: true });
  const runtime = createRuntime({ config: DEFAULTS, dataDir, homeDir, cwd });
  const addedTools = [];
  const addedCommands = [];
  const synthetics = [];
  const logs = [];
  const ctx = {
    tool: {
      transform: async (fn) => {
        fn({
          add: (def) => addedTools.push(def),
        });
      },
    },
    command: {
      transform: async (fn) => {
        fn({
          add: (def) => addedCommands.push(def),
        });
      },
    },
    session: {
      synthetic: async (arg) => {
        synthetics.push(arg);
      },
    },
  };
  return { ctx, runtime, addedTools, addedCommands, synthetics, logs };
}

test("registerUi: инструмент skill_search через namespace 'skill' + name 'search'", async () => {
  const { ctx, runtime, addedTools, logs } = setupFake();
  await registerUi(ctx, runtime, { log: (e, d) => logs.push([e, d]) });

  assert.equal(addedTools.length, 1);
  const tool = addedTools[0];
  assert.equal(tool.name, "search");
  assert.deepEqual(tool.options, { namespace: "skill", codemode: false });
  assert.equal(tool.input.type, "object");
  assert.deepEqual(tool.input.required, ["query"]);
  assert.equal(tool.input.properties.query.type, "string");
  assert.equal(tool.input.properties.group.type, "string");
  assert.equal(tool.input.properties.limit.type, "integer");
  assert.equal(tool.input.properties.limit.minimum, 1);
  assert.equal(tool.input.properties.limit.maximum, 15);
  assert.equal(typeof tool.execute, "function");

  const out = await tool.execute({ query: "design", limit: 1 }, { sessionID: "s1" });
  assert.equal(typeof out.content, "string");
  assert.equal(out.content.includes('Found 1 skill(s) for "design":'), true);
  assert.equal(out.content.includes("design (id: design)"), true);

  const empty = await tool.execute({ query: "zzz-none" }, {});
  assert.equal(empty.content.includes("No matching skills"), true);
  assert.equal(logs.length, 0);
});

test("registerUi: команда skillrouter и вывод через session.synthetic", async () => {
  const { ctx, runtime, addedCommands, synthetics } = setupFake();
  await registerUi(ctx, runtime, {});
  assert.equal(addedCommands.length, 1);
  const cmd = addedCommands[0];
  assert.equal(cmd.name, "skillrouter");
  assert.equal(typeof cmd.execute, "function");

  await cmd.execute({ prompt: { text: "/skillrouter help" }, sessionID: "s1" });
  assert.equal(synthetics.length, 1);
  assert.equal(synthetics[0].sessionID, "s1");
  assert.equal(synthetics[0].description, "SkillRouter");
  assert.equal(synthetics[0].text.includes("/skillrouter stats"), true);

  await cmd.execute({ prompt: { text: "/skillrouter version" }, sessionID: "s2" });
  assert.equal(synthetics[1].text, "skill-router v0.1.0");
  assert.equal(synthetics[1].sessionID, "s2");

  await cmd.execute({ prompt: { text: "/skillrouter audit" }, sessionID: "s1" });
  assert.equal(synthetics[2].text.includes("SkillRouter — аудит каталога скилов"), true);
});

test("registerUi: ошибки UI не выходят наружу и логируются", async () => {
  const { runtime, logs } = setupFake();
  const badCtx = {
    tool: {
      transform: async () => {
        throw new Error("tool boom");
      },
    },
    command: {
      transform: async () => {
        throw new Error("cmd boom");
      },
    },
  };
  await assert.doesNotReject(registerUi(badCtx, runtime, { log: (e, d) => logs.push([e, d]) }));
  assert.equal(logs.filter(([e]) => e === "ui_error").length, 2);

  // отсутствие ctx-частей не падает
  await assert.doesNotReject(registerUi({}, runtime, {}));
});

test("default export: форма плагина", () => {
  assert.equal(skillRouter.id, "skill-router");
  assert.equal(typeof skillRouter.setup, "function");
});
