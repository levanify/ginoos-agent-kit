/** What `pnpm new` leaves behind has to be a product that meets everything that this one does. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atEnd } from "@agent-kit/testing";
import { type TestContext, test } from "vitest";

/** The whole repository, because a product is made beside the template and uses the shared packages. */
const root = new URL("../../../../", import.meta.url).pathname;
/** As on GitHub, but without the marks of this run, or Vitest in there would take itself for a part of it. */
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(VITEST|TEST$|FORCE_COLOR$)/.test(name)),
  ),
  ...{ CI: "true", NO_COLOR: "1" },
};

function copy(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "new-product-"));
  atEnd(t, () => rmSync(folder, { recursive: true, force: true }));
  const runIn =
    (cwd: string) =>
    (command: string, ...args: string[]) =>
      execFileSync(command, args, { cwd: join(folder, cwd), encoding: "utf8", stdio: "pipe", env });
  const run = runIn(".");
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    ...{ cwd: root, encoding: "utf8", maxBuffer: 1e9 },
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
  return { folder, run, make: runIn("products/template"), runIn };
}

for (const [name, item, ...options] of [
  ["invoices", "invoice", "--title", "Client invoices", "--port", "4630"],
  ["replies", "reply"],
] as const)
  test(`pnpm new ${name} makes a product that passes its own check`, (t) => {
    const { folder: repository, make, runIn } = copy(t);
    make("pnpm", "new", name, ...options);
    const folder = join(repository, "products", name);
    const run = runIn(`products/${name}`);
    assert.match(run("pnpm", "check"), /Tests +\d{2,} passed \(\d+\)/);
    const files = run("git", "ls-files", "--deduplicate").split("\n");
    for (const path of files) {
      if (!path || /^LICENSE/.test(path) || !existsSync(join(folder, path))) continue;
      const text = readFileSync(join(folder, path), "utf8");
      assert.doesNotMatch(
        text,
        /(?<![a-z])notes?(?![a-z])|Notes?(?![a-z])|only-template|pnpm new/,
        path,
      );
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
for (const name of ["layers", "prints"])
  test(`pnpm new ${name} is not mixed up with what is called so already`, (t) => {
    const { make, runIn } = copy(t);
    make("pnpm", "new", name);
    const run = runIn(`products/${name}`);
    run("pnpm", "lint");
    const tests = ["actions", "contract", "state", "store"].map((each) => `tests/${each}.test.ts`);
    assert.match(run("pnpm", "test", ...tests), /Tests +\d{2,} passed \(\d+\)/);
  });

test("pnpm new refuses a name that Agent Kit or the code could not use", (t) => {
  const { run, make } = copy(t);
  for (const name of ["Client-Invoices", "", "pages", "version", "cases", "groups"])
    assert.throws(() => make("pnpm", "new", name), /Use one word|uses the word|is a word of/, name);
  assert.equal(run("git", "status", "--porcelain"), "");
});
