/** Which parts a change can break. What is left out here is not checked before a merge. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { affected, jobs, type Lock } from "../scripts/changed.ts";
import { linked, type Manifest } from "../scripts/parts.ts";

const use = (...names: string[]) => Object.fromEntries(names.map((name) => [name, "workspace:*"]));
const manifests: Record<string, Manifest> = {
  ".": { name: "kit", scripts: { check: "x" } },
  "packages/words": { name: "words" },
  "packages/database": { name: "database", dependencies: use("words") },
  "products/mail": { name: "mail", scripts: { check: "x", "test:browser": "x" } },
  "products/crm": { name: "crm", scripts: { check: "x" }, devDependencies: use("database") },
};
const all = linked(
  new Map(Object.entries(manifests).map(([folder, manifest]) => [folder, { manifest, uses: [] }])),
);
const hit = (...files: string[]) => [...affected(all, files).keys()].sort();
const EVERYTHING = [".", "products/crm", "products/mail"];

test("a change in one product checks that product", () => {
  assert.deepEqual(hit("products/crm/src/a.ts"), ["products/crm"]);
});
test("a change in shared code checks Kit and whoever uses it, also through another package", () => {
  assert.deepEqual(hit("packages/words/src/a.ts"), [".", "products/crm"]);
});
test("a change in Kit checks Kit", () => {
  assert.deepEqual(hit("src/calls.ts", "README.md"), ["."]);
});
test("a change in what judges or runs everything checks everything", () => {
  for (const path of [
    ".github/workflows/ci.yml",
    "scripts/standard.mjs",
    ".node-version",
    "pnpm-workspace.yaml",
    "pnpm-lock.yaml",
    "package.json",
  ])
    assert.deepEqual(hit(path), EVERYTHING, path);
});
test("a product that is gone is a change of Kit", () => {
  assert.deepEqual(hit("products/old/package.json"), ["."]);
});

test("a new version in the lockfile checks only whoever gets it", () => {
  const lock = (deep: string, tool: string): Lock => ({
    importers: {
      ".": {},
      "packages/words": { devDependencies: { tool: { version: tool } } },
      "packages/database": { dependencies: { pg: { version: "1.0.0" } } },
      "products/mail": { dependencies: { other: { version: "1.0.0" } } },
      "products/crm": {
        devDependencies: { database: { version: "link:../../packages/database" } },
      },
    },
    snapshots: {
      "pg@1.0.0": { dependencies: { deep } },
      [`deep@${deep}`]: {},
      "other@1.0.0": {},
      [`tool@${tool}`]: {},
    },
  });
  const between = (from: Lock, to: Lock) =>
    [...affected(all, ["pnpm-lock.yaml"], { locks: [from, to] }).keys()].sort();
  const before = lock("1.0.0", "1.0.0");
  assert.deepEqual(between(before, lock("1.0.1", "1.0.0")), [".", "products/crm"]);
  assert.deepEqual(between(before, lock("1.0.0", "1.0.1")), ["."]);
  assert.deepEqual(between(before, before), []);
});

test("each part has the jobs that it has scripts for", () => {
  assert.deepEqual(jobs(all, ["products/mail", "products/crm"], ["check", "test:browser"]), [
    { part: "mail", folder: "products/mail", script: "check" },
    { part: "mail", folder: "products/mail", script: "test:browser" },
    { part: "crm", folder: "products/crm", script: "check" },
  ]);
});
