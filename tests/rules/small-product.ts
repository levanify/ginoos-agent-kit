/** The product in docs/effect.md as a repository of its own: the smallest one that meets the standard. */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import {
  chmodSync,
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
import { test } from "node:test";
import { promisify } from "node:util";

const here = resolve(import.meta.dirname, "../..");
export const STANDARD = join(here, "scripts/standard.mjs");
export type Line = { path: string; kind: string; holds: string };
export const MAP: Line[] = [
  { path: "src/note.ts", kind: "data", holds: "a note, and what can go wrong with it" },
  { path: "src/rules.ts", kind: "rules", holds: "how a note changes" },
  { path: "src/notes.ts", kind: "services", holds: "reading and changing notes" },
  { path: "src/actions.ts", kind: "actions", holds: "what an agent can do" },
  { path: "src/settings.ts", kind: "settings", holds: "all settings" },
  { path: "src/promises.ts", kind: "runtime", holds: "the functions for programs without Effect" },
  { path: "public/", kind: "pages", holds: "the page" },
  { path: "scripts/", kind: "script", holds: "tools for whoever works here" },
];
/** Every example of the guide that has the name of a file. */
export const EXAMPLES = new Map(
  [
    ...readFileSync(join(here, "docs/effect.md"), "utf8").matchAll(
      /```ts\n\/\/ (\S+)\n([\s\S]*?)```/g,
    ),
  ].map(([, path = "", code = ""]) => [path, code]),
);
const root = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
// A product that has not changed to oxlint still has Biome.
const VERSIONS = { ...root.dependencies, ...root.devDependencies, "@biomejs/biome": "2.6.12" };
const uses = (...names: string[]) =>
  Object.fromEntries(names.map((name) => [name, VERSIONS[name]]));

const FILES: Record<string, string> = {
  ...Object.fromEntries(EXAMPLES),
  "tests/state.test.ts":
    'import { test } from "node:test";\nimport { update } from "../public/state.ts";\ntest("a second click does nothing", () => { update({ text: "", saving: true }, { is: "save", changeId: "1" }); });\n',
  "AGENTS.md":
    "# Notes\n\n## Where things go\n\n## Rules\n\n| Rule | Enforced by |\n| --- | --- |\n",
  "CLAUDE.md": "Read [AGENTS.md](AGENTS.md).\n",
  "pnpm-lock.yaml": "\n",
  ".gitignore": "node_modules\n",
  "standard.json": JSON.stringify({ catalogue: "Only an example.", map: MAP }),
  "tsconfig.json": JSON.stringify({
    ...{ extends: "./effect.json", include: ["src", "public", "tests"] },
    compilerOptions: {
      ...JSON.parse(readFileSync(join(here, "tsconfig.json"), "utf8")).compilerOptions,
      noEmit: true,
    },
  }),
  "effect.json": "{}\n",
  "package.json": JSON.stringify({
    ...{ name: "agent-notes", version: "1.0.0", type: "module" },
    // With another version pnpm would first download itself.
    packageManager: root.packageManager,
    scripts: {
      check: "node scripts/standard.mjs && pnpm run lint && pnpm run typecheck && node --test",
      lint: "biome lint .",
      typecheck: "effect-tsgo tsc -p .",
    },
    dependencies: { effect: VERSIONS.effect },
    devDependencies: uses("@biomejs/biome", "@effect/tsgo", "@types/node", "typescript"),
  }),
};
const COPIED = [
  ".node-version",
  ".github/workflows/guard.yml",
  "scripts/standard.mjs",
  "scripts/imports.ts",
];

export interface Folder {
  readonly folder: string;
  readonly write: (path: string, text: string) => void;
  readonly edit: (path: string, by: (text: string) => string) => void;
  readonly remove: (path: string) => void;
  /** As if all that is here now were on `main`. */
  readonly merge: () => void;
  readonly standard: (
    ...more: string[]
  ) => Promise<{ readonly passed: boolean; readonly says: string }>;
  /** What the type check says about the files of this product. */
  readonly typecheck: () => Promise<string[]>;
}
const run = promisify(execFile);
function at(folder: string): Folder & AsyncDisposable {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "pipe" });
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const edit: Folder["edit"] = (path, by) => {
    const file = join(folder, path);
    const before = existsSync(file) ? readFileSync(file, "utf8") : "";
    const next = by(before);
    if (next === before) throw new Error(`Nothing changed in ${path}.`);
    write(path, next);
  };
  const standard: Folder["standard"] = (...more) => {
    git("add", "-A");
    return run(process.execPath, ["scripts/standard.mjs", ".", ...more], { cwd: folder }).then(
      () => ({ passed: true, says: "" }),
      ({ stderr }: { stderr: string }) => ({ passed: false, says: stderr }),
    );
  };
  const merge = () => {
    git("add", "-A");
    git(
      "-c",
      "user.name=T",
      "-c",
      "user.email=t@example.com",
      "commit",
      "-qm",
      "all",
      "--no-gpg-sign",
    );
    git("update-ref", "refs/remotes/origin/main", "HEAD");
  };
  return {
    ...{ folder, write, edit, merge, standard },
    remove: (path) => rmSync(join(folder, path)),
    typecheck: async () => {
      const command = join(here, "node_modules/.bin/effect-tsgo");
      const args = ["tsc", "-p", ".", "--pretty", "false"];
      const stdout = await run(command, args, { cwd: folder }).then(
        (ended) => ended.stdout,
        (error: { stdout: string }) => error.stdout,
      );
      return stdout.split("\n").filter((line) => /^(src|public|tests|scripts)\//.test(line));
    },
    [Symbol.asyncDispose]: async () => rmSync(folder, { recursive: true, force: true }),
  };
}

/** A new one, with everything on `main`. */
export async function smallProduct() {
  const made = at(mkdtempSync(join(tmpdir(), "kit-notes-")));
  const { folder, write } = made;
  const git = (...args: string[]) => execFileSync("git", args, { cwd: folder, stdio: "pipe" });
  for (const [path, text] of Object.entries(FILES)) write(path, text);
  for (const path of COPIED) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    cpSync(path === "scripts/standard.mjs" ? STANDARD : join(here, path), join(folder, path));
  }
  const biome = JSON.parse(readFileSync(join(here, "standard/lint.json"), "utf8"));
  write("biome.json", JSON.stringify({ ...biome, files: { includes: ["**", "!scripts"] } }));
  write(
    ".github/workflows/ci.yml",
    "on:\n  pull_request:\nconcurrency:\n  group: ci\n  cancel-in-progress: true\njobs:\n  check:\n    runs-on: ubuntu-24.04\n    timeout-minutes: 5\n    steps:\n      - run: pnpm check\n",
  );
  const link = (to: string, path: string) => {
    mkdirSync(dirname(join(folder, "node_modules", path)), { recursive: true });
    symlinkSync(to, join(folder, "node_modules", path));
  };
  // The start scripts of a package manager hold paths that are only right in their own folder.
  for (const [name, file] of [
    ["biome", "old-biome/bin/biome"],
    ["effect-tsgo", "@effect/tsgo/dist/effect-tsgo.cjs"],
  ] as const) {
    write(
      `node_modules/.bin/${name}`,
      `#!/bin/sh\nexec node "${join(here, "node_modules", file)}" "$@"\n`,
    );
    chmodSync(join(folder, "node_modules/.bin", name), 0o755);
  }
  for (const name of ["effect", "@effect", "@types", "typescript"])
    link(join(here, "node_modules", name), name);
  for (const name of ["product", "database"])
    link(join(process.env.EFFECT_PACKAGES ?? join(here, "packages"), name), `@agent-kit/${name}`);
  git("init", "-q", "-b", "main");
  git("config", "gc.auto", "0");
  git("config", "maintenance.auto", "false");
  git("add", "-A");
  // Makes effect.json and the table.
  await made.standard("--write");
  made.merge();
  return made;
}
/** A copy to change. */
export function copyOf(product: Folder) {
  const folder = mkdtempSync(join(tmpdir(), "kit-notes-"));
  cpSync(product.folder, folder, { recursive: true, verbatimSymlinks: true });
  return at(folder);
}

export type Change = (product: Folder) => void;
export type Settings = {
  map?: Line[];
  old?: string[];
  plain?: Record<string, string>;
  wrongImports?: string[];
  places?: string;
  ownEdge?: string | string[];
};
export const settings = (product: Folder, by: (now: Settings) => Settings) =>
  product.edit("standard.json", (text) => JSON.stringify(by(JSON.parse(text))));
export const line = (product: Folder, one: Line) =>
  settings(product, (now) => ({ ...now, map: [...(now.map ?? []), one] }));
export const add =
  (path: string, code: string): Change =>
  ({ edit }) =>
    edit(path, (text) => `${text}\n${code}\n`);
export const notes = "src/notes.ts";
export const work = "const work = Effect.fail('no' as const);\n";
/** What the standard says about a copy with one change. */
export async function judged(product: Folder, change: Change, ...more: string[]) {
  await using copy = copyOf(product);
  change(copy);
  return await copy.standard(...more);
}
/** One test for each mistake, and one for each good change. */
export function cases(
  product: () => Folder,
  mistakes: Record<string, [RegExp, Change]>,
  good: Record<string, Change> = {},
) {
  for (const [name, [expected, change]] of Object.entries(mistakes))
    test(`refuses ${name}`, async () => {
      const { passed, says } = await judged(product(), change);
      assert.match(says, expected);
      assert.equal(passed, false);
    });
  for (const [name, change] of Object.entries(good))
    test(`accepts ${name}`, async () => {
      const { passed, says } = await judged(product(), change, "--write");
      assert.ok(passed, says);
    });
}
