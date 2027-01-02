/** catalogue.json names everything that others use, and here that is compared with what there really is. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Schema } from "effect";
import controls from "../packages/controls/package.json" with { type: "json" };
import database from "../packages/database/package.json" with { type: "json" };
import product from "../packages/product/package.json" with { type: "json" };
import testing from "../packages/testing/package.json" with { type: "json" };
import { ENDPOINTS } from "../src/server.ts";
import { gateway } from "./gateway.ts";
import { type Called, kit, names } from "./support.ts";

const hasPanel = Schema.is(Schema.Struct({ ui: Schema.Struct({ resourceUri: Schema.String }) }));
/** `UPDATE=1 node --test tests/catalogue.test.ts` writes it. What is gone then shows in the change. */
test("Every tool, address and function is in the catalogue", async (t) => {
  const { ask } = await kit(t, {}, { env: { KIT_REFERENCE_KEYS: "a".repeat(64) } });
  const answer = await ask("tools/list");
  const tools = names(answer).sort();
  const opensPanel = {
    result: { tools: answer.result.tools.filter((each: Called) => hasPanel(each._meta)) },
  };
  const functions: string[] = [];
  for (const { name, exports } of [product, database, controls, testing])
    for (const [path, entry] of Object.entries(exports)) {
      // Styles, or types alone.
      if (typeof entry === "string" || !("default" in entry)) continue;
      // Only a test runner starts these, and two of them would start the guard in the middle of this test.
      if (["./node", "./setup", "./own-temp"].includes(path)) continue;
      const from = name + path.slice(1);
      const folder = `../packages/${name.split("/")[1]}/`;
      const all = await import(new URL(entry.default, new URL(folder, import.meta.url)).href);
      functions.push(...Object.keys(all).map((each) => `${from} ${each}`));
    }
  const offered = {
    ...{ tools, endpoints: [...ENDPOINTS].sort(), functions: functions.sort() },
    commands: ["pnpm plugins"],
    panels: names(opensPanel),
  };
  if (process.env.UPDATE === "1")
    writeFileSync("catalogue.json", `${JSON.stringify(offered, null, 2)}\n`);
  assert.deepEqual(JSON.parse(readFileSync("catalogue.json", "utf8")), offered);
});

test("Kit answers its addresses and nothing else", async (t) => {
  const { env } = await kit(t, {});
  const { fetch } = gateway(env, () => {});
  const ask = async (method: string, path: string) => {
    const response = await fetch(new Request(env.KIT_ORIGIN + path, { method }));
    return response.status;
  };
  assert.equal(await ask("GET", "/healthz"), 200);
  assert.equal(await ask("GET", "/.well-known/oauth-protected-resource/mcp"), 200);
  assert.equal(await ask("POST", "/mcp"), 401);
  for (const path of ["/", "/mcp/", "/kit/mcp", "/_kit/timeline", "/healthz/mcp"])
    assert.equal(await ask("GET", path), 404, path);
});

test("The plugins hold the address and no secret", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "kit-plugins-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const url = "https://kit.example.com/mcp";
  const env = { PATH: process.env.PATH, AGENT_ACCESS_SECRET: "never-in-a-plugin" };
  execFileSync(process.execPath, ["scripts/plugins.ts", url, folder], { env });
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((each) => each.isFile())
    .map((each) => readFileSync(join(each.parentPath, each.name), "utf8"));
  assert.equal(files.filter((text) => text.includes(url)).length, 2);
  assert.ok(files.every((text) => !text.includes("never-in-a-plugin")));
});
