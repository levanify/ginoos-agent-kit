import type { Version } from "../.vitepress/sdks.ts";
import { REPOSITORY } from "../.vitepress/site.ts";

/** The highest plain version among tags. Anything like `0.1.0-beta.5` does not count. */
export function newest(tags: readonly string[]): string | undefined {
  const parts = (version: string) => version.split(".").map(Number);
  return tags
    .flatMap((tag) => /^v?(\d+\.\d+\.\d+)$/.exec(tag)?.[1] ?? [])
    .sort((a, b) => {
      const [x, y] = [parts(a), parts(b)];
      return (y[0] ?? 0) - (x[0] ?? 0) || (y[1] ?? 0) - (x[1] ?? 0) || (y[2] ?? 0) - (x[2] ?? 0);
    })[0];
}

/**
 * The latest release, from the tags of the old repository and those here that begin with `prefix`. Old tags came along
 * with the history, so the old repository counts when both have the same number: only there it has its files.
 */
export function latest(old: readonly string[], here: readonly string[], prefix: string) {
  const own = here.flatMap((tag) => (tag.startsWith(prefix) ? [tag.slice(prefix.length)] : []));
  const before = newest(old);
  const version = newest([...old, ...own]);
  if (!version) return undefined;
  return version === before ? { version } : ({ version, repository: REPOSITORY } satisfies Version);
}
