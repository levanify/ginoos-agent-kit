/** Which releases there are, from what `git ls-remote --tags` prints. */

import type { SdkId } from "../kit/src/folders.ts";
import { ownRepository, type Pin, SHARED } from "../kit/src/pins.ts";

export function readTags(output: string): Map<string, string> {
  const tags = new Map<string, string>();
  // A signed or annotated tag has a second line, `^{}`, with the commit that it names.
  for (const [, commit = "", name = ""] of output.matchAll(/^(\w+)\trefs\/tags\/(\S+)$/gm))
    if (name.endsWith("^{}")) tags.set(name.slice(0, -3), commit);
    else if (!tags.has(name)) tags.set(name, commit);
  return tags;
}
/** Leaves out what is not finished, such as `v1.0.0-beta.1`. */
export const newest = (names: readonly string[]): string | undefined =>
  names
    .filter((name) => /^v\d+\.\d+\.\d+$/.test(name))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .at(-1);

export interface Release extends Pin {
  tag: string;
}
/**
 * The releases of an SDK in the repository that it had for itself, and in the one of all products. The first is taken
 * when both have a version: the old tags were copied, and what they name there cannot be installed.
 */
export function releasesOf(
  id: SdkId,
  own: ReadonlyMap<string, string>,
  shared: ReadonlyMap<string, string>,
): Map<string, Release> {
  const releases = new Map<string, Release>();
  const prefix = id === "kit" ? ownRepository(id) : id;
  for (const [tag, commit] of shared)
    if (tag.startsWith(`${prefix}-v`)) {
      const version = tag.slice(prefix.length + 2);
      releases.set(`v${version}`, { version, commit, repository: SHARED, tag });
    }
  for (const [tag, commit] of own) releases.set(tag, { version: tag.slice(1), commit, tag });
  return releases;
}
