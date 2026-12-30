/** What agents, Kit and programs were promised. HTTP, OpenAPI and MCP must offer the same. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { z } from "zod";
import { bearer, must, options, setup, type Tool } from "./support.ts";

const root = new URL("../", import.meta.url);

test("HTTP, OpenAPI and MCP offer the same actions with the same scope", async (t) => {
  const { app, tools } = setup(t);
  const spec = z
    .object({
      paths: z.record(
        z.string(),
        z.record(z.string(), z.object({ operationId: z.string(), "x-agent-scope": z.string() })),
      ),
    })
    .parse(await (await app.request("/v1/openapi.json")).json());
  const described = Object.entries(spec.paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(([method, { operationId: name, "x-agent-scope": scope }]) => ({
      ...{ name, scope },
      route: method.toUpperCase() + " " + path.replace(/\{(\w+)\}/g, ":$1"),
    })),
  );
  for (const prefix of ["/v1", "/api"]) {
    const served = app.routes
      .filter(({ method, path }) => method !== "ALL" && path.startsWith(prefix + "/videos"))
      .map(({ method, path }) => method + " " + path.slice(prefix.length));
    // These two are for the browser only: agents must not give access.
    const browser = ["GET", "POST", "DELETE"].map((method) => method + " /videos/:video/sharing");
    browser.push("GET /videos/:video/preview");
    assert.deepEqual(
      served.sort(),
      [...described.map(({ route }) => route), ...(prefix === "/api" ? browser : [])].sort(),
    );
  }
  const bytes = ["download_video", "upload_media", "download_source", "download_media"];
  assert.deepEqual(
    (await tools()).map(({ name, _meta }) => [name, _meta.kit.scope]).sort(),
    described
      .filter(({ name }) => !bytes.includes(name))
      .map(({ name, scope }) => [name, scope])
      .sort(),
  );
});

test("Kit can rely on what every tool says about itself", async (t) => {
  const { tools, call, key } = setup(t);
  const all = await tools();
  assert.equal(all.filter(({ _meta }) => _meta.kit.home).length, 1, "One tool lists recent work");
  assert.equal(all.filter(({ _meta }) => _meta.ui).length, 1, "One tool opens the panel");
  for (const { name, inputSchema, annotations, _meta } of all) {
    const { scope, home, start, retry, reference } = _meta.kit;
    const inputs = Object.keys(inputSchema.properties);
    assert.equal(annotations.readOnlyHint, scope === "read", name);
    assert.ok(!(annotations.readOnlyHint && annotations.destructiveHint), name);
    if (home) assert.ok(scope === "read" && inputs.includes(home.search), name);
    if (retry) assert.equal(scope, "write", name);
    assert.equal(retry === "key", inputs.includes("operationKey"), name + " and its operationKey");
    for (const field of reference ?? []) assert.ok(inputSchema.required.includes(field), name);
    if (start !== undefined) assert.equal((await call(key, name, {})).isError, false, name);
  }
});

test("the panel calls exactly the tools that Kit offers to panels", async (t) => {
  const { tools } = setup(t);
  const panel = readFileSync(new URL("public/panel.ts", root), "utf8");
  const called = (await tools()).filter(({ name }) => panel.includes(`"${name}"`)).map(({ name }) => name);
  const offered = (await tools()).filter(({ _meta }) => _meta.kit.panel).map(({ name }) => name);
  assert.deepEqual(called.sort(), offered.sort());
});

/** Name, version and fingerprint of the input and the Kit contract of each released tool. */
const file = new URL("fixtures/released-tools.json", import.meta.url);
const released = z.record(z.string(), z.object({ version: z.int(), shape: z.string() }));
const fingerprint = ({ inputSchema, _meta: { kit } }: Tool) => {
  const { actionVersion: version = 1, ...contract } = kit;
  const sorted = (_: string, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value;
  const text = JSON.stringify({ inputSchema, contract }, sorted);
  return { version, shape: createHash("sha256").update(text).digest("hex").slice(0, 16) };
};

test("a released tool stays as it is, or gets a higher actionVersion", async (t) => {
  const { tools } = setup(t);
  const before = released.parse(JSON.parse(readFileSync(file, "utf8")));
  const now = Object.fromEntries((await tools()).map((tool) => [tool.name, fingerprint(tool)]));
  for (const [name, old] of Object.entries(before)) {
    const tool = must(now[name], `the released tool ${name}. Agents call it by this name, so keep it.`);
    if (tool.shape !== old.shape)
      assert.ok(tool.version > old.version, `${name} changed. Undo it, or raise its kit.actionVersion.`);
  }
  if (process.env.RELEASE_TOOLS) writeFileSync(file, JSON.stringify(now, null, 2) + "\n");
  else assert.deepEqual(now, before, "Run RELEASE_TOOLS=1 node --test tests/contract.test.ts");
});

test("the guide for agents names only files that exist", () => {
  const guide = readFileSync(new URL("AGENTS.md", root), "utf8");
  const paths = [...guide.matchAll(/`((?:src|public|tests|docs)\/[\w./-]+)`/g)].map(([, path = ""]) => path);
  assert.ok(paths.length > 10);
  assert.deepEqual(
    paths.filter((path) => !existsSync(new URL(path, root))),
    [],
  );
});

test("the documentation names every tool", async (t) => {
  const { tools } = setup(t);
  const guide = readFileSync(new URL("docs/api.md", root), "utf8");
  const missing = (await tools()).filter(({ name }) => !guide.includes("`" + name + "`"));
  assert.deepEqual(missing, [], "Add it to the table in docs/api.md");
});

test("an MCP client finds the tools it may use and shares its work with REST", async (t) => {
  const { app, key, read, sdk } = setup(t);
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
        const made = await client.callTool({ name: "create_video", arguments: { title: "Shared" } });
        assert.ok(!made.isError);
        assert.equal((await sdk.list())[0]?.title, "Shared");
      }
    } finally {
      await client.close();
    }
  }
});

test("Kit can start, find and open a video, and learns that a stale request is not lost access", async (t) => {
  const { key, read, call } = setup(t);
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
  assert.partialDeepStrictEqual(must(opened.structuredContent), { project: { id } });
  assert.deepEqual(JSON.parse(must(opened.content[0]?.text)), opened.structuredContent);

  const stale = await call(key, "render_video", { video: id, revision: 2 });
  assert.equal(stale.isError, true);
  assert.deepEqual(stale._meta?.kit, { refused: "request" });
  const gone = await call(read, "read_video", { video: crypto.randomUUID() });
  assert.equal(gone.isError, true);
  assert.equal(gone._meta, undefined);
});

test("a wrong input is a mistake of the caller, over MCP as over HTTP", async (t) => {
  const { key, call, send, sdk } = setup(t);
  const { id: video } = await sdk.create();
  const wrong = { revision: 1, operations: [{ op: "remove" }] };
  const answer = await call(key, "cut_video", { video, ...wrong });
  assert.equal(answer.isError, true);
  assert.deepEqual(answer._meta?.kit, { refused: "request" }, "Or a panel thinks that it lost access");
  const response = await send(key, "POST", `/videos/${video}/cuts`, wrong);
  const { error } = z.object({ error: z.object({ message: z.string() }) }).parse(await response.json());
  assert.equal(response.status, 400);
  assert.equal(answer.content[0]?.text, "Refused (invalid): " + error.message);
});
