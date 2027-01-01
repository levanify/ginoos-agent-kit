#!/usr/bin/env node
/**
 * Every bug fix has a test that fails without it. This runs the tests that a change brings on the code as it was.
 *   node scripts/fails-first.ts            looks at the commits since origin/main whose subject begins with `fix`
 * One new failure is enough, because a check in it was not met, an error came or the time ran out. A test that only misses a
 * file or a function of the new code proves nothing. Where no test can show a mistake, a line in the commit says why:
 *   No failing test: the fault needs two machines
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { type Manifest, partOf } from "./parts.ts";

export interface Failure {
  /** The file and the title of the test. */
  name: string;
  message: string;
}
/** Code that a user of ours runs. A mistake elsewhere is shown by CI itself. */
const isProgram = (path: string) =>
  /\.([cm]?[jt]sx?|sql|html|css)$/.test(path) &&
  !/(^|\/)(scripts|evals|pilot|docs|\.github|examples|fixtures)\//.test(path);
const isTest = (path: string) => /(^|\/)(tests?|e2e)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
const isTestFile = (path: string) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);
/** The old code does not have what the test asks for, or the machine lacks something. */
const SAYS_NOTHING =
  /ERR_MODULE_NOT_FOUND|Cannot find (module|package)|Failed to (resolve|load)|does not provide an export|SyntaxError|ReferenceError|is not a (function|constructor)|ECONNREFUSED|Executable doesn't exist/;
export const proves = ({ message }: Failure) => !SAYS_NOTHING.test(message);

export interface Commit {
  id: string;
  subject: string;
  body: string;
}
const EXCUSE = /^No failing test:\s*(\S.+)$/m;
/** The fixes among some commits, and why some have no test. */
export function fixesIn(commits: Commit[]) {
  const fixes = commits.filter(({ subject }) => /^fix(\([^)]*\))?!?:/.test(subject));
  return {
    open: fixes.filter(({ body }) => !EXCUSE.test(body)),
    excused: fixes.flatMap(({ subject, body }) => {
      const why = EXCUSE.exec(body)?.[1];
      return why ? [`${subject}: ${why}`] : [];
    }),
  };
}

const LIMIT = 30_000;
/** Runs test files in a folder, with the runner of its part, and says what failed. */
export function failuresOf(folder: string, files: string[], manifest: Manifest): Failure[] {
  const usesVitest = { ...manifest.devDependencies, ...manifest.dependencies }.vitest;
  const into = join(mkdtempSync(join(tmpdir(), "fails-first-")), "out.json");
  const runner = usesVitest
    ? ["pnpm", "exec", "vitest", "run", ...files, "--reporter=json", `--outputFile=${into}`]
    : [
        ...[process.execPath, "--test", `--test-timeout=${LIMIT}`],
        `--test-reporter=${join(import.meta.dirname, "failures.mjs")}`,
        ...[`--test-reporter-destination=${into}`, ...files],
      ];
  const [command = "", ...words] = runner;
  // A test that hangs is a failure too. This only ends a runner that does not end it itself.
  // Inside another run Node would report to that one.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  spawnSync(command, words, { cwd: folder, env, stdio: "ignore", timeout: 300_000 });
  if (!existsSync(into)) throw Error(`The tests of ${folder} did not start: ${runner.join(" ")}`);
  const text = readFileSync(into, "utf8");
  rmSync(dirname(into), { recursive: true });
  if (!usesVitest) return text.split("\n").flatMap((line) => (line ? [JSON.parse(line)] : []));
  const { testResults } = JSON.parse(text) as {
    testResults: {
      name: string;
      message?: string;
      assertionResults: { fullName: string; status: string; failureMessages?: string[] }[];
    }[];
  };
  return testResults.flatMap(({ name, message, assertionResults }) => [
    ...(message ? [{ name, message }] : []),
    ...assertionResults
      .filter(({ status }) => status === "failed")
      .map(({ fullName, failureMessages = [] }) => ({
        name: `${posix.basename(name)}: ${fullName}`,
        message: failureMessages.join("\n"),
      })),
  ]);
}

/** What the changed tests say about the code of `base`. `install` gets a part ready there. */
export function onOldCode(
  repo: string,
  base: string,
  paths: string[],
  install: (tree: string, part: string) => void,
): Failure[] {
  const tree = join(mkdtempSync(join(tmpdir(), "before-")), "repo");
  const git = (...words: string[]) => execFileSync("git", words, { cwd: repo, stdio: "pipe" });
  git("worktree", "add", "--quiet", "--detach", tree, base);
  try {
    // The helpers of the tests come along, because the new tests use them.
    for (const path of paths.filter(isTest)) {
      mkdirSync(join(tree, dirname(path)), { recursive: true });
      cpSync(join(repo, path), join(tree, path));
    }
    const files = paths.filter((path) => isTest(path) && isTestFile(path));
    return [...Map.groupBy(files, partOf)].flatMap(([part, own]) => {
      install(tree, part);
      const manifest = JSON.parse(readFileSync(join(tree, part, "package.json"), "utf8"));
      const inside = own.map((path) => posix.relative(part, path));
      return failuresOf(join(tree, part), inside, manifest);
    });
  } finally {
    git("worktree", "remove", "--force", tree);
  }
}

function main() {
  const repo = resolve(import.meta.dirname, "..");
  const git = (...words: string[]) =>
    execFileSync("git", words, { cwd: repo, encoding: "utf8", maxBuffer: 1e9 });
  const base = git("merge-base", process.env.BASE || "origin/main", "HEAD").trim();
  // Only the commits of this change itself. A merge brings others, which were looked at before.
  const commits = git(
    "log",
    "--first-parent",
    "--no-merges",
    "--format=%H%x1f%s%x1f%b%x1e",
    `${base}..HEAD`,
  )
    .split("\x1e\n")
    .filter(Boolean)
    .map((entry) => {
      const [id = "", subject = "", body = ""] = entry.split("\x1f");
      return { id, subject, body };
    })
    .filter(({ id }) =>
      git("show", "--name-only", "--format=", id)
        .split("\n")
        .some((path) => isProgram(path) && !isTest(path)),
    );
  const { open, excused } = fixesIn(commits);
  for (const each of excused) console.log(`Without a failing test. ${each}`);
  if (!open.length) return console.log("No fix needs a proof here.");
  const paths = git("diff", "--name-only", "--diff-filter=d", base, "HEAD").split("\n");
  const failures = onOldCode(repo, base, paths, (tree, part) =>
    execFileSync(join(tree, "scripts/install.sh"), [part], { cwd: tree, stdio: "ignore" }),
  );
  const proofs = failures.filter(proves);
  for (const { name, message } of failures)
    console.log(
      `${proves({ name, message }) ? "Fails as it should" : "Proves nothing"}: ${name}\n    ${message.split("\n")[0]}`,
    );
  if (proofs.length) return console.log("\nThe tests see the mistake in the old code.");
  console.error(
    `\nNo test fails on the code as it was. Write one that does, for:\n${open.map(({ subject }) => `  ${subject}`).join("\n")}\nIf no test can show it, say why in the commit: \`No failing test: …\``,
  );
  process.exitCode = 1;
}
if (import.meta.main) main();
