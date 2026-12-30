/**
 * Puts the products that the pilot runs next to this repository, installed and built.
 *   node scripts/siblings.mjs            at the commits in pilot/revisions.txt
 *   node scripts/siblings.mjs --latest   at main, to learn early what no longer fits
 *   node scripts/siblings.mjs suite      only what `pnpm suite` needs. The same for links and pilot
 * A folder that is there already is never touched.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const here = resolve(import.meta.dirname, "..");
const latest = process.argv.includes("--latest");
/** What each needs after its packages are installed. The others run from their sources. */
const BUILD = {
  "agent-crm-sdk": ["pnpm", "build"],
  "agent-kanban-sdk": ["pnpm", "build"],
  "agent-office-sdk": ["bun", "--bun", "run", "--filter", "@office/app", "build"],
};
const NEEDS = {
  suite: ["access", "tables", "whiteboard", "brain", "memory", "video"],
  links: ["access", "harness", "kanban", "crm"],
  pilot: ["access", "office", "sites"],
};
const part = NEEDS[process.argv.slice(2).find((word) => Object.hasOwn(NEEDS, word))];
const pinned = readFileSync(join(here, "pilot/revisions.txt"), "utf8")
  .trim()
  .split("\n")
  .map((line) => line.split(" "))
  .filter(([name]) => !part || part.some((each) => name === `agent-${each}-sdk`));

async function prepare([name, revision]) {
  const cwd = resolve(here, "..", name);
  if (existsSync(cwd)) return `${name}: there already`;
  mkdirSync(cwd);
  const does = (command, ...args) => run(command, args, { cwd, maxBuffer: 64 * 1024 * 1024 });
  const url = `https://github.com/levanify/${name}.git`;
  await does("git", "init", "-q");
  await does("git", "fetch", "-q", "--depth", "1", url, latest ? "main" : revision);
  await does("git", "checkout", "-q", "--detach", "FETCH_HEAD");
  const isBun = existsSync(join(cwd, "bun.lock"));
  if (isBun) await does("bun", "install", "--frozen-lockfile");
  else await does("pnpm", "install", "--frozen-lockfile");
  if (BUILD[name]) await does(...BUILD[name]);
  const { stdout } = await does("git", "rev-parse", "HEAD");
  return `${name}: ${stdout.trim()}`;
}
const waiting = [...pinned];
let failed = false;
await Promise.all(
  // Four at a time, because installing takes memory.
  Array.from({ length: 4 }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift())
      try {
        console.log(await prepare(next));
      } catch (error) {
        failed = true;
        console.error(`${next[0]}: ${error.stderr || error.stdout || error.message}`);
      }
  }),
);
if (failed) process.exitCode = 1;
