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
test("standard/effect.json is what the standard writes for the example", async () => {
  await using product = await smallProduct();
  const [kept, made] = ["standard/effect.json", `${product.folder}/effect.json`].map((path) =>
    readFileSync(path, "utf8"),
  );
  assert.equal(kept, made);
});
test("the type check sees a mistake in an example", async () => {
  await using product = await smallProduct();
  product.edit("src/notes.ts", (text) => text.replace("yield* db.run(", "db.run("));
  assert.match((await product.typecheck()).join("\n"), /notes\.ts.*floatingEffect/);
});
test("a service may send a request inside an Effect, and nowhere else", async () => {
  await using product = await smallProduct();
  const asks = "export const x = (url: string) => fetch(url);\n";
  product.edit("src/settings.ts", (text) => text + asks);
  product.edit("public/state.ts", (text) => text + asks);
  product.edit(
    "src/notes.ts",
    (text) =>
      `${text}export const x = (url: string) => Effect.tryPromise({ try: (signal) => fetch(url, { signal }), catch: () => new NoteNotFound({ message: "It is gone.", next: "Look again." }) });\n${asks.replace("const x", "const y")}`,
  );
  const found = await product.typecheck();
  assert.ok(
    found.every((line) => line.includes("global `fetch`")),
    found.join("\n"),
  );
  assert.deepEqual(found.map((line) => line.replace(/\(.*/s, "")).sort(), [
    "src/notes.ts",
    "src/settings.ts",
  ]);
});
test("the guide fits in one read", () => {
  assert.ok(readFileSync("docs/effect.md", "utf8").trimEnd().split("\n").length <= 200);
});
