/** catalogue.json names everything that others use, with its tests. This compares it with what there is. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as sdk from "../dist/index.js";
import { toolNames } from "../dist/tools.js";
import { actions } from "../web/actions.ts";
import { openKanban, setup } from "./support.ts";

const json = (path: string) =>
  JSON.parse(readFileSync(new URL("../" + path, import.meta.url), "utf8"));

test("every tool, address, function, command and panel is in the catalogue", async (t) => {
  const { app, agent } = await setup(t);
  const { resources } = await agent(["read"]).rpc("resources/list");
  const db = await openKanban(t);
  const me = { id: "me", name: "Me" };
  const workspace = db.for({
    organization: "home",
    actor: me,
    members: [me],
    admin: true,
    write: true,
  });
  const there = {
    tools: toolNames,
    endpoints: app.routes
      .filter(({ method }) => method !== "ALL")
      .map(({ method, path }) => method + " " + path),
    functions: [
      ...Object.keys(sdk),
      ...["open", "for", "ping", "close"].map((name) => "Kanban." + name),
      ...Object.keys(workspace).map((name) => "workspace." + name),
      ...sdk.edit.options.map(({ shape }) => "edit " + shape.type.value),
      ...Object.keys(sdk.filters.shape).map((name) => "filter " + name),
    ],
    commands: [...Object.keys(json("package.json").bin), "agent-kanban --demo"],
    panels: [
      ...resources.map(({ name }: { name: string }) => name),
      ...actions.map((name) => "page " + name),
    ],
  };
  const catalogue = json("catalogue.json");
  assert.deepEqual(Object.keys(catalogue), Object.keys(there));
  for (const [kind, names] of Object.entries(there))
    assert.deepEqual(
      Object.keys(catalogue[kind]).sort(),
      [...names].sort(),
      kind,
    );
});
