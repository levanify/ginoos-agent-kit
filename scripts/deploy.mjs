#!/usr/bin/env node
/**
 * Puts one program with all that it needs to run into a folder, for its image: node scripts/deploy.mjs agent-crm-sdk out
 * It takes the versions of the lockfile, and asks no registry. Install and build before.
 *
 * `pnpm deploy` does this only when the whole repository copies its shared packages instead of linking them, and it
 * looks for packed files of a product at the wrong place. So it gets a lockfile that says otherwise, for this one call.
 * `pnpm deploy --legacy` needs neither, but chooses versions anew, and can end well with an empty folder.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const [name, folder] = process.argv.slice(2);
if (!name || !folder) throw Error("Say what and where: node scripts/deploy.mjs agent-crm-sdk out");
const top = resolve(import.meta.dirname, "..");
const out = resolve(folder);
const LOCKFILE = join(top, "pnpm-lock.yaml");
const before = readFileSync(LOCKFILE, "utf8");
const pnpm = (...args) =>
  execFileSync("pnpm", ["--filter", name, ...args], {
    cwd: top,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
const source = JSON.parse(pnpm("list", "--depth=-1", "--json"))[0]?.path;
if (!source) throw Error(`There is no ${name} in this repository.`);

writeFileSync(
  LOCKFILE,
  before
    .replace(/^settings:$/m, "$&\n  injectWorkspacePackages: true")
    .replace(/file:((?:products|apps)\/[^/\s]+\/)?vendor\//g, `file:${top}/$1vendor/`),
);
try {
  process.stdout.write(
    pnpm(
      "deploy",
      "--config.inject-workspace-packages=true",
      "--prod",
      "--offline",
      "--ignore-scripts",
      out,
    ),
  );
} finally {
  writeFileSync(LOCKFILE, before);
}
// What pnpm wrote there names folders of this computer.
copyFileSync(join(source, "package.json"), join(out, "package.json"));
const { dependencies = {} } = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
const missing = Object.keys(dependencies).filter(
  (each) => !existsSync(join(out, "node_modules", each, "package.json")),
);
if (missing.length) throw Error(`${folder} has no ${missing.join(", ")}.`);
