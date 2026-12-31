/**
 * catalogue.json lists everything that others can call, with the tests that fail when it breaks. Here it is compared
 * with what the code offers. scripts/standard.mjs checks that the tests exist.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import catalogue from "../catalogue.json" with { type: "json" };
import manifest from "../package.json" with { type: "json" };
import { createClient } from "../src/client.ts";
import { origin, setup } from "./support.ts";

const same = (kind: keyof typeof catalogue, found: string[]) =>
  assert.deepEqual(
    Object.keys(catalogue[kind]).sort(),
    [...new Set(found)].sort(),
    `List it under ${kind} in catalogue.json, with a test that fails when it breaks`,
  );

test("every tool, panel and address is in the catalogue", async (t) => {
  const { app, tools } = await setup(t);
  const offered = await tools();
  same(
    "tools",
    offered.map(({ name }) => name),
  );
  same(
    "panels",
    offered.filter(({ _meta }) => _meta.ui).map(({ name }) => name),
  );
  // Hono lists what runs before every request in the same way as the addresses, with a star.
  const addresses = app.routes.filter(({ path }) => !path.endsWith("*"));
  same(
    "endpoints",
    addresses.map(({ method, path }) => (method === "ALL" ? "POST" : method) + " " + path),
  );
});

test("every export of the package, method of the client and command is in the catalogue", async () => {
  const exported = await Promise.all(
    Object.entries(manifest.exports).map(async ([path, file]) =>
      Object.keys(await import("../" + file)).map((name) => manifest.name + path.slice(1) + " " + name),
    ),
  );
  const methods = Object.keys(createClient({ origin, token: "" }));
  same("functions", [
    ...exported.flat(),
    ...methods.map((name) => `${manifest.name} createClient().${name}`),
  ]);
  // The other scripts are for work on this repository.
  const commands = Object.entries(manifest.scripts).filter(([, run]) => /^node (src|examples)\//.test(run));
  same(
    "commands",
    commands.map(([name]) => "pnpm " + name),
  );
});
