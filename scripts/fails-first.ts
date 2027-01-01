#!/usr/bin/env node
/**
 * Every bug fix has a test that fails without it. This runs the tests that a change brings on the code as it was.
 *   node scripts/fails-first.ts            looks at the commits since origin/main whose subject begins with `fix`
 *   node scripts/fails-first.ts --parts    only lists the parts that have such a fix. CI gives each a job of its own
 *   PART=products/crm node scripts/fails-first.ts    only the fixes of that part
 * Each fix needs one new failure in a part that it changes, because a check in it was not met, an error came or the time ran out. A test that only misses a
 * file or a function of the new code proves nothing. Where no test can show a mistake, a line in the commit says why:
 *   No failing test: the fault needs two machines
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { isShared, type Manifest, partOf } from "./parts.ts";

export interface Failure {
  /** The folder of the part that the test belongs to. */
  part?: string;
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
  /ERR_MODULE_NOT_FOUND|Cannot find (module|package)|Failed to (resolve|load)|does not provide an export|SyntaxError|ReferenceError|is not a (function|constructor)|ECONNREFUSED|Executable doesn't exist|No test suite found/;
export const proves = ({ message }: Failure) => !SAYS_NOTHING.test(message);

export interface Commit {
  id: string;
  subject: string;
  body: string;
  paths: string[];
}
const EXCUSE = /^No failing test:\s*(\S.+)$/m;
const isFix = (subject: string) => /^fix(\([^)]*\))?!?:/.test(subject);
/** The fixes among some commits, and why some have no test. */
export function fixesIn(commits: Commit[]) {
  const fixes = commits.filter(({ subject }) => isFix(subject));
  return {
    open: fixes.filter(({ body }) => !EXCUSE.test(body)),
    excused: fixes.flatMap(({ subject, body }) => {
      const why = EXCUSE.exec(body)?.[1];
      return why ? [`${subject}: ${why}`] : [];
    }),
  };
}

/** The fixes that no failing test speaks for, in a part that they change. What is shared may have its test at the top. */
export const unproven = (fixes: Commit[], proofs: Failure[]) =>
  fixes.filter(({ paths }) => {
    const parts = new Set(paths.filter((path) => isProgram(path) && !isTest(path)).map(partOf));
    return !proofs.some(
      ({ part = "." }) => parts.has(part) || (part === "." && [...parts].some(isShared)),
    );
  });
/** The tests that can speak for some fixes: those that came with them, or else all that changed in their parts. */
export const testsFor = (fixes: Commit[], changed: string[]) => {
  const files = changed.filter((path) => isTest(path) && isTestFile(path));
  return files.filter((file) =>
    fixes.some(({ paths }) => {
      const own = files.filter((path) => paths.includes(path));
      if (own.length) return own.includes(file);
      const parts = paths.map(partOf);
      return parts.includes(partOf(file)) || (partOf(file) === "." && parts.some(isShared));
    }),
  );
};

/** Each fix belongs to one part, the first that it changes. A change can have more fixes than one job has time for. */
export const byPart = (fixes: Commit[]) =>
  Map.groupBy(fixes, ({ paths }) =>
    partOf(paths.find((path) => isProgram(path) && !isTest(path)) ?? "."),
  );

const LIMIT = 30_000;
/** Runs test files in a folder, and says what failed. A part with both runners has files for each. */
export function failuresOf(folder: string, files: string[], manifest: Manifest): Failure[] {
  const hasVitest = !!{ ...manifest.devDependencies, ...manifest.dependencies }.vitest;
  const isForNode = (file: string) =>
    !hasVitest || readFileSync(join(folder, file), "utf8").includes('"node:test"');
  return [...Map.groupBy(files, isForNode)].flatMap(([forNode, own]) =>
    failuresWith(!forNode, folder, own),
  );
}
function failuresWith(usesVitest: boolean, folder: string, files: string[]): Failure[] {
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

/**
 * What these tests say about the code of `base`. `helpers` come along, all from the commit `from`, or as they are now.
 * `install` gets a part ready there.
 */
export function onOldCode(
  repo: string,
  base: string,
  helpers: string[],
  tests: string[],
  install: (tree: string, part: string) => void,
  from?: string,
): Failure[] {
  const tree = join(mkdtempSync(join(tmpdir(), "before-")), "repo");
  const git = (...words: string[]) => execFileSync("git", words, { cwd: repo, stdio: "pipe" });
  git("worktree", "add", "--quiet", "--detach", tree, base);
  try {
    for (const path of [...helpers.filter(isTest), ...tests]) {
      mkdirSync(join(tree, dirname(path)), { recursive: true });
      if (from) execFileSync("git", ["checkout", "--quiet", from, "--", path], { cwd: tree });
      else cpSync(join(repo, path), join(tree, path));
    }
    return [...Map.groupBy(tests, partOf)].flatMap(([part, own]) => {
      // A part that is new has no old code.
      if (!existsSync(join(tree, part, "package.json"))) return [];
      install(tree, part);
      const manifest = JSON.parse(readFileSync(join(tree, part, "package.json"), "utf8"));
      const inside = own.map((path) => posix.relative(part, path));
      return failuresOf(join(tree, part), inside, manifest).map((each) => ({ ...each, part }));
    });
  } finally {
    git("worktree", "remove", "--force", tree);
    rmSync(dirname(tree), { recursive: true, force: true });
  }
}

function main() {
  const repo = resolve(import.meta.dirname, "..");
  const git = (...words: string[]) =>
    execFileSync("git", words, { cwd: repo, encoding: "utf8", maxBuffer: 1e9 });
  const base = git("merge-base", process.env.BASE || "origin/main", "HEAD").trim();
  // A product that moves in brings the commits of its old repository. Those do not come after the first one of this.
  const first = git("rev-list", "--first-parent", "--max-parents=0", "HEAD").trim();
  const isOurs = (id: string) =>
    spawnSync("git", ["merge-base", "--is-ancestor", first, id], { cwd: repo }).status === 0;
  const differs = new Set(git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n"));
  const commits = git("log", "--no-merges", "--format=%H%x1f%s%x1f%b%x1e", `${base}..HEAD`)
    .split("\x1e\n")
    .filter(Boolean)
    .map((entry) => {
      const [id = "", subject = "", body = ""] = entry.split("\x1f");
      return { id, subject, body };
    })
    .filter(({ id, subject }) => isFix(subject) && isOurs(id))
    .map((each) => ({
      ...each,
      paths: git("show", "--name-only", "--format=", each.id).split("\n").filter(Boolean),
    }))
    // What no longer differs is in `main` already, by another commit.
    .filter(({ paths }) =>
      paths.some((path) => isProgram(path) && !isTest(path) && differs.has(path)),
    );
  const { PART } = process.env;
  const { open, excused } = fixesIn(PART ? (byPart(commits).get(PART) ?? []) : commits);
  // Not on the standard output, where CI reads the list.
  for (const each of excused) console.error(`Without a failing test. ${each}`);
  if (process.argv.includes("--parts"))
    return console.log(JSON.stringify([...byPart(open).keys()].sort()));
  if (!open.length) return console.log("No fix needs a proof here.");
  const paths = git("diff", "--name-only", "--diff-filter=d", base, "HEAD").split("\n");
  const install = (tree: string, part: string) => {
    execFileSync(join(tree, "scripts/install.sh"), [part], { cwd: tree, stdio: "ignore" });
    // Some tests read the page or the program that `pnpm test` builds before it starts them.
    const { scripts }: Manifest = JSON.parse(
      readFileSync(join(tree, part, "package.json"), "utf8"),
    );
    if (/\bbuild\b/.test(scripts?.test ?? ""))
      execFileSync("pnpm", ["run", "build"], { cwd: join(tree, part), stdio: "ignore" });
  };
  const said = (failures: Failure[]) => {
    for (const { name, message } of failures)
      console.log(
        `${proves({ name, message }) ? "Fails as it should" : "Proves nothing"}: ${name}\n    ${message.split("\n")[0]}`,
      );
    return failures.filter(proves);
  };
  // When the tests have another runner by now, or names that came later, they cannot start on the code of `base`.
  // The tests as they came with the fix, on the code right before it, can.
  const missing = unproven(
    open,
    said(onOldCode(repo, base, paths, testsFor(open, paths), install)),
  ).filter((fix) => {
    const own = git("show", "--name-only", "--diff-filter=d", "--format=", fix.id).split("\n");
    const tests = testsFor([fix], own);
    if (!tests.length) return true;
    console.log(`\nOn the code right before: ${fix.subject}`);
    const proofs = said(onOldCode(repo, `${fix.id}^`, own, tests, install, fix.id));
    return unproven([fix], proofs).length > 0;
  });
  if (!missing.length) return console.log("\nThe tests see each mistake in the old code.");
  console.error(
    `\nNo test fails on the code as it was. Write one that does, for:\n${missing.map(({ subject }) => `  ${subject}`).join("\n")}\nIf no test can show it, say why in the commit: \`No failing test: …\``,
  );
  process.exitCode = 1;
}
if (import.meta.main) main();
