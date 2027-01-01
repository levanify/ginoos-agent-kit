/**
 * Gives one run of tests a temporary folder of its own, and removes it with all that tests and the programs they
 * killed left in it. `tests` of `./vitest` has it. Another Vitest takes this file
 * as `globalSetup`, and Node with `--test-global-setup`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const before = process.env.TMPDIR;
let folder: string | undefined;

export function setup() {
  folder = mkdtempSync(join(tmpdir(), "tests-"));
  // `tmpdir()` reads it, and every process that starts after this gets it.
  process.env.TMPDIR = folder;
}
export function teardown() {
  if (before === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = before;
  if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}
export { setup as globalSetup, teardown as globalTeardown };
