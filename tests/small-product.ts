/** The product in docs/effect.md in a repository of its own: the smallest one that meets the standard. */
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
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
import { test } from "node:test";
import { promisify } from "node:util";
import { EFFECT } from "../scripts/lint/settings.ts";

const here = resolve(import.meta.dirname, "..");
const house = JSON.parse(readFileSync(join(here, "package.json"), "utf8"));
const flags = JSON.parse(readFileSync(join(here, "tsconfig.json"), "utf8")).compilerOptions;
export const LINT = "effect-tsgo oxlint --type-aware --type-check";
const PRODUCT = "products/notes";
export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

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
/** What the top of the repository has for every product. */
const SHARED = [
  ...[".node-version", "pnpm-workspace.yaml", "pnpm-lock.yaml", "package.json"],
  ...[".oxfmtrc.json", ".oxlintrc.json"],
  ...["scripts/imports.ts", "scripts/lint", "scripts/standard.mjs"],
];

export interface Folder extends Disposable {
  /** That of the product. The top of the repository is two above it. */
  readonly folder: string;
  readonly write: (path: string, text: string) => void;
  readonly edit: (path: string, by: (text: string) => string) => void;
  readonly remove: (path: string) => void;
  /** As if all that is here now were on `main`. */
  readonly merge: () => void;
  /** What the standard says. Empty if all is fine. */
  readonly standard: (...more: string[]) => Promise<string>;
  /** What the linter says, each as `path rule`, in the order of the paths. */
  readonly lint: () => Promise<readonly string[]>;
}
const run = promisify(execFile);
function at(top: string): Folder {
  const folder = join(top, PRODUCT);
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], {
      cwd: top,
      stdio: "pipe",
    });
  const write: Folder["write"] = (path, text) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  return {
    folder,
    write,
    edit: (path, by) => {
      const file = join(folder, path);
      const old = existsSync(file) ? readFileSync(file, "utf8") : "";
      const next = by(old);
      assert.notEqual(next, old, `nothing changed in ${path}`);
      write(path, next);
    },
    remove: (path) => rmSync(join(folder, path)),
    merge: () => {
      git("add", "-A");
      git("commit", "-qm", "all", "--no-gpg-sign");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
    },
    standard: (...more) => {
      git("add", "-A");
      const args = ["../../scripts/standard.mjs", ".", ...more];
      return run(process.execPath, args, { cwd: folder }).then(
        () => "",
        ({ stderr }: { stderr: string }) => stderr || "It failed without a word.",
      );
    },
    lint: async () => {
      const [command = "", ...args] = `${LINT} --format unix`.split(" ");
      const { stdout } = await run(join(top, "node_modules/.bin", command), args, {
        cwd: folder,
        maxBuffer: 1e9,
      }).catch((failed: { stdout: string }) => failed);
      return [...stdout.matchAll(/^([^:\n]+):.*\[Error(?:\/(.+))?\]$/gm)]
        .map(([, path, rule]) => `${path} ${rule ?? "unused"}`)
        .toSorted();
    },
    [Symbol.dispose]: () => rmSync(top, { recursive: true, force: true }),
  };
}

/** A new one, with everything on `main`. */
export async function smallProduct(): Promise<Folder> {
  const top = mkdtempSync(join(tmpdir(), "kit-notes-"));
  const made = at(top);
  for (const path of SHARED) cpSync(join(here, path), join(top, path), { recursive: true });
  writeFileSync(join(top, "effect.json"), json(EFFECT));
  writeFileSync(join(top, ".gitignore"), "node_modules\n");
  for (const [path, text] of Object.entries(FILES)) made.write(path, text);
  symlinkSync(join(here, "node_modules"), join(top, "node_modules"));
  // The packages themselves, and not their links, because those point into another folder.
  mkdirSync(join(made.folder, "node_modules/@agent-kit"), { recursive: true });
  for (const name of ["product", "database"])
    symlinkSync(join(here, "packages", name), join(made.folder, "node_modules/@agent-kit", name));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: top, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  // Git would tidy up in the background while the folder is copied.
  git("config", "gc.auto", "0");
  git("config", "maintenance.auto", "false");
  // Makes the settings of the linter and the table.
  await made.standard("--write");
  made.merge();
  return made;
}
/** A copy to change. */
export function copyOf(product: Folder): Folder {
  const top = mkdtempSync(join(tmpdir(), "kit-notes-"));
  cpSync(resolve(product.folder, "../.."), top, { recursive: true, verbatimSymlinks: true });
  return at(top);
}

export type Change = (product: Folder) => void;
type Settings = {
  map?: Line[];
  plain?: Record<string, string>;
  places?: string;
  ownEdge?: string | string[];
};
export const settings = (product: Folder, by: (now: Settings) => Settings) =>
  product.edit("standard.json", (text) => json(by(JSON.parse(text))));
export const line = (product: Folder, one: Line) =>
  settings(product, (now) => ({ ...now, map: [...(now.map ?? []), one] }));
export const add =
  (path: string, code: string): Change =>
  ({ edit }) =>
    edit(path, (text) => `${text}\n${code}\n`);
export const notes = "src/notes.ts";
/** What the standard says about a copy with one change. */
export async function judged(product: Folder, change: Change, ...more: string[]) {
  using copy = copyOf(product);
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
      assert.match(await judged(product(), change), expected);
    });
  for (const [name, change] of Object.entries(good))
    test(`accepts ${name}`, async () => {
      assert.equal(await judged(product(), change, "--write"), "");
    });
}
