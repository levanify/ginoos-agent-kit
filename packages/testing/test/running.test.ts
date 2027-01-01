/** Starting a program for a test, when something else took its port first. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { atEnd } from "../src/index.ts";
import { started } from "../src/running.ts";

function starting(t: TestContext, taken: number) {
  const folder = mkdtempSync(join(tmpdir(), "taken-"));
  atEnd(t, () => rmSync(folder, { recursive: true, force: true }));
  const STARTS = join(folder, "starts");
  const ports = () => readFileSync(STARTS, "utf8").trim().split("\n");
  const file = new URL("fixtures/taken.ts", import.meta.url);
  return { ports, program: { file, database: "", env: { STARTS, TAKEN: String(taken) } } };
}

test("a program whose port was taken starts again on another one", async (t) => {
  const { ports, program } = starting(t, 1);
  const running = await started(t, program);
  assert.equal(ports().length, 2);
  assert.equal(new Set(ports()).size, 2);
  assert.equal(running.about.origin, `http://127.0.0.1:${ports()[1]}`);
});
test("one that never gets its port fails with what it said", async (t) => {
  const { ports, program } = starting(t, 9);
  await assert.rejects(started(t, program), /EADDRINUSE/);
  assert.equal(ports().length, 3);
});
