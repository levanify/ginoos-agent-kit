#!/usr/bin/env node
/**
 * Changes one product from Biome and Prettier to the linter and formatter at the top. It does what needs no thought:
 *   node scripts/join/tools.mjs products/mail
 * What is left is in its output. Delete this file when no product has a biome.json any more.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const folder = process.argv[2] ?? "";
if (!/^products\/[\w-]+\/?$/.test(folder) || !existsSync(join(folder, "package.json")))
  throw new Error("Name one product: node scripts/join/tools.mjs products/mail");
const at = (path) => join(folder, path);
const json = (path) => JSON.parse(readFileSync(at(path), "utf8"));
const write = (path, value) => writeFileSync(at(path), `${JSON.stringify(value, null, 2)}\n`);
const left = [];

// The old settings. What they left out or added has to be looked at.
for (const path of ["biome.json", "biome.jsonc"])
  if (existsSync(at(path))) {
    const { files, linter, overrides, plugins } = json(path);
    left.push(
      `${path} had these, look what is still needed: ${JSON.stringify({ files, rules: linter?.rules, overrides, plugins })}`,
    );
  }
for (const path of [
  "biome.json",
  "biome.jsonc",
  ".prettierrc",
  ".prettierrc.json",
  ".prettierignore",
  "effect.json",
])
  rmSync(at(path), { force: true });
if (!existsSync(at(".oxlintrc.json")))
  write(".oxlintrc.json", { extends: ["../../.oxlintrc.json"] });

const LINT = "effect-tsgo oxlint --type-aware --type-check";
const manifest = json("package.json");
const { scripts } = manifest;
for (const name of ["@biomejs/biome", "prettier", "@effect/tsgo"])
  delete manifest.devDependencies?.[name];
scripts.lint = LINT;
// Some call it `fix`, and that one becomes `oxfmt` below.
if (!scripts.fix) scripts.format = "oxfmt";
const gone = new Set(["format:check", "typecheck", "check:format"]);
// A second type check, such as one for the page, has a tsconfig of its own that the linter finds by itself.
if (scripts.typecheck)
  left.push(
    `typecheck was \`${scripts.typecheck}\`. Each tsconfig.json in it has to cover its own folder.`,
  );
for (const name of gone) delete scripts[name];
for (const [name, text] of Object.entries(scripts)) {
  const steps = text.split(" && ");
  const kept = steps.filter(
    (step) =>
      !/\b(biome|prettier)\b/.test(step) &&
      ![...gone].some((old) => new RegExp(`^(pnpm|npm)( run)? ${old}$`).test(step)),
  );
  if (name === "check") {
    const lint = kept.findIndex((step) => /^(pnpm|npm)( run)? lint$/.test(step));
    kept.splice(lint === -1 ? 1 : lint, 0, "oxfmt --check");
    if (lint === -1) kept.splice(2, 0, "pnpm run lint");
  }
  // Nothing else is left of a script such as `fix`.
  scripts[name] = kept.join(" && ") || "oxfmt";
}
write("package.json", manifest);

// The names are enough. A test compares them with the code.
if (existsSync(at("catalogue.json")))
  write(
    "catalogue.json",
    Object.fromEntries(
      Object.entries(json("catalogue.json")).map(([kind, entries]) => [
        kind,
        Array.isArray(entries) ? entries : Object.keys(entries),
      ]),
    ),
  );
for (const path of ["tsconfig.json"]) {
  const text = readFileSync(at(path), "utf8");
  writeFileSync(at(path), text.replace(/"\.\/effect\.json"/, '"../../effect.json"'));
}
const run = (command, ...args) => spawnSync(command, args, { cwd: folder, stdio: "inherit" });
spawnSync("git", ["add", "-A", folder], { stdio: "inherit" });
run(process.execPath, "../../scripts/standard.mjs", "--write");
run("../../node_modules/.bin/oxfmt");
for (const each of left) console.log(`\nLook: ${each}`);
console.log("\nNext: pnpm install, then pnpm run lint in the product, and repair what it finds.");
