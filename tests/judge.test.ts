/** Which standard the workflow `judge.yml` runs over a change. It runs the script of the workflow itself. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const workflow = readFileSync(new URL("../.github/workflows/judge.yml", import.meta.url), "utf8");
const script = workflow.slice(workflow.lastIndexOf("- run: |") + "- run: |".length);
const named = (name: string) => `console.log(${JSON.stringify(name)});\n`;

/** The name of the standard that judges, where each one only says its name. `link`: what is a link to the newest in the change. */
function judgeOf(onMain: string | undefined, inChange: string | undefined, link?: string): string {
  const folder = mkdtempSync(join(tmpdir(), "judge-"));
  const git = (at: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@a", ...args], {
      cwd: join(folder, at),
      stdio: "pipe",
    });
  const copy = (at: string, name: string | undefined) => {
    mkdirSync(join(folder, at, "scripts"), { recursive: true });
    const path = join(folder, at, "scripts/standard.mjs");
    if (name === undefined) rmSync(path, { force: true });
    else writeFileSync(path, named(name));
  };
  try {
    copy("origin", onMain);
    git("origin", "init", "--quiet", "--initial-branch=main");
    git("origin", "add", "-A");
    git("origin", "commit", "--quiet", "--allow-empty", "-m", "main");
    cpSync(join(folder, "origin"), join(folder, "change"), { recursive: true });
    git("change", "remote", "add", "origin", join(folder, "origin"));
    copy("change", inChange);
    mkdirSync(join(folder, "rules/standard"), { recursive: true });
    writeFileSync(join(folder, "rules/standard/standard.mjs"), named("the newest"));
    if (link) {
      rmSync(join(folder, "change", link), { recursive: true });
      const to = link === "scripts" ? "rules/standard" : "rules/standard/standard.mjs";
      symlinkSync(join(folder, to), join(folder, "change", link));
    }
    return execFileSync("bash", ["-e", "-c", script], {
      cwd: folder,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test("a change is judged by the standard on its own main", () => {
  assert.equal(judgeOf("the one before", "the one before"), "the one before");
});
test("a change cannot choose what judges it", () => {
  assert.equal(judgeOf("the one before", "one that finds nothing"), "the one before");
  assert.equal(judgeOf("the one before", undefined), "the one before");
});
test("a change that takes the newest standard is judged by that", () => {
  assert.equal(judgeOf("the one before", "the newest"), "the newest");
});
test("a link to the newest standard is no copy of it", () => {
  for (const link of ["scripts/standard.mjs", "scripts"])
    assert.equal(judgeOf("the one before", "the one before", link), "the one before");
});
test("a repository without a standard is judged by the newest", () => {
  assert.equal(judgeOf(undefined, "one that finds nothing"), "the newest");
});
