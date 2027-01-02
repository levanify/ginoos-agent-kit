/** What clients have read already: the whole list of tools, and OpenAPI. `UPDATE_CONTRACT=1` writes the files again. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { checkTools } from "@miso-agent-stack/product/check";
import { test } from "vitest";
import { setup } from "./shared.ts";

const file = (name: string) => new URL("released/" + name, import.meta.url);

test("agents find the tools that they know", async (t) => {
  const { tools } = await setup(t);
  // The address of the editor changes with its page.
  const list = (await tools()).map(({ _meta: { kit, ui }, ...tool }) => ({
    ...tool,
    _meta: { kit, opensPanel: ui !== undefined },
  }));
  checkTools(file("tools.json").pathname, list);
  assert.deepEqual(list, JSON.parse(readFileSync(file("tools.json"), "utf8")));
});

test("programs find the same OpenAPI", async (t) => {
  const { app } = await setup(t);
  const { info, ...found } = await (await app.request("/v1/openapi.json")).json();
  const text = JSON.stringify({ ...found, info: { title: info.title } }, null, 2) + "\n";
  if (process.env.UPDATE_CONTRACT === "1" || !existsSync(file("openapi.json")))
    writeFileSync(file("openapi.json"), text);
  assert.deepEqual(JSON.parse(text), JSON.parse(readFileSync(file("openapi.json"), "utf8")));
});
