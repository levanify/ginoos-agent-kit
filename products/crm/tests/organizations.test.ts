/** What Agent Access decides: who gets in, what they may do, and that organizations never meet. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CrmClient } from "../src/client.ts";
import { first, membersOf, organizations } from "./crew.ts";

const deal = {
  name: "Series A",
  pipeline: "Investment" as const,
  stage: "Sourced",
};

test("somebody who allowed an agent needs no linking, and their colleagues can be chosen at once", async (t) => {
  const { access, agent, browser } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const pat = access.person("Pat", team);

  const settings = await agent(alex, team).call("crm_settings", {});
  const { me, members } = settings.structuredContent?.value ?? {};
  assert.deepEqual([me.name, me.role], ["Alex", "editor"]);
  assert.deepEqual(
    members.map((member: { name: string }) => member.name),
    ["Alex", "Pat"],
  );
  // Pat never opened CRM, and can already be given work.
  const task = await agent(alex, team).api.create("tasks", {
    name: "Call back",
    due: "2026-05-01",
    ownerId: members[1].id,
  });
  const mine = await agent(pat, team).api.workspace();
  assert.equal(mine.me.id, members[1].id);
  assert.equal(first(mine.tasks).id, task.id);
  // The browser and the agent are the same member.
  const page = await (await browser(alex)("/v1/workspace")).json();
  assert.equal(page.me.id, me.id);
});

test("two organizations in one CRM cannot see or change each other's records, also by guessing ids", async (t) => {
  const { access, agent, browser } = await organizations(t);
  const team = access.organization("Team");
  const rival = access.organization("Rival");
  // Robin is in both, so nothing here rests on the people being different.
  const robin = access.person("Robin", team, rival);
  const ours = agent(robin, team);
  const theirs = agent(robin, rival);

  const company = await ours.api.create(
    "companies",
    { name: "Lumen" },
    "same-key",
  );
  const secret = await ours.api.create("deals", {
    ...deal,
    companyId: company.id,
  });
  const meeting = await ours.api.create("interactions", {
    name: "Intro",
    channel: "Call",
    occurredAt: "2026-05-01T09:00:00Z",
    dealIds: [secret.id],
    followUp: { name: "Send deck", due: "2026-05-03" },
  });
  const before = await ours.api.workspace();

  const seen = await theirs.api.workspace();
  for (const kind of [
    "companies",
    "people",
    "deals",
    "interactions",
    "tasks",
  ] as const) {
    assert.deepEqual(seen[kind], []);
    assert.equal((await theirs.api.list(kind)).total, 0);
  }
  assert.equal((await theirs.api.list("companies", { q: "Lumen" })).total, 0);
  assert.notEqual(seen.me.id, before.me.id);
  const missing = { status: 404, code: "not_found" };
  for (const [kind, id] of [
    ["companies", company.id],
    ["deals", secret.id],
    ["interactions", meeting.id],
    ["tasks", meeting.followUpId ?? ""],
  ] as const) {
    await assert.rejects(theirs.api.get(kind, id), missing);
    await assert.rejects(theirs.api.history(kind, id), missing);
    await assert.rejects(theirs.api.context(kind, id), missing);
    await assert.rejects(
      theirs.api.update(kind, id, 1, { name: "Taken" }),
      missing,
    );
    const read = await theirs.call("crm_get", { kind, id });
    assert.equal(
      first(read.content).text,
      "Refused (not_found): Record not found",
    );
  }
  await assert.rejects(
    theirs.api.create("deals", { ...deal, companyId: company.id }),
    missing,
  );
  await assert.rejects(
    theirs.api.create("tasks", {
      name: "Ours",
      due: "2026-05-01",
      ownerId: before.me.id,
    }),
    { code: "invalid" },
  );
  // A key belongs to its organization as well.
  const other = await theirs.api.create(
    "companies",
    { name: "Another" },
    "same-key",
  );
  assert.equal(other.name, "Another");

  // Neither an agent nor a browser gets further by naming the other organization.
  theirs.api.organization = team;
  await assert.rejects(theirs.api.workspace(), { status: 403 });
  const sam = access.person("Sam", rival);
  assert.equal((await browser(sam, team)("/v1/workspace")).status, 403);
  assert.deepEqual(await ours.api.workspace(), before);

  // In a browser Robin switches between them.
  const me = await (await browser(robin)("/v1/me")).json();
  assert.deepEqual(me, {
    organization: team,
    organizations: [
      { id: team, name: "Team" },
      { id: rival, name: "Rival" },
    ],
  });
  const names = async (organization: string) =>
    (
      await (await browser(robin, organization)("/v1/workspace")).json()
    ).companies.map((each: { name: string }) => each.name);
  assert.deepEqual(await names(team), ["Lumen"]);
  assert.deepEqual(await names(rival), ["Another"]);
});

test("an agent that may only read cannot write, by HTTP or by the name of a tool", async (t) => {
  const { access, agent } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const reader = agent(alex, team, { scopes: ["read"] });
  const { tools } = await reader.rpc("tools/list");
  assert.equal(tools.length, 6);
  assert.ok(tools.every((tool) => !/create|update|log/.test(tool.name)));
  const refused = await reader.call("crm_create_company", {
    key: "a",
    data: { name: "Lumen" },
  });
  assert.equal(refused.isError, true);
  assert.equal(
    first(refused.content).text,
    "Refused (forbidden): Viewer access only",
  );
  assert.deepEqual(refused._meta, { error: { code: "forbidden" }, kit: {} });
  await assert.rejects(reader.api.create("companies", { name: "Lumen" }), {
    status: 403,
  });
  const writer = agent(alex, team);
  assert.deepEqual((await writer.api.workspace()).companies, []);
  await writer.api.create("companies", { name: "Lumen" });
  assert.equal((await reader.api.workspace()).companies.length, 1);

  const without = agent(alex, team, { scopes: ["write"] });
  await assert.rejects(without.api.workspace(), { status: 403 });
  const personal = agent(alex, team, { kit: { personal: true } });
  assert.equal((await personal.send("tools/list")).status, 403);
  const nowhere = agent(alex, null);
  await assert.rejects(nowhere.api.workspace(), { status: 403 });
});

test("a member who was made a viewer stays one, whatever their agent may do", async (t) => {
  const { access, agent, db } = await organizations(t);
  const team = access.organization("Team");
  const alex = agent(access.person("Alex", team), team);
  const { me } = await alex.api.workspace();
  await membersOf(db, team, (members) => members.setRole(me.id, "viewer"));
  assert.equal((await alex.api.workspace()).me.role, "viewer");
  await assert.rejects(alex.api.create("companies", { name: "Lumen" }), {
    status: 403,
  });
});

test("somebody who left the organization is out, and their work stays with its members", async (t) => {
  const { access, agent, browser } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const pat = access.person("Pat", team);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const theirs = agent(pat, team);
  const own = await theirs.api.create("companies", { name: "Lumen" });
  const alexes = agent(alex, team);
  const { me: patsId } = await theirs.api.workspace();

  access.leave(pat.id, team);
  assert.equal((await theirs.send("tools/list")).status, 401);
  assert.equal((await browser(pat, team)("/v1/workspace")).status, 403);
  await assert.rejects(theirs.api.workspace(), { code: "unauthorized" });

  // The list of everybody is read again after a minute.
  t.mock.timers.tick(61_000);
  const { members, companies } = await alexes.api.workspace();
  assert.deepEqual(
    members.find((member) => member.id === patsId.id),
    { ...patsId, former: true },
  );
  assert.equal(first(companies).ownerId, patsId.id);
  // The record can still be edited, but nothing new goes to somebody who left.
  const edited = await alexes.api.update("companies", own.id, 1, {
    sector: "Energy",
  });
  assert.equal(edited.ownerId, patsId.id);
  await assert.rejects(
    alexes.api.create("tasks", {
      name: "Call",
      due: "2026-05-01",
      ownerId: patsId.id,
    }),
    { code: "invalid", message: "Unknown member" },
  );

  access.join(pat.id, team);
  assert.equal((await theirs.api.workspace()).me.id, patsId.id);
});

test("private records and deal teams hold between people of one organization", async (t) => {
  const { access, agent } = await organizations(t);
  const team = access.organization("Team");
  const alex = agent(access.person("Alex", team), team);
  const pat = agent(access.person("Pat", team), team);
  const company = await alex.api.create("companies", { name: "Lumen" });
  const secret = await alex.api.create("deals", {
    ...deal,
    companyId: company.id,
    team: [],
  });
  await alex.api.create("tasks", {
    name: "Mine",
    due: "2026-05-01",
    private: true,
  });
  const { deals, tasks, companies } = await pat.api.workspace();
  assert.deepEqual([deals, tasks, companies.length], [[], [], 1]);
  await assert.rejects(pat.api.get("deals", secret.id), { status: 404 });
});

test("a repeated key gives the first receipt and writes once, through every connection of a person", async (t) => {
  const { access, agent, db } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const direct = agent(alex, team);
  const kit = agent(alex, team, { kit: { personal: false } });
  const trace = "11111111-2222-4333-8444-555555555555";
  const input = { key: "intent", data: { name: "Lumen" } };
  const created = await kit.call("create_company", input, {
    "x-kit-trace": trace,
  });
  assert.equal(created.isError, false);
  assert.deepEqual(await kit.call("create_company", input), created);
  assert.deepEqual(
    (await direct.call("crm_create_company", input)).structuredContent,
    created.structuredContent,
  );
  assert.deepEqual(
    await direct.api.create("companies", input.data, "intent"),
    created.structuredContent?.value,
  );
  const changed = await kit.call("create_company", {
    ...input,
    data: { name: "Other" },
  });
  assert.match(first(changed.content).text, /^Refused \(key_reused\): /);
  assert.deepEqual(changed._meta, {
    error: { code: "key_reused" },
    kit: { refused: "request" },
  });
  assert.equal((await direct.api.workspace()).companies.length, 1);
  // One write leaves one event, with the agent and the trace of the gateway.
  const events = await db
    .of(team)
    .read((rows) =>
      rows.all("SELECT action,trace FROM events WHERE organization=$1"),
    );
  assert.deepEqual(events, [{ action: "POST companies", trace }]);
  const history = await direct.api.history(
    "companies",
    created.structuredContent?.value.id,
  );
  assert.equal(first(history).via, "kit");
});

test("one address serves Kit with plain names and a record view, and everybody else with crm_ names", async (t) => {
  const { access, agent } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const kit = agent(alex, team, { kit: { personal: false } });
  const { tools } = await kit.rpc("tools/list");
  assert.ok(tools.every((tool) => !tool.name.startsWith("crm_")));
  const { value } =
    (await kit.call("create_company", { key: "a", data: { name: "Lumen" } }))
      .structuredContent ?? {};
  const lookup = { kind: "companies", id: value.id };
  assert.deepEqual((await kit.call("get", lookup)).structuredContent, {
    value,
    lookup,
  });
  const { uri } = first((await kit.rpc("resources/list")).resources);
  const view = await kit.rpc("resources/read", { uri });
  assert.match(first(view.contents).text, /<title>CRM record</);

  const direct = agent(alex, team);
  assert.ok(
    (await direct.rpc("tools/list")).tools.every((tool) =>
      tool.name.startsWith("crm_"),
    ),
  );
  assert.equal((await direct.call("get", lookup)).isError, true);
});

test("agents learn how to sign in, and browsers are sent there", async (t) => {
  const { url, access, browser } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const agent = await fetch(`${url}/mcp`, { method: "POST" });
  assert.equal(agent.status, 401);
  assert.equal(agent.headers.get("www-authenticate"), "Bearer");
  const visitor = await fetch(url, { redirect: "manual" });
  assert.equal(visitor.status, 303);
  assert.match(visitor.headers.get("location") ?? "", /\/access\/signin/);
  const signedOut = await fetch(`${url}/v1/workspace`);
  assert.equal((await signedOut.json()).code, "signed_out");
  assert.equal((await browser(alex)("/v1/workspace")).status, 200);
  // The token of a local member opens nothing here.
  await assert.rejects(new CrmClient(url, "x".repeat(64)).workspace(), {
    code: "unauthorized",
  });
});

test("a page elsewhere cannot write with somebody's session", async (t) => {
  const { access, browser } = await organizations(t);
  const team = access.organization("Team");
  const alex = browser(access.person("Alex", team));
  const data = { name: "Lumen" };
  for (const origin of ["https://elsewhere.example", "null", ""])
    assert.equal((await alex("/v1/companies", data, { origin })).status, 403);
  assert.equal((await alex("/v1/companies", data)).status, 200);
});

test("a write for one member is refused when another one is signed in", async (t) => {
  const { access, agent, browser } = await organizations(t);
  const team = access.organization("Team");
  const [alex, pat] = [access.person("Alex", team), access.person("Pat", team)];
  const { me } = await agent(alex, team).api.workspace();
  const write = (who: { cookie: string }) =>
    browser(who)("/v1/companies", { name: "Lumen" }, { "x-member": me.id });
  const refused = await write(pat);
  assert.equal(refused.status, 401);
  assert.equal((await refused.json()).code, "signed_out");
  assert.equal((await agent(pat, team).api.list("companies")).total, 0);
  assert.equal((await write(alex)).status, 200);
});

test("nothing is shown while Agent Access is away", async (t) => {
  const { access, agent } = await organizations(t);
  const team = access.organization("Team");
  const alex = agent(access.person("Alex", team), team);
  await alex.api.workspace();
  access.away = true;
  await assert.rejects(alex.api.workspace(), {
    status: 502,
    code: "unavailable",
  });
});

test("a query that names no organization neither compiles nor runs", async (t) => {
  const { db } = await organizations(t);
  await assert.rejects(
    // @ts-expect-error -- it would read the records of every organization.
    db.of("org_team").read((rows) => rows.all("SELECT * FROM records")),
    /bind message|parameters/,
  );
});

test("a query that asks for the rows of others finds and changes none, in any table", async (t) => {
  const { db, access, agent } = await organizations(t);
  const [team, rival] = [
    access.organization("Team"),
    access.organization("Rival"),
  ];
  const robin = access.person("Robin", team, rival);
  for (const organization of [team, rival])
    await agent(robin, organization).api.create(
      "companies",
      { name: "Lumen" },
      "key",
    );
  // Every table that a query can reach, so a new one without a rule fails here.
  const tables = await db.of(team).read((rows) =>
    rows.all<{ name: string }>(
      `SELECT table_name AS name FROM information_schema.tables
       WHERE table_schema='public' AND 'organization'<>$1 ORDER BY name`,
    ),
  );
  assert.deepEqual(
    tables.map(({ name }) => name),
    ["events", "history", "members", "receipts", "records"],
  );
  const count = (organization: string, table: string) =>
    db.of(organization).read(async (rows) => {
      const found = await rows.get<{ n: number }>(
        `SELECT count(*) AS n FROM ${table} WHERE organization=$1`,
      );
      return found?.n;
    });
  for (const { name } of tables) {
    assert.equal(await count(rival, name), 1, name);
    await db.of(team).write(async (rows) => {
      const others = `${name} WHERE organization<>$1` as const;
      assert.deepEqual(await rows.all(`SELECT * FROM ${others}`), [], name);
      assert.equal(await rows.run(`DELETE FROM ${others}`), 0, name);
      const all = await rows.all(
        `SELECT organization FROM ${name} WHERE organization=$1 OR true`,
      );
      assert.deepEqual(all, [{ organization: team }], name);
    });
    // Nor can one give a row to others.
    await assert.rejects(
      db
        .of(team)
        .write((rows) =>
          rows.run(`UPDATE ${name} SET organization=$2 WHERE organization=$1`, [
            rival,
          ]),
        ),
      /row-level security/,
      name,
    );
    assert.equal(await count(rival, name), 1, name);
  }
});
