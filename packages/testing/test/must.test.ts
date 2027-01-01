import assert from "node:assert/strict";
import { test } from "node:test";
import { must } from "../src/index.ts";

test("gives the value, also one that counts as false, and says what is missing", () => {
  for (const value of [0, "", false]) assert.equal(must(value), value);
  for (const value of [null, undefined])
    assert.throws(() => must(value, "a note"), { message: "Expected a note" });
});
