#!/usr/bin/env node
/**
 * Links products that were just joined to the shared code in packages/, and removes what the whole repository has once.
 * Run it after join.sh, at the top: node scripts/join/link.mjs kanban crm
 * A second run changes nothing. Each product keeps the versions that it had. Dockerfiles and guides are changed by hand.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parse } from "yaml";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const save = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
/** The package of each shared folder, and the name of its packed copy in a `vendor/` of a product. */
const shared = readdirSync("packages").map(
  (folder) => read(`packages/${folder}/package.json`).name,
);
const KINDS = ["dependencies", "devDependencies"];
/** The manifests with their ranges, which come back after the exact versions are in the lockfile. */
const ranges = new Map();

for (const product of process.argv.slice(2)) {
  const at = (path) => `products/${product}/${path}`;
  const manifest = read(at("package.json"));
  for (const kind of KINDS)
    for (const name of shared) if (manifest[kind]?.[name]) manifest[kind][name] = "workspace:*";
  for (const [name, command] of Object.entries(manifest.scripts))
    manifest.scripts[name] = command.replace(
      /(?<![./])scripts\/(standard|bench)\.mjs/g,
      "../../scripts/$1.mjs",
    );
  // The top says which pnpm, once for all.
  delete manifest.packageManager;
  ranges.set(at("package.json"), structuredClone(manifest));
  if (existsSync(at("pnpm-lock.yaml"))) {
    const had = parse(readFileSync(at("pnpm-lock.yaml"), "utf8")).importers["."];
    for (const kind of KINDS)
      for (const [name, wanted] of Object.entries(manifest[kind] ?? {}))
        if (/^[~^]/.test(wanted))
          manifest[kind][name] = had[kind][name].version.replace(/\(.*/, "");
  }
  save(at("package.json"), manifest);

  for (const file of execFileSync("git", ["ls-files", "--", "*.md"], {
    cwd: at(""),
    encoding: "utf8",
  }).split("\n"))
    if (file && !file.endsWith("CHANGELOG.md")) {
      const text = readFileSync(at(file), "utf8");
      const next = text.replace(
        /(?<![\w./-])(scripts\/(?:standard|bench)\.mjs|\.github\/workflows\/)/g,
        "../../$1",
      );
      if (next !== text) writeFileSync(at(file), next);
    }

  // The lockfile, the version of Node, the workflows, the standard and its benchmark runner are at the top.
  for (const path of [
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".node-version",
    ".github",
    "scripts/standard.mjs",
    "scripts/bench.mjs",
  ])
    rmSync(at(path), { recursive: true, force: true });
  if (existsSync(at("vendor")))
    for (const file of readdirSync(at("vendor")))
      if (shared.some((name) => file.startsWith(`${name.slice(1).replace("/", "-")}-`)))
        rmSync(at(`vendor/${file}`));
}
const install = () =>
  execFileSync("pnpm", ["install", "--no-frozen-lockfile"], { stdio: "inherit" });
install();
for (const [path, manifest] of ranges) save(path, manifest);
install();
