import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { nameOf, SDKS } from "../.vitepress/sdks.ts";
import { checkout } from "../scripts/catalogue.ts";
import { isHere, read } from "./site.ts";

const rows = read("reference/settings.md")
  .split("\n")
  .flatMap((line) => {
    const id = SDKS.find((one) => line.startsWith(`| ${nameOf(one).replace("Agent ", "")} |`));
    return id
      ? [{ id, settings: [...line.matchAll(/`([A-Z][A-Z_]+)`/g)].map(([, name]) => name) }]
      : [];
  });

test("the page of settings has every SDK once", () => {
  assert.deepEqual(rows.map(({ id }) => id).sort(), [...SDKS].sort());
});
test("every setting on that page is one that the product reads", () => {
  const unknown = rows
    .filter(({ id }) => isHere(id))
    .flatMap(({ id, settings }) =>
      settings.filter((name = "") => {
        // Kit is at the top, and the products below it have settings of their own.
        const files = ["--", ".", ":!products", ":!apps"];
        return spawnSync("git", ["-C", checkout(id), "grep", "-qwF", name, ...files]).status !== 0;
      }),
    );
  assert.deepEqual(unknown, []);
});
