import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { atEnd, isServer, newUrl } from "./effect-support.ts";

const CHILD = fileURLToPath(new URL("alive-child.ts", import.meta.url));
/** Ends about ten seconds after its last work. One that does not end by itself is stopped, which shows as a signal. */
async function endOf(...args: string[]) {
  const child = spawn(process.execPath, [CHILD, ...args], { stdio: "inherit", timeout: 90_000 });
  return once(child, "exit");
}

test("A program that does not close its database ends by itself", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "alive-"));
  atEnd(t, () => rm(folder, { recursive: true, force: true }));
  const left = join(folder, "left");
  assert.deepEqual(await endOf(left, "killed"), [null, "SIGKILL"]);
  const places = ["memory:", join(folder, "new"), left];
  if (isServer) places.push(await newUrl(t));
  const ends = await Promise.all(places.map((place) => endOf(place)));
  for (const end of ends) assert.deepEqual(end, [0, null]);
});
