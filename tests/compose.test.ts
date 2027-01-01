/** Compose calls the volumes after the folder unless the file has a name. Then a product that moved would start empty. */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

/** Office had a name before it moved. Another one would leave its volumes behind. */
const OWN: Record<string, string> = { office: "agent-office" };
// Whoever copies the template has a folder of their own.
for (const product of readdirSync("products").filter((name) => name !== "template")) {
  const file = `products/${product}/compose.yaml`;
  if (!existsSync(file)) continue;
  const text = readFileSync(file, "utf8");
  if (/^volumes:/m.test(text))
    test(`${product} finds its volumes in every folder`, () => {
      assert.match(text, new RegExp(`^name: ${OWN[product] ?? `agent-${product}-sdk`}$`, "m"));
    });
}
