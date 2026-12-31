import { test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { CrmClient, day, openTasks } from "../src/client.ts";
import { Crm } from "../src/crm.ts";
import { localDirectory } from "../src/directory.ts";
import { LOCAL } from "../src/members.ts";
import { restrict, review } from "../src/privacy.ts";
import { first, local as setup, membersOf, place, serve } from "./crew.ts";

const meeting = {
  name: "Meet Noor",
  occurredAt: "2026-05-01T09:00:00Z",
  channel: "Meeting" as const,
  followUp: { name: "Send deck", due: "2026-05-03" },
};
test("atomic interaction, retries, stale edits, and task history", async (t) => {
  const { api, db, a } = await setup(t);
  const p = await api.create("people", { name: "Noor" });
  const data = { ...meeting, personIds: [p.id] };
  const [logged, second] = await Promise.all([
    api.create("interactions", data, "intent"),
    api.create("interactions", data, "intent"),
  ]);
  assert.deepEqual(logged, second);
  await assert.rejects(
    api.create("interactions", { ...data, name: "Changed" }, "intent"),
    { status: 409 },
  );
  const { items, total } = await api.list("tasks", { related: p.id });
  assert.equal(total, 1);
  assert.equal(first(items).id, logged.followUpId);
  assert.equal(first(items).interactionId, logged.id);
  await api.update("tasks", first(items).id, 1, { status: "Done" });
  await assert.rejects(
    api.update("tasks", first(items).id, 1, { status: "Waiting" }),
    { status: 409 },
  );
  assert.equal((await api.history("tasks", first(items).id)).length, 2);
  const again = new Crm(
    db,
    { organization: LOCAL, member: a.id, write: true, via: "api" },
    localDirectory,
  );
  assert.equal(first((await again.list("tasks", {})).items).status, "Done");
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
  const { db, url, viewer, a } = await setup(t);
  assert.equal((await fetch(`${url}/v1/workspace`)).status, 401);
  const read = new CrmClient(url, viewer.token);
  await read.workspace();
  await assert.rejects(read.create("people", { name: "Noor" }), {
    status: 403,
  });
  await membersOf(db, LOCAL, (members) => members.revoke(a.id));
  await assert.rejects(new CrmClient(url, a.token).workspace(), {
    status: 401,
  });
  assert.equal(
    (
      await fetch(`${url}/v1/workspace`, {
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
    companyId: first(w.companies).id,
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
  assert.equal(first(openTasks([updated])).due, meeting.followUp.due);
  await assert.rejects(
    api.create("tasks", { ...meeting.followUp, timeZone: "Invalid" }),
    { status: 400 },
  );
});
for (const mode of ["http", "stdio"])
  test(`real MCP ${mode} client can log, query and edit`, async (t) => {
    const at = await place(t);
    const [a, b] = await at.use((db) =>
      membersOf(
        db,
        LOCAL,
        async (members) =>
          [await members.add("Alex"), await members.add("Pat")] as const,
      ),
    );
    const client = new Client({ name: "test", version: "1" });
    /** Works with the tools, and gives the ids of the interaction and of a private task. */
    const work = async (transport: Transport) => {
      await client.connect(transport);
      const call = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({
          name: `crm_${name}`,
          arguments: args,
        });
        const text = first(r.content as { text: string }[]).text;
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
      const personal = await call("create_task", {
        key: "personal",
        data: { ...meeting.followUp, interactionId: i.id, private: true },
      });
      assert.equal(personal.private, true);
      return { followUpId: i.followUpId, personal: personal.id };
    };
    /** What others see of it afterwards, over HTTP. */
    const check = async (
      url: string,
      { followUpId, personal }: Awaited<ReturnType<typeof work>>,
    ) => {
      const api = new CrmClient(url, a.token);
      assert.equal((await api.get("tasks", followUpId)).status, "Done");
      assert.equal(first(await api.history("tasks", followUpId)).via, "mcp");
      const peer = new CrmClient(url, b.token);
      await assert.rejects(peer.get("tasks", personal), { status: 404 });
    };
    if (mode === "http")
      return at.use(async (db) => {
        const url = await serve(t, db);
        const headers = { Authorization: `Bearer ${a.token}` };
        const done = await work(
          new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
            requestInit: { headers },
          }),
        );
        await client.close();
        await check(url, done);
      });
    // Its own process, which has a folder to itself while it runs.
    const done = await work(
      new StdioClientTransport({
        command: process.execPath,
        args: ["src/mcp.ts"],
        env: { ...at.env, CRM_TOKEN: a.token },
      }),
    );
    await client.close();
    await at.use(async (db) => check(await serve(t, db), done));
  });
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
  const spec = await (await fetch(`${url}/openapi.json`)).json();
  assert.ok(spec.paths["/people/{id}/context"].get);
});
test("viewer MCP sessions cannot call edit tools even by name", async (t) => {
  const { url, viewer } = await setup(t);
  const client = new Client({ name: "viewer", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${viewer.token}` } },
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

test("private tasks on a shared meeting stay private across every read path", async (t) => {
  const { api, b, url } = await setup(t);
  const peer = new CrmClient(url, b.token);
  const shared = await api.create("interactions", {
    ...meeting,
    followUp: undefined,
  });
  const task = await api.create("tasks", {
    ...meeting.followUp,
    interactionId: shared.id,
    private: true,
  });
  assert.equal(task.private, true);
  assert.equal((await peer.workspace()).tasks.length, 0);
  assert.deepEqual((await peer.context("interactions", shared.id)).tasks, []);
  assert.equal((await peer.list("tasks", { related: shared.id })).total, 0);
  await assert.rejects(peer.history("tasks", task.id), { status: 404 });
  await assert.rejects(peer.update("tasks", task.id, 1, { status: "Done" }), {
    status: 404,
  });
  await assert.rejects(api.update("tasks", task.id, 1, { private: false }), {
    status: 400,
  });
  await assert.rejects(api.update("tasks", task.id, 1, { ownerId: b.id }), {
    status: 400,
  });
  assert.equal(
    (await api.update("tasks", task.id, 1, { priority: "High" })).private,
    true,
  );
});

test("a linked task keeps both its requested deal restrictions and the source restrictions", async (t) => {
  const { api, b, url, viewer } = await setup(t);
  const company = await api.create("companies", { name: "Lumen" });
  const template = {
    pipeline: "Investment" as const,
    stage: "Sourced",
    companyId: company.id,
  };
  const first = await api.create("deals", {
    ...template,
    name: "Round 1",
    team: [b.id],
  });
  const second = await api.create("deals", {
    ...template,
    name: "Round 2",
    team: [viewer.id],
  });
  const source = await api.create("interactions", {
    ...meeting,
    dealIds: [first.id],
    followUp: undefined,
  });
  const task = await api.create("tasks", {
    ...meeting.followUp,
    interactionId: source.id,
    dealIds: [second.id],
  });
  assert.deepEqual(new Set(task.dealIds), new Set([first.id, second.id]));
  for (const person of [viewer, b]) {
    const peer = new CrmClient(url, person.token);
    await assert.rejects(peer.get("tasks", task.id), { status: 404 });
  }
  await assert.rejects(
    api.update("tasks", task.id, 1, { dealIds: [first.id] }),
    { status: 400 },
  );
  assert.deepEqual(
    (await api.update("tasks", task.id, 1, { status: "Done" })).dealIds,
    task.dealIds,
  );
});

test("conflicting nested visibility fails atomically without a receipt", async (t) => {
  const { api } = await setup(t);
  const invalid = {
    ...meeting,
    followUp: { ...meeting.followUp, private: true },
  };
  await assert.rejects(api.create("interactions", invalid, "atomic"), {
    status: 400,
  });
  const w = await api.workspace();
  assert.equal(w.interactions.length + w.tasks.length, 0);
  const fixed = await api.create(
    "interactions",
    { ...meeting, private: true },
    "atomic",
  );
  assert.equal((await api.get("tasks", fixed.followUpId ?? "")).private, true);
});

test("accept only three distinct CSV header cells and validate blank companies", async (t) => {
  const { api } = await setup(t);
  await assert.rejects(
    api.importPeople('"name,email",company\nPat,Acme', true),
    { status: 400 },
  );
  const valid = await api.importPeople(
    "name,email,company\nPat,pat@example.com,",
    true,
  );
  assert.equal(valid.added, 1);
  assert.equal((await api.workspace()).companies.length, 0);
});

test("simultaneous edits leave one committed revision and one conflict", async (t) => {
  const { api, b, url } = await setup(t);
  const peer = new CrmClient(url, b.token);
  const row = await api.create("people", { name: "Noor" });
  const writes = await Promise.allSettled([
    api.update("people", row.id, 1, { title: "CEO" }),
    peer.update("people", row.id, 1, { title: "CFO" }),
  ]);
  assert.equal(writes.filter((r) => r.status === "fulfilled").length, 1);
  const failure = writes.find((r) => r.status === "rejected");
  assert.equal(failure?.reason.status, 409);
  assert.equal((await api.history("people", row.id)).length, 2);
});

test("offline privacy recovery protects history and retires cached write responses", async (t) => {
  const { api, b, url, db, a } = await setup(t);
  const rows = db.of(LOCAL);
  const peer = new CrmClient(url, b.token);
  const parent = await api.create("interactions", meeting, "parent");
  const task = await peer.update(
    "tasks",
    parent.followUpId ?? "",
    1,
    { name: "Confidential memo", ownerId: b.id },
    "edit",
  );
  assert.equal((await rows.read(review))[0]?.id, task.id);
  const makePrivate = (version: number) =>
    rows.write((rows) => restrict(rows, task.id, version));
  await assert.rejects(makePrivate(1), /Version changed/);
  assert.equal((await peer.get("tasks", task.id)).name, task.name);
  await makePrivate(2);
  assert.equal((await rows.read(review)).length, 0);
  await assert.rejects(
    peer.update(
      "tasks",
      task.id,
      1,
      { name: "Confidential memo", ownerId: b.id },
      "edit",
    ),
    { status: 409 },
  );
  await assert.rejects(peer.history("tasks", task.id), { status: 404 });
  assert.deepEqual((await peer.context("interactions", parent.id)).tasks, []);
  assert.equal((await api.get("tasks", task.id)).ownerId, a.id);
  const revisions = await api.history("tasks", task.id);
  assert.equal(revisions.length, 3);
  assert.equal(first(revisions).via, "privacy");
  assert.equal(first(revisions).record.version, 3);
});

test("an import takes quoted cells without the spaces around them, as its preview does", async (t) => {
  const { api } = await setup(t);
  const csv =
    'name,email,company\nPat,pat@example.com," "\nNoor,noor@example.com,Lumen\nIda,ida@example.com,"Lumen "';
  assert.deepEqual(
    (await api.importPeople(csv)).rows.map(({ result }) => result),
    ["New", "New", "New"],
  );
  assert.equal((await api.importPeople(csv, true)).added, 3);
  const { people, companies } = await api.workspace();
  assert.equal(first(people).companyId, first(companies).id);
  assert.equal(companies.length, 1);
});

test("a deal keeps its currency, and has only members in its team", async (t) => {
  const { api, a, b, db } = await setup(t);
  const { id: companyId } = await api.create("companies", { name: "Lumen" });
  const deal = {
    ...{ name: "Renewal", companyId, amount: 100 },
    ...{ pipeline: "Sales" as const, stage: "Discovery" },
  };
  const euro = await api.create("deals", { ...deal, currency: "EUR" });
  assert.equal(euro.currency, "EUR");
  const later = await api.update("deals", euro.id, 1, { amount: 200 });
  assert.deepEqual([later.currency, later.amount], ["EUR", 200]);
  assert.equal((await api.create("deals", deal)).currency, "USD");

  const shared = await api.create("deals", { ...deal, team: [b.id] });
  assert.deepEqual(shared.team, [b.id]);
  const before = (await api.list("deals")).total;
  await membersOf(db, LOCAL, (members) => members.revoke(b.id));
  for (const id of [crypto.randomUUID(), b.id])
    await assert.rejects(api.create("deals", { ...deal, team: [a.id, id] }), {
      code: "invalid",
      message: "Unknown member",
    });
  assert.equal((await api.list("deals")).total, before);
});

test("a deal is lost only with a reason, and spaces are none", async (t) => {
  const { api } = await setup(t);
  const { id: companyId } = await api.create("companies", { name: "Lumen" });
  const deal = { name: "Renewal", companyId, pipeline: "Sales" as const };
  const lost = { stage: "Lost", reason: " \t\n " };
  const refused = { message: "Provide a pass or loss reason" };
  await assert.rejects(api.create("deals", { ...deal, ...lost }), refused);
  const { id } = await api.create("deals", { ...deal, stage: "Discovery" });
  await assert.rejects(api.update("deals", id, 1, lost), refused);
  const reason = " Too expensive ";
  const saved = await api.update("deals", id, 1, { ...lost, reason });
  assert.deepEqual([saved.stage, saved.reason], ["Lost", "Too expensive"]);
});

test("a task and its meeting stay linked, with the companies and deals of the meeting", async (t) => {
  const { api } = await setup(t);
  const { id: companyId } = await api.create("companies", { name: "Lumen" });
  const logged = await api.create("interactions", {
    ...{ ...meeting, companyIds: [companyId] },
  });
  assert.ok(logged.followUpId);
  const edited = await api.update("interactions", logged.id, 1, {
    notes: "Ok",
  });
  assert.equal(edited.followUpId, logged.followUpId);
  const task = { name: "Prepare", due: "2026-05-03" };
  const linked = await api.create("tasks", {
    ...{ ...task, interactionId: logged.id },
  });
  assert.deepEqual(linked.companyIds, [companyId]);

  // Together with its own, a task has at most 100 deals.
  const deal = { companyId, pipeline: "Sales" as const, stage: "Discovery" };
  const deals: string[] = [];
  for (let n = 0; n < 101; n++)
    deals.push((await api.create("deals", { ...deal, name: `Deal ${n}` })).id);
  const { id: interactionId } = await api.create("interactions", {
    ...{ ...meeting, dealIds: deals.slice(0, 60) },
  });
  const add = (dealIds: string[]) =>
    api.create("tasks", { ...task, interactionId, dealIds });
  assert.deepEqual(
    (await add(deals.slice(50, 100))).dealIds,
    deals.slice(0, 100),
  );
  await assert.rejects(add(deals.slice(50)), {
    code: "invalid",
    message: "Too many linked deals",
  });
});
