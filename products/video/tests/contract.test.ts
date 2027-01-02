/** What agents, Kit and programs were promised. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checkContract } from "@miso-agent-stack/product/check";
import { must } from "@miso-agent-stack/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { test } from "vitest";
import { z } from "zod";
import { setup } from "./shared.ts";
import { bearer, has, options } from "./support.ts";

const root = new URL("../", import.meta.url);

test("Kit can work with every tool, and a released one stays as it is or gets a higher actionVersion", async (t) => {
  const { tools, resources, call, key } = await setup(t);
  const offered = { tools: await tools(), resources: await resources() };
  checkContract(fileURLToPath(new URL("kit-contract.json", import.meta.url)), offered);

  assert.equal(
    offered.tools.filter(({ _meta }) => _meta.kit.home).length,
    1,
    "One tool lists recent work",
  );
  assert.equal(offered.tools.filter(({ _meta }) => _meta.ui).length, 1, "One tool opens the panel");
  for (const { name, inputSchema, annotations, _meta } of offered.tools) {
    const { start, retry, reference } = _meta.kit;
    const inputs = Object.keys(inputSchema.properties);
    assert.ok(!(annotations.readOnlyHint && annotations.destructiveHint), name);
    assert.equal(retry === "key", inputs.includes("operationKey"), name + " and its operationKey");
    for (const field of reference ?? []) assert.ok(inputSchema.required.includes(field), name);
    if (start !== undefined) assert.equal((await call(key, name, {})).isError, false, name);
  }
});

test("the panel calls exactly the tools that Kit offers to panels", async (t) => {
  const { tools, panel } = await setup(t);
  const source = readFileSync(new URL("public/panel.ts", root), "utf8");
  const called = (await tools())
    .filter(({ name }) => source.includes(`"${name}"`))
    .map(({ name }) => name);
  const offered = (await tools()).filter(({ _meta }) => _meta.kit.panel).map(({ name }) => name);
  assert.deepEqual(called.sort(), offered.sort());
  assert.doesNotMatch(await panel(), /^\s*import /m, "Its sandbox loads nothing");
});

test("an MCP client finds the tools it may use and shares its work with REST", async (t) => {
  const { app, key, read, sdk } = await setup(t);
  for (const token of [read, key]) {
    const client = new Client({ name: "test-agent", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(options.resource), {
        fetch: async (url, init) => app.request(url.toString(), init),
        requestInit: { headers: bearer(token) },
      }),
    );
    try {
      const names = (await client.listTools()).tools.map((tool) => tool.name);
      assert.ok(names.includes("open_video") && names.includes("read_video"));
      assert.equal(names.includes("cut_video"), token === key);
      const [panel] = (await client.listResources()).resources;
      const { contents } = await client.readResource({ uri: must(panel, "the panel").uri });
      assert.equal(contents[0]?.mimeType, "text/html;profile=mcp-app");
      if (token === key) {
        const made = await client.callTool({
          name: "create_video",
          arguments: { title: "Shared" },
        });
        assert.ok(!made.isError);
        assert.equal((await sdk.list())[0]?.title, "Shared");
      }
    } finally {
      await client.close();
    }
  }
});

test("Kit can start, find and open a video, and learns that a stale request is not lost access", async (t) => {
  const { key, read, call } = await setup(t);
  await call(key, "create_video", {});
  const found = await call(key, "list_videos", { text: "Untitled" });
  const { items } = z
    .object({
      items: z.array(
        z.object({
          ...{ id: z.string(), title: z.string(), type: z.string(), at: z.iso.datetime() },
          open: z.object({ tool: z.string(), arguments: z.record(z.string(), z.string()) }),
        }),
      ),
    })
    .parse(found._meta?.kit);
  const { id, open } = must(items[0], "the new video");
  const opened = await call(key, open.tool, open.arguments);
  has(must(opened.structuredContent), { project: { id } });
  assert.deepEqual(JSON.parse(must(opened.content[0]?.text)), opened.structuredContent);

  const stale = await call(key, "render_video", { video: id, revision: 2 });
  assert.equal(stale.isError, true);
  assert.deepEqual(stale._meta?.kit, { refused: "request" });
  const gone = await call(read, "read_video", { video: crypto.randomUUID() });
  assert.equal(gone.isError, true);
  assert.equal(gone._meta, undefined);
});

test("a wrong input is a mistake of the caller, over MCP as over HTTP", async (t) => {
  const { key, call, send, sdk } = await setup(t);
  const { id: video } = await sdk.create();
  const wrong = { revision: 1, operations: [{ op: "remove" }] };
  const answer = await call(key, "cut_video", { video, ...wrong });
  assert.equal(answer.isError, true);
  assert.deepEqual(
    answer._meta?.kit,
    { refused: "request" },
    "Or a panel thinks that it lost access",
  );
  const response = await send(key, "POST", `/videos/${video}/cuts`, wrong);
  const { error } = z
    .object({ error: z.object({ message: z.string() }) })
    .parse(await response.json());
  assert.equal(response.status, 400);
  assert.equal(answer.content[0]?.text, "Refused (invalid): " + error.message);
});
