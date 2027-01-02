/** The examples of docs/effect.md. An agent copies them, so they compile and meet every rule that they teach. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { copyOf, EXAMPLES, type Folder, line, smallProduct } from "./small-product.ts";

let main: Folder;
before(async () => {
  main = await smallProduct();
});
after(() => main[Symbol.dispose]());

test("every example of the guide compiles, and meets the standard", async () => {
  assert.ok(EXAMPLES.size >= 8, "the examples were not found");
  assert.equal(await main.standard(), "");
  assert.deepEqual(await main.lint(), []);
});
test("the linter sees a mistake in an example", async () => {
  using product = copyOf(main);
  product.edit("src/notes.ts", (text) => text.replace("yield* db.run(", "db.run("));
  assert.ok((await product.lint()).includes("src/notes.ts effecttsgo(floating-effect)"));
});
test("a service may send a request inside an Effect, and nowhere else", async () => {
  using product = copyOf(main);
  const asks = "export const x = (url: string) => fetch(url);\n";
  product.edit("src/settings.ts", (text) => text + asks);
  product.edit("public/state.ts", (text) => text + asks);
  product.write(
    "src/ask.ts",
    `import { Effect, Schema } from "effect";
class Gone extends Schema.TaggedError<Gone, { readonly brand: unique symbol }>()("Gone", {
  cause: Schema.Defect(),
}) {}
export const inside = (url: string) =>
  Effect.tryPromise({
    try: (signal) => fetch(url, { signal }),
    catch: (cause) => new Gone({ cause }),
  });
${asks}`,
  );
  line(product, { path: "src/ask.ts", kind: "services", holds: "asks another program" });
  await product.standard("--write");
  assert.deepEqual(await product.lint(), [
    "src/ask.ts effecttsgo(global-fetch)",
    "src/settings.ts effecttsgo(global-fetch)",
  ]);
});
test("the guide fits in one read", () => {
  assert.ok(readFileSync("docs/effect.md", "utf8").trimEnd().split("\n").length <= 200);
});
