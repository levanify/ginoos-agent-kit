/** catalogue.json lists all that others can call. The names come from the code, so nothing can be forgotten. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as client from "../src/client.ts";
import { application } from "../src/http.ts";
import { kinds } from "../src/model.ts";
import * as effect from "../src/effect.ts";
import * as schema from "../src/schema.ts";
import { database, organizations } from "./crew.ts";
import { run } from "./shell.ts";

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const catalogue = JSON.parse(read("catalogue.json"));
const manifest = JSON.parse(read("package.json"));
const same = (kind: string, names: string[]) =>
  assert.deepEqual(Object.keys(catalogue[kind]).sort(), names.sort());

test("the catalogue has every tool and panel", async (t) => {
  const { access, agent } = await organizations(t);
  const team = access.organization("Team");
  const kit = { personal: false };
  const alex = agent(access.person("Alex", team), team, { kit });
  const { tools } = await alex.rpc("tools/list");
  same(
    "tools",
    tools.map(({ name }) => name),
  );
  const opens = tools.filter(({ _meta }) => _meta.ui !== undefined);
  same(
    "panels",
    opens.map(({ name }) => name),
  );
});

test("the catalogue has every endpoint", async (t) => {
  const { routes } = application(await database(t), "http://localhost");
  const offered = routes
    // MCP is a POST. Every other method only hears that.
    .filter(({ method, path }) => path !== "/mcp" || method === "POST")
    .map(({ method, path }) => `${method} ${path}`)
    // Each kind of record has its own route to write it.
    .map((route) =>
      kinds.reduce(
        (all, kind) => all.replace(`/v1/${kind}`, "/v1/:kind"),
        route,
      ),
    );
  same("endpoints", [...new Set(offered)]);
});

test("the catalogue has everything that the package exports", () => {
  const views = read("src/views.tsx").matchAll(
    /^export (?:const|function) (\w+)/gm,
  );
  const modules: Record<string, string[]> = {
    ".": Object.keys(client),
    "./effect": Object.keys(effect),
    "./schema": Object.keys(schema),
    "./react": [...views].map(([, name = ""]) => name),
  };
  assert.deepEqual(
    Object.keys(manifest.exports).sort(),
    Object.keys(modules).sort(),
  );
  const methods = Object.getOwnPropertyNames(client.CrmClient.prototype)
    .filter((name) => name !== "constructor")
    .map((name) => `agent-crm-sdk CrmClient.${name}`);
  same("functions", [
    ...methods,
    ...Object.entries(modules).flatMap(([path, names]) =>
      names.map((name) => `${path.replace(".", "agent-crm-sdk")} ${name}`),
    ),
  ]);
});

test("the catalogue has every command and what comes after it", () => {
  const commands = Object.entries<string>(manifest.scripts).flatMap(
    ([name, script]) => {
      const file = /^node dist\/src\/(\w+)\.js/.exec(script)?.[1];
      if (!file) return [];
      if (!/parseArgs/.test(read(`src/${file}.ts`))) return [`pnpm ${name}`];
      const { stderr } = run(file, ["unknown"], {});
      const after = [...stderr.matchAll(/^ {2}([a-z]+)(?: [A-Z]|$)/gm)];
      return after.map(([, word]) => `pnpm ${name} ${word}`);
    },
  );
  same("commands", commands);
});
