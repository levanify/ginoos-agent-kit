import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JOBS_STEP } from "../src/effect/index.ts";
import { openDatabase } from "../src/index.ts";
import { atEnd, isServer, newUrl } from "./effect-support.ts";

const CHILD = fileURLToPath(new URL("alive-child.ts", import.meta.url));
/** One that does not end by itself is stopped, which shows as a signal. */
async function endOf(...args: string[]) {
  const child = spawn(process.execPath, [CHILD, ...args], {
    stdio: ["ignore", "ignore", "inherit"],
    timeout: 90_000,
  });
  return once(child, "exit");
}
async function newFolder(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), "alive-"));
  atEnd(t, () => rm(folder, { recursive: true, force: true }));
  return folder;
}

test("A program that does not close its database ends by itself", async (t) => {
  const folder = await newFolder(t);
  const left = join(folder, "left");
  assert.deepEqual(await endOf(left, "killed"), [null, "SIGKILL"]);
  const places = ["memory:", join(folder, "new"), left];
  if (isServer) places.push(await newUrl(t));
  const ends = await Promise.all(places.map((place) => endOf(place)));
  for (const end of ends) assert.deepEqual(end, [0, null]);
});

test("A program with jobs that does not close ends by itself, but not before the job at work is saved", async (t) => {
  const kept = [join(await newFolder(t), "new")];
  if (isServer) kept.push(await newUrl(t));
  const ends = await Promise.all(["memory:", ...kept].map((place) => endOf(place, "jobs")));
  for (const end of ends) assert.deepEqual(end, [0, null]);
  for (const url of kept) {
    const migrations = ["CREATE TABLE a (b text)", JOBS_STEP];
    const db = await openDatabase({ url, name: "alive", migrations });
    atEnd(t, () => db.close());
    const done = await db.all("SELECT b FROM a ORDER BY b");
    assert.deepEqual(done, [{ b: "job of 10" }, { b: "job of 3000" }]);
    const states = await db.all("SELECT DISTINCT state FROM agent_jobs");
    assert.deepEqual(states, [{ state: "completed" }]);
  }
});
