/** What `pnpm new` leaves behind has to be a product that meets everything that this one does. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";

const root = new URL("../../", import.meta.url).pathname;
/** As on GitHub, but without the mark of this run, or `node --test` in there would run nothing. */
const { NODE_TEST_CONTEXT: _, ...rest } = process.env;
const env = { ...rest, CI: "true" };

function copy(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "new-product-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const run = (command: string, ...args: string[]) =>
    execFileSync(command, args, { cwd: folder, encoding: "utf8", stdio: "pipe", env });
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    ...{ cwd: root, encoding: "utf8" },
  });
  for (const path of files.split("\n"))
    if (path && existsSync(join(root, path))) cpSync(join(root, path), join(folder, path));
  run("git", "init", "--quiet", "--initial-branch", "main");
  run("git", "remote", "add", "origin", folder);
  run("git", "add", "--all");
  run(
    "git",
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "--quiet",
    "--message",
    "x",
  );
  run("pnpm", "install", "--frozen-lockfile", "--prefer-offline");
  return { folder, run };
}

for (const [name, item, ...options] of [
  ["invoices", "invoice", "--title", "Client invoices", "--port", "4630"],
  ["replies", "reply"],
] as const)
  test(`pnpm new ${name} makes a product that passes its own check`, (t) => {
    const { folder, run } = copy(t);
    run("pnpm", "new", name, ...options);
    assert.match(run("pnpm", "check"), /pass \d{2,}[\s\S]*fail 0/);
    const files = run("git", "ls-files", "--deduplicate").split("\n");
    for (const path of files) {
      if (
        !path ||
        /^(vendor|LICENSE|pnpm-lock|scripts\/(standard|bench))/.test(path) ||
        !existsSync(join(folder, path))
      )
        continue;
      const text = readFileSync(join(folder, path), "utf8");
      assert.doesNotMatch(text, /(?<![a-z])notes?(?![a-z])|Notes?(?![a-z])|only-template|pnpm new/, path);
      if (options.length) assert.doesNotMatch(text, /4700/, path);
    }
    const contract = JSON.parse(readFileSync(join(folder, "tests/released/contract.json"), "utf8"));
    assert.ok(Object.hasOwn(contract, `read_${item}`));
    if (options.length)
      assert.match(
        readFileSync(join(folder, "src/product.ts"), "utf8"),
        /title: "Client invoices",\s+port: 4630/,
      );
  });

/** Words that the packages, Effect or SQL use too, beside those of the code. */
for (const name of ["commands", "layers", "locks", "positions", "prints", "sites"])
  test(`pnpm new ${name} is not mixed up with what is called so already`, (t) => {
    const { run } = copy(t);
    run("pnpm", "new", name);
    run("pnpm", "typecheck");
    const tests = ["actions", "contract", "state", "store"].map((each) => `tests/${each}.test.ts`);
    assert.match(run("node", "--test", ...tests), /pass \d{2,}[\s\S]*fail 0/);
  });

test("pnpm new refuses a name that Agent Kit or the code could not use", (t) => {
  const { run } = copy(t);
  for (const name of ["Client-Invoices", "", "pages", "version", "cases", "groups"])
    assert.throws(() => run("pnpm", "new", name), /Use one word|uses the word|is a word of/, name);
  assert.equal(run("git", "status", "--porcelain"), "");
});
