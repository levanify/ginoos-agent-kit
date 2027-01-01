/** Two copies of these libraries do not know each other: a service of one Effect is missing in the other, and a hook of a second React throws. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parse } from "yaml";

const { snapshots } = parse(readFileSync("pnpm-lock.yaml", "utf8")) as {
  snapshots: Record<string, unknown>;
};
const ONCE = /^(effect|@effect\/(?!tsgo)[^@]+|react|react-dom)@/;
test("there is one copy of Effect and of React", () => {
  const found = Map.groupBy(
    Object.keys(snapshots).filter((key) => ONCE.test(key)),
    (key) => key.slice(0, key.indexOf("@", 1)),
  );
  assert.ok(found.has("effect"));
  for (const [name, copies] of found)
    assert.deepEqual(copies, [copies[0]], `${name} is there more than once`);
});
