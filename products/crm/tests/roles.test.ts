/** Who may see and change what, for each kind of person, in one table. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { membersOf, organizations } from "./crew.ts";

/** What each may do: read (r) and edit (e), or nothing (-). */
const TABLE = {
  //                  company  team deal  its call  private call  its task
  owner: /*        */ ["re", "re", "re", "re", "re"],
  "on the team": /**/ ["re", "re", "re", "-", "-"],
  editor: /*       */ ["re", "-", "-", "-", "-"],
  viewer: /*       */ ["r", "-", "-", "-", "-"],
  "the owner's agent that only reads": ["r", "r", "r", "r", "r"],
  "the owner's agent in Kit": ["re", "re", "re", "re", "re"],
  "another organization": ["-", "-", "-", "-", "-"],
  "somebody who left": ["out", "out", "out", "out", "out"],
};
const KINDS = [
  ["companies", "company"],
  ["deals", "deal"],
  ["interactions", "interaction"],
  ["interactions", "interaction"],
  ["tasks", "task"],
] as const;

test("each role sees and changes what it may, by every way in", async (t) => {
  const { url, db, access, agent } = await organizations(t);
  const team = access.organization("Team");
  const rival = access.organization("Rival");
  const names = ["Owner", "Mate", "Editor", "Viewer", "Gone"] as const;
  const [owner, mate, editor, viewer, gone] = names.map((name) =>
    access.person(name, team),
  );
  assert.ok(owner && mate && editor && viewer && gone);
  const stranger = access.person("Stranger", rival);
  const kit = { kit: { personal: false } };
  const agents = {
    owner: agent(owner, team),
    "on the team": agent(mate, team),
    editor: agent(editor, team),
    viewer: agent(viewer, team),
    "the owner's agent that only reads": agent(owner, team, {
      scopes: ["read"],
    }),
    "the owner's agent in Kit": agent(owner, team, kit),
    "another organization": agent(stranger, rival),
    "somebody who left": agent(gone, team),
  };
  for (const { api } of Object.values(agents)) await api.workspace();
  const { me } = await agents.viewer.api.workspace();
  await membersOf(db, team, (members) => members.setRole(me.id, "viewer"));
  const { me: onTeam } = await agents["on the team"].api.workspace();
  const { api } = agents.owner;
  const company = await api.create("companies", { name: "Zebra company" });
  const deal = await api.create("deals", {
    name: "Zebra deal",
    companyId: company.id,
    ...{ pipeline: "Investment", stage: "Sourced", team: [onTeam.id] },
  });
  const occurredAt = "2026-05-01T09:00:00Z";
  const call = await api.create("interactions", {
    name: "Zebra call",
    ...{ occurredAt, channel: "Call", dealIds: [deal.id] },
  });
  const secret = await api.create("interactions", {
    name: "Zebra secret",
    ...{ occurredAt, channel: "Call", private: true },
    companyIds: [company.id],
    followUp: { name: "Zebra task", due: "2026-05-03" },
  });
  const ids = [
    company.id,
    deal.id,
    call.id,
    secret.id,
    secret.followUpId ?? "",
  ];
  access.leave(gone.id, team);

  for (const [role, expected] of Object.entries(TABLE)) {
    const who = agents[role as keyof typeof agents];
    const isKit = role.endsWith("Kit");
    const named = (name: string) => (isKit ? name : `crm_${name}`);
    const http = (path: string, init: RequestInit = {}) =>
      fetch(`${url}/v1${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${who.token}`,
          "content-type": "application/json",
        },
      });
    if (expected[0] === "out") {
      for (const path of ["/me", "/companies", `/companies/${company.id}`])
        assert.equal((await http(path)).status, 401, role);
      const sent = await who.send("tools/call", {
        name: "crm_search",
        arguments: { kind: "companies" },
      });
      assert.equal(sent.status, 401, role);
      continue;
    }
    const hidden = ids.filter((_, i) => expected[i] === "-");
    const said: string[] = [];
    const keep = async (response: Response) => {
      said.push(await response.text());
      return response.status;
    };
    for (const [i, [kind, noun]] of KINDS.entries()) {
      const id = ids[i] ?? "";
      const what = `${role}, ${kind} ${i}`;
      const may = expected[i] ?? "";
      const sees = may.includes("r");
      for (const part of ["", "/context", "/history"])
        assert.equal(
          await keep(await http(`/${kind}/${id}${part}`)),
          sees ? 200 : 404,
          what + part,
        );
      for (const tool of ["get", "get_context", "history"]) {
        const answer = await who.call(named(tool), { kind, id });
        assert.equal(answer.isError, !sees, `${what} ${tool}`);
        said.push(JSON.stringify(answer));
      }
      const list = JSON.stringify([
        await (await http(`/${kind}`)).json(),
        await (await http(`/${kind}?q=zebra`)).json(),
        await who.call(named("search"), { kind, q: "zebra" }),
        await who.call(named("search"), { kind, related: company.id }),
      ]);
      assert.equal(list.includes(`"id":"${id}"`), sees, `${what} lists`);
      said.push(list);
      // An edit that changes nothing would still be a new version.
      const stale = JSON.stringify({ version: 999, changes: {} });
      const canWrite = !/reads|viewer/.test(role);
      const wanted = canWrite ? (may === "re" ? 409 : 404) : 403;
      assert.equal(
        await keep(
          await http(`/${kind}/${id}`, { method: "PATCH", body: stale }),
        ),
        wanted,
        `${what} edit`,
      );
      const edit = await who.call(named(`update_${noun}`), {
        ...{ key: `${role} ${i}`, id, version: 999, changes: {} },
      });
      assert.equal(edit.isError, true);
      const code = { 409: "stale", 404: "not_found", 403: "forbidden" }[wanted];
      assert.match(edit.content[0]?.text ?? "", RegExp(`\\(${code}\\)`), what);
    }
    said.push(
      await (await http("/tasks?dueThrough=2030-01-01")).text(),
      JSON.stringify(await who.call(named("follow_ups"), {})),
    );
    // A link to a hidden record would also tell that there is one. The call says its deal, which who sees the call sees too.
    for (const id of hidden)
      for (const text of said)
        assert.ok(
          !text.includes(id) || /not_found|Refused/.test(text),
          `${role} hears of ${id}: ${text.slice(0, 200)}`,
        );
  }
});

test("a team is for its members and its owner: whoever is taken out sees it no more", async (t) => {
  const { db, access, agent } = await organizations(t);
  const team = access.organization("Team");
  const owner = agent(access.person("Owner", team), team);
  const mate = access.person("Mate", team);
  const mateAgent = agent(mate, team);
  const { me } = await mateAgent.api.workspace();
  const company = await owner.api.create("companies", { name: "Lumen" });
  const deal = await owner.api.create("deals", {
    name: "Round",
    companyId: company.id,
    ...{ pipeline: "Investment", stage: "Sourced", team: [me.id] },
  });
  assert.equal((await mateAgent.api.get("deals", deal.id)).id, deal.id);
  // Somebody who may see it keeps their receipt of it, and somebody who left gets none.
  const edited = await mateAgent.api.update("deals", deal.id, 1, {}, "mine");
  assert.equal(edited.version, 2);
  assert.equal(
    (await mateAgent.api.update("deals", deal.id, 1, {}, "mine")).version,
    2,
  );
  // One person's key is nothing to another person.
  await assert.rejects(owner.api.update("deals", deal.id, 1, {}, "mine"), {
    code: "stale",
  });
  access.leave(mate.id, team);
  await assert.rejects(mateAgent.api.update("deals", deal.id, 1, {}, "mine"), {
    status: 401,
  });
  const { items } = await owner.api.list("deals");
  assert.equal(items[0]?.version, 2);
  // Their work and what is known about them stay with the organization.
  const history = await owner.api.history("deals", deal.id);
  assert.equal(history[0]?.actor, me.id);
  assert.equal(
    (
      await db
        .of(team)
        .read((rows) =>
          rows.all("SELECT id FROM members WHERE organization = $1"),
        )
    ).length,
    2,
  );
});
