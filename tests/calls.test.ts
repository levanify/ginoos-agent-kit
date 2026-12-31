/** What agents and panels may call, and what is said about it. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import {
  editBase,
  type Handler,
  kit,
  names,
  product,
  reply,
  tables,
  text,
  tool,
} from "./support.ts";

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
        () => {
          asked++;
          return reply(text("saved"));
        },
      ),
    },
    { grant: () => ({ scopes }) },
  );
  assert.deepEqual(names(await ask("tools/list")), ["kit_home", "sites_edit_files"]);
  const said = async (name: string, args = {}) => (await call(name, args)).result.content[0].text;
  assert.match(await said("sites_publish_site"), /no permission to publish/);
  assert.match(await said("sites_edit_files", { version: 1 }), /with expected_live/);
  assert.equal(asked, 0);
  scopes = ["read", "write", "publish"];
  assert.equal(await said("sites_publish_site"), "saved");
  const nothingLive = { version: 1, expected_live: null };
  assert.equal(await said("sites_edit_files", nothingLive), "saved");
});

test("A panel reaches its product by the plain name, also after a restart of Kit", async (t) => {
  const { call } = await kit(t, {
    tables,
    office: product([tool("edit", { panel: true }), tool("share")], () => reply(text("saved"))),
  });
  assert.equal((await call("edit")).result.content[0].text, "saved");
  for (const name of ["share", "edit_base", "office_unknown", "__proto__"])
    assert.match((await call(name)).error?.message ?? "", /Unavailable/, name);
});

test("An edit that never left Kit is not reported as unclear", async (t) => {
  let asked = 0;
  const { call, logs } = await kit(
    t,
    {
      tables: product([editBase], () => {
        asked++;
        return reply(text("saved"));
      }),
    },
    { grant: () => new Response(null, { status: 500 }) },
  );
  const { result } = await call("tables_edit_base");
  assert.equal(asked, 0);
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /did nothing/);
  // A panel keeps what it shows, because this says nothing about access.
  assert.equal(result._meta.kit.unconfirmed, true);
  assert.equal(logs[0]?.outcome, "failed");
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
    office: product([tool("edit")], () => new Response("Secret plan", { status: 502 })),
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
  assert.doesNotMatch(JSON.stringify(logs), /Secret|private-token|kit_tables|kit_office/);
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
      reply({ ...text(refusals.shift() ?? ""), isError: true }),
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
  const origin = `http://127.0.0.1:${port}`;
  // Twenty seconds: on a busy computer the program takes that long to start.
  for (let i = 0; i < 400; i++) {
    if (
      await fetch(`${origin}/healthz`).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await new Promise((done) => setTimeout(done, 50));
  }
  const edit = fetch(`${origin}/mcp`, {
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
  const inKit = "ui://kit/video/agent-video/studio-v1.html";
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
          { name: "Not a panel", uri: "file:///notes" },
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
    {
      grant: () => ({ scopes: viewer ? ["read"] : ["read", "write"] }),
      connection: () => (viewer ? "viewer" : "editor"),
    },
  );
  const home = async () => (await call("kit_home", { query: "Motion" })).result.structuredContent;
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
    ["kit_home", "video_list_videos", "video_open_video", "open_video", "video_create_video"],
  );
  assert.deepEqual(tools[3]._meta.ui.visibility, ["app"]);
  assert.equal(tools[2]._meta.ui.resourceUri, inKit);
  const { resources } = (await ask("resources/list")).result;
  assert.deepEqual(resources.slice(1), [{ name: "Video", uri: inKit }]);
  // Old cards still have the address of the product itself.
  for (const address of [inKit, uri]) {
    const [content] = (await ask("resources/read", { uri: address })).result.contents;
    assert.equal(content.uri, address);
    assert.match(content.text, /^<meta name="agent-kit-tools" content="video_">Video timeline$/);
  }
  for (const name of ["video_open_video", "open_video"])
    assert.equal((await call(name, { video: "movie" })).result.content[0].text, "Opened");
  viewer = true;
  assert.deepEqual((await home()).start, []);
  assert.match((await call("video_create_video")).error?.message ?? "", /Unavailable/);
});

test("The log does not say who used what is personal", async (t) => {
  let up = true;
  const { ask, call, logs } = await kit(
    t,
    { diary: (request) => (up ? tables(request) : new Response(null, { status: 500 })), tables },
    { grant: (handle) => ({ personal: handle === "diary" }) },
  );
  await call("diary_list_bases");
  up = false;
  await call("diary_list_bases");
  await ask("tools/list");
  const about = (handle: string) => logs.filter(({ product }) => product === handle);
  assert.deepEqual(
    about("diary").map(({ event, person }) => [event, person]),
    [
      ["tool", undefined],
      ["tool", undefined],
      ["look", undefined],
    ],
  );
  await call("tables_list_bases");
  assert.equal(about("tables")[0]?.person, "usr_1");
});

test("A link to a product that is down has failed, and nobody was refused", async (t) => {
  let up = true;
  const { call, logs, reported } = await kit(
    t,
    {
      crm: product([tool("get", { reference: ["id"] }, true)], () =>
        up ? reply(text("Deal")) : new Response(null, { status: 500 }),
      ),
    },
    { env: { KIT_REFERENCE_KEYS: "ab".repeat(32) } },
  );
  const link = await call("kit_reference", { tool: "crm_get", locator: { id: "1" } });
  up = false;
  assert.ok((await call("kit_resolve", link.result.structuredContent)).result.isError);
  assert.ok((await call("kit_resolve", { reference: "made up" })).result.isError);
  assert.deepEqual(
    logs.map(({ outcome }) => outcome),
    ["ok", "failed", "denied"],
  );
  assert.deepEqual(
    (await reported()).map(({ outcome }) => outcome),
    ["ok", "failed"],
  );
});
