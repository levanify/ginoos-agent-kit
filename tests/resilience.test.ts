import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { serve } from "@hono/node-server";
import { gateway } from "../src/server.ts";

type Handler = (req: Request) => Response | Promise<Response>;
async function listen(t: TestContext, fetch: Handler) {
  const service = serve({ port: 0, hostname: "127.0.0.1", fetch });
  await once(service, "listening");
  t.after(() => {
    service.close();
    if ("closeAllConnections" in service) service.closeAllConnections();
  });
  const address = service.address();
  assert.ok(address && typeof address === "object");
  return "http://127.0.0.1:" + address.port;
}
const reply = (result: object) =>
  Response.json({ jsonrpc: "2.0", id: 1, result });
const text = (value: string) => ({ content: [{ type: "text", text: value }] });

/** Kit as clients reach it, with stand-ins for Access and the products. */
async function kit(
  t: TestContext,
  services: Record<string, Handler>,
  delegate: Handler = () =>
    Response.json({
      token: "kit_pass",
      scopes: ["read", "write"],
      personal: false,
    }),
) {
  const env: NodeJS.ProcessEnv = {
    AGENT_ACCESS_URL: await listen(t, (req) =>
      new URL(req.url).pathname === "/v1/agent"
        ? Response.json({
            person: { id: "usr_1" },
            organization: "org_1",
            agent: { id: "con_1", name: "Claude" },
            scopes: ["read", "write"],
          })
        : delegate(req),
    ),
    AGENT_ACCESS_ID: "project_kit",
    AGENT_ACCESS_SECRET: "secret",
    KIT_ORIGIN: "http://127.0.0.1:4600",
  };
  for (const [name, handler] of Object.entries(services))
    env[name.toUpperCase() + "_MCP"] = (await listen(t, handler)) + "/mcp";
  const logs: Record<string, unknown>[] = [];
  const handle = gateway(env, (entry) => logs.push(entry));
  const send = (method: string, params: object = {}) =>
    handle(
      new Request(env.KIT_ORIGIN + "/mcp", {
        method: "POST",
        headers: {
          authorization: "Bearer private-token",
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2025-11-25",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }),
      }),
    );
  const ask = async (method: string, params?: object) =>
    (await (await send(method, params)).json()) as {
      result?: any;
      error?: { code: number; message: string };
    };
  const call = (name: string, args: object = {}) =>
    ask("tools/call", { name, arguments: args });
  return { env, logs, send, ask, call };
}
const tables: Handler = async (req) => {
  const { method, params } = (await req.json()) as {
    method: string;
    params: { name?: string };
  };
  if (method === "tools/list")
    return reply({
      tools: [{ name: "list_bases", inputSchema: { type: "object" } }],
    });
  return reply(
    text(
      params.name === "list_bases"
        ? JSON.stringify({ bases: [{ id: "b_1", title: "Sales" }] })
        : "{}",
    ),
  );
};
const stuck: Handler = () => new Promise(() => {});

test("A product that never answers holds up neither the home view nor discovery", async (t) => {
  const { ask, call } = await kit(t, { tables, whiteboard: stuck });
  const started = Date.now();
  const [home, list] = await Promise.all([call("kit_home"), ask("tools/list")]);
  assert.ok(Date.now() - started < 8_000, "took " + (Date.now() - started));
  assert.equal(home.result.structuredContent.partial, true);
  assert.equal(home.result.structuredContent.items[0].id, "b_1");
  assert.ok(
    list.result.tools.some(
      (tool: { name: string }) => tool.name === "tables_list_bases",
    ),
  );
});

test("A request that a product rejects comes back with its reason", async (t) => {
  const { call } = await kit(t, {
    tables: () =>
      Response.json({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32602, message: "edits must be a list" },
      }),
  });
  const { result } = await call("tables_edit_base");
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /edits must be a list/);
  assert.equal(result._meta?.kit?.unconfirmed, undefined);
});

test("An unclear outcome is marked, and lost access is not mistaken for one", async (t) => {
  let status = 500;
  const { call } = await kit(t, {
    tables: () => new Response(null, { status }),
  });
  const { result } = await call("tables_edit_base");
  assert.equal(result.isError, true);
  assert.equal(result._meta.kit.unconfirmed, true);
  status = 401;
  const denied = await call("tables_read_base");
  assert.match(denied.error!.message, /not shared/);
});

test("The home view lists a file once, however many places in it match", async (t) => {
  const hit = (id: string, place?: string) => ({
    ...{ id, title: id, type: "spreadsheet", at: "2026-12-28T08:00:00Z" },
    ...(place && { place }),
  });
  const { call } = await kit(t, {
    office: () =>
      reply({
        ...text(""),
        structuredContent: {
          results: [
            ...Array.from({ length: 40 }, (_, i) => hit("a_1", "Sheet1!A" + i)),
            hit("a_1"),
            hit("a_2"),
          ],
        },
      }),
  });
  const { result } = await call("kit_home", { query: "revenue" });
  assert.deepEqual(
    result.structuredContent.items.map(
      (item: { id: string; place?: string }) => [item.id, item.place],
    ),
    [
      ["a_1", "Sheet1!A0"],
      ["a_2", undefined],
    ],
  );
});

test("The home view puts what was changed last on top, from any product", async (t) => {
  const { call } = await kit(t, {
    // As Agent Tables answers: `updated` is in the list, and there is no `changed`.
    tables: () =>
      reply(
        text(
          JSON.stringify({
            bases: [
              { id: "b_1", title: "New", updated: "2026-12-28T09:00:00Z" },
            ],
          }),
        ),
      ),
    office: () =>
      reply({
        ...text(""),
        structuredContent: {
          results: [
            {
              id: "a_1",
              title: "Old",
              type: "deck",
              at: "2026-12-01T09:00:00Z",
            },
          ],
        },
      }),
  });
  const { result } = await call("kit_home");
  assert.deepEqual(
    result.structuredContent.items.map((item: { id: string; at?: string }) => [
      item.id,
      item.at,
    ]),
    [
      ["b_1", "2026-12-28T09:00:00Z"],
      ["a_1", "2026-12-01T09:00:00Z"],
    ],
  );
});

test("An edit that never left Kit is not reported as unclear", async (t) => {
  let asked = 0;
  const { call, logs } = await kit(
    t,
    { tables: () => (asked++, reply(text("saved"))) },
    () => new Response(null, { status: 500 }),
  );
  const { result } = await call("tables_edit_base");
  assert.equal(asked, 0);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /Nothing was changed/);
  // A panel keeps what it shows, because this says nothing about access.
  assert.equal(result._meta.kit.unconfirmed, true);
  assert.equal(logs[0]?.outcome, "unconfirmed");
});

test("Files as large as the products take pass through", async (t) => {
  let received = 0;
  const { call } = await kit(t, {
    sites: async (req) => {
      received = (await req.text()).length;
      return reply(text("saved"));
    },
  });
  const content = "x".repeat(20 * 1024 * 1024);
  const { result } = await call("sites_edit_files", { content });
  assert.equal(result.content[0].text, "saved");
  assert.ok(received > content.length);
});

test("Operators see failures without anything that people wrote", async (t) => {
  const { call, logs } = await kit(t, {
    tables: () =>
      Response.json({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32602, message: "No record called Secret plan" },
      }),
    office: () => new Response("Secret plan", { status: 502 }),
  });
  await call("tables_edit_base", { says: "Secret plan" });
  await call("office_edit", { says: "Secret plan" });
  await call("made up by a model: Secret plan");
  const [refused, failed] = logs;
  assert.deepEqual(
    { ...refused, ms: 0 },
    {
      event: "tool",
      product: "tables",
      tool: "edit_base",
      connection: "con_1",
      outcome: "refused",
      reason: "code -32602",
      ms: 0,
    },
  );
  assert.equal(failed?.outcome, "unconfirmed");
  assert.equal(failed?.reason, "status 502");
  assert.doesNotMatch(JSON.stringify(logs), /Secret|private-token|kit_pass/);
});

test("A stopping server finishes the edit it has started", async (t) => {
  let arrived = () => {};
  const started = new Promise<void>((done) => (arrived = done));
  const { env } = await kit(t, {
    tables: async () => {
      arrived();
      await new Promise((done) => setTimeout(done, 700));
      return reply(text("saved"));
    },
  });
  const port = 4600 + Math.floor(Math.random() * 900) + 100;
  const child = spawn(process.execPath, ["src/main.ts"], {
    env: { ...process.env, ...env, PORT: String(port) },
    stdio: "ignore",
  });
  t.after(() => child.kill("SIGKILL"));
  const exited = once(child, "exit");
  const origin = "http://127.0.0.1:" + port;
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(origin + "/healthz").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((done) => setTimeout(done, 50));
  }
  const edit = fetch(origin + "/mcp", {
    method: "POST",
    headers: {
      authorization: "Bearer token",
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "tables_edit_base", arguments: {} },
    }),
  });
  await started;
  child.kill("SIGTERM");
  assert.match(await (await edit).text(), /saved/);
  assert.deepEqual(await exited, [0, null]);
});
