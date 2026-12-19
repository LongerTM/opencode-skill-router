import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defaultSkillRoots, discoverSkills, parseFrontmatter } from "../skill-router.js";

test("parseFrontmatter: простые, кавычки, фолдед и pipe описания", () => {
  assert.deepEqual(parseFrontmatter("---\nname: alpha\ndescription: Simple desc\n---\nbody"), {
    name: "alpha",
    description: "Simple desc",
  });
  assert.deepEqual(parseFrontmatter('---\nname: "beta"\ndescription: \'quoted desc\'\n---'), {
    name: "beta",
    description: "quoted desc",
  });
  assert.deepEqual(
    parseFrontmatter("---\nname: gamma\ndescription: >-\n  Long folded\n  description here\nother: x\n---"),
    { name: "gamma", description: "Long folded description here" }
  );
  assert.deepEqual(parseFrontmatter("---\nname: delta\ndescription: |\n  Line one\n  Line two\n---"), {
    name: "delta",
    description: "Line one Line two",
  });
  assert.deepEqual(parseFrontmatter("no frontmatter"), { name: "", description: "" });
  assert.deepEqual(parseFrontmatter(null), { name: "", description: "" });
});

function writeSkill(root, folder, frontmatter) {
  const dir = join(root, folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), `---\n${frontmatter}\n---\nbody text`, "utf8");
}

test("discoverSkills: рекурсивный обход, дедуп, пропуск мусора, сортировка", () => {
  const root = mkdtempSync(join(tmpdir(), "sr-skills-"));
  const home = join(root, "home", ".claude", "skills");
  writeSkill(home, "alpha", "name: alpha\ndescription: First skill");
  writeSkill(home, "nested/beta", "name: beta\ndescription: Second skill");
  writeSkill(home, "zeta", "description: No name uses folder");
  writeSkill(home, "alpha-copy", "name: alpha\ndescription: Duplicate id");
  writeSkill(home, ".hidden/gamma", "name: gamma\ndescription: Hidden dirs are still scanned");
  writeSkill(home, "node_modules/pkg/bad", "name: bad\ndescription: Skipped");
  mkdirSync(join(home, "empty-dir"), { recursive: true });
  writeFileSync(join(home, "alpha", "README.md"), "not a skill", "utf8");

  const otherRoot = join(root, "proj", ".opencode", "skills");
  writeSkill(otherRoot, "delta", "name: delta\ndescription: From project root");

  const skills = discoverSkills([join(root, "missing"), home, otherRoot]);
  assert.deepEqual(
    skills.map((s) => s.name),
    ["alpha", "beta", "delta", "gamma", "zeta"]
  );
  assert.equal(skills.find((s) => s.name === "alpha").description, "First skill");
  assert.equal(skills.find((s) => s.name === "zeta").id, "zeta");
  assert.equal(skills.some((s) => s.name === "bad"), false);
  // повторный вызов стабилен
  assert.deepEqual(discoverSkills([home, otherRoot]), skills);
});

test("discoverSkills: пустой/невалидный вход не падает", () => {
  assert.deepEqual(discoverSkills([]), []);
  assert.deepEqual(discoverSkills([123, null, "Z:\\definitely\\missing\\path"]), []);
});

test("defaultSkillRoots: четыре стандартных корня", () => {
  const roots = defaultSkillRoots("/home/u", "/proj");
  assert.deepEqual(roots, [
    join("/home/u", ".claude", "skills"),
    join("/home/u", ".config", "opencode", "skills"),
    join("/proj", ".claude", "skills"),
    join("/proj", ".opencode", "skills"),
  ]);
});
