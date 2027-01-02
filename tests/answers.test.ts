/**
 * Every answer of Kit, word for word as the version before Effect gave it, with what the operator and the admins read
 * about it. `UPDATE_ANSWERS=1 node --test tests/answers.test.ts` writes them again: look at each difference.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { type Handler, kit, reply, text, tool } from "./support.ts";

const FILE = new URL("./released/answers.json", import.meta.url);
const KEPT = ["allow", "content-type", "retry-after", "www-authenticate"];
const released: Record<string, unknown> = JSON.parse(readFileSync(FILE, "utf8"));
const found: Record<string, unknown> = {};
// A new version is no new answer.
const manifest: { version: string } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);
const OURS = `"name":"agent-kit","version":`;

const about = { type: "object" as const };
const odd = [
  { ...tool("plain"), title: "Plain", description: "Says it", madeUp: 1 },
  {
    ...tool("full", { reference: ["id"], requires: ["id"], actionVersion: 3 }, true),
    description: "Has everything",
    icons: [{ src: "https://example.com/a.png", sizes: ["1x1"], other: 1 }],
    inputSchema: { ...about, properties: { id: { type: "string" } }, required: ["x"], $defs: {} },
    outputSchema: { ...about, properties: {}, extra: true },
    annotations: { readOnlyHint: true, title: "T", unknownHint: 5 },
    execution: { taskSupport: "optional" },
    _meta: {
      kit: { v: 1, reference: ["id"], requires: ["id"], actionVersion: 3 },
      ui: { resourceUri: "ui://agent-notes/v1.html", prefersBorder: true },
      "ui/resourceUri": "ui://agent-notes/v1.html",
      "openai/ui": { a: 1 },
    },
  },
  { ...tool("hidden", {}, true), _meta: { kit: { v: 1 }, ui: { visibility: ["app"] } } },
  { ...tool("untold"), _meta: {} },
  tool("later", { scope: "publish" }),
];
const results: Record<string, () => Response> = {
  plain: () => reply({ ...text("done"), more: { a: 1 }, _meta: { kit: { writable: true }, x: 1 } }),
  no_content: () => reply({ structuredContent: { a: 1 } }),
  all_parts: () =>
    reply({
      content: [
        {
          type: "text",
          text: "a",
          annotations: { audience: ["user"], priority: 1 },
          _meta: { b: 1 },
        },
        { type: "image", data: "AAAA", mimeType: "image/png" },
        { type: "audio", data: "AAAA", mimeType: "audio/wav" },
        { type: "resource_link", uri: "https://example.com", name: "Link", size: 4 },
        { type: "resource", resource: { uri: "ui://x", text: "t", mimeType: "text/plain" } },
        { type: "resource", resource: { uri: "ui://x", blob: "AAAA" } },
      ],
      structuredContent: { deep: { list: [1, null, "x"] } },
      isError: false,
    }),
  odd_part: () => reply({ content: [{ type: "film", id: 1 }] }),
  not_base64: () => reply({ content: [{ type: "image", data: "*", mimeType: "image/png" }] }),
  content_is_text: () => reply({ content: "done" }),
  refused: () => reply({ ...text("Refused (conflict): no"), isError: true }),
  doubtful: () => reply({ ...text("?"), isError: true, _meta: { kit: { unconfirmed: true } } }),
  null_result: () => Response.json({ jsonrpc: "2.0", id: 1, result: null }),
  no_result: () => Response.json({ jsonrpc: "2.0", id: 1 }),
  list_result: () => Response.json({ jsonrpc: "2.0", id: 1, result: [1] }),
  other_id: () => Response.json({ jsonrpc: "2.0", id: 2, result: text("done") }),
  no_rpc: () => Response.json({ ok: true }),
  batch: () => Response.json([{ jsonrpc: "2.0", id: 1, result: text("done") }]),
  empty: () => new Response(""),
  no_body: () => new Response(null, { status: 202 }),
  page: () => new Response("<html>", { headers: { "content-type": "text/html" } }),
  no_type: () =>
    new Response(
      new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id: 1, result: text("done") })),
    ),
  invalid_params: () => wrong(-32602, "Wrong words"),
  unknown_method: () => wrong(-32601, "No such method"),
  invalid_request: () => wrong(-32600, "x".repeat(1_100)),
  broke: () => wrong(-32603, "Broke"),
  own_code: () => wrong(-32000, "Own"),
  error_without_message: () => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32602 } }),
  found: () => new Response(null, { status: 302, headers: { location: "https://example.com" } }),
  gone: () => new Response(null, { status: 404 }),
  busy: () => new Response(null, { status: 429 }),
  forbidden: () => new Response(null, { status: 403 }),
  stream: () =>
    events(
      `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: text("done") })}\n\n`,
    ),
  stream_cr: () =>
    events(`:hi\r\nid: 1\r\ndata: {"jsonrpc":"2.0",\r\ndata: "id":1,"result":{}}\r\n\r\n`),
  stream_first: () =>
    events(
      `data: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: text("first") })}\n\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: text("second") })}\n\n`,
    ),
  stream_error: () =>
    events(`data: {"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"Wrong"}}\n\n`),
  stream_empty: () => events(""),
  stream_cut: () => events(`data: {"jsonrpc":"2.0","id":1,"result":{}}`),
  stream_nonsense: () => events("data: {\n\n"),
};
const wrong = (code: number, message: string) =>
  Response.json({ jsonrpc: "2.0", id: 1, error: { code, message } });
const events = (body: string) =>
  new Response(body, { headers: { "content-type": "text/event-stream" } });

const notes: Handler = async (request) => {
  const { method, params } = (await request.json()) as {
    method: string;
    params: { name?: string; arguments?: { how?: string }; uri?: string };
  };
  if (method === "tools/list") return reply({ tools: [...odd, tool("read", {}, true)], ttlMs: 5 });
  if (method === "resources/list")
    return reply({
      resources: [
        { uri: "ui://agent-notes/v1.html", name: "Notes", madeUp: 1, _meta: { a: 1 }, size: 3 },
        { uri: "file:///x", name: "File" },
      ],
    });
  if (method === "resources/read") {
    if (params.uri === "ui://agent-notes/v1.html")
      return reply({
        contents: [
          {
            ...{ uri: params.uri, mimeType: "text/html;profile=mcp-app", madeUp: 1 },
            text: "<!doctype html><title>Notes</title>",
            _meta: { ui: { csp: { a: [] } }, "openai/ui": { b: 1 } },
          },
        ],
      });
    if (params.uri === "ui://agent-notes/blob")
      return reply({ contents: [{ uri: params.uri, blob: "AAAA" }] });
    if (params.uri === "ui://agent-notes/other")
      return reply({ contents: [{ uri: "ui://else", text: "" }] });
    return wrong(-32602, "No such view");
  }
  return (results[params.arguments?.how ?? "plain"] ?? results.plain)?.() ?? assert.fail();
};

const isSame = (name: string, now: unknown) => {
  found[name] = JSON.parse(
    JSON.stringify(now).replaceAll(`${OURS}"${manifest.version}"`, `${OURS}"as in package.json"`),
  );
  if (!process.env.UPDATE_ANSWERS) assert.deepEqual(found[name], released[name], name);
};
const shown = async (response: Response) => {
  const body = await response.text();
  const headers = Object.fromEntries([...response.headers].filter(([name]) => KEPT.includes(name)));
  let read: unknown = body;
  try {
    read = JSON.parse(body);
  } catch {}
  return { status: response.status, headers, body: read };
};
/** Who measured, and when, is another one each time. */
const steady = ({ ms, trace, at, id, ...rest }: Record<string, unknown>) => ({
  ...rest,
  measured: [typeof ms, typeof trace],
});

const start = (t: Parameters<typeof kit>[0], more: Parameters<typeof kit>[2] = {}) =>
  kit(t, { notes }, more);

test("Each way that a product answers a call, for a read and for a write", async (t) => {
  const { send, logs, reported } = await start(t);
  for (const name of ["read", "plain"])
    for (const how of Object.keys(results)) {
      const before = (await reported()).length;
      logs.length = 0;
      const answer = await shown(
        await send("tools/call", { name: `notes_${name}`, arguments: { how } }),
      );
      const actions = (await reported()).slice(before) as unknown as Record<string, unknown>[];
      isSame(`call ${name} ${how}`, {
        ...{ answer, logs: logs.map(steady), actions: actions.map(steady) },
      });
    }
});

const body = (message: unknown) => ({ body: JSON.stringify(message) });
/** Without an ID it wants no answer. */
const rpc = (method: string, params?: unknown, id: unknown = 7) =>
  body({
    jsonrpc: "2.0",
    ...(id !== null && { id }),
    method,
    ...(params !== undefined && { params }),
  });
const initialize = (protocolVersion: unknown) =>
  rpc("initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "c", version: "1" } });

const requests: Record<string, [path: string, init: RequestInit]> = {
  "tools/list": ["/mcp", rpc("tools/list", {})],
  "tools/list without params": ["/mcp", rpc("tools/list")],
  "resources/list": ["/mcp", rpc("resources/list", {})],
  "resources/read home": ["/mcp", rpc("resources/read", { uri: "ui://kit/home.html" })],
  "resources/read": ["/mcp", rpc("resources/read", { uri: "ui://kit/notes/agent-notes/v1.html" })],
  "resources/read old": ["/mcp", rpc("resources/read", { uri: "ui://agent-notes/v1.html" })],
  "resources/read blob": [
    "/mcp",
    rpc("resources/read", { uri: "ui://kit/notes/agent-notes/blob" }),
  ],
  "resources/read other": [
    "/mcp",
    rpc("resources/read", { uri: "ui://kit/notes/agent-notes/other" }),
  ],
  "resources/read refused": [
    "/mcp",
    rpc("resources/read", { uri: "ui://kit/notes/agent-notes/no" }),
  ],
  "resources/read unknown": ["/mcp", rpc("resources/read", { uri: "ui://kit/nobody/x" })],
  "resources/read nonsense": ["/mcp", rpc("resources/read", { uri: "https://example.com" })],
  "resources/templates/list": ["/mcp", rpc("resources/templates/list", {})],
  "prompts/list": ["/mcp", rpc("prompts/list", {})],
  "unknown method": ["/mcp", rpc("made/up", {})],
  ping: ["/mcp", rpc("ping")],
  "initialize 2025-11-25": ["/mcp", initialize("2025-11-25")],
  "initialize 2025-06-18": ["/mcp", initialize("2025-06-18")],
  "initialize 2024-10-07": ["/mcp", initialize("2024-10-07")],
  "initialize newer": ["/mcp", initialize("2030-01-01")],
  "initialize with an unknown header": [
    "/mcp",
    { ...initialize("2025-11-25"), headers: { "mcp-protocol-version": "2030-01-01" } },
  ],
  "text as id": ["/mcp", rpc("ping", {}, "abc")],
  notification: ["/mcp", rpc("notifications/initialized", {}, null)],
  "answer that nobody asked for": ["/mcp", body({ jsonrpc: "2.0", id: 1, result: {} })],
  "two at once": [
    "/mcp",
    body([JSON.parse(rpc("ping").body), JSON.parse(rpc("ping", {}, 8).body)]),
  ],
  "one in a list": ["/mcp", body([JSON.parse(rpc("ping").body)])],
  "101 at once": [
    "/mcp",
    body(Array.from({ length: 101 }, (_, id) => JSON.parse(rpc("ping", {}, id).body))),
  ],
  "empty list": ["/mcp", body([])],
  "no JSON": ["/mcp", { body: "{" }],
  "no body": ["/mcp", {}],
  "no message": ["/mcp", body({ hello: 1 })],
  "unknown version": [
    "/mcp",
    { ...rpc("ping"), headers: { "mcp-protocol-version": "2030-01-01" } },
  ],
  "accepts JSON only": ["/mcp", { ...rpc("ping"), headers: { accept: "application/json" } }],
  "sends text": ["/mcp", { ...rpc("ping"), headers: { "content-type": "text/plain" } }],
  GET: ["/mcp", { method: "GET" }],
  DELETE: ["/mcp", { method: "DELETE" }],
  PUT: ["/mcp", { method: "PUT" }],
  "another page": ["/mcp", { ...rpc("ping"), headers: { origin: "https://example.com" } }],
  "its own page": ["/mcp", { ...rpc("ping"), headers: { origin: "http://127.0.0.1:4600" } }],
  "nobody signed in": ["/mcp", { ...rpc("ping"), headers: { authorization: "" } }],
  health: ["/healthz", { method: "GET" }],
  "health POST": ["/healthz", {}],
  "metadata POST": ["/.well-known/oauth-protected-resource/mcp", {}],
  "metadata of nothing": ["/.well-known/oauth-protected-resource", { method: "GET" }],
  nothing: ["/", { method: "GET" }],
  "sign in": ["/access/sign-in", { method: "GET" }],
  "call without a name": ["/mcp", rpc("tools/call", {})],
  "call with a list": ["/mcp", rpc("tools/call", { name: "notes_plain", arguments: [] })],
  "call of null": ["/mcp", rpc("tools/call", { name: "notes_plain", arguments: null })],
  "call without arguments": ["/mcp", rpc("tools/call", { name: "notes_plain" })],
  "call that lacks an argument": ["/mcp", rpc("tools/call", { name: "notes_full", arguments: {} })],
  "call without the scope": ["/mcp", rpc("tools/call", { name: "notes_later" })],
  "call of a tool without contract": ["/mcp", rpc("tools/call", { name: "notes_untold" })],
  "call of a tool for the panel": ["/mcp", rpc("tools/call", { name: "notes_hidden" })],
  "call of no product": ["/mcp", rpc("tools/call", { name: "nobody_plain" })],
  "call of no tool": ["/mcp", rpc("tools/call", { name: "!" })],
  home: ["/mcp", rpc("tools/call", { name: "kit_home" })],
  "home with words": ["/mcp", rpc("tools/call", { name: "kit_home", arguments: { query: "a" } })],
  "home with too many words": [
    "/mcp",
    rpc("tools/call", { name: "kit_home", arguments: { query: "x".repeat(201) } }),
  ],
  "home with something else": [
    "/mcp",
    rpc("tools/call", { name: "kit_home", arguments: { all: 1 } }),
  ],
  "link without keys": ["/mcp", rpc("tools/call", { name: "kit_reference", arguments: {} })],
};
test("Each request that an agent or anybody else can send", async (t) => {
  const { raw, logs } = await start(t);
  for (const [name, [path, init]] of Object.entries(requests)) {
    logs.length = 0;
    isSame(name, { answer: await shown(await raw(path, init)), logs: logs.map(steady) });
  }
});

test("Each way that Agent Access can refuse", async (t) => {
  const ways: Record<string, () => Response | null> = {
    nothing: () => null,
    broken: () => new Response("oops", { status: 500 }),
    away: () => new Response(null, { status: 503 }),
    refused: () =>
      new Response('{"error":{"code":"forbidden","message":"Secret words"}}', { status: 403 }),
  };
  let given = ways.nothing;
  const { send, logs } = await start(t, { grant: () => given?.() ?? null });
  for (const [name, answer] of Object.entries(ways))
    for (const [method, params] of [
      ["tools/list", {}],
      ["resources/list", {}],
      ["resources/read", { uri: "ui://kit/notes/x" }],
      ["tools/call", { name: "notes_plain" }],
      ["tools/call", { name: "kit_home" }],
    ] as const) {
      given = answer;
      logs.length = 0;
      const what = "name" in params ? params.name : "";
      isSame(`Access ${name}: ${method} ${what}`.trim(), {
        ...{ answer: await shown(await send(method, params)), logs: logs.map(steady) },
      });
    }
});

test("Links between products", async (t) => {
  const { call, logs } = await start(t, { env: { KIT_REFERENCE_KEYS: "ab".repeat(32) } });
  const asked: [string, object][] = [
    ["kit_reference", {}],
    ["kit_reference", { tool: "notes_full", locator: {} }],
    ["kit_reference", { tool: "notes_full", locator: { other: "1" } }],
    ["kit_reference", { tool: "notes_full", locator: { id: "" } }],
    ["kit_reference", { tool: "notes_full", locator: { id: "1" }, more: 1 }],
    ["kit_reference", { tool: "notes_plain", locator: { id: "1" } }],
    ["kit_reference", { tool: "nobody_full", locator: { id: "1" } }],
    ["kit_resolve", {}],
    ["kit_resolve", { reference: "kitref.v1." }],
    ["kit_resolve", { reference: `kitref.v1.${"A".repeat(60)}` }],
  ];
  for (const [at, [name, args]] of asked.entries()) {
    logs.length = 0;
    isSame(`link ${at} ${name}`, { answer: await call(name, args), logs: logs.map(steady) });
  }
  const { result } = await call("kit_reference", { tool: "notes_full", locator: { id: "1" } });
  assert.deepEqual(Object.keys(result.structuredContent), ["reference"]);
  isSame("link opened", await call("kit_resolve", result.structuredContent));
});

test.after(() => {
  if (process.env.UPDATE_ANSWERS) writeFileSync(FILE, `${JSON.stringify(found, null, 1)}\n`);
  else assert.deepEqual(Object.keys(released).sort(), Object.keys(found).sort());
});
