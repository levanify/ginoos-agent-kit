/** Starting a program for a test, when something else took its port first. */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { atEnd, freePort } from "../src/index.ts";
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
test("it does so too when the program says it in words of its own", async (t) => {
  const { ports, program } = starting(t, 1);
  const env = { ...program.env, WORDS: "Somebody is here already. Is it running twice?" };
  await started(t, { ...program, env });
  assert.equal(new Set(ports()).size, 2);
});
test("nobody gets the same port twice", async () => {
  const ports = new Set<number>();
  // Of 22,000 ports, 600 by chance have the same one twice, but for once in 3,000 times.
  for (let n = 0; n < 600; n++) ports.add(await freePort());
  assert.equal(ports.size, 600);
});
test("one that never gets its port fails with what it said", async (t) => {
  const { ports, program } = starting(t, 9);
  await assert.rejects(started(t, program), /EADDRINUSE/);
  assert.equal(ports().length, 3);
});
