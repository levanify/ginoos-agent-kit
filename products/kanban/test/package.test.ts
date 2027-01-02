import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const root = new URL("../", import.meta.url);

test("the example of the README runs", () => {
  const example = fileURLToPath(new URL("examples/team.mjs", root));
  const said = execFileSync(process.execPath, [example], { encoding: "utf8" });
  assert.match(said, /Repair checkout on mobile/);
});
