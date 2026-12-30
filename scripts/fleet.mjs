/**
 * Compares the standard of every Agent Kit repository with the original in this one.
 *   node scripts/fleet.mjs           main of each, on GitHub
 *   node scripts/fleet.mjs --local   the checkouts next to this one
 *   node scripts/fleet.mjs --write   copies it into those checkouts
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const PRODUCTS = [
  ...["access", "brain", "crm", "doc-parser", "harness", "kanban", "mail", "memory"],
  ...["office", "sites", "tables", "video", "whiteboard"],
];
const REPOSITORIES = [
  ...PRODUCTS.map((name) => `agent-${name}-sdk`),
  ...["agent-kit", "agent-kit-demo-app", "agent-kit-docs", "agent-kit-new-template"],
];
/** Where each repository has its copy, and where the original is here. */
const COPIES = {
  "scripts/standard.mjs": "standard/standard.mjs",
  "scripts/bench.mjs": "standard/bench.mjs",
  ".github/workflows/guard.yml": ".github/workflows/guard.yml",
};
const here = resolve(import.meta.dirname, "..");
const write = process.argv.includes("--write");
const local = write || process.argv.includes("--local");

async function copyOf(name, path, original) {
  if (!local) {
    const url = `https://raw.githubusercontent.com/levanify/${name}/main/${path}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return response.text();
  }
  const folder = resolve(here, "..", name);
  if (!existsSync(folder)) return original;
  const file = join(folder, path);
  if (write) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, original);
  }
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}
const answers = await Promise.all(
  REPOSITORIES.flatMap((name) =>
    Object.entries(COPIES).map(async ([path, from]) => {
      const original = readFileSync(join(here, from), "utf8");
      try {
        const copy = await copyOf(name, path, original);
        return copy === original
          ? undefined
          : `${name}: ${path} ${copy ? "differs" : "is missing"}`;
      } catch (error) {
        return `${name}: ${path} could not be read: ${error.message}`;
      }
    }),
  ),
);
const wrong = answers.filter(Boolean);
if (wrong.length) {
  console.error(`${wrong.join("\n")}\n\nCopy the originals unchanged: pnpm fleet --write.`);
  process.exitCode = 1;
} else console.log(`All ${REPOSITORIES.length} repositories have the same standard.`);
