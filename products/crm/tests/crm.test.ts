import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Store } from "../src/store.js";
import { serve } from "../src/server.js";
import { CrmClient, day, openTasks } from "../src/client.js";

async function setup(t: import("node:test").TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "crm-")),
    path = join(dir, "test.sqlite");
  const store = new Store(path);
  const a = store.add("Alex"),
    b = store.add("Pat"),
    viewer = store.add("Viewer", "viewer");
  const server = serve(store);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error();
  const url = "http://127.0.0.1:" + addr.port;
  const api = new CrmClient(url, a.token);
  t.after(() => {
    server.closeAllConnections();
    server.close();
    store.db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { store, a, b, viewer, url, api, path };
}
const meeting = {
  name: "Meet Noor",
  occurredAt: "2026-05-01T09:00:00Z",
  channel: "Meeting" as const,
  followUp: { name: "Send deck", due: "2026-05-03" },
};
test("atomic interaction, retries, stale edits, task history and persistent state", async (t) => {
  const { api, path, a } = await setup(t);
  const p = await api.create("people", { name: "Noor" });
  const data = { ...meeting, personIds: [p.id] };
  const [first, second] = await Promise.all([
    api.create("interactions", data, "intent"),
    api.create("interactions", data, "intent"),
  ]);
  assert.deepEqual(first, second);
  await assert.rejects(
    api.create("interactions", { ...data, name: "Changed" }, "intent"),
    { status: 409 },
  );
  const { items, total } = await api.list("tasks", { related: p.id });
  assert.equal(total, 1);
  assert.equal(items[0].id, first.followUpId);
  assert.equal(items[0].interactionId, first.id);
  await api.update("tasks", items[0].id, 1, { status: "Done" });
  await assert.rejects(
    api.update("tasks", items[0].id, 1, { status: "Waiting" }),
    { status: 409 },
  );
  assert.equal((await api.history("tasks", items[0].id)).length, 2);
  const copy = new Store(path);
  assert.equal(copy.run(a.token, "GET", "/workspace").tasks[0].status, "Done");
  copy.db.close();
});
test("restricted and private activity cannot leak via links, search, direct lookup or history", async (t) => {
  const { api, b, url } = await setup(t);
  const other = new CrmClient(url, b.token);
  const company = await api.create("companies", { name: "Lumen" });
  const d = await api.create("deals", {
    name: "Secret",
    pipeline: "Investment",
    stage: "Screening",
    companyId: company.id,
    team: [],
  });
  const i = await api.create("interactions", {
    ...meeting,
    companyIds: [company.id],
    dealIds: [d.id],
  });
  await api.create("interactions", { ...meeting, private: true });
  const w = await other.workspace();
  assert.equal(w.companies.length, 1);
  assert.equal(w.interactions.length + w.deals.length + w.tasks.length, 0);
  assert.equal((await other.list("deals", { q: "Secret" })).total, 0);
  await assert.rejects(other.get("interactions", i.id), { status: 404 });
  await assert.rejects(other.history("deals", d.id), { status: 404 });
  await assert.rejects(
    other.create("tasks", { ...meeting.followUp, dealIds: [d.id] }),
    { status: 404 },
  );
  await assert.rejects(api.update("deals", d.id, 1, { team: [b.id] }), {
    status: 400,
  });
  await assert.rejects(
    api.create("interactions", {
      ...meeting,
      private: true,
      followUp: { ...meeting.followUp, ownerId: b.id },
    }),
    { status: 400 },
  );
  assert.equal((await api.workspace()).interactions.length, 2);
});
test("HTTP authentication, revocation and read-only grants", async (t) => {
  const { url, store, viewer, a } = await setup(t);
  assert.equal((await fetch(url + "/v1/workspace")).status, 401);
  const read = new CrmClient(url, viewer.token);
  await read.workspace();
  await assert.rejects(read.create("people", { name: "Noor" }), {
    status: 403,
  });
  store.db.prepare("UPDATE members SET token=NULL WHERE id=?").run(a.id);
  await assert.rejects(new CrmClient(url, a.token).workspace(), {
    status: 401,
  });
  assert.equal(
    (
      await fetch(url + "/v1/workspace", {
        headers: { Origin: "https://untrusted.example" },
      })
    ).status,
    403,
  );
});
test("CSV preview, repeated imports and distinct pursuits", async (t) => {
  const { api } = await setup(t);
  const csv =
    "name,email,company\nNoor,noor@example.org,Lumen\nNoor,NOOR@example.org,Lumen\nInvalid,!,Lumen";
  assert.deepEqual(
    (await api.importPeople(csv)).rows.map((r) => r.result),
    ["New", "Duplicate", "Invalid"],
  );
  assert.equal((await api.workspace()).people.length, 0);
  assert.equal((await api.importPeople(csv, true)).added, 1);
  assert.equal((await api.importPeople(csv, true)).added, 0);
  const w = await api.workspace();
  const input = {
    companyId: w.companies[0].id,
    pipeline: "Sales" as const,
    stage: "Discovery",
  };
  const d = await api.create("deals", { ...input, name: "New" });
  const second = await api.create("deals", { ...input, name: "Renewal" });
  await assert.rejects(api.update("deals", d.id, 1, { stage: "Lost" }), {
    status: 400,
  });
  await assert.rejects(api.update("deals", d.id, 1, { stage: "Invested" }), {
    status: 400,
  });
  await api.update("deals", d.id, 1, { stage: "Won" });
  assert.equal((await api.get("deals", second.id)).stage, "Discovery");
});
test("calendar dates and snoozes preserve original deadlines", async (t) => {
  const { api } = await setup(t);
  const task = await api.create("tasks", {
    ...meeting.followUp,
    timeZone: "America/New_York",
    snoozeUntil: day(3),
  });
  assert.equal(openTasks([task]).length, 0);
  const updated = await api.update("tasks", task.id, 1, { snoozeUntil: null });
  assert.equal(openTasks([updated])[0].due, meeting.followUp.due);
  await assert.rejects(
    api.create("tasks", { ...meeting.followUp, timeZone: "Invalid" }),
    { status: 400 },
  );
});
for (const mode of ["http", "stdio"])
  test(
    "real MCP " +
      mode +
      " client can log, query and edit via a shared database",
    async (t) => {
      const { a, url, path, api } = await setup(t);
      const client = new Client({ name: "test", version: "1" });
      const transport =
        mode === "http"
          ? new StreamableHTTPClientTransport(new URL(url + "/mcp"), {
              requestInit: { headers: { Authorization: "Bearer " + a.token } },
            })
          : new StdioClientTransport({
              command: process.execPath,
              args: ["dist/src/mcp.js"],
              env: { CRM_DB: path, CRM_TOKEN: a.token },
            });
      await client.connect(transport);
      t.after(() => client.close());
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({
          name: "crm_" + name,
          arguments: args,
        });
        const text = (r.content as { text: string }[])[0].text;
        assert.ok(!r.isError, text);
        return JSON.parse(text);
      };
      assert.equal((await client.listTools()).tools.length, 16);
      const p = await call("create_person", {
        key: "p",
        data: { name: "Noor" },
      });
      const args = { key: "meeting", data: { ...meeting, personIds: [p.id] } };
      const i = await call("log_interaction", args);
      await call("log_interaction", args);
      const brief = await call("get_context", { kind: "people", id: p.id });
      assert.equal(brief.tasks.length, 1);
      assert.equal(brief.interactions[0].id, i.id);
      const tasks = await call("follow_ups", { personId: p.id });
      assert.equal(tasks.length, 1);
      assert.equal(tasks[0].id, i.followUpId);
      await call("update_task", {
        key: "done",
        id: i.followUpId,
        version: 1,
        changes: { status: "Done" },
      });
      assert.equal((await api.workspace()).tasks[0].status, "Done");
      assert.equal((await api.history("tasks", i.followUpId))[0].via, "mcp");
    },
  );
test("a past interaction keeps the previous employer and the OpenAPI document covers context", async (t) => {
  const { api, url } = await setup(t);
  const old = await api.create("companies", { name: "Old firm" });
  const next = await api.create("companies", { name: "New firm" });
  const p = await api.create("people", { name: "Noor", companyId: old.id });
  await api.create("interactions", { ...meeting, personIds: [p.id] });
  await api.update("people", p.id, 1, { companyId: next.id });
  assert.equal((await api.context("companies", old.id)).interactions.length, 1);
  assert.equal(
    (await api.context("companies", next.id)).interactions.length,
    0,
  );
  assert.equal((await api.context("people", p.id)).company?.name, next.name);
  const spec = await (await fetch(url + "/openapi.json")).json();
  assert.ok(spec.paths["/people/{id}/context"].get);
});
test("viewer MCP sessions cannot call edit tools even by name", async (t) => {
  const { url, viewer } = await setup(t);
  const client = new Client({ name: "viewer", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + viewer.token } },
    }),
  );
  t.after(() => client.close());
  assert.ok(
    (await client.listTools()).tools.every((x) => x.annotations?.readOnlyHint),
  );
  const result = await client.callTool({
    name: "crm_create_person",
    arguments: { key: "no", data: { name: "Denied" } },
  });
  assert.equal(result.isError, true);
});
