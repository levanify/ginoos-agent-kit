// The lint rules of Mail, each with code that it refuses and code that it lets through, as the real linter sees them.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Schema } from "effect";
import { test } from "vitest";
import plugin from "../lint/plugin.ts";

type Cases = { bad: readonly string[]; good: readonly string[] };
const cases: Record<keyof typeof plugin.rules, Cases> = {
  "fixed-texts": {
    bad: [
      "refused(`No mail.`);",
      'refused("No mail for " + address);',
      'refused("Check " + address + " and try later.");',
      'refused("Check " + field + " and try again." + address);',
    ],
    good: [
      'refused("No mail.");',
      'refused("Check " + field + " and try again.");',
      "list.length - 1;",
    ],
  },
  "html-sinks": {
    bad: [
      "editor.innerHTML = html;",
      "editor.outerHTML += html;",
      'editor["innerHTML"] = html;',
      'editor.insertAdjacentHTML("afterend", html);',
      "document.write(html);",
      "window.document.writeln(html);",
    ],
    good: ["const html = editor.innerHTML;", "editor.innerText = text;", "file.write(text);"],
  },
  waiting: {
    bad: [
      "await row.count();",
      "await row.innerText();",
      "await row.textContent();",
      "await field.inputValue();",
      "await row.isVisible();",
      "await page.waitForTimeout(500);",
    ],
    good: ["await expect(row).toHaveCount(2);", "row.textContent;", "store.count(a);"],
  },
};
const Found = Schema.fromJsonString(
  Schema.Struct({
    number_of_files: Schema.Finite,
    diagnostics: Schema.Array(Schema.Struct({ filename: Schema.String, code: Schema.String })),
  }),
);

test("each rule refuses what it is for, and nothing else", () => {
  const folder = mkdtempSync(join(tmpdir(), "agent-mail-lint-"));
  try {
    const files = Object.entries(cases).flatMap(([rule, { bad, good }]) => [
      ...bad.map((code, i) => ({ rule, code, name: `${rule}.bad-${i}.ts`, isBad: true })),
      ...good.map((code, i) => ({ rule, code, name: `${rule}.good-${i}.ts`, isBad: false })),
    ]);
    for (const { name, code } of files) writeFileSync(join(folder, name), code + "\n");
    const settings = {
      plugins: [],
      jsPlugins: [resolve("lint/plugin.ts")],
      categories: { correctness: "off" },
      overrides: Object.keys(cases).map((rule) => ({
        files: [rule + ".*.ts"],
        rules: { ["mail/" + rule]: "error" },
      })),
    };
    writeFileSync(join(folder, ".oxlintrc.json"), JSON.stringify(settings));
    const linter = resolve("../../node_modules/.bin/oxlint");
    const { stdout } = spawnSync(linter, ["--format", "json", "."], {
      cwd: folder,
      encoding: "utf8",
    });
    const said = Schema.decodeSync(Found)(stdout);
    // A file that was left out would look like good code.
    assert.equal(said.number_of_files, files.length);
    for (const { rule, name, code, isBad } of files) {
      const codes = said.diagnostics.filter((d) => d.filename === name).map((d) => d.code);
      assert.deepEqual([...new Set(codes)], isBad ? [`mail(${rule})`] : [], code);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
test("each rule holds for the files that it is for", () => {
  const settings = readFileSync(".oxlintrc.json", "utf8");
  for (const rule of Object.keys(plugin.rules))
    assert.ok(settings.includes(`"mail/${rule}": "error"`));
});
