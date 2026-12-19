import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULTS, mergeConfig, loadConfigFile } from "../skill-router.js";

test("DEFAULTS: заморожены и содержат ожидаемые поля", () => {
  assert.equal(Object.isFrozen(DEFAULTS), true);
  assert.equal(DEFAULTS.enabled, true);
  assert.equal(DEFAULTS.mode, "compact");
  assert.equal(DEFAULTS.maxResults, 5);
  assert.equal(DEFAULTS.taxonomyHints, true);
  assert.equal(DEFAULTS.logMaxBytes, 524288);
});

test("mergeConfig: пустой/мусорный вход → дефолты", () => {
  assert.deepEqual(mergeConfig(), mergeConfig(null));
  assert.deepEqual(mergeConfig("oops"), { ...DEFAULTS });
  assert.deepEqual(mergeConfig([1, 2]), { ...DEFAULTS });
  assert.deepEqual(mergeConfig({ unknown: 1, enabled: "yes", mode: "weird", maxResults: "many" }), {
    ...DEFAULTS,
  });
});

test("mergeConfig: валидные значения и клэмпы", () => {
  const c = mergeConfig({
    enabled: false,
    mode: "search-only",
    maxResults: 99,
    taxonomyHints: false,
    logMaxBytes: 100,
    overrides: {},
  });
  assert.equal(c.enabled, false);
  assert.equal(c.mode, "search-only");
  assert.equal(c.maxResults, 15);
  assert.equal(c.taxonomyHints, false);
  assert.equal(c.logMaxBytes, 4096);

  assert.equal(mergeConfig({ maxResults: 0 }).maxResults, 1);
  assert.equal(mergeConfig({ maxResults: -5 }).maxResults, 1);
  assert.equal(mergeConfig({ maxResults: 3.9 }).maxResults, 3);
  assert.equal(mergeConfig({ mode: "off" }).mode, "off");

  // повторный merge идемпотентен
  const once = mergeConfig({ mode: "off", maxResults: 2 });
  assert.deepEqual(mergeConfig(once), once);
});

test("mergeConfig: overrides санитизируются и не делят ссылку с DEFAULTS", () => {
  const c = mergeConfig({
    overrides: {
      " my-skill ": { group: "  Design & UI ", tag: " hello world ", extra: 1 },
      bad: "nope",
      "": { group: "x" },
      empty: {},
    },
  });
  assert.deepEqual(c.overrides, {
    "my-skill": { group: "Design & UI", tag: "hello world" },
  });
  c.overrides["new"] = { tag: "x" };
  assert.deepEqual(DEFAULTS.overrides, {});
});

test("loadConfigFile: создаёт файл с дефолтами, если его нет", () => {
  const dir = mkdtempSync(join(tmpdir(), "sr-config-"));
  const path = join(dir, "nested", "config.json");
  assert.equal(existsSync(path), false);
  assert.deepEqual(loadConfigFile(path), {});
  assert.equal(existsSync(path), true);
  const written = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(written.mode, "compact");
  assert.equal(written.maxResults, 5);
});

test("loadConfigFile: читает BOM и валидный JSON, терпит битый JSON/не-объект", () => {
  const dir = mkdtempSync(join(tmpdir(), "sr-config-"));
  const path = join(dir, "config.json");
  writeFileSync(path, "\uFEFF{\"mode\":\"off\",\"maxResults\":2}", "utf8");
  assert.deepEqual(loadConfigFile(path), { mode: "off", maxResults: 2 });

  writeFileSync(path, "{broken", "utf8");
  assert.deepEqual(loadConfigFile(path), {});

  writeFileSync(path, "[1,2,3]", "utf8");
  assert.deepEqual(loadConfigFile(path), {});

  writeFileSync(path, "null", "utf8");
  assert.deepEqual(loadConfigFile(path), {});
});
