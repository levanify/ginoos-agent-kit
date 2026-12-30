import { Kanban } from "../../agent-kanban-sdk/dist/index.js";
import { application } from "../../agent-kanban-sdk/dist/http.js";
const privateSuite = !process.argv.includes("--public");
import { startGateway } from "../../agent-harness-sdk/packages/harnesses/src/gateway.ts";
import { projectOf } from "../../agent-harness-sdk/packages/server/src/people.ts";
import { readPeople } from "../../agent-access-sdk/packages/client/src/index.ts";
import { connectedProducts } from "../../agent-harness-sdk/packages/server/src/products.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
import { serve } from "@hono/node-server";
import { agentAccess } from "@agent-access/client";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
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
  const access = host(19871),
    url = host(19870);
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
  let counts = {};
  await listen(19871, async (req) => {
    const path = new URL(req.url).pathname;
    counts[path] = (counts[path] ?? 0) + 1;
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
  const board = new Kanban();
  await add("kanban", 19776, async (origin, people) => ({
    app: application(board, people, origin),
    stop: () => board.close(),
  }));
  let store;
  if (privateSuite) {
    const { Store } = await import("../../agent-crm-sdk/dist/src/store.js");
    const { serve: serveCRM } = await import(
      "../../agent-crm-sdk/dist/src/server.js"
    );
    const { bind, link, managed } = await import(
      "../../agent-crm-sdk/dist/src/access.js"
    );
    const crm = await world.project(
      "CRM",
      ["read", "write"],
      host(19777),
      "/kit/mcp",
    );
    assert(crm.id);
    store = new Store(":memory:");
    bind(store.db, { issuer: access, project: crm.id, organization: org });
    link(store.db, person, store.add("Owner").id);
    link(store.db, await idOf(bob, front), store.add("Colleague", "viewer").id);
    const managedCRM = serveCRM(
      store,
      managed(store.db, {
        ...settings(crm),
        CRM_ACCESS_ORGANIZATION: org,
        CRM_ORIGIN: host(19777),
      }),
    ).listen(19777, "127.0.0.1");
    await once(managedCRM, "listening");
    close.push(() => {
      managedCRM.closeAllConnections();
      managedCRM.close();
      store.db.close();
    });
    env.CRM_MCP = crm.resource;

    policy.grants.push({
      target: crm.id,
      principals: ["organization:" + org],
      scopes: ["read", "write"],
    });
  }
  env.KIT_REFERENCE_KEYS = randomBytes(32).toString("hex");
  const logs = [];
  await listen(
    19870,
    gateway(env, (entry) => logs.push(entry)),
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
    const raw = (name, args = {}) => client.callTool({ name, arguments: args });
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

  const harness = await world.project("Harness");
  const query = new URLSearchParams({
    project: harness.id,
    resource: front.resource,
    return: harness.origin,
  });
  await owner.post("/agents/allow?" + query, {
    do: "allow",
    organization: org,
    scope: ["read", "write"],
    allProducts: "yes",
    product: [],
  });
  const people = readPeople(settings(harness), projectOf(harness.origin));
  const h = await connectedProducts(
    people,
    { person, organization: org },
    front.resource,
  );
  assert.equal(h.length, 1);
  assert.equal(h[0].name, "agent-kit");
  const single = new Client({ name: "demo-test", version: "1" });
  const proxy = await startGateway();
  close.push(() => proxy.close());
  const grant = await proxy.grant({ type: "login" }, h);
  close.push(() => grant.revoke());
  assert.equal(grant.mcpServers.length, 1);
  const target = new URL(grant.mcpServers[0].url);
  await single.connect(new StreamableHTTPClientTransport(target));
  close.push(() => single.close());

  const first = await connect(["*"]);
  const second = await connect(["*"], ["read", "write"], bob);
  const onlyBoard = await connect([product.kanban.id], ["read"], bob);
  const names = await first.tools();
  assert.equal(names.includes("crm_get"), privateSuite);
  assert(names.includes("kanban_commit"));
  assert(!names.some((n) => n.startsWith("crm_crm_")));
  assert(!(await second.tools()).includes("crm_update_deal"));
  assert(!(await onlyBoard.tools()).includes("crm_get"));
  assert.deepEqual(
    (await single.listTools()).tools.map((t) => t.name).sort(),
    names.sort(),
  );
  async function invoke(name, args) {
    const r = await single.callTool({ name, arguments: args });
    assert(!r.isError, JSON.stringify(r.content).slice(0, 180));
    return r.structuredContent;
  }
  let linkToDeal, deal;
  if (privateSuite) {
    const { value: company } = await invoke("crm_create_company", {
      key: "company",
      data: { name: "Example" },
    });
    const input = {
      key: "deal",
      data: {
        name: "Confidential",
        companyId: company.id,
        pipeline: "Sales",
        stage: "Discovery",
        team: [],
      },
    };
    deal = (await invoke("crm_create_deal", input)).value;
    assert.equal((await invoke("crm_create_deal", input)).value.id, deal.id);
    linkToDeal = await invoke("kit_reference", {
      tool: "crm_get",
      locator: { kind: "deals", id: deal.id },
    });
    assert(linkToDeal.reference.startsWith("kitref.v1."));
  }
  const links = linkToDeal ? [linkToDeal.reference] : [];
  const cmd = {
    project: "WORK",
    expectedRevision: 0,
    requestId: "one",
    edits: [
      { type: "createProject", name: "Work" },
      {
        type: "create",
        fields: { title: "Next steps", references: links },
      },
    ],
  };
  const firstCommit = await invoke("kanban_commit", cmd);
  assert.deepEqual(await invoke("kanban_commit", cmd), firstCommit);
  const task = await onlyBoard.raw("kanban_task", {
    project: "WORK",
    task: "WORK-1",
  });
  assert.deepEqual(task.structuredContent.task.references ?? [], links);
  if (linkToDeal) {
    assert(!JSON.stringify(task).includes(deal.name));
    assert.equal(
      (await first.raw("kit_resolve", linkToDeal)).structuredContent.value.name,
      deal.name,
    );
    assert((await onlyBoard.raw("kit_resolve", linkToDeal)).isError);
    assert((await second.raw("kit_resolve", linkToDeal)).isError);
  }
  const boardRef = await invoke("kit_reference", {
    tool: "kanban_task",
    locator: { project: "WORK", task: "WORK-1" },
  });
  assert.equal(
    (await onlyBoard.raw("kit_resolve", boardRef)).structuredContent.task.title,
    "Next steps",
  );
  const resources = (await first.client.listResources()).resources;
  for (const prefix of [
    "ui://agent-kanban/",
    ...(privateSuite ? ["ui://agent-crm/"] : []),
  ]) {
    const uri = resources.find((r) => r.uri.startsWith(prefix)).uri;
    assert.match(
      (await first.client.readResource({ uri })).contents[0].text,
      /ui\/initialize/,
    );
  }
  if (privateSuite) {
    const events = store.db.prepare("SELECT trace FROM kit_events").all();
    assert.equal(events.length, 2);
    for (const event of events)
      assert(
        logs.some(
          (l) =>
            l.event === "tool" && l.trace === event.trace && l.outcome === "ok",
        ),
      );
    assert(!JSON.stringify(logs).includes("Confidential"));
    assert(!JSON.stringify(logs).includes(linkToDeal.reference));
    assert(
      logs.some(
        (e) =>
          e.event === "tool" &&
          e.trace &&
          e.person === person &&
          e.product === "crm",
      ),
    );
  }
  console.log(
    privateSuite
      ? "Harness, two OAuth clients, board-only access, team restrictions, keyed replay, opaque links and both UI resources passed."
      : "Harness, Kanban, scoped discovery, keyed replay, task references and the UI resource passed.",
  );
} finally {
  for (const stop of close.reverse()) await stop();
  rmSync(tmp, { recursive: true, force: true });
}
