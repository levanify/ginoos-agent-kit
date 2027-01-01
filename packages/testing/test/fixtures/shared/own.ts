import assert from "node:assert/strict";
import { test } from "vitest";

test("good: keeps what the group names, and has its own setup too", () => {
  assert.equal(process.env.PRODUCT_ORIGIN, "https://product.example");
  assert.equal(process.env.OPENAI_API_KEY, undefined);
  assert.equal(process.env.TEST_FIRST, "ran");
});
