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
  connection = () => "con_1",
  options: NodeJS.ProcessEnv = {},
  organization = () => "org_1",
) {
  const env: NodeJS.ProcessEnv = {
    ...options,
    AGENT_ACCESS_URL: await listen(t, (req) =>
      new URL(req.url).pathname === "/v1/agent"
        ? Response.json({
            person: { id: "usr_1" },
            organization: organization(),
            agent: { id: connection(), name: "Claude" },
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
const tool = (name: string, kit: object = {}, readOnlyHint = false) => ({
  name,
  inputSchema: { type: "object" },
  annotations: { readOnlyHint },
  _meta: { kit: { v: 1, ...kit } },
});
/** A product as Kit sees it: the tools it describes, and what it answers to a call. */
const product =
  (tools: object[], answer: Handler): Handler =>
  async (req) =>
    ((await req.clone().json()) as { method: string }).method === "tools/list"
      ? reply({ tools })
      : answer(req);
const work = (tool: string, items: { id: string; at?: string }[]) =>
  reply({
    ...text("{}"),
    _meta: {
      kit: {
        items: items.map((item) => ({
          ...{ title: "Sales", type: "base" },
          ...item,
          open: { tool, arguments: { base: item.id } },
        })),
      },
    },
  });
const listBases = tool("list_bases", { home: { search: "text" } }, true);
const editBase = tool("edit_base");
const tables = product([listBases, editBase], () =>
  work("read_base", [{ id: "b_1" }]),
);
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
    tables: product([editBase], () =>
      Response.json({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32602, message: "edits must be a list" },
      }),
    ),
  });
  const { result } = await call("tables_edit_base");
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /edits must be a list/);
  assert.equal(result._meta?.kit?.unconfirmed, undefined);
});

test("An unclear outcome is marked, and lost access is not mistaken for one", async (t) => {
  let status = 500;
  const { call } = await kit(t, {
    tables: product([editBase], () => new Response(null, { status })),
  });
  const { result } = await call("tables_edit_base");
  assert.equal(result.isError, true);
  assert.equal(result._meta.kit.unconfirmed, true);
  status = 401;
  const denied = await call("tables_edit_base");
  assert.match(denied.error!.message, /not shared/);
});

test("The home view puts what was changed last on top, and says how to open it", async (t) => {
  const asked: unknown[] = [];
  const { call } = await kit(t, {
    tables: product([listBases], async (req) => {
      asked.push(((await req.json()) as any).params);
      return work("read_base", [{ id: "b_1", at: "2026-12-28T09:00:00Z" }]);
    }),
    office: product([tool("search", { home: { search: "query" } }, true)], () =>
      work("open", [{ id: "a_1", at: "2026-12-01T09:00:00Z" }, { id: "a_2" }]),
    ),
    brain: product([tool("search", { start: "Browse" }, true)], () =>
      assert.fail("Brain has no list of work"),
    ),
  });
  const { result } = await call("kit_home", { query: "sales" });
  const { items, start, partial } = result.structuredContent;
  assert.deepEqual(
    items.map((item: { id: string; open: object }) => [item.id, item.open]),
    [
      ["b_1", { tool: "tables_read_base", arguments: { base: "b_1" } }],
      ["a_1", { tool: "office_open", arguments: { base: "a_1" } }],
      ["a_2", { tool: "office_open", arguments: { base: "a_2" } }],
    ],
  );
  assert.deepEqual(start, [
    { title: "Browse", open: { tool: "brain_search", arguments: {} } },
  ]);
  assert.equal(partial, false);
  assert.deepEqual(asked, [
    { name: "list_bases", arguments: { text: "sales" } },
  ]);
});

const names = ({ result }: { result?: any }): string[] =>
  result.tools.map((one: { name: string }) => one.name);

test("Tools stay in the chat while their product does not answer", async (t) => {
  let down = false;
  const { ask, call, logs } = await kit(t, {
    tables,
    office: (req) =>
      down
        ? new Response(null, { status: 502 })
        : product([tool("open")], () => reply(text("shown")))(req),
  });
  const before = await ask("tools/list");
  assert.ok(names(before).includes("office_open"));
  down = true;
  const during = await ask("tools/list");
  assert.deepEqual(names(during), names(before));
  assert.equal(during.result._meta.partial, true);
  assert.equal(logs.at(-2)?.event, "look");
  assert.equal(logs.at(-2)?.reason, "status 502");
  down = false;
  assert.equal((await call("office_open")).result.content[0].text, "shown");
});

test("A connection that Kit has not seen is told which products are missing", async (t) => {
  const { ask } = await kit(t, {
    tables,
    office: () => new Response(null, { status: 502 }),
  });
  const { result } = await ask("tools/list");
  assert.equal(result._meta.partial, true);
  assert.equal(result.tools[0].name, "kit_home");
  assert.match(result.tools[0].description, /Not answering.*office/);
});

test("Remembered tools are for one connection, and only while Access and the product agree", async (t) => {
  let down = false,
    status = 502,
    connection = "con_1",
    scopes = ["read", "write"],
    allowed = true;
  const { ask } = await kit(
    t,
    {
      tables,
      office: (req) =>
        down
          ? new Response(null, { status })
          : product([tool("open", {}, true), tool("edit")], () => reply({}))(
              req,
            ),
    },
    () =>
      allowed
        ? Response.json({ token: "kit_pass", scopes, personal: false })
        : Response.json({ error: { code: "forbidden" } }, { status: 403 }),
    () => connection,
  );
  const office = async () =>
    names(await ask("tools/list")).filter((name) => name.startsWith("office_"));
  assert.deepEqual(await office(), ["office_open", "office_edit"]);
  down = true;
  connection = "con_2";
  assert.deepEqual(await office(), []);
  connection = "con_1";
  assert.deepEqual(await office(), ["office_open", "office_edit"]);
  scopes = ["read"];
  assert.deepEqual(await office(), []);
  status = 403;
  assert.deepEqual(await office(), []);
  status = 502;
  allowed = false;
  assert.deepEqual(await office(), []);
});

test("A product without the contract is left out, and the operator reads why", async (t) => {
  const { ask, logs } = await kit(t, {
    tables,
    office: product([{ ...tool("open"), _meta: {} }], () => reply({})),
  });
  assert.deepEqual(names(await ask("tools/list")), [
    "kit_home",
    "tables_list_bases",
    "tables_edit_base",
  ]);
  assert.equal(logs[0]?.product, "office");
  assert.equal(logs[0]?.reason, "no contract");
});

test("After a broken answer Kit names the product and what to do next", async (t) => {
  const { call } = await kit(t, {
    tables: product(
      [tool("read_base", {}, true), editBase],
      () => new Response("{", { status: 502 }),
    ),
  });
  const said = async (name: string) =>
    (await call(name)).result.content[0].text;
  const read = await said("tables_read_base");
  assert.match(read, /^Tables did not answer/);
  assert.doesNotMatch(read, /change ID/);
  const edit = await said("tables_edit_base");
  assert.match(edit, /^Tables did not confirm/);
  assert.match(edit, /very same call/);
});

test("A panel keeps what it shows when Kit restarts while the product is down", async (t) => {
  const { call } = await kit(t, {
    office: () => new Response(null, { status: 502 }),
  });
  const { result } = await call("edit", { says: "typed" });
  assert.equal(result._meta.kit.unconfirmed, true);
  assert.match(result.content[0].text, /did nothing/);
});

test("Kit asks for the permission and the arguments that a product names", async (t) => {
  let asked = 0,
    scopes = ["read", "write"];
  const { call, ask } = await kit(
    t,
    {
      sites: product(
        [
          tool("publish_site", { scope: "publish" }),
          tool("edit_files", { requires: ["version", "expected_live"] }),
        ],
        () => (asked++, reply(text("saved"))),
      ),
    },
    () => Response.json({ token: "kit_pass", scopes, personal: false }),
  );
  assert.deepEqual(names(await ask("tools/list")), [
    "kit_home",
    "sites_edit_files",
  ]);
  const said = async (name: string, args = {}) =>
    (await call(name, args)).result.content[0].text;
  assert.match(await said("sites_publish_site"), /no permission to publish/);
  assert.match(
    await said("sites_edit_files", { version: 1 }),
    /with expected_live/,
  );
  scopes = ["read", "write", "publish"];
  // Kit itself has to be set up for it too.
  assert.match(await said("sites_publish_site"), /no permission to publish/);
  assert.equal(asked, 0);
  const nothingLive = { version: 1, expected_live: null };
  assert.equal(await said("sites_edit_files", nothingLive), "saved");
});

test("A panel reaches its product by the plain name, also after a restart of Kit", async (t) => {
  const { call } = await kit(t, {
    tables,
    office: product([tool("edit", { panel: true }), tool("share")], () =>
      reply(text("saved")),
    ),
  });
  assert.equal((await call("edit")).result.content[0].text, "saved");
  for (const name of ["share", "edit_base", "office_unknown", "__proto__"])
    assert.match((await call(name)).error!.message, /Unavailable/, name);
});

test("An edit that never left Kit is not reported as unclear", async (t) => {
  let asked = 0;
  const { call, logs } = await kit(
    t,
    { tables: product([editBase], () => (asked++, reply(text("saved")))) },
    () => new Response(null, { status: 500 }),
  );
  const { result } = await call("tables_edit_base");
  assert.equal(asked, 0);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /did nothing/);
  // A panel keeps what it shows, because this says nothing about access.
  assert.equal(result._meta.kit.unconfirmed, true);
  assert.equal(logs[0]?.outcome, "unconfirmed");
});

test("Files as large as the products take pass through", async (t) => {
  let received = 0;
  const { call } = await kit(t, {
    sites: product([tool("edit_files")], async (req) => {
      received = (await req.text()).length;
      return reply(text("saved"));
    }),
  });
  const content = "x".repeat(20 * 1024 * 1024);
  const { result } = await call("sites_edit_files", { content });
  assert.equal(result.content[0].text, "saved");
  assert.ok(received > content.length);
});

test("Operators see failures without anything that people wrote", async (t) => {
  const { call, logs } = await kit(t, {
    tables: product([editBase], () =>
      Response.json({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32602, message: "No record called Secret plan" },
      }),
    ),
    office: product(
      [tool("edit")],
      () => new Response("Secret plan", { status: 502 }),
    ),
  });
  await call("tables_edit_base", { says: "Secret plan" });
  await call("office_edit", { says: "Secret plan" });
  await call("made up by a model: Secret plan");
  await call("office_Secret plan");
  const [refused, failed] = logs;
  assert.deepEqual(
    { ...refused, ms: 0, trace: undefined },
    {
      event: "tool",
      trace: undefined,
      organization: "org_1",
      person: "usr_1",
      dispatched: true,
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

test("Operators see the code of a refusal, and not its words", async (t) => {
  const refusals = [
    "changed_since: Secret plan was changed",
    "Refused (invalid): Secret plan is not a number",
    "Error (not_found): Secret plan",
    "Secret plan: no",
  ];
  const { call, logs } = await kit(t, {
    office: product([tool("edit")], () =>
      reply({ ...text(refusals.shift()!), isError: true }),
    ),
  });
  while (refusals.length) await call("office_edit");
  assert.deepEqual(
    logs.map(({ outcome, reason }) => [outcome, reason]),
    [
      ["refused", "changed_since"],
      ["refused", "invalid"],
      ["refused", "not_found"],
      ["refused", undefined],
    ],
  );
  assert.doesNotMatch(JSON.stringify(logs), /Secret/);
});

test("A stopping server finishes the edit it has started", async (t) => {
  let arrived = () => {};
  const started = new Promise<void>((done) => (arrived = done));
  const { env } = await kit(t, {
    tables: product([editBase], async () => {
      arrived();
      await new Promise((done) => setTimeout(done, 700));
      return reply(text("saved"));
    }),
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

test("Video is discovered per connection, including when a viewer opened Home first", async (t) => {
  let viewer = true;
  const uri = "ui://agent-video/studio-v1.html";
  const list = tool("list_videos", { home: { search: "text" } }, true);
  const open = {
    ...tool("open_video", { panel: true }, true),
    _meta: { kit: { v: 1, panel: true }, ui: { resourceUri: uri } },
  };
  const create = tool("create_video", { start: "New video" });
  const video: Handler = async (req) => {
    const { method, params } = (await req.json()) as {
      method: string;
      params: Record<string, unknown>;
    };
    if (method === "tools/list")
      return reply({ tools: viewer ? [list, open] : [list, open, create] });
    if (method === "resources/list")
      return reply({
        resources: [
          { name: "Video", uri },
          { name: "Wrong", uri: "ui://office/unrelated" },
        ],
      });
    if (method === "resources/read") {
      assert.equal(params.uri, uri);
      return reply({ contents: [{ uri, text: "Video timeline" }] });
    }
    if (params.name === "list_videos") {
      assert.deepEqual(params.arguments, { text: "Motion" });
      return reply({
        ...text("{}"),
        _meta: {
          kit: {
            items: [
              {
                id: "movie",
                type: "video",
                title: "Motion",
                open: { tool: "open_video", arguments: { video: "movie" } },
              },
            ],
          },
        },
      });
    }
    assert.equal(params.name, "open_video");
    return reply(text("Opened"));
  };
  const { ask, call } = await kit(
    t,
    { video },
    () =>
      Response.json({
        token: "kit_pass",
        personal: false,
        scopes: viewer ? ["read"] : ["read", "write"],
      }),
    () => (viewer ? "viewer" : "editor"),
  );
  const home = async () =>
    (await call("kit_home", { query: "Motion" })).result.structuredContent;
  assert.deepEqual((await home()).start, []);
  viewer = false;
  const { items, start } = await home();
  assert.deepEqual(start, [
    { title: "New video", open: { tool: "video_create_video", arguments: {} } },
  ]);
  assert.deepEqual(items[0].open, {
    tool: "video_open_video",
    arguments: { video: "movie" },
  });
  const { tools } = (await ask("tools/list")).result;
  assert.deepEqual(
    tools.map((x: { name: string }) => x.name),
    [
      "kit_home",
      "video_list_videos",
      "video_open_video",
      "open_video",
      "video_create_video",
    ],
  );
  assert.deepEqual(tools[3]._meta.ui.visibility, ["app"]);
  assert.equal(tools[2]._meta.ui.resourceUri, uri);
  const resources = (await ask("resources/list")).result.resources;
  assert.deepEqual(resources.slice(1), [{ name: "Video", uri }]);
  assert.equal(
    (await ask("resources/read", { uri })).result.contents[0].text,
    "Video timeline",
  );
  for (const name of ["video_open_video", "open_video"])
    assert.equal(
      (await call(name, { video: "movie" })).result.content[0].text,
      "Opened",
    );
  viewer = true;
  assert.deepEqual((await home()).start, []);
  assert.match(
    (await call("video_create_video")).error!.message,
    /Unavailable/,
  );
});

test("New discovery withdraws tools and old requirements never authorize calls", async (t) => {
  let offered = [editBase, listBases],
    calls = 0;
  const h = await kit(t, {
    tables: (r) =>
      product(offered, () => {
        calls++;
        return reply(text("edited"));
      })(r),
  });
  assert.ok(names(await h.ask("tools/list")).includes("tables_edit_base"));
  offered = [tool("edit_base", { requires: ["revision"] })];
  assert.equal((await h.call("tables_edit_base")).result.isError, true);
  offered = [listBases];
  assert.ok(!names(await h.ask("tools/list")).includes("tables_edit_base"));
  assert.ok((await h.call("tables_edit_base", { revision: 1 })).error);
  assert.equal(calls, 0);
});

test("Discovery follows tool and resource cursors and reports interrupted refresh", async (t) => {
  let loop = false;
  const h = await kit(t, {
    tables,
    office: async (req) => {
      const { method, params } = (await req.json()) as {
        method: string;
        params: { cursor?: string };
      };
      const cursor = !params.cursor || loop ? { nextCursor: "more" } : {};
      return reply({
        ...cursor,
        ...(method === "tools/list"
          ? { tools: [tool(params.cursor ? "open" : "search")] }
          : {
              resources: [
                {
                  uri: "ui://office/" + (params.cursor ? "b" : "a"),
                  name: "view",
                },
              ],
            }),
      });
    },
  });
  assert.ok(names(await h.ask("tools/list")).includes("office_open"));
  assert.equal(
    (await h.ask("resources/list")).result.resources.filter(
      (x: { name: string }) => x.name === "view",
    ).length,
    2,
  );
  loop = true;
  assert.equal((await h.ask("tools/list")).result._meta.partial, true);
  assert.equal((await h.ask("resources/list")).result._meta.partial, true);
  assert.ok((await h.call("office_open")).result.isError);
});
test("An ambiguous panel callback cannot dispatch by registration order", async (t) => {
  let count = 0;
  const service = product([tool("show", { panel: true }, true)], () => {
    count++;
    return reply(text("shown"));
  });
  const h = await kit(t, { office: service, video: service });
  const offered = names(await h.ask("tools/list"));
  assert.ok(offered.includes("office_show") && offered.includes("video_show"));
  assert.ok(!offered.includes("show"));
  assert.ok((await h.call("show")).error);
  assert.equal(count, 0);
});
test("Operator can distinguish list, resources, Home, its child read and a named call", async (t) => {
  const h = await kit(t, { tables });
  await h.ask("tools/list");
  await h.ask("resources/list");
  await h.call("kit_home");
  await h.call("tables_list_bases");
  assert.deepEqual(
    h.logs.map((x) => x.event),
    ["tools/list", "resources/list", "home/read", "home", "tool"],
  );
  assert.equal(h.logs[2]?.trace, h.logs[3]?.trace);
  assert.equal(new Set(h.logs.map((x) => x.trace)).size, 4);
});

test("Links convey no authority, recheck live actions and hide restricted results", async (t) => {
  let grant = true,
    tenant = "team",
    calls = 0;
  const tools = [
    tool("get", { scope: "read", reference: ["kind", "id"] }, true),
    tool("save", { reference: ["id"] }),
  ];
  const get = product(tools, () => {
    calls++;
    return reply(text("Private deal"));
  });
  const { call, ask, logs } = await kit(
    t,
    { crm: get },
    () =>
      grant
        ? Response.json({
            scopes: ["read", "write"],
            token: "pass",
            personal: false,
          })
        : Response.json(
            { error: { code: "forbidden", message: "no" } },
            { status: 403 },
          ),
    undefined,
    { KIT_REFERENCE_KEYS: "ab".repeat(32) },
    () => tenant,
  );
  assert(
    (await ask("tools/list")).result.tools.some(
      (t: { name: string }) => t.name === "kit_reference",
    ),
  );
  const link = (
    await call("kit_reference", {
      tool: "crm_get",
      locator: { kind: "deals", id: "secret" },
    })
  ).result;
  const { reference } = link.structuredContent;
  assert.match(reference, /^kitref\.v1\./);
  assert(!JSON.stringify(link).includes("Private"));
  const resolve = (id = reference) => call("kit_resolve", { reference: id });
  assert.equal((await resolve()).result.content[0].text, "Private deal");
  assert((await resolve(reference + "x")).result.isError);
  assert(
    (
      await call("kit_reference", {
        tool: "crm_save",
        locator: { id: "secret" },
      })
    ).result.isError,
  );
  tenant = "different";
  assert((await resolve()).result.isError);
  tenant = "team";
  grant = false;
  assert((await resolve()).result.isError);
  grant = true;
  tools.shift();
  assert((await resolve()).result.isError);
  assert.equal(calls, 2);
  assert(!JSON.stringify(logs).includes("secret"));
});

test("A full tenant sheds excess work while another can read, then recovers its slot", async (t) => {
  let team = "org_a";
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const service = product([tool("read_base", {}, true)], async () => {
    calls++;
    if (calls === 1) {
      entered();
      await gate;
    }
    return reply(text("{}"));
  });
  const { send, logs } = await kit(
    t,
    { tables: service },
    undefined,
    undefined,
    { KIT_MAX_IN_FLIGHT: "1" },
    () => team,
  );
  const read = () =>
    send("tools/call", {
      name: "tables_read_base",
      arguments: { base: "b_1" },
    });
  const first = read();
  try {
    await Promise.race([
      started,
      first.then(() => {
        throw Error("Initial read did not reach the product");
      }),
    ]);
    const crowded = await read();
    assert.equal(crowded.status, 429);
    assert.equal(crowded.headers.get("retry-after"), "2");
    assert.equal(calls, 1);
    team = "org_b";
    const other = await read();
    assert.equal(other.status, 200);
    assert.equal(calls, 2);
  } finally {
    release();
  }
  assert.equal((await first).status, 200);
  team = "org_a";
  assert.equal((await read()).status, 200);
  assert.equal(calls, 3);
  assert.equal(
    logs.filter((e) => e.reason === "capacity" && e.organization === "org_a")
      .length,
    1,
  );
});
