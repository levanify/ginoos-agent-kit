#!/usr/bin/env node
/**
 * Which parts a change can break, and what has to run for them.
 *   pnpm check:changed                     runs `check` of each part that differs from origin/main
 *   node scripts/changed.ts --list        only names them, each with the reason
 *   node scripts/changed.ts --jobs        the jobs for CI, as JSON. With --all for every part, with --nightly for the night
 * A part says what it can do by the names of its scripts. See JOBS.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { closure, folderOf, git, isShared, type Manifest, type Parts, parts } from "./parts.ts";

type Kind = "dependencies" | "devDependencies" | "optionalDependencies";
export interface Lock {
  settings?: unknown;
  overrides?: unknown;
  importers?: Record<string, { [kind in Kind]?: Record<string, { version: string }> }>;
  packages?: Record<string, { resolution?: unknown }>;
  snapshots?: Record<
    string,
    { dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }
  >;
}

/** The scripts of a part that are a job of their own in CI, so that all run side by side. */
export const JOBS = [
  "check",
  "test:browser",
  "test:postgres",
  "test:package",
  "test:image",
  "test:new",
];
/** What every part is built, checked or released with. */
const FOR_ALL =
  /^(\.github\/|scripts\/(standard|bench|deploy|changed|parts|borders)\.m?[jt]s$|\.node-version$|\.npmrc$|pnpm-workspace\.yaml$|tsconfig\.json$|effect\.json$)/;

/** Each part that the changed files can break, with the first reason. */
export function affected(
  all: Parts,
  files: string[],
  { locks, manifests }: { locks?: [Lock, Lock]; manifests?: [Manifest, Manifest] } = {},
) {
  const found = new Map<string, string>();
  const add = (folder: string, why: string) => found.has(folder) || found.set(folder, why);
  const everyone = (why: string) => {
    for (const folder of all.keys()) if (!isShared(folder)) add(folder, why);
  };
  for (const path of files) {
    const folder = folderOf(path);
    if (isShared(folder)) {
      // The shared packages are tested with Kit, at the top.
      add(".", path);
      for (const each of all.keys())
        if (!isShared(each) && closure(all, each).has(folder)) add(each, path);
    } else if (path === "pnpm-lock.yaml") {
      for (const each of all.keys())
        if (!isShared(each) && (!locks || used(locks[0], each) !== used(locks[1], each)))
          add(each, path);
      if (locks)
        for (const each of all.keys())
          if (isShared(each) && used(locks[0], each) !== used(locks[1], each)) add(".", path);
    } else if (
      path === "package.json" &&
      (!manifests ||
        ["packageManager", "pnpm", "engines"].some(
          (key) => JSON.stringify(manifests[0][key]) !== JSON.stringify(manifests[1][key]),
        ))
    )
      everyone(path);
    else if (FOR_ALL.test(path)) everyone(path);
    // A product that is gone has nothing left to check, but Kit has.
    else add(all.has(folder) ? folder : ".", path);
  }
  return found;
}

/** All versions in the lockfile that a part gets, as one text. What a shared package needs only for its own tests counts for that package. */
function used(lock: Lock, folder: string) {
  const seen = new Set<string>();
  const visit = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const { dependencies, optionalDependencies } = lock.snapshots?.[key] ?? {};
    for (const [name, version] of Object.entries({ ...dependencies, ...optionalDependencies }))
      visit(lock.snapshots?.[version] ? version : `${name}@${version}`);
  };
  const importer = (at: string, kinds: readonly Kind[]) => {
    for (const kind of kinds)
      for (const [name, { version }] of Object.entries(lock.importers?.[at]?.[kind] ?? {}))
        if (version.startsWith("link:")) {
          const shared = `packages/${version.split("/").at(-1)}`;
          if (!seen.has(shared)) {
            seen.add(shared);
            importer(shared, ["dependencies", "optionalDependencies"]);
          }
        } else visit(lock.snapshots?.[version] ? version : `${name}@${version}`);
  };
  importer(folder, ["dependencies", "devDependencies", "optionalDependencies"]);
  const resolutions = [...seen].map(
    (key) => `${key} ${JSON.stringify(lock.packages?.[key.replace(/\(.*/, "")]?.resolution ?? "")}`,
  );
  return [
    JSON.stringify(lock.overrides ?? {}),
    JSON.stringify(lock.settings ?? {}),
    ...resolutions.sort(),
  ].join("\n");
}

export function jobs(all: Parts, folders: Iterable<string>, names: string[]) {
  return [...folders].flatMap((folder) =>
    names
      .filter((name) => all.get(folder)?.manifest.scripts?.[name])
      .map((script) => ({ part: folder === "." ? "kit" : folder.split("/")[1], folder, script })),
  );
}

if (import.meta.main) {
  const has = (flag: string) => process.argv.includes(flag);
  const all = parts();
  const sides = [...all.keys()].filter((folder) => !isShared(folder));
  let found = new Map(sides.map((folder) => [folder, "everything was asked for"]));
  if (!has("--all") && !has("--nightly")) {
    // A clone of one branch does not know `main`. Without a network, the one from before has to do.
    try {
      git("fetch", "--quiet", "origin", "+main:refs/remotes/origin/main");
    } catch {}
    const base = git("merge-base", process.env.BASE ?? "origin/main", "HEAD").trim();
    const files = [
      ...git("diff", "--name-only", "--no-renames", "-z", base).split("\0"),
      ...git("ls-files", "--others", "--exclude-standard", "-z").split("\0"),
    ].filter(Boolean);
    const both = <T>(path: string, read: (text: string) => T): [T, T] => [
      read(git("show", `${base}:${path}`)),
      read(existsSync(path) ? readFileSync(path, "utf8") : "{}"),
    ];
    found = affected(all, files, {
      ...(files.includes("pnpm-lock.yaml") && {
        locks: both("pnpm-lock.yaml", (text): Lock => parse(text)),
      }),
      ...(files.includes("package.json") && {
        manifests: both("package.json", (text): Manifest => JSON.parse(text)),
      }),
    });
  }
  if (has("--jobs"))
    console.log(
      JSON.stringify(jobs(all, found.keys(), has("--nightly") ? ["test:nightly"] : JOBS)),
    );
  else {
    for (const [folder, why] of found) console.log(`${folder === "." ? "Kit" : folder}: ${why}`);
    if (!found.size) console.log("Nothing changed.");
    if (!has("--list")) {
      const run = (...args: string[]) => spawnSync("pnpm", args, { stdio: "inherit" }).status === 0;
      const failed: string[] = [];
      // What a product imports of the shared packages is their build.
      if (!run("run", "build:packages")) failed.push("packages");
      if (!run("run", "borders")) failed.push("the borders");
      for (const folder of found.keys())
        if (!failed.includes("packages") && !run("-C", folder, "run", "check")) failed.push(folder);
      console.log(
        failed.length
          ? `\nNot done: ${failed.join(", ")}`
          : "\nAll parts that this change can break are fine.",
      );
      process.exitCode = failed.length ? 1 : 0;
    }
  }
}
