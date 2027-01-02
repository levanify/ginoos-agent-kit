#!/usr/bin/env node
/**
 * Puts one product with what it uses of this repository into a folder, in the same places and with the same lockfile:
 *   node scripts/slice.ts products/tables <folder>
 * For a product that Node runs from its TypeScript. Node refuses that below `node_modules`, where scripts/deploy.mjs puts
 * it. Build before. Then there, as in its image: pnpm install --prod --frozen-lockfile && pnpm start
 * What Git ignores stays behind, such as the data of a server that ran here. Only `dist` comes along.
 */
import { cpSync, existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parse, stringify } from "yaml";
import { FOR_TESTS, git, type Manifest, packagesHere, partOf, usedBy } from "./parts.ts";

const [part = "", folder = ""] = process.argv.slice(2);
const out = resolve(folder);
process.chdir(resolve(import.meta.dirname, ".."));
// An image is built without Git. So the folders are read, and not what Git knows.
const all = packagesHere([
  "package.json",
  ...globSync("{packages,products,apps}/**/package.json", {
    exclude: (path) => /(^|\/)(node_modules|dist|vendor|fixtures)$/.test(`${path}`),
  }),
]);
const own = all.get(part)?.manifest;
if (!own || !folder) throw Error("Say what and where: node scripts/slice.ts products/tables /out");

const ignored = new Set(
  existsSync(".git")
    ? git("ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory")
        .split("\0")
        .map((path) => path.replace(/\/$/, ""))
        .filter((path) => basename(path) !== "dist")
    : [],
);
const copy = (path: string) =>
  cpSync(path, join(out, path), {
    recursive: true,
    filter: (from) =>
      !ignored.has(from) && !/^(node_modules|\.env|\.DS_Store)$/.test(basename(from)),
  });
mkdirSync(out, { recursive: true });
// The lockfile names what the top needs, so its packages come along too.
const folders = [...new Set([...usedBy(all, part), ...usedBy(all, ".")])].filter(
  (each) => each !== "." && all.get(each)?.manifest.name !== FOR_TESTS,
);
copy(part);
for (const each of folders.filter((each) => partOf(each) !== part)) {
  // Of the others, what they would publish.
  const files = (all.get(each)?.manifest.files ?? []) as string[];
  for (const path of ["package.json", ...files]) copy(join(each, path));
}
for (const path of ["pnpm-lock.yaml", "LICENSE", ".node-version"]) if (existsSync(path)) copy(path);
// pnpm takes the lockfile only with the same overrides as here.
const { overrides = {} } = parse(readFileSync("pnpm-workspace.yaml", "utf8"));
writeFileSync(
  join(out, "pnpm-workspace.yaml"),
  stringify({ packages: folders, ignoreScripts: true, overrides }),
);
// The lockfile names what the top needs, so the lists stay. Shared code also finds its `effect` there.
const top: Manifest = JSON.parse(readFileSync("package.json", "utf8"));
const scripts = { start: `pnpm -C ${part} start` };
writeFileSync(
  join(out, "package.json"),
  `${JSON.stringify({ ...top, name: own.name, version: own.version, license: own.license, scripts }, null, 2)}\n`,
);
const node = /\d+/.exec(JSON.stringify(own.engines ?? top.engines))?.[0];
writeFileSync(
  join(out, "README.md"),
  `# ${own.name} ${own.version}

You need Node ${node} or newer. In this folder:

\`\`\`sh
npm install --global ${top.packageManager}
pnpm install --prod --frozen-lockfile
pnpm start
\`\`\`

[${part}/README.md](${part}/README.md) has the guide and the settings. Its commands belong in the folder \`${part}\`.
To build the image or to change the code, take the whole repository: https://github.com/levanify/miso-agent-stack
`,
);
