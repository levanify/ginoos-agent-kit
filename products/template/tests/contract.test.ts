/** What agents and Kit were promised. */
import assert from "node:assert/strict";
import { itemsOf } from "@miso-agent-stack/product";
import { checkContract } from "@miso-agent-stack/product/check";
import { Schema } from "effect";
import { afterAll, test } from "vitest";
import { must, setup, start } from "./support.ts";

const server = start({ after: afterAll });
const hasStart = Schema.is(Schema.Struct({ start: Schema.String }));

test("Kit can use every tool, and released ones stay as they are", async (t) => {
  const { connect, key } = await setup(t, server);
  const client = await connect(key);
  const { tools } = await client.listTools();
  const { resources } = await client.listResources();
  checkContract("tests/released/contract.json", { tools, resources });
});

test("Kit can start, find and open a note, and only the panel sees what is meant for it", async (t) => {
  const { connect, key, read } = await setup(t, server);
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
  const { connect, key, people } = await setup(t, server);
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
