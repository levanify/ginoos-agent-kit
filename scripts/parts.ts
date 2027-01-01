/**
 * What this repository is made of.
 * A part is checked and released as one: Kit at the top, a shared package, a product or an app.
 * A package is a folder with a package.json that pnpm links. A product can have several, and its part owns them.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { matchesGlob, posix } from "node:path";

const KINDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;
export interface Job {
  /**
   * What the runner has to get first. `history` is every commit without the old contents of the files, for whoever asks
   * which files a branch changes. `contents` has those too. `engine` and `samples` are actions of Office.
   */
  needs?: ("ffmpeg" | "poppler" | "namespaces" | "history" | "contents" | "engine" | "samples")[];
  /** The image of a Postgres server beside the job. */
  postgres?: string;
  /** Into how many jobs it is split. Each gets `SHARD`, such as `3/14`. */
  shards?: number;
  /** In place of this script, these run side by side. Together they have to be the same. */
  split?: string[];
  /** At night, when 60 are too few. In a pull request every job has 10: split what takes longer. */
  minutes?: number;
}
export interface Manifest {
  name: string;
  version?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  /** What the jobs of this part need in CI, by the name of the script. */
  ci?: Record<string, Job>;
  [more: string]: unknown;
}
export interface Package {
  manifest: Manifest;
  /** The folders of the packages of this repository that it names in its package.json. */
  uses: string[];
}
/** Each package by its folder. Kit itself is `.`. */
export type Packages = Map<string, Package>;

/** Folders with a package.json that pnpm does not link, because each is installed alone. Nothing may use them. */
export const APART = ["products/harness/examples/workbench", "products/office/experiments"];

export const git = (...args: string[]) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: 1e9,
    stdio: ["ignore", "pipe", "pipe"],
  });
/** What git knows, and what is new and not ignored. So a new file is seen before it is added. */
export const filesHere = () =>
  [
    ...new Set(git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0")),
  ].filter((path) => path && existsSync(path));

/** `products/access` of `products/access/packages/client/src/index.ts`, and `.` of what stands at the top. */
export const partOf = (path: string) =>
  /^(?:packages|products|apps)\/[^/]+(?=\/|$)/.exec(path)?.[0] ?? ".";
export const isShared = (folder: string) => folder.startsWith("packages/");
export const under = (folder: string, path: string) =>
  folder === "." || path === folder || path.startsWith(`${folder}/`);
/** The package that a file belongs to: the closest one above it. Undefined below a folder of `APART`. */
export function ownerOf(all: Packages, path: string) {
  for (let at = posix.dirname(path); ; at = posix.dirname(at)) {
    if (APART.includes(at)) return undefined;
    if (all.has(at)) return at;
    if (at === "." || at === partOf(path)) return all.has(partOf(path)) ? partOf(path) : undefined;
  }
}
export const partsOf = (all: Packages) => new Set([...all.keys()].map(partOf));

/** The folders that pnpm-workspace.yaml links. Read by hand, because the judge runs this without an install. */
export const linkedBy = (workspace: string) => {
  const globs = (/^packages:\n((?:\s+.*\n|\s*\n)*)/m.exec(`${workspace}\n`)?.[1] ?? "")
    .split("\n")
    .flatMap((line) => /^\s+-\s*["']?([^"'#\s]+)/.exec(line)?.[1] ?? []);
  const [not, yes] = [
    globs.filter((glob) => glob.startsWith("!")),
    globs.filter((glob) => !glob.startsWith("!")),
  ];
  return (folder: string) =>
    folder === "." ||
    (yes.some((glob) => matchesGlob(folder, glob)) &&
      !not.some((glob) => matchesGlob(folder, glob.slice(1))));
};
const isManifest = (path: string) =>
  /(^|\/)package\.json$/.test(path) && !/(^|\/)(vendor|fixtures|generated)\//.test(path);
export const manifestsIn = (files: string[]) => files.filter(isManifest);

export function packagesHere(files = filesHere()): Packages {
  const isLinked = linkedBy(readFileSync("pnpm-workspace.yaml", "utf8"));
  return linked(
    manifestsIn(files)
      .filter((path) => isLinked(posix.dirname(path)))
      .map((path) => [posix.dirname(path), JSON.parse(readFileSync(path, "utf8"))]),
  );
}
/** The same at a commit. What a change takes away is only known there. */
export function packagesAt(commit: string): Packages {
  const isLinked = linkedBy(git("show", `${commit}:pnpm-workspace.yaml`));
  return linked(
    manifestsIn(git("ls-tree", "-rz", "--name-only", commit).split("\0"))
      .filter((path) => isLinked(posix.dirname(path)))
      .map((path) => [posix.dirname(path), JSON.parse(git("show", `${commit}:${path}`))]),
  );
}
export function linked(manifests: [folder: string, manifest: Manifest][]): Packages {
  const folders = new Map(manifests.map(([folder, { name }]) => [name, folder]));
  return new Map(
    manifests.map(([folder, manifest]) => {
      const names = new Set(KINDS.flatMap((kind) => Object.keys(manifest[kind] ?? {})));
      return [folder, { manifest, uses: [...names].flatMap((name) => folders.get(name) ?? []) }];
    }),
  );
}
/** These packages with all that use them, directly or through another. */
export function usersOf(all: Packages, start: Iterable<string>): Set<string> {
  const found = new Set(start);
  for (let before = -1; before !== found.size; ) {
    before = found.size;
    for (const [folder, { uses }] of all)
      if (uses.some((used) => found.has(used))) found.add(folder);
  }
  return found;
}
/** All packages that a part uses, directly or through another, with its own. */
export function usedBy(all: Packages, part: string): Set<string> {
  const found = new Set([...all.keys()].filter((folder) => partOf(folder) === part));
  for (const folder of found) for (const used of all.get(folder)?.uses ?? []) found.add(used);
  return found;
}
/** The shortest way round for each package that reaches itself. */
export function circles(all: Packages): string[][] {
  const done = new Set<string>();
  const found: string[][] = [];
  const visit = (folder: string, way: string[]) => {
    const at = way.indexOf(folder);
    if (at !== -1) return void found.push([...way.slice(at), folder]);
    if (done.has(folder)) return;
    for (const next of all.get(folder)?.uses ?? []) visit(next, [...way, folder]);
    done.add(folder);
  };
  for (const folder of all.keys()) visit(folder, []);
  return found;
}
