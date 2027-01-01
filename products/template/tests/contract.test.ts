/** What agents, Kit and programs were promised, and that all of it is listed. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { itemsOf } from "@agent-kit/product";
import { checkContract } from "@agent-kit/product/check";
import { Schema } from "effect";
import { must, setup } from "./support.ts";

const root = new URL("../", import.meta.url);
const hasPanel = Schema.is(Schema.Struct({ resourceUri: Schema.String }));
const hasStart = Schema.is(Schema.Struct({ start: Schema.String }));

test("Kit can use every tool, and released ones stay as they are", async (t) => {
  const { connect, key } = await setup(t);
  const client = await connect(key);
  const { tools } = await client.listTools();
  const { resources } = await client.listResources();
  checkContract("tests/released/contract.json", { tools, resources });
});

/** `pnpm test:update` writes it. What is gone then shows in the change. */
test("everything that others can call is in the catalogue", async (t) => {
  const { routes, connect, key } = await setup(t);
  const { tools } = await (await connect(key)).listTools();
  const all = [...(routes.open ?? []), ...routes.routes].flatMap(({ methods, path }) =>
    (methods.length > 5 ? ["ALL"] : methods).map((method) => `${method} ${path}`),
  );
  const opensPanel = tools.filter(({ _meta }) => hasPanel(_meta?.ui));
  const names = (found: string[]) => [...new Set(found)].sort();
  const offered = {
    tools: names(tools.map(({ name }) => name)),
    endpoints: names(all),
    panels: names(opensPanel.map(({ name }) => name)),
  };
  const file = new URL("catalogue.json", root);
  if (process.env.UPDATE_CONTRACT === "1")
    writeFileSync(file, `${JSON.stringify(offered, null, 2)}\n`);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), offered);
});

test("Kit can start, find and open a note, and only the panel sees what is meant for it", async (t) => {
  const { connect, key, read } = await setup(t);
  const client = await connect(key);
  const { tools } = await client.listTools();
  const start = tools.find(({ _meta }) => hasStart(_meta?.kit));
  await client.callTool({ name: must(start).name, arguments: {} });
  const found = await client.callTool({ name: "list_notes", arguments: { text: "untitled" } });
  const [item] = itemsOf(found._meta);
  const { tool, arguments: given } = must(item).open;
  const opened = await client.callTool({ name: tool, arguments: given });
  assert.deepEqual(opened._meta?.kit, { writable: true });
  const reader = await connect(read);
  assert.deepEqual((await reader.callTool({ name: tool, arguments: given }))._meta?.kit, {
    writable: false,
  });
  const hidden = tools.filter(({ _meta }) =>
    JSON.stringify(_meta?.ui)?.includes('"visibility":["app"]'),
  );
  assert.deepEqual(
    hidden.map(({ name }) => name),
    ["view_note"],
  );
});

test("an unknown tool or panel, and a call that makes no sense, are refused", async (t) => {
  const { connect, key, people } = await setup(t);
  const client = await connect(key);
  await assert.rejects(client.callTool({ name: "delete_note", arguments: {} }), /no such tool/);
  await assert.rejects(
    client.readResource({ uri: "ui://agent-notes/old.html" }),
    /no such resource/,
  );
  assert.deepEqual(people.actions, []);
  const answer = await client.callTool({
    name: "read_note",
    arguments: { note: "my secret title" },
  });
  assert.match(JSON.stringify(answer.content), /Refused \(invalid\)/);
  assert.partialDeepStrictEqual(people.actions, [
    { action: "read_note", outcome: "refused", item: undefined },
  ]);
  assert.doesNotMatch(JSON.stringify(people.actions), /secret/);
});

test("the guides name only files that exist", () => {
  for (const guide of ["AGENTS.md", "docs/new-product.md"]) {
    if (!existsSync(new URL(guide, root))) continue; // The second one goes with the first release.
    const text = readFileSync(new URL(guide, root), "utf8");
    const paths = [...text.matchAll(/`((?:src|public|tests|docs|pilot|scripts)\/[\w./-]+)`/g)];
    assert.deepEqual(
      paths.map(([, path = ""]) => path).filter((path) => !existsSync(new URL(path, root))),
      [],
    );
  }
});
