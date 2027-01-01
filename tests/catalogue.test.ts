/** catalogue.json names everything that others use, and here that is compared with what there really is. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import catalogue from "../catalogue.json" with { type: "json" };
import database from "../packages/database/package.json" with { type: "json" };
import product from "../packages/product/package.json" with { type: "json" };
import testing from "../packages/testing/package.json" with { type: "json" };
import { ENDPOINTS } from "../src/server.ts";
import { gateway } from "./gateway.ts";
import { kit, names } from "./support.ts";

const keys = (part: object) => Object.keys(part).sort();

test("Every tool, address and function is in the catalogue", async (t) => {
  const { ask } = await kit(t, {}, { env: { KIT_REFERENCE_KEYS: "a".repeat(64) } });
  assert.deepEqual(keys(catalogue.tools), names(await ask("tools/list")).sort());
  assert.deepEqual(keys(catalogue.endpoints), [...ENDPOINTS].sort());
  const functions: string[] = [];
  for (const { name, exports } of [product, database, testing])
    for (const [path, { default: file }] of Object.entries(exports)) {
      // It has no functions, and would start the guard in the middle of this test.
      if (path === "./node") continue;
      const from = name + path.slice(1);
      const folder = `../packages/${name.split("/")[1]}/`;
      const all = await import(new URL(file, new URL(folder, import.meta.url)).href);
      functions.push(...Object.keys(all).map((each) => `${from} ${each}`));
    }
  assert.deepEqual(keys(catalogue.functions), functions.sort());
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
