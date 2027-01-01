/** The lint rule of Video, with code that it refuses and code that it lets through, as the real linter sees them. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { test } from "vitest";
import plugin from "../lint/plugin.ts";
import { folder } from "./support.ts";

const path = (file: string) => fileURLToPath(new URL(`../${file}`, import.meta.url));
type Cases = { bad: readonly string[]; good: readonly string[] };
const cases: Record<keyof typeof plugin.rules, Cases> = {
  "exact-lists": {
    bad: [
      "assert.partialDeepStrictEqual(found, [first]);",
      'import { partialDeepStrictEqual } from "node:assert"; partialDeepStrictEqual(found, part);',
      "const same = assert.partialDeepStrictEqual;",
      "const { partialDeepStrictEqual: same } = assert;",
    ],
    good: ["has(found, [first]);", "assert.deepEqual(found, [first]);"],
  },
};
const Found = Schema.fromJsonString(
  Schema.Struct({
    number_of_files: Schema.Finite,
    diagnostics: Schema.Array(Schema.Struct({ filename: Schema.String, code: Schema.String })),
  }),
);

test("each rule of the linter refuses what it is for, and nothing else", (t) => {
  const cwd = folder(t);
  const files = Object.entries(cases).flatMap(([rule, { bad, good }]) => [
    ...bad.map((code, i) => ({ rule, code, name: `${rule}.bad-${i}.ts`, isBad: true })),
    ...good.map((code, i) => ({ rule, code, name: `${rule}.good-${i}.ts`, isBad: false })),
  ]);
  for (const { name, code } of files) writeFileSync(join(cwd, name), code + "\n");
  const settings = {
    plugins: [],
    jsPlugins: [path("lint/plugin.ts")],
    categories: { correctness: "off" },
    overrides: Object.keys(cases).map((rule) => ({
      files: [rule + ".*.ts"],
      rules: { ["video/" + rule]: "error" },
    })),
  };
  writeFileSync(join(cwd, ".oxlintrc.json"), JSON.stringify(settings));
  const linter = path("../../node_modules/.bin/oxlint");
  const { stdout } = spawnSync(linter, ["--format", "json", "."], { cwd, encoding: "utf8" });
  const said = Schema.decodeSync(Found)(stdout);
  // A file that was left out would look like good code.
  assert.equal(said.number_of_files, files.length);
  for (const { rule, name, code, isBad } of files) {
    const codes = said.diagnostics.filter((d) => d.filename === name).map((d) => d.code);
    assert.deepEqual([...new Set(codes)], isBad ? [`video(${rule})`] : [], code);
  }
});

test("each rule of the linter holds for the tests", () => {
  const settings = readFileSync(path(".oxlintrc.json"), "utf8");
  for (const rule of Object.keys(plugin.rules))
    assert.ok(settings.includes(`"video/${rule}": "error"`));
});
