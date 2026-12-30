import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { Store } from "../src/store.js";
import { serve } from "../src/server.js";
import { bind, link, managed } from "../src/access.js";

test("one verified organization, local roles, private records and durable receipts on the managed endpoint", async (t) => {
  const store = new Store(":memory:");
  const alice = store.add("Alex"),
    bob = store.add("Alex", "viewer");
  let organization = "team",
    person = "a",
    write = true,
    delegated = true;
  const directory = createServer((req, res) => {
    assert.equal(req.url, "/v1/agent");
    assert.equal(req.headers.authorization, "Basic " + btoa("project:secret"));
    res.end(
      JSON.stringify({
        person: { id: person },
        agent: { id: "app" },
        organization,
        principals: ["organization:" + organization],
        kit: delegated ? { personal: false } : undefined,
        scopes: write ? ["read", "write"] : ["read"],
      }),
    );
  }).listen(0, "127.0.0.1");
  await once(directory, "listening");
  const address = directory.address();
  if (!address || typeof address === "string") throw Error();
  const issuer = "http://127.0.0.1:" + address.port;
  const env = {
    AGENT_ACCESS_URL: issuer,
    AGENT_ACCESS_ID: "project",
    AGENT_ACCESS_SECRET: "secret",
    CRM_ACCESS_ORGANIZATION: organization,
    CRM_ORIGIN: "http://localhost:4620",
  };
  const binding = { issuer, project: "project", organization };
  assert.throws(() => managed(store.db, env));
  bind(store.db, binding);
  assert.throws(() => bind(store.db, { ...binding, organization: "other" }));
  assert.throws(() =>
    managed(store.db, { ...env, AGENT_ACCESS_ID: "different" }),
  );
  link(store.db, "a", alice.id);
  link(store.db, "b", bob.id);
  assert.throws(() => link(store.db, "unknown", bob.id));
  const crm = serve(store, managed(store.db, env)).listen(0, "127.0.0.1");
  await once(crm, "listening");
  t.after(() => {
    crm.closeAllConnections();
    crm.close();
    directory.closeAllConnections();
    directory.close();
    store.db.close();
  });
  const target = crm.address();
  if (!target || typeof target === "string") throw Error();
  const url = "http://127.0.0.1:" + target.port + "/kit/mcp";
  const send = (method: string, params: object = {}) =>
    fetch(url, {
      method: "POST",
      headers: {
        authorization: "Bearer test",
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  const call = async (name: string, args: object) =>
    (await (await send("tools/call", { name, arguments: args })).json()).result;
  assert.equal((await fetch(url, { method: "POST" })).status, 401);
  const tools = (await (await send("tools/list")).json()).result.tools;
  assert.equal(tools.length, 16);
  assert(tools.every((t: { name: string }) => !t.name.startsWith("crm_")));
  const uri = tools.find((t: { name: string }) => t.name === "get")._meta.ui
    .resourceUri;
  const view = (await (await send("resources/read", { uri })).json()).result;
  assert.match(view.contents[0].text, /crm_get/);
  const args = { data: { name: "Example" }, key: "first" };
  const created = await call("create_company", args);
  assert.deepEqual(await call("create_company", args), created);
  assert(
    (await call("create_company", { ...args, data: { name: "Other" } }))
      .isError,
  );
  assert.equal(
    store.db.prepare("SELECT count(*) n FROM kit_events").get()?.n,
    1,
  );
  const deal = await call("create_deal", {
    key: "deal",
    data: {
      name: "Private",
      team: [],
      companyId: created.structuredContent.value.id,
      pipeline: "Sales",
      stage: "Discovery",
    },
  });
  const lookup = { kind: "deals", id: deal.structuredContent.value.id };
  assert.equal(
    (await call("get", lookup)).structuredContent.value.name,
    "Private",
  );
  write = false;
  assert.equal(
    (await (await send("tools/list")).json()).result.tools.length,
    6,
  );
  assert((await call("create_company", args)).isError);
  write = true;
  person = "b";
  assert((await call("get", lookup)).isError);
  assert((await call("create_company", args)).isError);
  organization = "other";
  assert.equal((await send("tools/list")).status, 403);
  organization = "team";
  delegated = false;
  assert.equal((await send("tools/list")).status, 403);
  delegated = true;
  person = "unknown";
  assert.equal((await send("tools/list")).status, 403);
  person = "a";
  store.db.prepare("UPDATE members SET token=NULL WHERE id=?").run(alice.id);
  assert.equal((await send("tools/list")).status, 403);
});
