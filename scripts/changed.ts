#!/usr/bin/env node
/**
 * Which parts a change can break, and what has to run for them.
 *   pnpm check:changed                     runs `check` of each part whose own files differ from origin/main
 *   node scripts/changed.ts --list        only names them, each with the reason
 *   node scripts/changed.ts --jobs        the jobs for CI, as JSON. With --all for every part, with --nightly for the night
 *                                        On `main`, MERGED names the branch of a merge, and only what both sides changed has jobs
 *   node scripts/changed.ts --lost        the jobs that `main` has and this change would take away. CI refuses them
 * A part says what it can do by the names of its scripts, see JOBS, and what these need under `ci` in its package.json.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import {
  git,
  isShared,
  type Job,
  type Manifest,
  ownerOf,
  type Packages,
  packagesAt,
  packagesHere,
  partOf,
  partsOf,
  usersOf,
} from "./parts.ts";

type Kind = "dependencies" | "devDependencies" | "optionalDependencies";
type Edges = Record<string, string>;
export interface Lock {
  settings?: unknown;
  overrides?: unknown;
  patchedDependencies?: unknown;
  importers?: Record<string, { [kind in Kind]?: Record<string, { version: string }> }>;
  packages?: Record<string, { resolution?: unknown }>;
  snapshots?: Record<string, { dependencies?: Edges; optionalDependencies?: Edges }>;
}

/** The scripts of a part that are a job of their own in CI, so that all run side by side. At night all of them run. */
export const JOBS = [
  "check",
  "test:postgres",
  "test:browser",
  "test:package",
  "test:image",
  "test:rules",
  "test:failures",
  "test:containers",
  "test:service",
  "test:sandbox",
  "test:infra",
  "test:new",
  "test:installed",
  "test:products",
];
/** What a pull request waits for, from the least to the most. The night finds the rest, which takes long and seldom fails. */
const RUNS = {
  /** Only words, or a setting of the linter. */
  check: ["check"],
  /** Shared code that it uses. */
  tests: ["check", "test:postgres"],
  /** Its own code. */
  own: ["check", "test:postgres", "test:browser"],
  /** How it is built and packed. */
  packed: ["check", "test:postgres", "test:browser", "test:package", "test:image"],
  /** What checks the code of everybody. */
  rules: ["check", "test:postgres", "test:browser", "test:package", "test:image", "test:rules"],
  all: JOBS,
};
/** What decides how a part is built and packed. */
const PACKING =
  /(^|\/)(Dockerfile|\.dockerignore|package\.json|scripts\/(pack|image|build)[\w.-]*)$/;
/** It is made of the shared code, so it shows for everybody whether that can still be packed. */
const TEMPLATE = "products/template";
/** They get a Postgres, if the part does not name another one. */
const ON_POSTGRES = ["test:postgres", "test:failures"];
/** GitHub refuses more jobs than this in one matrix. */
const MOST = 256;
/** What belongs to Kit alone. Everything else at the top counts for every part, also what is new and that nobody thought of. */
const KITS =
  /^((src|tests|pilot|evals|docs|\.claude-plugin|\.agents)\/|scripts\/(plugins|image|pack)\.\w+$|[^/]+\.md$|(Dockerfile|compose\.yaml|LICENSE|\.env\.example|\.dockerignore|\.git-blame-ignore-revs|kit\.oxlintrc\.json|knip\.json|standard\.json)$)/;
/** What judges the code, and does not change how it runs. So every part runs `check` and nothing more. */
const JUDGES =
  /^scripts\/((standard|imports|borders|parts|bench)\.\w+$|lint\/)|^\.ox(lint|fmt)rc\.json$/;
/** The same for one part. */
const OWN_JUDGES = /^(standard|\.oxlintrc|\.oxfmtrc)\.json$/;
/** What decides which jobs run, and not how. Jobs run as `parts.yml` and `actions/` say, and those count for everybody. */
const PLANS =
  /^\.github\/(workflows\/(?!parts\.yml)|ISSUE_TEMPLATE\/|[^/]+$)|^scripts\/(changed\.ts|release\.sh)$/;
/** Words and pictures about the code. `check` reads some of them. In these folders they are part of the program. */
const WORDS =
  /^(?!(.*\/)?(src|assets|skills|plugins?|web|app|public)\/).*(\.(md|png|jpe?g|svg|gif)|(^|\/)LICENSE)$/;
/** The documentation links to the guides of everything, also to single headings in them. */
const GUIDE = /\.md$/;
const DOCS = "apps/docs";
/** What stays in a package, and reaches nobody who uses it. */
const INSIDE = /(^|\/)(tests?|evals|docs|e2e)\/|\.(test|spec)\./;

export interface Hit {
  why: string;
  only: keyof typeof RUNS;
}
const MORE = Object.keys(RUNS);
export interface Change {
  files: string[];
  now: Packages;
  /** The packages before the change. What is gone is only there. */
  before?: Packages;
  locks?: [Lock, Lock];
  manifests?: [Manifest, Manifest];
  workspaces?: [object, object];
}

/** Each part that the changed files can break, with the first reason. */
export function affected({ files, now, before = now, locks, manifests, workspaces }: Change) {
  const found = new Map<string, Hit>();
  const here = partsOf(now);
  const add = (folder: string, why: string, only: Hit["only"] = "own") => {
    const part = partOf(folder === "." ? folder : `${folder}/`);
    // The shared packages are tested with Kit, at the top. A part that is gone has nothing left to check, but Kit has.
    const where = isShared(part) || !here.has(part) ? "." : part;
    const old = found.get(where);
    if (!old || MORE.indexOf(only) > MORE.indexOf(old.only)) found.set(where, { why, only });
  };
  const everyone = (why: string, only: Hit["only"] = "tests") => {
    for (const part of here)
      if (!isShared(part)) add(part, why, only === "tests" && part === TEMPLATE ? "packed" : only);
  };
  const differs = (pair: [object, object] | undefined, keys: (key: string) => boolean) => {
    if (!pair) return true;
    const some = (side: object) =>
      JSON.stringify(
        Object.entries(side)
          .filter(([key]) => keys(key))
          .sort(([one], [other]) => (one < other ? -1 : 1)),
      );
    return some(pair[0]) !== some(pair[1]);
  };
  for (const path of files) {
    const part = partOf(path);
    if (GUIDE.test(path) && here.has(DOCS)) add(DOCS, path, "check");
    if (part !== ".") {
      const isJudge = OWN_JUDGES.test(path.slice(part.length + 1));
      add(
        part,
        path,
        isJudge || WORDS.test(path) ? "check" : PACKING.test(path) ? "packed" : "own",
      );
      if (isJudge || WORDS.test(path) || INSIDE.test(path.slice(part.length))) continue;
      for (const all of [now, before]) {
        const owner = ownerOf(all, path);
        if (owner === undefined) continue;
        // What stands at the top of a product, such as its tsconfig.json, goes into the build of each package below.
        const changed =
          owner === part && /^tsconfig[^/]*\.json$|^effect\.json$/.test(posix.basename(path))
            ? [...all.keys()].filter((folder) => partOf(folder) === part)
            : [owner];
        for (const user of usersOf(all, changed)) {
          const its = partOf(user === "." ? user : `${user}/`);
          add(user, path, its === TEMPLATE ? "packed" : its === part ? "own" : "tests");
        }
      }
    } else if (path === "pnpm-lock.yaml") {
      for (const each of here)
        if (!locks || used(locks[0], each) !== used(locks[1], each)) add(each, path);
    } else if (path === "pnpm-workspace.yaml") {
      // Which versions a part gets, and which folders are linked, is in the lockfile.
      if (differs(workspaces, (key) => !["packages", "catalog", "catalogs"].includes(key)))
        everyone(path);
      else add(".", path, "check");
    } else if (path === "package.json") {
      if (differs(manifests, (key) => ["packageManager", "pnpm", "engines"].includes(key)))
        everyone(path);
      else add(".", path);
    } else if (KITS.test(path))
      add(".", path, WORDS.test(path) ? "check" : PACKING.test(path) ? "packed" : "own");
    else if (PLANS.test(path)) add(".", path, "rules");
    else {
      everyone(path, JUDGES.test(path) ? "check" : "tests");
      add(".", path, "rules");
    }
  }
  return found;
}

/** All versions in the lockfile that a part gets, as one text. What a shared package needs only for its own tests counts for that package. */
function used(lock: Lock, part: string) {
  const seen = new Set<string>();
  const visit = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    const { dependencies, optionalDependencies } = lock.snapshots?.[key] ?? {};
    for (const [name, version] of Object.entries({ ...dependencies, ...optionalDependencies }))
      visit(lock.snapshots?.[version] ? version : `${name}@${version}`);
  };
  const entered = new Map<string, number>();
  const importer = (at: string, kinds: readonly Kind[]) => {
    if ((entered.get(at) ?? 0) >= kinds.length) return;
    entered.set(at, kinds.length);
    // A link is the way from this importer to the other one.
    for (const kind of kinds)
      for (const [name, { version }] of Object.entries(lock.importers?.[at]?.[kind] ?? {}))
        if (version.startsWith("link:"))
          importer(posix.normalize(posix.join(at, version.slice("link:".length))), [
            "dependencies",
            "optionalDependencies",
          ]);
        else visit(lock.snapshots?.[version] ? version : `${name}@${version}`);
  };
  for (const at of Object.keys(lock.importers ?? {}))
    if (at === part || (at !== "." && partOf(`${at}/`) === part))
      importer(at, ["dependencies", "devDependencies", "optionalDependencies"]);
  const resolutions = [...seen].map(
    (key) => `${key} ${JSON.stringify(lock.packages?.[key.replace(/\(.*/, "")]?.resolution ?? "")}`,
  );
  const settings = [lock.overrides, lock.settings, lock.patchedDependencies].map((each) =>
    JSON.stringify(each ?? {}),
  );
  return [...settings, ...resolutions.sort()].join("\n");
}

/** What both sides of a merge can break. Each side was tested before, so only these can be different together. */
export const inBoth = (one: Map<string, Hit>, other: Map<string, Hit>) =>
  new Map([...one].filter(([part]) => other.has(part)));

export interface Run {
  /** What the list of jobs on GitHub shows. */
  name: string;
  part: string;
  folder: string;
  script: string;
  needs: string;
  postgres: string;
  shard: string;
  /** Under this name GitHub keeps what the job leaves in `REPORTS`. */
  reports: string;
  minutes: number;
}
export function jobs(
  all: Packages,
  hits: Iterable<readonly [string, Hit]>,
  isNight = false,
): Run[] {
  const runs = [...hits].flatMap(([folder, { only }]) => {
    const { scripts = {}, ci = {} } = all.get(folder)?.manifest ?? {};
    const part = folder === "." ? "kit" : (folder.split("/")[1] ?? folder);
    for (const name of Object.keys(ci))
      if (!scripts[name])
        throw Error(`${folder}/package.json: "ci" names ${name}, and there is no such script.`);
    const names = isNight
      ? Object.keys(scripts).filter((name) => /^nightly:|^test:nightly$/.test(name))
      : JOBS.filter((name) => scripts[name] && RUNS[only].includes(name));
    return names
      .flatMap((name) => (isNight ? [name] : (ci[name]?.split ?? [name])))
      .flatMap((script) => {
        const {
          needs = [],
          postgres = ON_POSTGRES.includes(script) ? "pgvector/pgvector:pg18" : "",
          shards = 1,
          minutes = 60,
        }: Job = ci[script] ?? {};
        return Array.from({ length: shards }, (_, at) => {
          const shard = shards > 1 ? `${at + 1}/${shards}` : "";
          const name = [part, script, shard].filter(Boolean).join(" ");
          return {
            name,
            part,
            folder,
            script,
            needs: needs.join(" "),
            postgres,
            shard,
            reports: name.replace(/[^\w.-]+/g, "-"),
            minutes: isNight ? minutes : 10,
          };
        });
      });
  });
  // `check` of every part starts before anything else, because GitHub starts them in this order.
  runs.sort(
    (a, b) => Number(!a.script.startsWith("check")) - Number(!b.script.startsWith("check")),
  );
  if (runs.length > MOST)
    throw Error(
      `${runs.length} jobs, and GitHub runs at most ${MOST} of one matrix. Put some together.`,
    );
  return runs;
}
/** The jobs of parts that are still here, which were there before and are not any more. */
export function lost(before: Packages, now: Packages) {
  const every = (all: Packages) =>
    jobs(
      all,
      [...partsOf(all)]
        .filter((part) => !isShared(part))
        .map((part) => [part, { why: "", only: "all" }] as const),
    );
  const have = new Set(every(now).map(({ folder, script }) => `${folder} ${script}`));
  return [
    ...new Set(
      every(before)
        .filter(({ folder }) => now.has(folder))
        .map(({ folder, script }) => `${folder} ${script}`),
    ),
  ].filter((each) => !have.has(each));
}

if (import.meta.main) {
  const has = (flag: string) => process.argv.includes(flag);
  const now = packagesHere();
  const everything = [...partsOf(now)]
    .filter((part) => !isShared(part))
    .map((part): [string, Hit] => [part, { why: "everything was asked for", only: "all" }]);
  let found = new Map(everything);
  if (!has("--all") && !has("--nightly")) {
    // A clone of one branch does not know `main`. Without a network, the one from before has to do.
    try {
      if (!process.env.BASE) git("fetch", "--quiet", "origin", "+main:refs/remotes/origin/main");
    } catch {}
    const main = process.env.BASE || "origin/main";
    if (has("--lost")) {
      // In a pull request GitHub checks out the merge with `main`. So what is new on `main` is there too.
      const gone = lost(packagesAt(main), now);
      for (const each of gone)
        console.error(
          `${each}: \`main\` runs this, and the change takes it away. Keep the script, or ask the owner.`,
        );
      process.exit(gone.length ? 1 : 0);
    }
    // Only here, so that the judge can run `--lost` without an install.
    const { parse } = await import("yaml");
    const since = (commit: string) => {
      const base = git("merge-base", commit, "HEAD").trim();
      // Without `--no-renames` git names only the new place of a file that moved.
      const files = git("diff", "--name-only", "--no-renames", "-z", base)
        .split("\0")
        .filter(Boolean);
      files.push(
        ...git("ls-files", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean),
      );
      const both = <T>(path: string, read: (text: string) => T): [T, T] => [
        read(git("show", `${base}:${path}`)),
        read(existsSync(path) ? readFileSync(path, "utf8") : "{}"),
      ];
      return affected({
        files,
        now,
        before: packagesAt(base),
        ...(files.includes("pnpm-lock.yaml") && {
          locks: both("pnpm-lock.yaml", (text): Lock => parse(text)),
        }),
        ...(files.includes("package.json") && {
          manifests: both("package.json", (text): Manifest => JSON.parse(text)),
        }),
        ...(files.includes("pnpm-workspace.yaml") && {
          workspaces: both("pnpm-workspace.yaml", (text): object => parse(text)),
        }),
      });
    };
    found = since(main);
    if (process.env.MERGED) found = inBoth(found, since(process.env.MERGED));
  }
  if (has("--jobs")) console.log(JSON.stringify(jobs(now, found, has("--nightly"))));
  else {
    for (const [folder, { why, only }] of found)
      console.log(
        `${folder === "." ? "Kit" : folder}: ${why}. In CI: ${RUNS[only].filter((name) => now.get(folder)?.manifest.scripts?.[name]).join(", ")}`,
      );
    if (!found.size) console.log("Nothing changed.");
    if (!has("--list")) {
      const run = (...args: string[]) => spawnSync("pnpm", args, { stdio: "inherit" }).status === 0;
      const failed: string[] = [];
      // What a product imports of another package is its build.
      if (!run("run", "build:packages")) failed.push("packages");
      if (!run("run", "borders")) failed.push("the borders");
      if (!run("run", "unused")) failed.push("what nothing uses");
      // Whoever only uses shared code waits for CI. Their checks one after the other take half an hour here.
      const own = [...found].filter(([, { only }]) => only !== "tests").map(([folder]) => folder);
      for (const folder of own)
        if (!failed.includes("packages") && !run("-C", folder, "run", "check")) failed.push(folder);
      console.log(
        failed.length
          ? `\nNot done: ${failed.join(", ")}`
          : `\nFine: ${own.join(", ") || "nothing to check"}. CI checks whoever uses them too.`,
      );
      process.exitCode = failed.length ? 1 : 0;
    }
  }
}
