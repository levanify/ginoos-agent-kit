/** The standard is what stops an agent that nobody watches. So each way around it is tried here. */
import assert from "node:assert/strict";
import { execFile, execFileSync, execSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
// Git would tidy up in the background while the folder is copied.
git("config maintenance.auto false");
git("config gc.auto 0");
const asOnMain = () => {
  git("add -A");
  git(
    "-c user.name=Test -c user.email=test@example.com commit -qm before --allow-empty --no-gpg-sign",
  );
  git("update-ref refs/remotes/origin/main HEAD");
};
asOnMain();
// The copy in scripts/ and effect.json follow the original in a pull request of their own.
execFileSync(process.execPath, [CHECK, main, "--write"], { stdio: "pipe" });
asOnMain();

/** What the standard says about a change on top of it. */
async function judge(
  change: Change,
  { prove, part = "" }: { prove?: boolean; part?: string } = {},
) {
  const folder = mkdtempSync(join(tmpdir(), "kit-standard-"));
  try {
    cpSync(main, folder, { recursive: true });
    if (prove) symlinkSync(join(process.cwd(), "node_modules"), join(folder, "node_modules"));
    const edit: Edit = (path, by) => {
      const file = join(folder, path);
      const before = existsSync(file) ? readFileSync(file, "utf8") : "";
      const next = by(before);
      assert.notEqual(next, before, `nothing changed in ${path}`);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, next);
    };
    const remove = (path: string) => rmSync(join(folder, path));
    const link = (to: string, path: string) => symlinkSync(join(folder, to), join(folder, path));
    /** Every other repository has only a copy of the standard. */
    const product = () => {
      remove("standard/standard.mjs");
      inside(folder)("add -A");
      inside(folder)(
        "-c user.name=Test -c user.email=test@example.com commit -qm product --no-gpg-sign",
      );
      inside(folder)("update-ref refs/remotes/origin/main HEAD");
      mkdirSync(join(folder, "standard"), { recursive: true });
    };
    change({
      edit,
      remove,
      link,
      product,
      settings: (now) => edit("standard.json", () => JSON.stringify(now)),
    });
    inside(folder)("add -A");
    return await run(process.execPath, [
      CHECK,
      join(folder, part),
      ...(prove ? ["--prove"] : []),
    ]).then(
      () => ({ passed: true, says: "" }),
      ({ stderr }: { stderr: string }) => ({ passed: false, says: stderr }),
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
type Change = (folder: {
  edit: Edit;
  remove: (path: string) => void;
  link: (to: string, path: string) => void;
  product: () => void;
  settings: (now: Settings) => void;
}) => void;
type Edit = (path: string, by: (text: string) => string) => void;
const run = promisify(execFile);
const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);
const long = "export const line = 1;\n".repeat(700);
const catalogued = "tests/panels.test.ts";
const title = "The home view asks for an item by its name";

/** The step that sees whether all others passed. */
const GATE = `- run: '[[ "$PLAN $PART" =~ `;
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
      settings({
        exceptions: [{ rule: "size", path: "src/new.ts", reason: "Later", until: "2099-01-01" }],
      }),
  ],
  "an exception that ended": [
    /ended on/,
    ({ settings }) =>
      settings({
        exceptions: [{ rule: "size", path: "src/new.ts", reason: "Later", until: day(-1) }],
      }),
  ],
  "skipping the code": [/Do not skip more files/, ({ settings }) => settings({ skip: ["src/"] })],
  "no catalogue any more": [
    /Do not switch the catalogue off/,
    ({ settings }) => settings({ catalogue: "Not now." }),
  ],
  "an action that somebody else can move": [
    /Pin actions\/checkout@v7 to a commit/,
    ({ edit }) =>
      edit(".github/workflows/ci.yml", (text) =>
        text.replace(/actions\/checkout@\w+/, "actions/checkout@v7"),
      ),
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
  "an exception for every file": [
    /a rule, a path, a reason/,
    ({ settings }) => settings({ exceptions: [{ rule: "size", reason: "Later", until: day(80) }] }),
  ],
  "a new exception": [
    /Meet the rule "size" instead/,
    ({ settings }) =>
      settings({
        exceptions: [{ rule: "size", path: "src/new.ts", reason: "Later", until: day(80) }],
      }),
  ],
  "an exception from the lint": [
    /There is no exception from "lint"/,
    ({ settings }) =>
      settings({
        exceptions: [{ rule: "lint", path: "biome.json", reason: "Later", until: day(80) }],
      }),
  ],
  "tests that cannot fail": [
    /Let a failing command fail/,
    ({ edit }) =>
      edit("package.json", (text) => text.replace('"test": "', '"test": "true || true; ')),
  ],
  "a check that only prints": [
    /Let `check` run the tests/,
    ({ edit }) =>
      edit("package.json", (text) =>
        text.replace(
          /"check": "[^"]+"/,
          '"check": "node scripts/standard.mjs && echo node --test"',
        ),
      ),
  ],
  "a step of the required job that is off": [
    /Let every step of the job `check` run/,
    ({ edit }) =>
      edit(".github/workflows/ci.yml", (text) =>
        text.replace(GATE, GATE.replace("- run:", "- if: false\n        run:")),
      ),
  ],
  "a file that silences the lint": [
    /Silence one line/,
    ({ edit }) =>
      edit("src/main.ts", (text) => `/** biome-${"ignore"}-all lint: later */\n${text}`),
  ],
  "a test that is off by an option": [
    /Run every test/,
    ({ edit }) =>
      edit(catalogued, (text) => text.replace(`${title}", `, `$&{ ${"skip"}: true }, `)),
  ],
  "a test that is off by an option on a line of its own": [
    /Run every test/,
    ({ edit }) =>
      edit(catalogued, (text) =>
        text.replace(`${title}", `, `$&{\n  timeout: 9,\n  ${"skip"}: true,\n}, `),
      ),
  ],
  "a test that is off by an option without a name": [
    /Run every test/,
    ({ edit }) => edit(catalogued, (text) => `${text}\ntest({ ${"skip"}: true }, () => {});\n`),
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
    /Release \d+\.\d+\.\d+ instead/,
    ({ edit }) =>
      edit("package.json", (text) =>
        text.replace(/"version": "([\d.]+)"/, '"version": "$1-beta.6"'),
      ),
  ],
  "a slow job": [
    /Give the job `part`/,
    ({ edit }) =>
      edit(".github/workflows/ci.yml", (text) =>
        text.replace("timeout-minutes: 10", "timeout-minutes: 60"),
      ),
  ],
  "a required job that runs nothing": [
    /Let the job `check` run the check command/,
    ({ edit }) =>
      edit(".github/workflows/ci.yml", (text) =>
        text.replace("    needs: [plan, part]\n", "").replace(GATE, "- run: true # pnpm check"),
      ),
  ],
  "a required job that does not look at the others": [
    /Let the job `check` look at `needs\.part\.result`/,
    ({ edit }) =>
      edit(".github/workflows/ci.yml", (text) =>
        text.replace(/\$\{\{ needs\.part\.result \}\}/, "success"),
      ),
  ],
  "a required job that is left out": [
    /counts as passed/,
    ({ edit }) =>
      edit(".github/workflows/ci.yml", (text) =>
        text.replace("  check:\n", "  check:\n    if: github.actor == 'somebody'\n"),
      ),
  ],
  "a check without the types": [
    /Add a script `typecheck` and let `check` run it/,
    ({ edit }) => edit("package.json", (text) => text.replace("pnpm run typecheck && ", "")),
  ],
  "one file that the lint leaves out": [
    /Do not leave out !src\/main\.ts/,
    ({ edit }) =>
      edit("biome.json", (text) => text.replace('"!**/dist"', '"!**/dist", "!src/main.ts"')),
  ],
  "a link in place of a file": [
    /not a link to it/,
    ({ link }) => link("README.md", "docs/readme.md"),
  ],
  "no guard": [
    /guard\.yml[\s\S]*Copy it unchanged/,
    ({ edit, remove }) => {
      edit("README.md", (text) => `${text}\n`);
      remove(".github/workflows/guard.yml");
    },
  ],
  "a link in place of the standard": [
    /scripts\/standard\.mjs\s+Put the file itself here, and not a link to it\.\s/,
    ({ link, product, remove }) => {
      product();
      remove("scripts/standard.mjs");
      link("standard/standard.mjs", "scripts/standard.mjs");
    },
  ],
  "a standard of its own": [
    /cannot change the rules that judge it/,
    ({ edit, product }) => {
      product();
      edit("scripts/standard.mjs", () => "console.log('All good');\n");
      edit("standard/standard.mjs", () => "// As if this were agent-kit.\n");
    },
  ],
};

/** These say that all is on. Only code with a mistake shows that it is not. */
const SETTINGS_THAT_LIE: typeof WAYS_AROUND = {
  "a lint that leaves the code out": [
    /src[\s\S]*does not notice an `any` here/,
    ({ edit }) => edit("biome.json", (text) => text.replace('"**",', '"**", "!src/**",')),
  ],
  "a compiler that leaves the code out": [
    /src[\s\S]*does not notice a wrong type here/,
    ({ edit }) =>
      edit("tsconfig.json", (text) => text.replace(/\}\s*$/, ', "exclude": ["src/**"] }')),
  ],
};

describe("The standard", { concurrency: 6 }, () => {
  test("accepts this repository as it is", async () => {
    const { passed, says } = await judge(({ edit }) => edit("README.md", (text) => `${text}\n`));
    assert.ok(passed, says);
  });
  test("leaves each product to its own run, and wants every product to have one", async () => {
    const path = "products/template/src/long.ts";
    const { passed, says } = await judge(({ edit }) => edit(path, () => long));
    assert.ok(passed, says);
    const without = await judge(({ remove }) => remove("products/template/standard.json"));
    assert.match(without.says, /products\/template\s+Add a standard\.json/);
  });
  test("judges a product by itself, with what the repository has once", async () => {
    const of = (change: Change) => judge(change, { part: "products/template" });
    const same = await of(({ edit }) => edit("README.md", (text) => `${text}\n`));
    assert.ok(same.passed, same.says);
    const other = await of(({ edit }) => {
      edit("products/template/src/long.ts", () => long);
      edit("products/template/.github/workflows/ci.yml", () => "on: push\n");
      edit("products/template/pnpm-lock.yaml", () => "lockfileVersion: '9.0'\n");
    });
    assert.match(other.says, /src\/long\.ts\s+700 lines/);
    assert.match(other.says, /GitHub runs no workflow of a folder below/);
    assert.match(other.says, /pnpm-lock\.yaml\s+Remove it/);
  });
  test("takes the name of a script as a name, and not as a pattern", async () => {
    const { passed, says } = await judge(({ edit }) =>
      edit("package.json", (text) => {
        const { scripts, ...rest } = JSON.parse(text);
        return JSON.stringify({ ...rest, scripts: { ...scripts, "c++": "echo" } }, null, 2);
      }),
    );
    assert.ok(passed, says);
  });
  test("does not take the input of another function for a test that is off", async () => {
    const { passed, says } = await judge(({ edit }) =>
      edit(catalogued, (text) => `${text}\npreview({ ...all, ${"skip"}: true });\n`),
    );
    assert.ok(passed, says);
  });
  for (const [way, [expected, change]] of Object.entries(SETTINGS_THAT_LIE))
    test(`plants a mistake, and sees ${way}`, async () => {
      const { passed, says } = await judge(change, { prove: true });
      assert.equal(passed, false);
      assert.match(says, expected);
      assert.equal(says.includes("proof"), true, says);
    });
  for (const [way, [expected, change]] of Object.entries(WAYS_AROUND))
    test(`refuses ${way}`, async () => {
      const { passed, says } = await judge(change);
      assert.equal(passed, false);
      assert.match(says, expected);
    });
});
