#!/usr/bin/env node
/**
 * Links parts that were just joined to the code in this repository, and removes what the whole repository has once.
 * Run it after join.sh, at the top: node scripts/join/link.mjs products/mail products/tables
 * A second run changes nothing. Each part keeps the versions that it had: what moved all the same is named at the end.
 * Dockerfiles and guides are changed by hand.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { packagesHere, partOf } from "../parts.ts";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const save = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const KINDS = ["dependencies", "devDependencies", "optionalDependencies"];
const LOCKFILE = "pnpm-lock.yaml";
const all = packagesHere();
/** Every package that is here now, and how its packed copy in a `vendor/` begins. */
const here = [...all.values()].map(({ manifest }) => manifest.name);
const packedAs = (name) => `${name.replace("@", "").replace("/", "-")}-`;
/** The manifests with their ranges, which come back after the exact versions are in the lockfile. */
const ranges = new Map();
const before = new Map();
const lock = parse(readFileSync(LOCKFILE, "utf8"));

for (const part of process.argv.slice(2)) {
  const at = (path) => join(part, path);
  const old = existsSync(at(LOCKFILE)) ? parse(readFileSync(at(LOCKFILE), "utf8")) : undefined;
  if (old) {
    before.set(part, old);
    // pnpm takes a version that the lockfile has before a newer one. So what the part had goes in first.
    for (const kind of ["packages", "snapshots"])
      for (const [key, value] of Object.entries(old[kind] ?? {})) lock[kind][key] ??= value;
  }
  for (const folder of [...all.keys()].filter((each) => partOf(each) === part)) {
    const path = join(folder, "package.json");
    const manifest = read(path);
    for (const kind of KINDS)
      for (const name of here) if (manifest[kind]?.[name]) manifest[kind][name] = "workspace:*";
    for (const [name, command] of Object.entries(manifest.scripts ?? {}))
      manifest.scripts[name] = command.replace(
        /(?<![./])scripts\/(standard|bench)\.mjs/g,
        "../../scripts/$1.mjs",
      );
    // The top says which pnpm and its settings, once for all.
    delete manifest.packageManager;
    delete manifest.pnpm;
    ranges.set(path, structuredClone(manifest));
    const had = old?.importers[folder === part ? "." : folder.slice(part.length + 1)];
    for (const kind of KINDS)
      for (const [name, wanted] of Object.entries(manifest[kind] ?? {}))
        if (/^[~^]/.test(wanted) && had?.[kind]?.[name])
          manifest[kind][name] = had[kind][name].version.replace(/\(.*/, "");
    save(path, manifest);
  }

  for (const file of execFileSync("git", ["ls-files", "--", "*.md"], {
    cwd: part,
    encoding: "utf8",
  }).split("\n"))
    if (file && !file.endsWith("CHANGELOG.md") && existsSync(at(file))) {
      const text = readFileSync(at(file), "utf8");
      const next = text.replace(
        /(?<![\w./-])(scripts\/(?:standard|bench)\.mjs|\.github\/workflows\/)/g,
        "../../$1",
      );
      if (next !== text) writeFileSync(at(file), next);
    }

  // The lockfile, the version of Node, the workflows, the standard and its benchmark runner are at the top.
  for (const path of [
    LOCKFILE,
    "pnpm-workspace.yaml",
    ".node-version",
    ".github",
    "scripts/standard.mjs",
    "scripts/bench.mjs",
  ])
    rmSync(at(path), { recursive: true, force: true });
  if (existsSync(at("vendor")))
    for (const file of readdirSync(at("vendor")))
      if (here.some((name) => file.startsWith(packedAs(name)) && file.endsWith(".tgz")))
        rmSync(at(`vendor/${file}`));
}
writeFileSync(LOCKFILE, stringify(lock, { lineWidth: 0 }));
const install = () =>
  execFileSync("pnpm", ["install", "--no-frozen-lockfile"], { stdio: "inherit" });
install();
for (const [path, manifest] of ranges) save(path, manifest);
install();

/** Every version that the packages of a lockfile get, by the name of the library. */
function versions(of, isPart) {
  const found = new Map();
  const visit = (key) => {
    const name = key.slice(0, key.indexOf("@", 1));
    const version = key.slice(name.length + 1).replace(/\(.*/, "");
    const seen = found.get(name) ?? found.set(name, new Map()).get(name);
    if (seen.has(key)) return;
    seen.set(key, version);
    const { dependencies, optionalDependencies } = of.snapshots[key] ?? {};
    for (const [next, wanted] of Object.entries({ ...dependencies, ...optionalDependencies }))
      visit(of.snapshots[wanted] ? wanted : `${next}@${wanted}`);
  };
  for (const [folder, importer] of Object.entries(of.importers))
    if (isPart(folder))
      for (const kind of KINDS)
        for (const [name, { version }] of Object.entries(importer[kind] ?? {}))
          if (!/^(link|file):/.test(version))
            visit(of.snapshots[version] ? version : `${name}@${version}`);
  return new Map(
    [...found].map(([name, seen]) => [
      name,
      [...new Set(seen.values())].sort((one, other) => (one < other ? -1 : 1)),
    ]),
  );
}
const after = parse(readFileSync(LOCKFILE, "utf8"));
for (const [part, old] of before) {
  const now = versions(after, (folder) => partOf(folder) === part);
  for (const [name, had] of versions(old, () => true))
    if (now.has(name) && `${now.get(name)}` !== `${had}`)
      console.log(`${part}: ${name} had ${had.join(", ")} and has ${now.get(name).join(", ")}`);
}
