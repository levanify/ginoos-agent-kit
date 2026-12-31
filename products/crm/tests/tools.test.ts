/**
 * Every tool, tried as everybody who could call it. A new tool does not compile until it has an example here,
 * and the example is then run directly, through Kit and over HTTP, by each role, twice, and against old state.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type TestContext, test } from "node:test";
import type { Done } from "@agent-access/client";
import type { ToolName } from "../src/actions.ts";
import { first, membersOf, organizations } from "./crew.ts";

/** Records of Alex, at version 1. The deal is only for Alex. */
type Prepared = Record<
  "me" | "company" | "person" | "deal" | "secret" | "meeting" | "task",
  string
>;
type Input = Record<string, unknown>;
type Example = {
  input(p: Prepared): Input;
  /** How many records there are more afterwards. */
  adds?: number;
  /** A part of what the tool gives. */
  gives(p: Prepared): unknown;
  /** The same over HTTP, for tools that have an endpoint of their own. */
  http?(
    p: Prepared,
    input: Input,
  ): [method: string, path: string, body?: object];
  /** The same for a record that only Alex may see. */
  hidden?(p: Prepared): Input;
};
const due = "2026-05-01";
const occurredAt = "2026-05-01T09:00:00Z";

const create = (
  kind: string,
  data: (p: Prepared) => Input,
  gives: (p: Prepared) => Input = data,
  hidden?: (p: Prepared) => Input,
  adds = 1,
): Example => ({
  adds,
  input: (p) => ({ key: "new", data: data(p) }),
  gives: (p) => ({ ...gives(p), version: 1, createdBy: p.me }),
  http: (_, { data }) => ["POST", `/v1/${kind}`, data as object],
  ...(hidden && { hidden: (p) => ({ key: "new", data: hidden(p) }) }),
});
const update = (
  kind: string,
  id: (p: Prepared) => string,
  changes: Input,
  hidden?: (p: Prepared) => string,
): Example => ({
  input: (p) => ({ key: "edit", id: id(p), version: 1, changes }),
  gives: (p) => ({ ...changes, id: id(p), version: 2 }),
  http: (p, { version, changes }) => [
    "PATCH",
    `/v1/${kind}/${id(p)}`,
    { version, changes },
  ],
  ...(hidden && {
    hidden: (p) => ({ key: "edit", id: hidden(p), version: 1, changes }),
  }),
});
const secretDeal = (p: Prepared) => ({ kind: "deals", id: p.secret });

const examples: Record<ToolName, Example> = {
  search: {
    input: () => ({ kind: "deals", q: "RENEW" }),
    gives: (p) => ({ total: 1, items: [{ id: p.deal, name: "Renewal" }] }),
    http: () => ["GET", "/v1/deals?q=RENEW"],
  },
  get: {
    input: (p) => ({ kind: "deals", id: p.deal }),
    gives: (p) => ({ id: p.deal, name: "Renewal", companyId: p.company }),
    http: (p) => ["GET", `/v1/deals/${p.deal}`],
    hidden: secretDeal,
  },
  get_context: {
    input: (p) => ({ kind: "people", id: p.person }),
    gives: (p) => ({
      record: { id: p.person },
      company: { id: p.company },
      deals: [{ id: p.deal }],
      tasks: [{ id: p.task }],
      interactions: [{ id: p.meeting }],
    }),
    http: (p) => ["GET", `/v1/people/${p.person}/context`],
    hidden: secretDeal,
  },
  history: {
    input: (p) => ({ kind: "tasks", id: p.task }),
    gives: (p) => [{ id: p.task, version: 1, actor: p.me, via: "api" }],
    http: (p) => ["GET", `/v1/tasks/${p.task}/history`],
    hidden: secretDeal,
  },
  settings: {
    input: () => ({}),
    gives: (p) => ({
      me: { id: p.me, name: "Alex", role: "editor" },
      members: [{ name: "Alex" }, { name: "Pat" }],
      pipelines: { Sales: ["Discovery"] },
    }),
  },
  follow_ups: {
    input: () => ({ dueThrough: "2026-05-03" }),
    gives: (p) => [{ id: p.task, name: "Send deck", ownerId: p.me }],
  },
  create_company: create("companies", () => ({
    name: "Arcadia",
    domain: "arcadia.example",
  })),
  update_company: update("companies", (p) => p.company, { sector: "Energy" }),
  create_person: create("people", (p) => ({
    name: "Ida",
    email: "ida@example.com",
    companyId: p.company,
  })),
  update_person: update("people", (p) => p.person, { title: "Partner" }),
  create_deal: create("deals", (p) => ({
    name: "Series B",
    pipeline: "Investment",
    stage: "Sourced",
    companyId: p.company,
    amount: 12500,
    team: [],
  })),
  update_deal: update(
    "deals",
    (p) => p.deal,
    { stage: "Qualified" },
    (p) => p.secret,
  ),
  log_interaction: create(
    "interactions",
    (p) => ({
      name: "Second call",
      channel: "Call",
      occurredAt,
      personIds: [p.person],
      followUp: { name: "Send terms", due },
    }),
    // The company of the person at that time.
    (p) => ({ name: "Second call", companyIds: [p.company] }),
    (p) => ({ name: "Call", channel: "Call", occurredAt, dealIds: [p.secret] }),
    2,
  ),
  update_interaction: update("interactions", (p) => p.meeting, {
    notes: "They agreed",
  }),
  create_task: create(
    "tasks",
    (p) => ({ name: "Prepare", due, interactionId: p.meeting }),
    (p) => ({ status: "Open", timeZone: "UTC", personIds: [p.person] }),
    (p) => ({ name: "Prepare", due, dealIds: [p.secret] }),
  ),
  update_task: update("tasks", (p) => p.task, { status: "Done" }),
};
const writes = (name: string) => /^(create|update|log)_/.test(name);

async function prepare(t: TestContext) {
  const world = await organizations(t);
  const { access, agent, db } = world;
  const team = access.organization("Team");
  const [alex, pat] = [access.person("Alex", team), access.person("Pat", team)];
  const direct = agent(alex, team);
  const { api } = direct;
  const { id: company } = await api.create("companies", { name: "Lumen" });
  const { id: person } = await api.create("people", {
    name: "Noor",
    companyId: company,
  });
  const deal = {
    pipeline: "Sales" as const,
    stage: "Discovery",
    companyId: company,
    roles: [{ personId: person, role: "Buyer" }],
  };
  const { id: shared } = await api.create("deals", {
    ...deal,
    name: "Renewal",
  });
  const { id: secret } = await api.create("deals", {
    ...deal,
    roles: [],
    name: "Confidential",
    team: [],
  });
  const { id: meeting, followUpId: task = "" } = await api.create(
    "interactions",
    {
      name: "Intro",
      channel: "Meeting",
      occurredAt,
      personIds: [person],
      followUp: { name: "Send deck", due: "2026-05-03" },
    },
  );
  const { me, members } = await api.workspace();
  const prepared: Prepared = {
    ...{ me: me.id, company, person, deal: shared, secret, meeting, task },
  };
  /** Everything that is stored for the team. */
  const everything = () =>
    db
      .of(team)
      .read(async (rows) => [
        await rows.all(
          "SELECT * FROM records WHERE organization=$1 ORDER BY id",
        ),
        await rows.all(
          "SELECT * FROM history WHERE organization=$1 ORDER BY id,version",
        ),
        await rows.all(
          "SELECT * FROM receipts WHERE organization=$1 ORDER BY key",
        ),
      ]);
  const http = async (
    [method, path, body]: [string, string, object?],
    headers: Record<string, string> = {},
    { token } = direct,
  ) => {
    const response = await fetch(world.url + path, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body && { "content-type": "application/json" }),
        ...headers,
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, value: await response.json() };
  };
  const patsId = first(members.filter(({ name }) => name === "Pat")).id;
  const kit = agent(alex, team, { kit: { personal: false } });
  return {
    ...world,
    team,
    alex,
    pat,
    patsId,
    direct,
    kit,
    prepared,
    everything,
    http,
  };
}
/** The code of a refusal, or nothing. */
const codeOf = (reply: { _meta?: unknown }) =>
  (reply._meta as { error?: { code: string } } | undefined)?.error?.code;

for (const [name, { input, gives, http, hidden, adds = 0 }] of Object.entries(
  examples,
)) {
  test(`${name}: gives the same directly, through Kit and over HTTP`, async (t) => {
    for (const way of ["direct", "kit"] as const) {
      const world = await prepare(t);
      const tool = way === "kit" ? name : `crm_${name}`;
      const reply = await world[way].call(tool, input(world.prepared));
      const text = first(reply.content).text;
      assert.equal(reply.isError, false, text);
      const { value } = reply.structuredContent ?? {};
      assert.partialDeepStrictEqual(value, gives(world.prepared));
      assert.deepEqual(JSON.parse(text), value);
    }
    if (!http) return;
    const world = await prepare(t);
    const given = input(world.prepared);
    const { status, value } = await world.http(http(world.prepared, given));
    assert.equal(status, 200, JSON.stringify(value));
    assert.partialDeepStrictEqual(value, gives(world.prepared));
  });

  test(`${name}: needs the right scope, role and organization`, async (t) => {
    const world = await prepare(t);
    const { access, agent, prepared, alex, pat, team, everything } = world;
    const given = input(prepared);
    const before = await everything();
    const reader = agent(alex, team, { scopes: ["read"] });
    await membersOf(world.db, team, (members) =>
      members.setRole(world.patsId, "viewer"),
    );
    const viewer = agent(pat, team);
    for (const only of [reader, viewer]) {
      const code = codeOf(await only.call(`crm_${name}`, given));
      assert.equal(code, writes(name) ? "forbidden" : undefined);
      const listed = (await only.rpc("tools/list")).tools.map(
        (one) => one.name,
      );
      assert.equal(listed.includes(`crm_${name}`), !writes(name));
      if (!http || !writes(name)) continue;
      const answer = await world.http(http(prepared, given), {}, only);
      assert.deepEqual([answer.status, answer.value.code], [403, "forbidden"]);
    }

    // The same person, in another organization, with every id of this one.
    const rival = access.organization("Rival");
    access.join(alex.id, rival);
    const elsewhere = await agent(alex, rival).call(`crm_${name}`, given);
    const answer = JSON.stringify(elsewhere);
    for (const id of Object.values(prepared)) assert.ok(!answer.includes(id));
    if (/"(id|companyId|personIds|interactionId)"/.test(JSON.stringify(given)))
      assert.equal(codeOf(elsewhere), "not_found");
    assert.deepEqual(await everything(), before);

    access.disallow(reader.token);
    assert.equal((await reader.send("tools/list")).status, 401);
  });

  test(`${name}: changes nothing when it is sent again`, async (t) => {
    const { direct, prepared, everything } = await prepare(t);
    const given = input(prepared);
    const before = await everything();
    const answer = await direct.call(`crm_${name}`, given);
    const once = await everything();
    assert.equal(
      JSON.stringify(before) === JSON.stringify(once),
      !writes(name),
    );
    assert.equal(first(once).length - first(before).length, adds);
    assert.deepEqual(await direct.call(`crm_${name}`, given), answer);
    assert.deepEqual(await everything(), once);
  });

  test(`${name}: refuses what it does not know`, async (t) => {
    const { direct, prepared, everything } = await prepare(t);
    const before = await everything();
    const reply = await direct.call(`crm_${name}`, {
      ...input(prepared),
      surprise: true,
    });
    assert.equal(codeOf(reply), "invalid");
    assert.deepEqual(await everything(), before);
  });

  test(`${name}: tells Agent Access that it was used, and nothing that somebody wrote`, async (t) => {
    const { access, kit, prepared, alex, team } = await prepare(t);
    const trace = randomUUID();
    const given = input(prepared);
    access.actions.length = 0;
    const reply = await kit.call(name, given, { "x-kit-trace": trace });
    await kit.call(name, { ...given, surprise: true });
    await kit.call("Something secret", given);
    const { value } = reply.structuredContent ?? {};
    const item = given.id ?? value.id ?? null;
    const by = { action: name, person: alex.id, organization: team };
    assert.deepEqual(
      access.actions.map(({ ms, ...done }) => {
        assert.ok(ms !== undefined && ms >= 0);
        return done;
      }),
      [
        { ...by, outcome: "ok", item, trace },
        { ...by, outcome: "refused", item: given.id ?? null, trace: null },
      ],
    );
  });

  if (hidden)
    test(`${name}: answers for a hidden record as for one that never was`, async (t) => {
      const world = await prepare(t);
      const { agent, pat, team, prepared, direct, everything } = world;
      const theirs = hidden(prepared);
      const never = hidden({ ...prepared, secret: randomUUID() });
      const before = await everything();
      const pats = agent(pat, team);
      const refused = await pats.call(`crm_${name}`, theirs);
      assert.equal(codeOf(refused), "not_found");
      assert.deepEqual(await pats.call(`crm_${name}`, never), refused);
      assert.deepEqual(await everything(), before);
      assert.equal((await direct.call(`crm_${name}`, theirs)).isError, false);
    });

  if (writes(name))
    test(`${name}: refuses a key that was used for something else`, async (t) => {
      const { direct, prepared, everything } = await prepare(t);
      const given = input(prepared);
      await direct.call(`crm_${name}`, given);
      const once = await everything();
      const field = name.startsWith("update_") ? "changes" : "data";
      const other = {
        ...given,
        [field]: { ...(given[field] as object), notes: "Something else" },
      };
      assert.equal(
        codeOf(await direct.call(`crm_${name}`, other)),
        "key_reused",
      );
      assert.deepEqual(await everything(), once);
    });

  if (name.startsWith("update_"))
    test(`${name}: refuses an old version`, async (t) => {
      const { direct, prepared, everything } = await prepare(t);
      const given = input(prepared);
      await direct.call(`crm_${name}`, given);
      const once = await everything();
      const late = { ...given, key: "late" };
      assert.equal(codeOf(await direct.call(`crm_${name}`, late)), "stale");
      assert.deepEqual(await everything(), once);
    });
}

test("a call that CRM itself could not do is reported as failed", async (t) => {
  const { access, kit, prepared, patsId } = await prepare(t);
  const { call } = access;
  let calls = 0;
  access.call = ((...asked: Parameters<typeof call>) => {
    if (++calls > 1) access.away = true;
    return call(...asked);
  }) as typeof call;
  access.actions.length = 0;
  const changes = { ownerId: patsId };
  const given = { key: "a", id: prepared.task, version: 1, changes };
  const reply = await kit.call("update_task", given);
  assert.equal(codeOf(reply), "unavailable");
  const [done] = access.actions satisfies Done[];
  assert.deepEqual([done?.outcome, done?.item], ["failed", prepared.task]);
});
