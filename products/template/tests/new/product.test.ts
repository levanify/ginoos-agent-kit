/** What `pnpm new` leaves behind has to be a product that meets everything that this one does. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atEnd } from "@miso-agent-stack/testing";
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

test("pnpm new makes a product that passes its own check, and refuses a name that nothing could use", (t) => {
  const { folder: repository, run, make, runIn } = copy(t);
  for (const name of ["Client-Invoices", "", "pages", "version", "cases", "groups"])
    assert.throws(() => make("pnpm", "new", name), /Use one word|uses the word|is a word of/, name);
  assert.equal(run("git", "status", "--porcelain"), "");

  make("pnpm", "new", "replies", "--title", "Client replies", "--port", "4630");
  const folder = join(repository, "products/replies");
  const inside = runIn("products/replies");
  assert.match(inside("pnpm", "check"), /Tests +\d{2,} passed \(\d+\)/);
  for (const path of inside("git", "ls-files", "--deduplicate").split("\n")) {
    if (!path || /^LICENSE/.test(path) || !existsSync(join(folder, path))) continue;
    const text = readFileSync(join(folder, path), "utf8");
    const left = /(?<![a-z])notes?(?![a-z])|Notes?(?![a-z])|only-template|pnpm new|4700/;
    assert.doesNotMatch(text, left, path);
  }
  const contract = JSON.parse(readFileSync(join(folder, "tests/released/contract.json"), "utf8"));
  assert.ok(Object.hasOwn(contract, "read_reply"));
  const product = readFileSync(join(folder, "src/product.ts"), "utf8");
  assert.match(product, /title: "Client replies",\s+port: 4630/);
});
