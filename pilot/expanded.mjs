import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
import { serve } from "@hono/node-server";
import { agentAccess } from "@agent-access/client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { panel } from "./editor.ts";
import { gateway } from "../src/server.ts";
import {
  World,
  organization,
  connectAgent,
  idOf,
  join as invite,
} from "../../agent-access-sdk/packages/core/test/support.ts";
const tmp = mkdtempSync(join(tmpdir(), "kit-suite-"));
process.env.HOME = tmp;
process.env.AGENT_MEMORY_HOME = join(tmp, "memory");
const close = [];
const host = (port) => "http://127.0.0.1:" + port;
async function listen(port, handler) {
  const s = serve({
    port,
    hostname: "127.0.0.1",
    overrideGlobalObjects: false,
    fetch: handler,
  });
  await once(s, "listening");
  close.push(() => {
    s.close();
    s.closeAllConnections();
  });
}
try {
  const access = host(19771),
    url = host(19770);
  const world = await World.start({
    appOrigin: access,
    masterKey: randomBytes(32).toString("base64"),
    credits: false,
  });
  const owner = await world.operator(),
    org = await organization(owner),
    elsewhere = await organization(owner, "Elsewhere");
  const bob = await invite(owner, org, {
    name: "Bob",
    email: "second@example.com",
  });
  const front = await world.project("Kit", ["read", "write"], url);
  const person = await idOf(owner, front);
  const policy = { gateway: front.id, personal: [], grants: [] };
  world.config.kit = policy;
  await listen(19771, async (req) => {
    const path = new URL(req.url).pathname;
    if (
      !path.startsWith("/v1/") ||
      req.method !== "POST" ||
      path.startsWith("/v1/operator/")
    )
      return new Response(null, { status: 404 });
    return world.fetch(path, {
      method: "POST",
      headers: req.headers,
      body: await req.text(),
    });
  });
  const settings = (p) => ({
    AGENT_ACCESS_ID: p.id,
    AGENT_ACCESS_SECRET: p.secret,
    AGENT_ACCESS_URL: access,
  });
  const env = { ...settings(front), KIT_ORIGIN: url };
  const product = {};
  const add = async (name, port, make) => {
    const origin = host(port),
      p = await world.project(name, ["read", "write"], origin);
    product[name] = p;
    const people = agentAccess({
      origin,
      project: name,
      resource: p.resource,
      scopes: ["read", "write"],
      settings: { id: p.id, secret: p.secret, url: access },
    });
    const { app, stop } = await make(origin, people);
    close.push(stop);
    await listen(port, (r) => app.fetch(r));
    if (name === "memory") policy.personal.push(p.id);
    policy.grants.push({
      target: p.id,
      principals: ["organization:" + org],
      scopes: ["read", "write"],
    });
    env[name.toUpperCase() + "_MCP"] = p.resource;
  };
  for (const [i, name] of ["tables", "whiteboard"].entries()) {
    await add(name, 19772 + i, async (origin, people) => {
      const mod = await import(
        "../../agent-" + name + "-sdk/packages/server/src/index.ts"
      );
      const { app, close } = (mod.createTables ?? mod.createWhiteboard)({
        people,
        database: ":memory:",
        origin,
      });
      return { app, stop: close };
    });
  }
  await add("brain", 19774, async (origin, people) => {
    const { openDb } = await import("../../agent-brain-sdk/src/core/db.ts");
    const { createBrain } = await import(
      "../../agent-brain-sdk/src/core/access.ts"
    );
    const { createApp } = await import(
      "../../agent-brain-sdk/src/server/http.ts"
    );
    const db = await openDb("memory:");
    await createBrain(db, await people.identity(person), {
      name: "Research",
      organization: org,
    });
    const app = await createApp({
      db,
      models: { organiser: null, embedder: null },
      origin,
      people,
      webDir: resolve("../agent-brain-sdk/web"),
    });
    return { app, stop: () => db.close() };
  });
  let memory;
  await add("memory", 19775, async (origin, people) => {
    const { Service } = await import(
      "../../agent-memory-sdk/src/core/service.ts"
    );
    const { createApp } = await import(
      "../../agent-memory-sdk/src/server/http.ts"
    );
    memory = await Service.open({ database: "memory:", people });
    const app = await createApp({
      service: memory,
      origin,
      people,
      webDir: resolve("../agent-memory-sdk/web"),
    });
    return { app, stop: () => memory.close() };
  });
  await add("video", 19776, async (origin, people) => {
    const { createVideo } = await import("../../agent-video-sdk/src/server.ts");
    const { app, close } = createVideo({
      people,
      database: ":memory:",
      origin,
    });
    return { app, stop: close };
  });
  await listen(
    19770,
    gateway(env, () => {}),
  );
  async function connect(
    targets,
    scope = ["read", "write"],
    browser = owner,
    team = org,
  ) {
    const { access_token: token } = await connectAgent(
      browser,
      front,
      team,
      scope,
      undefined,
      targets,
    );
    const client = new Client({ name: "host", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(front.resource), {
        requestInit: { headers: { authorization: "Bearer " + token } },
      }),
    );
    close.push(() => client.close());
    const raw = (name, args = {}) =>
      client.callTool({ name, arguments: args }).catch((error) => {
        if (error instanceof Error) error.message = name + " " + error.message;
        throw error;
      });
    const call = async (name, args = {}) => {
      const r = await raw(name, args);
      const data = r.content.find((c) => c.type === "text")?.text;
      if (r.isError) throw Error(name + " " + data?.slice(0, 300));
      if (/^(tables|whiteboard|video|kit)_/.test(name)) return JSON.parse(data);
      return data;
    };
    return {
      client,
      call,
      raw,
      token,
      tools: async () => (await client.listTools()).tools.map((t) => t.name),
    };
  }
  const personal = ["*", product.memory.id];
  const first = await connect(personal),
    second = await connect(personal),
    noMemory = await connect(["*"]),
    viewer = await connect(personal, ["read"]);
  const colleague = await connect(personal, undefined, bob);
  for (const grant of policy.grants)
    grant.principals.push("organization:" + elsewhere);
  const other = await connect(personal, undefined, owner, elsewhere);
  const list = await first.tools();
  for (const name of [
    "tables_edit_base",
    "whiteboard_edit_board",
    "brain_feed",
    "video_open_video",
    "video_cut_video",
    "memory_recall",
  ])
    assert.ok(list.includes(name));
  const restricted = await viewer.tools();
  assert.ok(
    !restricted.includes("tables_edit_base") &&
      !restricted.includes("whiteboard_edit_board"),
  );
  const { exerciseVideo } = await import("./video.mjs");
  await exerciseVideo({
    first,
    second,
    viewer,
    colleague,
    other,
    excluded: await connect([product.tables.id]),
  });
  console.log("Full product discovery and read-only controls passed");
  assert.ok(!(await noMemory.tools()).includes("memory_recall"));
  assert.ok(!(await viewer.tools()).includes("brain_feed"));
  assert.ok(!(await viewer.tools()).includes("memory_remember"));
  await assert.rejects(noMemory.call("memory_recall"));
  const uri = (await first.client.listResources()).resources.find((item) =>
    item.uri.startsWith("ui://kit/memory/"),
  ).uri;
  await assert.rejects(noMemory.client.readResource({ uri }));
  await assert.rejects(
    viewer.raw("memory_remember", { text: "Not permitted." }),
    { code: -32602, message: /not shared/ },
  );
  await panel(viewer.client, "memory_recall", {}, async (frame) => {
    await frame.getByRole("button", { name: "Recall", exact: true }).waitFor();
    assert.equal(await frame.getByPlaceholder("Fact to remember").count(), 0);
  });
  const { base } = await first.call("tables_create_base", {
    title: "Forecast",
  });
  const { board } = await first.call("whiteboard_create_board", {
    title: "Plan",
  });
  const apply = async (client, name, input) =>
    client.call(name, {
      changeId: randomUUID(),
      says: "Kit pilot edit",
      ...input,
    });
  const records = () =>
    second.call("tables_read_records", { base, table: "Orders" });
  const tableEdit = (revision, value) => ({
    base,
    revision,
    edits: [
      {
        edit: "setValues",
        table: "Orders",
        records: [{ id: "r_first", values: { Name: value } }],
      },
    ],
  });
  const initial = {
    base,
    revision: 0,
    changeId: randomUUID(),
    edits: [
      { edit: "addTable", name: "Orders" },
      {
        edit: "addRecords",
        table: "Orders",
        records: [
          { id: "r_first", values: { Name: "First" } },
          { id: "r_other", values: { Name: "Other" } },
        ],
      },
    ],
  };
  const saved = await apply(first, "tables_edit_base", initial);
  assert.equal(
    (await apply(first, "tables_edit_base", initial)).revision,
    saved.revision,
  );
  const rev = (await records()).revision;
  await apply(first, "tables_edit_base", tableEdit(rev, "Edited"));
  assert.ok(
    (
      await second.raw("tables_edit_base", {
        ...tableEdit(rev, "Stale"),
        says: "Competing edit",
        changeId: randomUUID(),
      })
    ).isError,
  );
  assert.equal((await records()).records[0].values.Name, "Edited");
  console.log("Tables cross-client edits, replay and conflict passed");
  await panel(first.client, "tables_read_base", { base }, async (frame) => {
    await frame.getByRole("button", { name: "Name Edited" }).click();
    await frame.getByLabel("New value for Name").fill("Browser");
    await frame.getByRole("button", { name: "Save", exact: true }).click();
    await frame.getByRole("button", { name: "Name Browser" }).waitFor();
    assert.equal((await records()).records[0].values.Name, "Browser");
    await frame.getByRole("button", { name: "Undo" }).click();
    await frame.getByRole("button", { name: "Name Edited" }).waitFor();
  });
  console.log("Table panel edit and undo passed");
  const boxes = [
    {
      edit: "addFrame",
      id: "b_box",
      x: 25,
      y: 20,
      width: 180,
      height: 100,
      label: "Start",
      clip: true,
    },
    {
      edit: "addFrame",
      id: "b_other",
      x: 260,
      y: 20,
      width: 180,
      height: 100,
      label: "End",
      clip: true,
    },
  ];
  const create = await apply(first, "whiteboard_edit_board", {
    board,
    revision: 0,
    edits: boxes,
  });
  const move = (id, x) => ({
    board,
    revision: create.revision,
    edits: [{ edit: "moveFrame", id, x, y: 30 }],
  });
  await Promise.all([
    apply(first, "whiteboard_edit_board", move("b_box", 40)),
    apply(second, "whiteboard_edit_board", move("b_other", 300)),
  ]);
  const current = await second.call("whiteboard_read_board", { board });
  assert.deepEqual(
    current.frames.map((f) => f.x).sort((a, b) => a - b),
    [40, 300],
  );
  assert.ok(
    (
      await second.raw("whiteboard_edit_board", {
        ...move("b_box", 45),
        says: "Conflict",
        changeId: randomUUID(),
      })
    ).isError,
  );
  console.log("Board independent moves and conflict passed");
  await panel(
    first.client,
    "whiteboard_read_board",
    { board },
    async (frame) => {
      await frame.getByRole("button", { name: "Frame Start" }).click();
      await frame.getByLabel("Frame text").fill("Revised");
      await frame.getByRole("button", { name: "Save text" }).click();
      await frame.getByRole("button", { name: "Frame Revised" }).waitFor();
      assert.equal(
        (await second.call("whiteboard_read_board", { board })).frames.find(
          (f) => f.id === "b_box",
        ).label,
        "Revised",
      );
    },
  );
  console.log("Whiteboard panel edit passed");
  const text = "The Aurora delivery is scheduled for May.";
  const feed = {
    items: [{ key: "note:aurora", title: "Pilot", kind: "note", text }],
  };
  const id = (await first.call("brain_feed", feed)).match(/s_[a-f0-9]{16}/)[0];
  assert.ok((await second.call("brain_feed", feed)).includes(id));
  assert.match(
    await second.call("brain_search", { query: "Aurora" }),
    /Aurora/,
  );
  await panel(
    second.client,
    "brain_search",
    { query: "Aurora" },
    async (frame) => {
      await frame
        .getByRole("button", { name: "Open " + id })
        .first()
        .click();
      await frame.getByText(/Aurora delivery/).waitFor();
    },
  );
  console.log("Brain source provenance, deduplication and panel passed");
  const fact = { text: "Prefer maple tea for the morning." };
  const remembered = (await first.call("memory_remember", fact)).match(
    /f_[a-z0-9]+/,
  )[0];
  assert.ok((await second.call("memory_remember", fact)).includes(remembered));
  assert.match(await second.call("memory_recall", { query: "maple" }), /maple/);
  await panel(
    first.client,
    "memory_recall",
    { query: "maple" },
    async (frame) => {
      await frame.getByText(/Prefer maple tea/).waitFor();
      await frame
        .getByPlaceholder("Fact to remember")
        .fill("Prefer quiet evenings.");
      await frame
        .getByRole("button", { name: "Remember", exact: true })
        .click();
      await frame.getByText(/Prefer quiet evenings/).waitFor();
    },
  );
  assert.match(await second.call("memory_recall", { query: "quiet" }), /quiet/);
  console.log("Explicit personal memory consent and panel passed");
  for (const stranger of [colleague, other]) {
    const recent = await stranger.call("kit_home");
    assert.ok(
      !JSON.stringify(recent).includes("Forecast") &&
        !JSON.stringify(recent).includes("Plan"),
    );
    assert.ok((await stranger.raw("tables_read_base", { base })).isError);
    assert.ok((await stranger.raw("whiteboard_read_board", { board })).isError);
    assert.ok(
      !JSON.stringify(await stranger.raw("brain_open", { id })).includes(
        "Aurora",
      ),
    );
    assert.ok(
      !(await stranger.call("memory_recall", { query: "maple" })).includes(
        "maple tea",
      ),
    );
  }
  const replace = { text: "Prefer coffee instead.", replaces: [remembered] };
  const replacement = await first.call("memory_remember", replace);
  assert.ok(
    (await second.call("memory_remember", replace)).includes(
      replacement.match(/f_[a-z0-9]+/)[0],
    ),
  );
  assert.ok(
    (
      await second.raw("memory_remember", {
        ...replace,
        text: "Prefer juice instead.",
      })
    ).isError,
  );
  console.log(
    "Other people and organizations isolated. Conflicting memory replacements refused.",
  );
  const home = await first.call("kit_home");
  assert.equal(home.partial, false);
  // What a product says about opening its work has to be true.
  for (const { title, open } of [...home.start, ...home.items])
    assert.ok(!(await first.raw(open.tool, open.arguments)).isError, title);
  assert.deepEqual(
    home.start.map(({ open }) => open.tool),
    ["brain_search", "video_create_video", "memory_recall"],
  );
  const [found, ...others] = (
    await first.call("kit_home", { query: "forecast" })
  ).items;
  assert.deepEqual([found.id, others], [base, []]);
  assert.ok(
    home.items.some((row) => row.id === base) &&
      home.items.some((row) => row.id === board),
  );
  assert.ok(!JSON.stringify(home).includes("maple"));
  const { userId } = await memory.connections.forPerson({
    person,
    organization: org,
  });
  const clients = await memory.connections.list(userId);
  for (const client of clients)
    await memory.connections.update(userId, client.id, { muted: true });
  await assert.rejects(
    first.raw("memory_recall", { query: "maple" }),
    /not shared/,
  );
  console.log("Personal memory absent from shared recent work and mute passed");
} finally {
  for (const stop of close.reverse()) await stop();
  rmSync(tmp, { recursive: true, force: true });
}
