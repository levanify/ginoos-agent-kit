/** A product with oxlint and oxfmt: what the standard demands of it, and that the one command sees every kind of mistake. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { EFFECT } from "../scripts/lint/settings.ts";
import { EXAMPLES, MAP } from "./small-product.ts";

const here = resolve(import.meta.dirname, "..");
const house = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
const LINT = "effect-tsgo oxlint --type-aware --type-check";
/** In two parts, because the standard reads this file too. */
const SILENCE = ["// oxlint", "disable-next-line"].join("-");
const PRODUCT = "products/notes";
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;
const flags = JSON.parse(readFileSync(join(here, "tsconfig.json"), "utf8")).compilerOptions;

const FILES: Readonly<Record<string, string>> = {
  ...Object.fromEntries(EXAMPLES),
  "tests/state.test.ts":
    'import { test } from "node:test";\nimport catalogue from "../catalogue.json" with { type: "json" };\nimport { update } from "../public/state.ts";\ntest("a second click does nothing", () => {\n  update({ text: catalogue.tools.join(), saving: true }, { is: "save", changeId: "1" });\n});\n',
  "scripts/say.ts": 'console.log("hello");\n',
  "catalogue.json": json({ tools: ["append_to_note"] }),
  "AGENTS.md":
    "# Notes\n\n## Where things go\n\n## Rules\n\n| Rule | Enforced by |\n| --- | --- |\n",
  "CLAUDE.md": "Read [AGENTS.md](AGENTS.md).\n",
  "standard.json": json({ map: MAP }),
  ".oxlintrc.json": json({ extends: ["../../.oxlintrc.json"] }),
  "tsconfig.json": json({
    ...{ extends: "../../effect.json", include: ["src", "public", "tests"] },
    compilerOptions: { ...flags, noEmit: true },
  }),
  "package.json": json({
    ...{ name: "agent-notes", version: "1.0.0", type: "module" },
    scripts: {
      check:
        "node ../../scripts/standard.mjs && oxfmt --check && pnpm run lint && node --test tests/*.test.ts",
      lint: LINT,
    },
    dependencies: { effect: house.dependencies.effect },
  }),
};

interface Copy extends Disposable {
  readonly folder: string;
  write(path: string, text: string): void;
  edit(path: string, by: (text: string) => string): void;
  /** What the standard says. Empty if all is fine. */
  standard(...more: string[]): string;
  /** As if all that is here now were on `main`. */
  merge(): void;
  /** What the linter says, each as `path rule`. */
  lint(): readonly string[];
}
const copyAt = (top: string): Copy => {
  const folder = join(top, PRODUCT);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], {
      cwd: top,
      stdio: "pipe",
    });
  const write: Copy["write"] = (path, text) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  return {
    folder,
    write,
    edit: (path, by) => {
      const old = readFileSync(join(folder, path), "utf8");
      const next = by(old);
      assert.notEqual(next, old, `nothing changed in ${path}`);
      write(path, next);
    },
    standard: (...more) => {
      git("add", "-A");
      const args = ["../../scripts/standard.mjs", ".", ...more];
      const { status, stderr } = spawnSync(process.execPath, args, {
        cwd: folder,
        encoding: "utf8",
      });
      return status === 0 ? "" : stderr;
    },
    merge: () => {
      git("add", "-A");
      git("commit", "-qm", "all", "--no-gpg-sign");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
    },
    lint: () => {
      const [command = "", ...args] = `${LINT} --format unix`.split(" ");
      const { stdout } = spawnSync(join(top, "node_modules/.bin", command), args, {
        cwd: folder,
        encoding: "utf8",
      });
      return [...stdout.matchAll(/^([^:\n]+):.*\[Error(?:\/(.+))?\]$/gm)].map(
        ([, path, rule]) => `${path} ${rule ?? "unused"}`,
      );
    },
    [Symbol.dispose]: () => rmSync(top, { recursive: true, force: true }),
  };
};
/** A repository with one product, and all of it on `main`. */
const repository = () => {
  const top = mkdtempSync(join(tmpdir(), "kit-tools-"));
  const made = copyAt(top);
  for (const path of [
    ...[
      ".node-version",
      "pnpm-workspace.yaml",
      ".oxfmtrc.json",
      ".oxlintrc.json",
      "pnpm-lock.yaml",
      "package.json",
    ],
    ...["scripts/imports.ts", "scripts/lint", "scripts/standard.mjs"],
  ])
    cpSync(join(here, path), join(top, path), { recursive: true });
  writeFileSync(join(top, "effect.json"), json(EFFECT));
  writeFileSync(join(top, ".gitignore"), "node_modules\n");
  for (const [path, text] of Object.entries(FILES)) made.write(path, text);
  symlinkSync(join(here, "node_modules"), join(top, "node_modules"));
  // The packages themselves, and not their links, because those point into another folder.
  mkdirSync(join(made.folder, "node_modules/@agent-kit"), { recursive: true });
  for (const name of ["product", "database"])
    symlinkSync(join(here, "packages", name), join(made.folder, "node_modules/@agent-kit", name));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: top });
  made.standard("--write");
  made.merge();
  return made;
};

describe("a product with the new tools", () => {
  let main: Copy;
  before(() => {
    main = repository();
  });
  after(() => main[Symbol.dispose]());
  const copy = () => {
    const top = mkdtempSync(join(tmpdir(), "kit-tools-"));
    cpSync(resolve(main.folder, "../.."), top, { recursive: true, verbatimSymlinks: true });
    return copyAt(top);
  };

  test("meets the standard, and the examples of the guide meet every rule", () => {
    assert.equal(main.standard(), "");
    assert.deepEqual(main.lint(), []);
  });
  test("one planted mistake of each kind is found by the one command", () => {
    assert.equal(main.standard("--prove"), "");
  });
  test("has at most ten lines of the map in its guide", () => {
    const guide = readFileSync(join(main.folder, "AGENTS.md"), "utf8");
    const rows = guide.split("\n").filter((line) => /^\| (?!Kind|---|Rule)/.test(line));
    assert.ok(rows.length > 4 && rows.length <= 10, guide);
  });

  const MISTAKES: Readonly<Record<string, readonly [RegExp, (product: Copy) => void]>> = {
    "a rule that is switched off for the whole product": [
      /Do not loosen typescript\/no-explicit-any/,
      ({ edit }) =>
        edit(".oxlintrc.json", (text) =>
          json({ ...JSON.parse(text), rules: { "typescript/no-explicit-any": "off" } }),
        ),
    ],
    "a rule that is switched off for a folder": [
      /\.oxlintrc\.json\n.*It differs from what the map/,
      ({ edit }) =>
        edit(".oxlintrc.json", (text) =>
          text.replace(
            '"overrides": [',
            '"overrides": [{ "files": ["src/**"], "rules": { "kit/no-or-die": "off" } },',
          ),
        ),
    ],
    "a rule nobody named that is switched off for a folder": [
      /Do not loosen eslint\/no-debugger/,
      ({ edit }) =>
        edit(".oxlintrc.json", (text) =>
          text.replace(
            '"overrides": [',
            '"overrides": [{ "files": ["src/**"], "rules": { "eslint/no-debugger": "off" } },',
          ),
        ),
    ],
    "settings that are not those of the top": [
      /It differs from what the map/,
      ({ edit }) =>
        edit(".oxlintrc.json", (text) =>
          text.replace('"overrides"', '"settings": {}, "overrides"'),
        ),
    ],
    "code that the linter leaves out": [
      /It differs from what the map/,
      ({ edit }) =>
        edit(".oxlintrc.json", (text) =>
          text.replace('"ignorePatterns": [', '"ignorePatterns": ["src/**",'),
        ),
    ],
    "other options": [
      /Remove `options`/,
      ({ edit }) =>
        edit(".oxlintrc.json", (text) =>
          json({ ...JSON.parse(text), options: { typeAware: false } }),
        ),
    ],
    "another command": [
      /Let `lint` be `effect-tsgo oxlint --type-aware --type-check`/,
      ({ edit }) => edit("package.json", (text) => text.replace(" --type-check", "")),
    ],
    "the way back": [
      /Put it back\. This folder has the new rules already/,
      ({ edit, folder }) => {
        rmSync(join(folder, ".oxlintrc.json"));
        edit("package.json", (text) => text.replace(LINT, "biome lint ."));
      },
    ],
    "the old tools beside the new ones": [
      /biome\.json\n\s+Remove it/,
      ({ write }) => write("biome.json", "{}\n"),
    ],
    "a folder with rules of its own": [
      /src\/\.oxlintrc\.json\n\s+Remove it/,
      ({ write }) => write("src/.oxlintrc.json", "{}\n"),
    ],
    "settings for the compiler of its own": [
      /Let it extend `effect\.json` at the top/,
      ({ edit }) =>
        edit("tsconfig.json", (text) => text.replace('"../../effect.json"', '"../../none.json"')),
    ],
    "a silenced line without a reason": [
      /Say behind the rule why/,
      ({ edit }) => edit("src/notes.ts", (text) => `${text}${SILENCE} kit/no-or-die\n`),
    ],
    "a silenced line without a rule": [
      /Name the one rule/,
      ({ edit }) => edit("src/notes.ts", (text) => `${text}${SILENCE} -- it is fine\n`),
    ],
    "a silenced crash of the database": [
      /There is no exception/,
      ({ edit }) =>
        edit("src/notes.ts", (text) => `${text}${SILENCE} kit/no-database-die -- it is fine\n`),
    ],
    "a comment for a tool that is gone": [
      /This tool is gone/,
      ({ edit }) =>
        edit("src/notes.ts", (text) => `${text}// biome-${"ignore"} lint/a/b: it is fine\n`),
    ],
    "titles of tests in the catalogue": [
      /List only the names/,
      ({ write }) =>
        write("catalogue.json", json({ tools: { a: ["tests/state.test.ts: a second click"] } })),
    ],
    "a name that is in the catalogue twice": [
      /List each name once/,
      ({ write }) => write("catalogue.json", json({ tools: ["a", "a"] })),
    ],
    "a file of more than 2,000 lines": [
      /2001 lines, and at most 2000/,
      ({ write }) => write("scripts/long.ts", "//\n".repeat(2001)),
    ],
  };
  for (const [name, [expected, change]] of Object.entries(MISTAKES))
    test(`refuses ${name}`, () => {
      using product = copy();
      change(product);
      assert.match(product.standard(), expected);
    });

  test("accepts a product with the settings of the top, and until all have them one without", () => {
    using product = copy();
    const settings = '"settings": { "jsx-a11y": { "attributes": { "for": ["for"] } } },';
    product.edit("../../.oxlintrc.json", (text) =>
      text.replace('"options"', `${settings} "options"`),
    );
    assert.equal(product.standard(), "");
    product.edit(".oxlintrc.json", (text) =>
      text.replace('"overrides"', `${settings} "overrides"`),
    );
    assert.equal(product.standard(), "");
    product.edit(".oxlintrc.json", (text) => text.replace('["for"]', '["for", "name"]'));
    assert.match(product.standard(), /It differs from what the map/);
  });
  test("refuses versions that do not belong together", () => {
    using product = copy();
    product.edit("../../package.json", (text) => text.replace('"oxlint": "1', '"oxlint": "^1'));
    assert.match(product.standard(), /Use oxlint [\d.]+ at the top of the repository/);
  });
  test("sees in every run that a part of the linter does nothing", () => {
    using product = copy();
    product.edit("../../scripts/lint/plugin.ts", (text) =>
      text.replace("effect.noEndlessRetry", "{ create: () => ({}) }"),
    );
    product.merge();
    assert.match(product.standard(), /The linter does not run our own rules/);
  });
  test("accepts a file of 1,000 lines", () => {
    using product = copy();
    product.write("scripts/long.ts", "//\n".repeat(1000));
    assert.equal(product.standard(), "");
  });
  test("keeps what a product adds: a plugin of its own, and rules that the top does not have", () => {
    using product = copy();
    const added = {
      files: ["src/rules.ts"],
      rules: { "eslint/no-restricted-imports": ["error", { paths: ["./notes.ts"] }] },
    };
    product.edit(".oxlintrc.json", (text) => {
      const now = JSON.parse(text);
      return json({
        ...now,
        rules: { "eslint/no-alert": "error" },
        overrides: [
          added,
          ...now.overrides,
          { files: ["public/ask.ts"], rules: { "eslint/no-alert": "off" } },
        ],
      });
    });
    product.write("src/words.ts", "export const words = 1;\n");
    product.edit("standard.json", (text) =>
      json({
        map: [
          ...JSON.parse(text).map,
          { path: "src/words.ts", kind: "rules", holds: "what words mean" },
        ],
      }),
    );
    product.standard("--write");
    assert.equal(product.standard(), "");
    const kept = JSON.parse(readFileSync(join(product.folder, ".oxlintrc.json"), "utf8"));
    assert.deepEqual(kept.rules, { "eslint/no-alert": "error" });
    assert.deepEqual(kept.overrides.at(-2), added);
    assert.ok(JSON.stringify(kept.overrides).includes("src/words.ts"));
  });
  test('asks for a "key" only from pages of React, and not from those with the JSX of the Kit', () => {
    using product = copy();
    const settings = () => readFileSync(join(product.folder, ".oxlintrc.json"), "utf8");
    for (const _ of [1, 2]) product.standard("--write");
    assert.equal(settings().match(/"react\/jsx-key": "off"/g)?.length, 1);
    product.edit("tsconfig.json", (text) => text.replace("@agent-kit/product/html", "react"));
    product.standard("--write");
    assert.doesNotMatch(settings(), /jsx-key/);
  });
  test("judges each file by the closest line of the map, whatever is around it", () => {
    using product = copy();
    const inside = {
      "public/state/": "rules",
      "src/wide/": "script",
      "src/wide/page/": "pages",
      "src/tests/": "services",
    };
    product.edit("standard.json", (text) =>
      json({
        map: [
          ...JSON.parse(text).map,
          ...Object.entries(inside).map(([path, kind]) => ({ path, kind, holds: "stands inside" })),
        ],
      }),
    );
    for (const path of [...Object.keys(inside), "src/wide/tests/"]) {
      product.write(`${path}slow.ts`, "export const slow = async () => 1;\n");
      product.write(`${path}read.ts`, 'export const read = () => JSON.parse("1") as unknown;\n');
    }
    product.write("src/tests/slow.test.ts", "export const slow = async () => 1;\n");
    product.standard("--write");
    assert.equal(product.standard(), "");
    assert.deepEqual([...product.lint()].sort(), [
      "public/state/read.ts kit(no-json-parse)",
      "public/state/slow.ts effecttsgo(async-function)",
      "src/tests/read.ts kit(no-json-parse)",
      "src/tests/slow.ts effecttsgo(async-function)",
    ]);
  });
  test("leaves code in `plain` and `old` without the rules about Effect, and with all others", () => {
    using product = copy();
    product.write("src/hook.ts", 'export const hook = async () => JSON.parse("1") as number;\n');
    product.write("src/words.ts", 'export const words = async () => JSON.parse("1") as number;\n');
    product.edit("standard.json", (text) =>
      json({
        map: [
          ...JSON.parse(text).map,
          { path: "src/hook.ts", kind: "start", holds: "runs at every prompt" },
          { path: "src/words.ts", kind: "rules", holds: "what words mean" },
        ],
        plain: {
          "src/hook.ts": "starts at every prompt, and Effect takes too long to load",
          "src/words.ts": "the hook uses it, which has no Effect",
        },
      }),
    );
    const { old: _, ...now } = JSON.parse(
      readFileSync(join(product.folder, "standard.json"), "utf8"),
    );
    product.write("standard.json", json({ ...now, old: Object.keys(now.plain), plain: undefined }));
    product.merge();
    product.write("standard.json", json(now));
    product.standard("--write");
    assert.deepEqual(product.lint().toSorted(), [
      "src/hook.ts typescript(no-unsafe-type-assertion)",
      "src/words.ts typescript(no-unsafe-type-assertion)",
    ]);
  });
  test("finds a file in `plain` also after the folder that it is in", () => {
    using product = copy();
    const hook = 'export const hook = async () => JSON.parse("1") as number;\n';
    product.write("src/hooks/all.ts", hook);
    product.write("src/hooks/start.ts", hook);
    const why = "starts at every prompt, and Effect takes too long to load";
    const lines = [
      { path: "src/hooks/", kind: "client", holds: "what hooks use" },
      { path: "src/hooks/start.ts", kind: "start", holds: "runs at every prompt" },
    ];
    const paths = lines.map(({ path }) => path);
    const { map, ...rest } = JSON.parse(
      readFileSync(join(product.folder, "standard.json"), "utf8"),
    );
    const now = { ...rest, map: [...map, ...lines] };
    product.write("standard.json", json({ ...now, old: paths }));
    product.merge();
    const inOrder = (order: readonly string[]) => {
      const plain = Object.fromEntries(order.map((path) => [path, why]));
      product.write("standard.json", json({ ...now, plain }));
      product.standard("--write");
      return product.lint();
    };
    const expected = [
      "src/hooks/all.ts typescript(no-unsafe-type-assertion)",
      "src/hooks/start.ts typescript(no-unsafe-type-assertion)",
    ];
    assert.deepEqual(inOrder(paths).toSorted(), expected);
    assert.deepEqual(inOrder(paths.toReversed()).toSorted(), expected);
  });
  /** `now` in standard.json, and then the settings that follow from it. */
  const settle = ({ edit, standard }: Copy, now: Readonly<Record<string, unknown>>) => {
    edit("standard.json", (text) => json({ ...JSON.parse(text), ...now }));
    standard("--write");
  };
  test("a product may have a width, semicolons and quotes of its own, if it says why", () => {
    using product = copy();
    const style = (more: object = {}) =>
      product.write(
        ".oxfmtrc.json",
        json({ printWidth: 120, semi: false, singleQuote: true, ...more }),
      );
    style();
    assert.match(product.standard(), /\.oxfmtrc\.json\n\s+Remove it/);
    settle(product, { ownStyle: " " });
    assert.match(product.standard(), /Say in `ownStyle` why/);
    settle(product, { ownStyle: "its measurements name the lines of its code" });
    assert.equal(product.standard(), "");
    style({ ignorePatterns: ["src/**"] });
    assert.match(product.standard(), /Remove `ignorePatterns`\. Only the width/);
    style();
    product.edit("package.json", (text) => text.replace("oxfmt --check && ", ""));
    assert.match(product.standard(), /Let `check` run `oxfmt --check`/);
  });
  test("a product may run the linter in parts, if it says why and they cover all its code", () => {
    using product = copy();
    const parts = [["src", "public"], ["tests"]];
    settle(product, { lintParts: { parts: [...parts, ["scripts"]] } });
    product.edit("package.json", (text) =>
      text.replace(`"${LINT}"`, '"node ../../scripts/lint/parts.ts"'),
    );
    assert.match(product.standard(), /Say in `lintParts` why/);
    const reason = "one run needs more memory than the computer has";
    settle(product, { lintParts: { reason, parts } });
    assert.match(product.standard(), /scripts\/say\.ts\n.*No part of `lint` looks at it/);
    settle(product, { lintParts: { reason, parts: [...parts, ["--quiet", "scripts"]] } });
    assert.match(product.standard(), /Remove "--quiet" from `lintParts`/);
    settle(product, { lintParts: { reason, parts: [...parts, ["scripts/say.ts"]] } });
    assert.equal(product.standard("--prove"), "");
    for (const path of ["src/wrong.ts", "scripts/say.ts"])
      product.write(path, "export const wrong: any = 1;\n");
    const { status, stdout } = spawnSync("pnpm", ["run", "lint", "--format", "unix"], {
      ...{ cwd: product.folder, encoding: "utf8" },
    });
    assert.notEqual(status, 0);
    // The first part and the last, so a mistake in one does not hide the next.
    assert.match(stdout, /src\/wrong\.ts.*no-explicit-any[^]*scripts\/say\.ts.*no-explicit-any/);
    product.edit("package.json", (text) => text.replace("node ../../scripts/lint/parts.ts", LINT));
    assert.match(product.standard(), /Let `lint` be `node \.\.\/\.\.\/scripts\/lint\/parts\.ts`/);
  });
  test("a product may let the linter read its files of data, if it says why", () => {
    using product = copy();
    product.write("src/tables.data.ts", "export const table: any = 1;\n");
    assert.deepEqual(product.lint(), []);
    settle(product, { lintsData: "" });
    assert.match(product.standard(), /Say in `lintsData` why/);
    settle(product, { lintsData: "people write them" });
    assert.equal(product.standard(), "");
    assert.deepEqual(product.lint(), ["src/tables.data.ts typescript(no-explicit-any)"]);
    product.write(
      "src/tables.data.ts",
      `${SILENCE} typescript/no-explicit-any\nexport const table: any = 1;\n`,
    );
    assert.match(product.standard(), /tables\.data\.ts:1\n\s+Say behind the rule why/);
  });
  test("a silenced line where nothing is wrong is refused", () => {
    using product = copy();
    product.edit("src/rules.ts", (text) =>
      text.replace("export const append", `${SILENCE} kit/no-throw -- old\nexport const append`),
    );
    assert.deepEqual(product.lint(), ["src/rules.ts unused"]);
  });
});

test("who loosens a rule for all code changes nothing else with it", () => {
  const top = mkdtempSync(join(tmpdir(), "kit-tools-"));
  using _ = { [Symbol.dispose]: () => rmSync(top, { recursive: true, force: true }) };
  const git = (folder: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], {
      ...{ cwd: folder, encoding: "utf8", stdio: "pipe", maxBuffer: 1e9 },
    });
  const files = git(here, "ls-files", "--cached", "--others", "--exclude-standard");
  for (const path of files.split("\n"))
    if (path && !/^(products|apps)\//.test(path) && existsSync(join(here, path)))
      cpSync(join(here, path), join(top, path));
  git(top, "init", "-q", "-b", "main");
  git(top, "add", "-A");
  git(top, "commit", "-qm", "all", "--no-gpg-sign");
  git(top, "update-ref", "refs/remotes/origin/main", "HEAD");
  const edit = (path: string, from: string, to: string) => {
    const text = readFileSync(join(top, path), "utf8");
    assert.ok(text.includes(from), `${path} has no ${from}`);
    writeFileSync(join(top, path), text.replace(from, to));
  };
  const says = () => {
    git(top, "add", "-A");
    return spawnSync(process.execPath, ["scripts/standard.mjs"], { cwd: top, encoding: "utf8" })
      .stderr;
  };
  edit(
    ".oxlintrc.json",
    '"typescript/no-explicit-any": "error"',
    '"typescript/no-explicit-any": "off"',
  );
  // Something else that is wrong, so that it ends before it starts the linter.
  writeFileSync(join(top, "scripts/note.ts"), `${SILENCE} no-console\n`);
  const alone = says();
  assert.match(alone, /scripts\/note\.ts/);
  assert.doesNotMatch(alone, /pull request of its own/);
  edit("src/home.ts", "\n", "\n\n");
  assert.match(says(), /Loosen typescript\/no-explicit-any in a pull request of its own/);
});
