/** catalogue.json lists all that others can call. The names come from the code, so nothing can be forgotten. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as client from "../src/client.ts";
import { Database } from "../src/database.ts";
import { application } from "../src/http.ts";
import * as schema from "../src/schema.ts";
import { organizations, temporary } from "./crew.ts";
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

test("the catalogue has every endpoint", () => {
  const { routes } = application(new Database(":memory:"), "http://localhost");
  const offered = routes
    // Those with a star stand in front of others, or refuse what is not there.
    .filter(({ method, path }) => method !== "ALL" && !path.endsWith("*"))
    .map(({ method, path }) => `${method} ${path}`);
  same("endpoints", offered);
});

test("the catalogue has everything that the package exports", () => {
  const views = read("src/views.tsx").matchAll(
    /^export (?:const|function) (\w+)/gm,
  );
  const modules: Record<string, string[]> = {
    ".": Object.keys(client),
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

test("the catalogue has every command and what comes after it", (t) => {
  const CRM_DB = join(temporary(t), "crm.sqlite");
  new Database(CRM_DB).close();
  const commands = Object.entries<string>(manifest.scripts).flatMap(
    ([name, script]) => {
      const file = /^node dist\/src\/(\w+)\.js/.exec(script)?.[1];
      if (!file) return [];
      if (!/parseArgs/.test(read(`src/${file}.ts`))) return [`pnpm ${name}`];
      const { stderr } = run(file, ["unknown"], { CRM_DB });
      const after = [...stderr.matchAll(/^ {2}([a-z]+)(?: [A-Z]|$)/gm)];
      return after.map(([, word]) => `pnpm ${name} ${word}`);
    },
  );
  same("commands", commands);
});
