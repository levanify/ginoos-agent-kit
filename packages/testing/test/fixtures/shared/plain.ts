import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, vi } from "vitest";

test("bad: reaches out and hides it", () => fetch("https://service.example").catch(() => {}));
test("good: has no setting of this computer", () => {
  assert.equal(process.env.PRODUCT_ORIGIN, undefined);
  assert.equal(process.env.OPENAI_API_KEY, undefined);
});
test("good: leaves a file behind", () => writeFileSync(join(tmpdir(), "left"), ""));
const clock = Date.now;
test("good: stops the clock, and puts a spy in", () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(2);
  vi.stubEnv("LEFT", "behind");
  assert.notEqual(Date.now, clock);
  assert.equal(Math.random(), 2);
});
test("good: finds nothing of the test before", () => {
  assert.equal(Date.now, clock);
  assert.notEqual(Math.random(), 2);
  assert.equal(process.env.LEFT, undefined);
});
