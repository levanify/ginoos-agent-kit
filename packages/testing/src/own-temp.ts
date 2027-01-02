/**
 * Gives one run of tests a temporary folder of its own, and removes it with all that tests and the programs they
 * killed left in it, also when the run is stopped with Ctrl-C or by `timeout`. `tests` of `./vitest` has it. Another
 * Vitest takes this file as `globalSetup`, and Node with `--test-global-setup`.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const before = process.env.TMPDIR;
let folder: string | undefined;

function remove() {
  if (folder) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}
export function setup() {
  folder = mkdtempSync(join(tmpdir(), "tests-"));
  // `tmpdir()` reads it, and every process that starts after this gets it.
  process.env.TMPDIR = folder;
  // Who is stopped in the middle does not come to the end below.
  process.once("exit", remove);
}
export function teardown() {
  if (before === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = before;
  process.off("exit", remove);
  remove();
}
export { setup as globalSetup, teardown as globalTeardown };
