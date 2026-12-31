/** The examples of docs/effect.md. An agent copies them, so they compile and meet every rule that they teach. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { EXAMPLES, smallProduct } from "./small-product.ts";

test("every example of the guide compiles, and meets the standard", async () => {
  await using product = await smallProduct();
  assert.ok(EXAMPLES.size >= 8, "the examples were not found");
  const { passed, says } = await product.standard();
  assert.ok(passed, says);
  assert.deepEqual(await product.typecheck(), []);
});
test("the type check sees a mistake in an example", async () => {
  await using product = await smallProduct();
  product.edit("src/notes.ts", (text) => text.replace("yield* db.run(", "db.run("));
  assert.match((await product.typecheck()).join("\n"), /notes\.ts.*floatingEffect/);
});
test("the guide fits in one read", () => {
  assert.ok(readFileSync("docs/effect.md", "utf8").trimEnd().split("\n").length <= 200);
});
