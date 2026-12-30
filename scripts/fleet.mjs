/**
 * Compares the standard of every Agent Kit repository with the original in this one.
 *   node scripts/fleet.mjs           main of each, on GitHub
 *   node scripts/fleet.mjs --local   the checkouts next to this one
 *   node scripts/fleet.mjs --write   copies it into those checkouts
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const PRODUCTS = [
  ...["access", "brain", "crm", "doc-parser", "harness", "kanban", "mail", "memory"],
  ...["office", "sites", "tables", "video", "whiteboard"],
];
const REPOSITORIES = [
  ...PRODUCTS.map((name) => `agent-${name}-sdk`),
  ...["agent-kit", "agent-kit-demo-app", "agent-kit-docs", "agent-kit-new-template"],
];
const COPY = "scripts/standard.mjs";
const here = resolve(import.meta.dirname, "..");
const original = readFileSync(join(here, "standard/standard.mjs"), "utf8");
const write = process.argv.includes("--write");
const local = write || process.argv.includes("--local");

async function copyOf(name) {
  if (!local) {
    const url = `https://raw.githubusercontent.com/levanify/${name}/main/${COPY}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return response.text();
  }
  const folder = resolve(here, "..", name);
  if (!existsSync(folder)) return original;
  const file = join(folder, COPY);
  if (write) {
    mkdirSync(join(folder, "scripts"), { recursive: true });
    copyFileSync(join(here, "standard/standard.mjs"), file);
  }
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}
const answers = await Promise.all(
  REPOSITORIES.map(async (name) => {
    try {
      const copy = await copyOf(name);
      return copy === original ? undefined : `${name} ${copy ? "has another copy" : "has none"}`;
    } catch (error) {
      return `${name} could not be read: ${error.message}`;
    }
  }),
);
const wrong = answers.filter(Boolean);
if (wrong.length) {
  console.error(`${wrong.join("\n")}\n\nCopy standard/standard.mjs to ${COPY} there, unchanged.`);
  process.exitCode = 1;
} else console.log(`All ${REPOSITORIES.length} repositories have the same standard.`);
