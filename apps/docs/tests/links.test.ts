import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, globSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { folderOf, IDS, oldRepositoryOf } from "../.vitepress/sdks.ts";
import { REPOSITORY, SITE } from "../.vitepress/site.ts";
import { film } from "../.vitepress/theme/film.ts";
import { root, whole } from "../scripts/catalogue.ts";
import { headings, isHere, read, sources } from "./site.ts";

const dist = join(root, ".vitepress/dist");
const base = SITE.pathname;

/** The file that GitHub Pages answers with, or undefined. */
function fileAt(path: string): string | undefined {
  const wanted = join(dist, decodeURIComponent(path));
  return [wanted, `${wanted}.html`, join(wanted, "index.html")].find(
    (file) => existsSync(file) && statSync(file).isFile(),
  );
}
const idsOf = (html: string) =>
  new Set([...html.matchAll(/\s(?:id|name)="([^"]+)"/g)].map(([, id]) => id));

test("every link inside the site leads somewhere", () => {
  assert.ok(existsSync(dist), "Build the site first: pnpm build");
  const pages = globSync("**/*.html", { cwd: dist });
  assert.ok(pages.length > 40, `Only ${pages.length} pages were built.`);
  const dead: string[] = [];
  for (const page of pages) {
    const html = readFileSync(join(dist, page), "utf8");
    // Older pages say `../integrate/managed`, others `/ginoos-agent-kit/integrate/kit`.
    const here = new URL(page.replace(/(^|\/)index\.html$/, "$1"), SITE);
    const links = html.matchAll(/\s(?:href|src|poster)="([^"]*)"|content="0; url=([^"]*)"/g);
    for (const [, link = "", moved = link] of links) {
      if (/^(data|mailto|javascript):/.test(moved)) continue;
      const to = new URL(moved.replaceAll("&amp;", "&"), here);
      if (to.origin !== SITE.origin) continue;
      // The plans of 2026 have the address from before, which sends people to the same page here.
      to.pathname = to.pathname.replace(/^\/agent-kit-docs\//, base);
      const file = to.pathname.startsWith(base)
        ? fileAt(to.pathname.slice(base.length))
        : undefined;
      // `pnpm film` fetches it, and the workflow that publishes looks that it is there.
      if (!file && to.pathname === `${base}${film.src.slice(1)}`) continue;
      if (!file) dead.push(`${page}: ${moved}`);
      else if (to.hash && file.endsWith(".html")) {
        const id = decodeURIComponent(to.hash.slice(1));
        if (!idsOf(readFileSync(file, "utf8")).has(id))
          dead.push(`${page}: ${moved} (no such part)`);
      }
    }
  }
  assert.deepEqual(dead, []);
});

const others =
  /https:\/\/(?:github|raw\.githubusercontent)\.com\/levanify\/([\w-]+?)(?:\.git)?(?:\/(?:(?:blob|tree)\/)?main\/([\w./-]*[\w-]))?(?:#([\w-]+))?(?=[\s)"'`\]]|$)/gm;
/** The old repositories of what is here now. Their files do not change any more. */
const moved = [
  "agent-kit-docs",
  "agent-kit-new-template",
  ...IDS.filter(isHere).map(oldRepositoryOf),
];
const isOnItsWay = (path: string) =>
  IDS.some((id) => !isHere(id) && `${path}/`.startsWith(folderOf(id)));
test("every link to a file of this repository leads to a file, and to a heading that is there", () => {
  const dead: string[] = [];
  const pages = [...sources, ".vitepress/theme/Home.vue"];
  for (const page of pages) {
    for (const [link, repository = "", path = "", heading] of read(page).matchAll(others)) {
      if (moved.includes(repository)) dead.push(`${page}: ${link} (it is in ${REPOSITORY} now)`);
      if (repository !== REPOSITORY || isOnItsWay(path)) continue;
      const readme = join(whole, path, "README.md");
      const file = existsSync(readme) ? readme : join(whole, path);
      if (!existsSync(file)) dead.push(`${page}: ${link} (no such file)`);
      else if (heading && !headings(readFileSync(file, "utf8")).has(heading))
        dead.push(`${page}: ${link} (no such heading)`);
    }
  }
  assert.deepEqual(dead, []);
});

test("headings get the addresses that GitHub gives them", () => {
  const markdown =
    "# A `b` & c\n```sh\n# no heading\n```\n## [From 0.2](x) to 0.3\n## Again\n## Again\n";
  assert.deepEqual([...headings(markdown)], ["a-b--c", "from-02-to-03", "again", "again-1"]);
});

test("whoever links to this site uses the address where it is", () => {
  const found = execFileSync(
    "git",
    // A changelog says what was true at its time, and so do the plans of 2026.
    ["grep", "-noIE", "https?://levanify[.]github[.]io/[A-Za-z0-9._/-]*", "--"].concat([
      ":/",
      ":(top,exclude,glob)**/CHANGELOG.md",
      ":(top,exclude)apps/docs/public/plan",
    ]),
    { cwd: whole, encoding: "utf8" },
  );
  const lines = found.trim().split("\n");
  assert.deepEqual(
    lines.filter((line) => !`${line.replace(/^.*?:\d+:/, "")}/`.startsWith(SITE.href)),
    [],
  );
});
