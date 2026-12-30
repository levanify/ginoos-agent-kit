import assert from "node:assert/strict";
import { test } from "node:test";
import { gateway } from "../src/server.ts";
import {
  endpoint,
  products,
  publicTools,
  productSession,
} from "../src/products.ts";
import { contractOf, createMemory } from "../src/contract.ts";
import { panel } from "../src/views.ts";
import { connectAccess } from "@agent-access/client";
import { serve } from "@hono/node-server";
import { once } from "node:events";

const env = {
  AGENT_ACCESS_ID: "project_front",
  AGENT_ACCESS_SECRET: "development",
  AGENT_ACCESS_URL: "https://access.example.com",
  KIT_ORIGIN: "https://kit.example.com",
  OFFICE_MCP: "https://office.example.com/mcp",
};
test("Only trusted distinct service URLs are allowed", () => {
  for (const url of [
    "https://example.com/mcp?secret=key",
    "https://name:password@example.com/mcp",
    "https://example.com/mcp#x",
    "http://office.example.com/mcp",
    "file:///tmp/mcp",
  ]) {
    assert.throws(() => endpoint(url));
  }
  assert.equal(
    endpoint("http://127.0.0.1:4600/mcp"),
    "http://127.0.0.1:4600/mcp",
  );
  assert.throws(() => gateway({ ...env, OFFICE_MCP: env.KIT_ORIGIN + "/mcp" }));
  assert.throws(() =>
    gateway({ ...env, KIT_ORIGIN: env.KIT_ORIGIN + "/prefix" }),
  );
  assert.throws(() => products({}));
  assert.throws(() => products({ ...env, SITES_MCP: env.OFFICE_MCP }));
});
test("Clients discover one OAuth audience with read and write scopes", async () => {
  const handle = gateway(env);
  const metadata = await handle(
    new Request(env.KIT_ORIGIN + "/.well-known/oauth-protected-resource/mcp"),
  );
  assert.deepEqual(await metadata.json(), {
    authorization_servers: [env.AGENT_ACCESS_URL],
    resource: env.KIT_ORIGIN + "/mcp",
    scopes_supported: ["read", "write"],
    bearer_methods_supported: ["header"],
  });
  const request = (headers?: HeadersInit) =>
    handle(new Request(env.KIT_ORIGIN + "/mcp", { method: "POST", headers }));
  const response = await request();
  assert.equal(response.status, 401);
  assert.match(
    response.headers.get("www-authenticate")!,
    /kit.example.com\/.well-known\/oauth-protected-resource\/mcp/,
  );
  assert.equal(
    (await request({ origin: "https://another.example.com" })).status,
    403,
  );
});
const tool = (name: string, kit: object = {}, more: object = {}) => ({
  name,
  inputSchema: { type: "object" as const },
  _meta: { kit: { v: 1, ...kit }, ...more },
});
test("Tools get the name of their product, and its panel keeps the plain names", () => {
  const names = (tools: ReturnType<typeof publicTools>) =>
    tools.map(({ name, _meta }) => [name, _meta?.ui]);
  const app = { visibility: ["app"] };
  assert.deepEqual(
    names(
      publicTools("office", [
        tool("share"),
        tool("edit", { panel: true }),
        tool("load", {}, { ui: app }),
      ]),
    ),
    [
      ["office_share", undefined],
      ["office_edit", undefined],
      ["edit", app],
      ["load", app],
    ],
  );
  const [shown, other] = publicTools("tables", [
    tool("read_base"),
    tool("edit_base"),
  ]);
  assert.match(
    (shown!._meta!.ui as { resourceUri: string }).resourceUri,
    /^ui:\/\/kit\/tables\//,
  );
  assert.deepEqual(other!._meta, {});
  const [publish] = publicTools("sites", [
    tool("publish_site", { requires: ["version"] }),
  ]);
  assert.deepEqual(publish!.inputSchema.required, ["version"]);
  assert.throws(() =>
    publicTools("office", [
      tool("open", {}, { ui: { resourceUri: "ui://agent-sites/view" } }),
    ]),
  );
});
test("Only tools whose contract Kit knows are offered", () => {
  assert.equal(contractOf({ ...tool("a"), _meta: undefined }), undefined);
  assert.equal(contractOf(tool("a", { v: 2 })), undefined);
  assert.equal(contractOf(tool("a", { later: "field" }))?.scope, "write");
  const reads = { ...tool("a"), annotations: { readOnlyHint: true } };
  assert.equal(contractOf(reads)?.scope, "read");
});
test("Panel preferences retain the product's sandbox and private metadata", () => {
  const csp = { connectDomains: [], resourceDomains: [] };
  const view = panel({
    uri: "ui://office/view",
    text: "hello",
    _meta: { private: true, ui: { csp } },
  });
  assert.equal(view.text, "hello");
  assert.equal(view._meta.private, true);
  assert.equal(view._meta.ui.csp, csp);
  assert.equal(view._meta.ui.preferredDisplayMode, "fullscreen");
});
test("A failed product leaves healthy results usable. Product calls receive only the delegated credential", async (t) => {
  const received: (string | null)[] = [];
  const service = serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (req) => {
      received.push(req.headers.get("authorization"));
      if (new URL(req.url).pathname === "/sites")
        return new Response(null, { status: 503 });
      const { method } = (await req.json()) as { method: string };
      const result =
        method === "tools/list"
          ? {
              tools: [
                tool("open"),
                { ...tool("unregistered"), _meta: undefined },
              ],
            }
          : {
              content: [{ type: "text", text: "Edited" }],
              _meta: { private: "panel only" },
            };
      return Response.json({ jsonrpc: "2.0", id: 1, result });
    },
  });
  t.after(() => {
    service.close();
  });
  await once(service, "listening");
  const address = service.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const configured = products({
    OFFICE_MCP: base + "/office",
    SITES_MCP: base + "/sites",
  });
  let denied = false;
  const access = connectAccess(
    {
      url: env.AGENT_ACCESS_URL,
      id: env.AGENT_ACCESS_ID,
      secret: env.AGENT_ACCESS_SECRET,
    },
    {
      fetch: async (url, init) => {
        assert.equal(url, env.AGENT_ACCESS_URL + "/v1/delegate");
        const { token, resource } = JSON.parse(String(init?.body));
        assert.equal(token, "original");
        assert.ok([...configured.values()].includes(resource));
        return denied
          ? Response.json({ error: { code: "forbidden" } }, { status: 403 })
          : Response.json({
              scopes: ["read", "write"],
              personal: false,
              token: "pass-" + new URL(resource).pathname.slice(1),
            });
      },
    },
  );
  const session = productSession(
    access,
    { token: "original", connection: "con_1" },
    configured,
    new AbortController().signal,
    createMemory(),
  );
  const list = () =>
    session.collect(async (_, p) => (await p.tools()).map((t) => t.name));
  assert.deepEqual(await list(), { absent: ["sites"], items: ["open"] });
  const office = await session.connect("office");
  const result = await office!.call("edit", {});
  assert.deepEqual(result._meta, { private: "panel only" });
  assert.deepEqual(received.sort(), [
    "Bearer pass-office",
    "Bearer pass-office",
    "Bearer pass-sites",
  ]);
  denied = true;
  assert.deepEqual(await list(), { absent: [], items: [] });
  assert.equal(await session.connect("office"), undefined);
  assert.equal(received.length, 3);
});

test("Streamed product replies can be split across chunks and include progress", async (t) => {
  const service = serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (req) => {
      const rpc = (await req.json()) as { method: string };
      const result =
        rpc.method === "tools/list"
          ? {
              tools: ["search", "feed"].map((name) => ({
                ...tool(name),
                annotations: { readOnlyHint: name === "search" },
              })),
            }
          : { content: [{ type: "text", text: "Résumé 年" }] };
      const body = new TextEncoder().encode(
        'data: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: ' +
          JSON.stringify({ jsonrpc: "2.0", id: 1, result }) +
          "\n\n",
      );
      return new Response(
        new ReadableStream({
          start(controller) {
            for (const byte of body) controller.enqueue(Uint8Array.of(byte));
            controller.close();
          },
        }),
        { headers: { "Content-Type": "text/event-stream; charset=utf-8" } },
      );
    },
  });
  t.after(() => {
    service.close();
  });
  await once(service, "listening");
  const address = service.address();
  assert.ok(address && typeof address === "object");
  const access = connectAccess(
    {
      url: env.AGENT_ACCESS_URL,
      id: env.AGENT_ACCESS_ID,
      secret: env.AGENT_ACCESS_SECRET,
    },
    {
      fetch: async () =>
        Response.json({ token: "pass", scopes: ["read"], personal: false }),
    },
  );
  const configured = products({
    BRAIN_MCP: "http://127.0.0.1:" + address.port + "/mcp",
  });
  const session = productSession(
    access,
    { token: "token", connection: "con_1" },
    configured,
    new AbortController().signal,
    createMemory(),
  );
  const brain = await session.connect("brain");
  assert.ok(brain);
  assert.deepEqual(
    (await brain.tools()).map((t) => t.name),
    ["search"],
  );
  const answer = await brain.call("search", {});
  assert.deepEqual(answer.content, [{ type: "text", text: "Résumé 年" }]);
  assert.deepEqual(answer._meta, { kit: { writable: false } });
});

test("A work grant cannot open Memory", async () => {
  const access = connectAccess(
    {
      url: env.AGENT_ACCESS_URL,
      id: env.AGENT_ACCESS_ID,
      secret: env.AGENT_ACCESS_SECRET,
    },
    {
      fetch: async () =>
        Response.json({ token: "pass", scopes: ["read"], personal: false }),
    },
  );
  const session = productSession(
    access,
    { token: "token", connection: "con_1" },
    products({ MEMORY_MCP: "https://memory.example.com/mcp" }),
    new AbortController().signal,
    createMemory(),
  );
  assert.equal(await session.connect("memory"), undefined);
});

test("every supported singleton and composite installation has exactly its selected targets", () => {
  const names = [
    "crm",
    "kanban",
    "office",
    "sites",
    "tables",
    "whiteboard",
    "video",
    "brain",
    "memory",
  ];
  for (let mask = 1; mask < 512; mask++) {
    const expected = names.filter((_, i) => mask & (1 << i));
    const env = Object.fromEntries(
      expected.map((name) => [
        name.toUpperCase() + "_MCP",
        "https://" + name + ".example.com/mcp",
      ]),
    );
    assert.deepEqual(Array.from(products(env).keys()), expected);
  }
});
