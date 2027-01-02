/** Databases that people have already filled must open with every later version. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import { STEPS } from "../src/schema.ts";

test("no released step was changed", () => {
  const file = new URL("released/steps.json", import.meta.url);
  const released: string[] = JSON.parse(readFileSync(file, "utf8"));
  const now = STEPS.map((step) => createHash("sha256").update(step).digest("hex").slice(0, 16));
  assert.deepEqual(
    now.slice(0, released.length),
    released,
    "Databases that ran this step do not run it again. Undo the change, and add a step at the end. " +
      "Only if it was never released, take it out of tests/released/steps.json.",
  );
  if (process.env.UPDATE_CONTRACT === "1") writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
  else assert.deepEqual(released, now, "There is a new step. Run `pnpm test:update`.");
});
