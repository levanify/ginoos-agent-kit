#!/usr/bin/env node
/**
 * Packs the last commit of a product, with the packages of this repository inside that are not published:
 *   node scripts/bundle.ts products/crm <folder>
 * Those are the `bundleDependencies` in its package.json. What a user of the package does is for the product to try.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Manifest, packagesHere, partOf, usedBy } from "./parts.ts";

const [product = "", folder] = process.argv.slice(2);
const out = folder ? resolve(folder) : "";
process.chdir(resolve(import.meta.dirname, ".."));
const all = packagesHere();
const own = all.get(product)?.manifest;
if (!own || !out) throw Error("Say what and where: node scripts/bundle.ts products/crm dist/files");
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "bundle-"));
const source = join(work, "source");
const pnpm = (...args: string[]) =>
  execFileSync("pnpm", args, { cwd: source, stdio: ["ignore", "inherit", "inherit"] });
const read = (path: string): Manifest => JSON.parse(readFileSync(path, "utf8"));
const unpack = (file: string, to: string) => {
  mkdirSync(to, { recursive: true });
  execFileSync("tar", ["-xzf", file, "-C", to, "--strip-components", "1"]);
};
/** Packs one package of the repository and unpacks it there. */
const put = (at: string, to: string) => {
  const packed = mkdtempSync(join(work, "packed-"));
  // Without `hoisted` pnpm packs nothing that has bundled dependencies, and with it, it leaves out those that are links.
  pnpm(
    "-C",
    at,
    "pack",
    "--config.node-linker=hoisted",
    "--config.ignore-scripts=true",
    "--pack-destination",
    packed,
  );
  unpack(join(packed, readdirSync(packed)[0] ?? ""), to);
};
try {
  mkdirSync(source);
  // Only what it is made of, because the whole repository is large. A package inside a product extends the settings of that.
  const needed = [...usedBy(all, product)].flatMap((each) =>
    partOf(each) === each || partOf(each) === product
      ? [each]
      : [each, `:(glob)${partOf(each)}/*.json`],
  );
  const archive = execFileSync(
    "git",
    ["archive", "HEAD", "--", ":(glob)*", "vendor", "scripts", ...needed],
    { maxBuffer: 1e9 },
  );
  execFileSync("tar", ["-x", "-C", source], { input: archive });
  pnpm(
    "install",
    "--frozen-lockfile",
    "--prefer-offline",
    "--ignore-scripts",
    "--filter",
    `${own.name}...`,
  );
  pnpm("--filter", `${own.name}^...`, "run", "build");
  pnpm("-C", product, "run", "--if-present", "build");

  const made = join(work, "package");
  put(product, made);
  const needs = own.dependencies ?? {};
  for (const name of (own.bundleDependencies ?? []) as string[]) {
    const to = join(made, "node_modules", name);
    const wanted = needs[name] ?? "";
    if (wanted.startsWith("file:")) unpack(join(source, product, wanted.slice(5)), to);
    else put([...all].find(([, { manifest }]) => manifest.name === name)?.[0] ?? name, to);
    // What it needs and the product installs anyway is taken off its lists. Otherwise a second PGlite travels along, and
    // `npm install -g` takes Effect, their peer, for a part of this file and leaves its folder empty.
    const {
      peerDependencies,
      peerDependenciesMeta,
      devDependencies,
      dependencies = {},
      ...rest
    } = read(join(to, "package.json"));
    const optional = (peerDependenciesMeta ?? {}) as Record<string, { optional?: boolean }>;
    const missing = Object.keys(peerDependencies ?? {}).filter(
      (each) => !needs[each] && !optional[each]?.optional,
    );
    if (missing.length) throw Error(`${name} needs ${missing}, which ${product} does not list.`);
    const others = Object.entries(dependencies).filter(([each]) => !needs[each]);
    writeFileSync(
      join(to, "package.json"),
      `${JSON.stringify({ ...rest, dependencies: Object.fromEntries(others) }, null, 2)}\n`,
    );
  }
  execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", out], {
    cwd: made,
    stdio: ["ignore", "inherit", "inherit"],
  });
} finally {
  rmSync(work, { recursive: true, force: true });
}
