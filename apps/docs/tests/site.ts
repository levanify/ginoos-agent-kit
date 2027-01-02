/** What several tests need to know about the pages, and about the products beside them. */
import { existsSync, globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Id } from "../.vitepress/sdks.ts";
import { checkout, root } from "../scripts/places.ts";

export const read = (path: string): string => readFileSync(join(root, path), "utf8");

/** The pages of the site and the texts for agents, as they are written. Those of 2026 stay as they are. */
export const sources = globSync(["*.md", "{start,integrate,sdks,reference,project}/**/*.md"], {
  cwd: root,
}).sort();

export const isHere = (id: Id): boolean => existsSync(checkout(id));

/** The addresses that GitHub gives the headings of a Markdown file. */
export function headings(markdown: string): Set<string> {
  const found = new Set<string>();
  for (const [, heading = ""] of markdown
    .replace(/^```[\s\S]*?^```/gm, "")
    .matchAll(/^#+ (.+)$/gm)) {
    const slug = heading
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .replace(/\s/g, "-");
    let unique = slug;
    for (let again = 1; found.has(unique); again++) unique = `${slug}-${again}`;
    found.add(unique);
  }
  return found;
}
