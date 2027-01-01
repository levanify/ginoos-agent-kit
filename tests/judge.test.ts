/** Which rules the workflow `judge.yml` runs over a change. It runs the script of the workflow itself. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const workflow = readFileSync(new URL("../.github/workflows/judge.yml", import.meta.url), "utf8");
const script = workflow.slice(workflow.lastIndexOf("- run: |") + "- run: |".length);
/** A program that only says its name and what it looks at, and refuses a folder with a file `wrong`. */
const named = (name: string) =>
  `import { existsSync } from "node:fs";
const folder = process.argv[2];
const wrong = folder.startsWith("--") ? folder.slice(2) : folder + "/wrong";
console.log(${JSON.stringify(name)}, folder);
process.exitCode = existsSync(wrong) ? 1 : 0;\n`;

/** What the judge says about a change with these files, and whether it lets the change pass. */
function judge(files: Record<string, string>, links: Record<string, string> = {}) {
  const folder = mkdtempSync(join(tmpdir(), "judge-"));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  };
  const git = (at: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@a", ...args], {
      cwd: join(folder, at),
      stdio: "pipe",
    });
  try {
    write("rules/scripts/standard.mjs", named("main"));
    write("rules/scripts/borders.ts", named("borders of main"));
    write("rules/scripts/changed.ts", named("jobs of main"));
    write("origin/README.md", "before");
    git("origin", "init", "--quiet", "--initial-branch=main");
    git("origin", "add", "-A");
    git("origin", "commit", "--quiet", "-m", "main");
    git(".", "clone", "--quiet", "origin", "change");
    for (const [path, text] of Object.entries(files)) write(`change/${path}`, text);
    for (const [path, to] of Object.entries(links))
      symlinkSync(join(folder, to), join(folder, "change", path));
    const { status, stdout } = spawnSync("bash", ["-e", "-c", script], {
      cwd: folder,
      encoding: "utf8",
    });
    return { passes: status === 0, says: stdout.trim().split("\n") };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** What the two that look at the whole change say after the standard. */
const WHOLE = ["borders of main change", "jobs of main --lost"];
test("a change is judged by the standard of `main`, whatever it brings itself", () => {
  const own = { "scripts/standard.mjs": named("one that finds nothing") };
  assert.deepEqual(judge(own), { passes: true, says: ["main change", ...WHOLE] });
  assert.deepEqual(judge({}, { scripts: "rules/scripts" }).says, ["main change", ...WHOLE]);
  assert.deepEqual(judge({ ...own, wrong: "" }), {
    passes: false,
    says: ["main change", ...WHOLE],
  });
});
test("a change that takes a job away is stopped, also when all else is fine", () => {
  // The stand-in looks for a file with the name of its flag.
  assert.deepEqual(judge({ lost: "" }), { passes: false, says: ["main change", ...WHOLE] });
});
test("Kit, each product and each app are judged, and one that fails stops the change", () => {
  const change = {
    "products/crm/package.json": "{}",
    "products/crm/wrong": "",
    "products/mail/package.json": "{}",
    "products/gone/README.md": "",
    "apps/docs/package.json": "{}",
  };
  assert.deepEqual(judge(change), {
    passes: false,
    says: [
      "main change",
      "main change/products/crm",
      "main change/products/mail",
      "main change/apps/docs",
      ...WHOLE,
    ],
  });
});
