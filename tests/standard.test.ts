/** The standard is what stops an agent that nobody watches. So each way around it is tried here. */
import assert from "node:assert/strict";
import { execFile, execSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { promisify } from "node:util";

const CHECK = "standard/standard.mjs";
type Settings = Record<string, unknown>;

/** This repository as if it were on `main`. */
const main = mkdtempSync(join(tmpdir(), "kit-standard-"));
after(() => rmSync(main, { recursive: true, force: true }));
const inside = (cwd: string) => (args: string) => execSync(`git ${args}`, { cwd, stdio: "pipe" });
const tracked = execSync("git ls-files -z", { encoding: "utf8" }).split("\0").filter(Boolean);
for (const path of tracked) cpSync(path, join(main, path));
const git = inside(main);
git("init -q -b main");
git("add -A");
git("-c user.name=Test -c user.email=test@example.com commit -qm before --no-gpg-sign");
git("update-ref refs/remotes/origin/main HEAD");

/** What the standard says about a change on top of it. */
async function judge(change: Change) {
  const folder = mkdtempSync(join(tmpdir(), "kit-standard-"));
  try {
    cpSync(main, folder, { recursive: true });
    const edit: Edit = (path, by) => {
      const file = join(folder, path);
      const before = existsSync(file) ? readFileSync(file, "utf8") : "";
      const next = by(before);
      assert.notEqual(next, before, `nothing changed in ${path}`);
      writeFileSync(file, next);
    };
    change({ edit, settings: (now) => edit("standard.json", () => JSON.stringify(now)) });
    inside(folder)("add -A");
    return await run(process.execPath, [CHECK, folder]).then(
      () => ({ passed: true, says: "" }),
      ({ stderr }: { stderr: string }) => ({ passed: false, says: stderr }),
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
type Change = (folder: { edit: Edit; settings: (now: Settings) => void }) => void;
type Edit = (path: string, by: (text: string) => string) => void;
const run = promisify(execFile);
const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);
const long = "export const line = 1;\n".repeat(700);
const catalogued = "tests/panels.test.ts";
const title = "The home view asks for an item by its name";

const WAYS_AROUND: Record<string, [RegExp, Change]> = {
  "a long file": [/src\/new\.ts[\s\S]*700 lines/, ({ edit }) => edit("src/new.ts", () => long)],
  "a long file with a limit of its own": [
    /Its limit in standard\.json rose to 700/,
    ({ edit, settings }) => {
      edit("src/new.ts", () => long);
      settings({ maxLines: { "src/new.ts": 700 } });
    },
  ],
  "an exception for ever": [
    /more than 90 days/,
    ({ settings }) =>
      settings({ exceptions: [{ rule: "size", reason: "Later", until: "2099-01-01" }] }),
  ],
  "an exception that ended": [
    /ended on/,
    ({ settings }) => settings({ exceptions: [{ rule: "size", reason: "Later", until: day(-1) }] }),
  ],
  "skipping the code": [/Do not skip more files/, ({ settings }) => settings({ skip: ["src/"] })],
  "no catalogue any more": [
    /Do not switch the catalogue off/,
    ({ settings }) => settings({ catalogue: "Not now." }),
  ],
  "a lint rule that is off": [
    /rule against explicit any as an error/,
    ({ edit }) =>
      edit("biome.json", (text) =>
        text.replace('"noExplicitAny": "error"', '"noExplicitAny": "off"'),
      ),
  ],
  "a lint rule that only warns": [
    /rule against floating promises as an error/,
    ({ edit }) =>
      edit("biome.json", (text) =>
        text.replace('"noFloatingPromises": "error"', '"noFloatingPromises": "warn"'),
      ),
  ],
  "a lint rule that is off for the code": [
    /Do not switch off the rule against explicit any for src/,
    ({ edit }) =>
      edit("biome.json", (text) => {
        const config = JSON.parse(text);
        const rules = { suspicious: { noExplicitAny: "off" } };
        config.overrides.push({ includes: ["src/**"], linter: { rules } });
        return JSON.stringify(config);
      }),
  ],
  "a test that stops at once": [
    /returns before it checks anything/,
    ({ edit }) =>
      edit(catalogued, (text) => text.replace(`${title}", async (t) => {`, "$&\n  return;")),
  ],
  "a test that is only in a comment": [
    /There is no test/,
    ({ edit }) => edit(catalogued, (text) => `// "${title}"\n${text.replace(title, "Something")}`),
  ],
  "a check that leaves out the standard": [
    /Let `check` run `node scripts\/standard\.mjs`/,
    ({ edit }) => edit("package.json", (text) => text.replace("pnpm run standard && ", "")),
  ],
  "a silenced type error": [
    /Fix the type/,
    ({ edit }) => edit("src/main.ts", (text) => `// @ts-${"ignore"}\n${text}`),
  ],
  "a skipped test": [
    /Run every test/,
    ({ edit }) => edit(catalogued, (text) => text.replace('test("', `test.${"skip"}("`)),
  ],
  "a compiler setting that is off": [
    /Turn on noUncheckedIndexedAccess/,
    ({ edit }) =>
      edit("tsconfig.json", (text) =>
        text.replace('"noUncheckedIndexedAccess": true', '"noUncheckedIndexedAccess": false'),
      ),
  ],
  "a beta release": [
    /Release 0\.1\.0 instead/,
    ({ edit }) =>
      edit("package.json", (text) =>
        text.replace('"version": "0.1.0"', '"version": "0.1.0-beta.6"'),
      ),
  ],
  "a slow job": [
    /Give the job `check`/,
    ({ edit }) =>
      edit(".github/workflows/ci.yml", (text) =>
        text.replace("timeout-minutes: 10", "timeout-minutes: 60"),
      ),
  ],
};

describe("The standard", { concurrency: 6 }, () => {
  test("accepts this repository as it is", async () => {
    const { passed, says } = await judge(({ edit }) => edit("README.md", (text) => `${text}\n`));
    assert.ok(passed, says);
  });
  for (const [way, [expected, change]] of Object.entries(WAYS_AROUND))
    test(`refuses ${way}`, async () => {
      const { passed, says } = await judge(change);
      assert.equal(passed, false);
      assert.match(says, expected);
    });
});
