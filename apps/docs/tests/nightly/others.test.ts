/** What depends on releases and on other websites, so that it cannot stop a pull request: pnpm test:nightly */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "vitest";
import { root } from "../../scripts/catalogue.ts";

for (const [name, ...args] of [
  ["every other website that a page links to still answers", "links.ts"],
  ["nothing has a newer release", "versions.ts", "--check"],
  ["the reference is what the releases offer", "reference.ts", "--released", "--check"],
  ["the benchmarks are those of the releases", "benchmarks.ts", "--check"],
] as const)
  test(name, () => {
    const [script, ...flags] = args;
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [`scripts/${script}`, ...flags],
      // These are about other websites. So they do not get the setting that keeps tests from the internet.
      { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } },
    );
    assert.equal(status, 0, `${stdout}${stderr}`);
  });
