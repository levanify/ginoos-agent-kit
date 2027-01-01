/** The parts of this repository: Kit itself at the top, the shared packages, and the products. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

export interface Manifest {
  name: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  [more: string]: unknown;
}
export interface Part {
  manifest: Manifest;
  /** The folders of this repository that it uses. */
  uses: string[];
}
export type Parts = Map<string, Part>;

export const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 1e8 });
/** `products/crm` of `products/crm/src/server.ts`, and `.` of what stands at the top. */
export const folderOf = (path: string) =>
  /^(?:packages|products|apps)\/[^/]+(?=\/)/.exec(path)?.[0] ?? ".";
export const isShared = (folder: string) => folder.startsWith("packages/");

/** Each part by its folder. */
export function parts(files = git("ls-files", "-z").split("\0")): Parts {
  const found: Parts = new Map();
  for (const path of files)
    if (/^((packages|products|apps)\/[^/]+\/)?package\.json$/.test(path) && existsSync(path))
      found.set(folderOf(path), { manifest: JSON.parse(readFileSync(path, "utf8")), uses: [] });
  return linked(found);
}
export function linked(found: Parts): Parts {
  const folders = new Map([...found].map(([folder, { manifest }]) => [manifest.name, folder]));
  for (const part of found.values()) {
    const { dependencies, devDependencies, peerDependencies, optionalDependencies } = part.manifest;
    const names = Object.keys({
      ...dependencies,
      ...devDependencies,
      ...peerDependencies,
      ...optionalDependencies,
    });
    part.uses = names.flatMap((name) => folders.get(name) ?? []);
  }
  return found;
}
/** A part with all that it uses, directly or through another. */
export function closure(all: Parts, folder: string, seen = new Set<string>()): Set<string> {
  if (!seen.has(folder)) {
    seen.add(folder);
    for (const next of all.get(folder)?.uses ?? []) closure(all, next, seen);
  }
  return seen;
}
