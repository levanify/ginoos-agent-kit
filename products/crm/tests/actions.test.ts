/** What Agent Access hears about the work of agents, through whichever door they come. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { type Kind, kinds } from "../src/schema.ts";
import { organizations } from "./crew.ts";

const occurredAt = "2026-05-01T09:00:00Z";
/** The tools that write each kind, and something to write. */
const writes: Record<Kind, [create: string, update: string, data: object]> = {
  companies: ["create_company", "update_company", {}],
  people: ["create_person", "update_person", {}],
  deals: [
    "create_deal",
    "update_deal",
    { pipeline: "Sales", stage: "Discovery" },
  ],
  interactions: [
    "log_interaction",
    "update_interaction",
    { channel: "Call", occurredAt },
  ],
  tasks: ["create_task", "update_task", { due: "2026-05-01" }],
};

test("each call of an agent over HTTP is reported once, under the name of the tool that does the same", async (t) => {
  const { access, agent, browser, url } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const { token, api, call } = agent(alex, team);
  const reader = agent(alex, team, { scopes: ["read"] });
  const { id: companyId } = await api.create("companies", { name: "Lumen" });

  /** What is reported of one request, and the answer. */
  const heard = async (
    route: string,
    body?: object | string,
    as = token,
    trace?: string,
  ) => {
    access.actions.length = 0;
    const [method = "", path = ""] = route.split(" ");
    const response = await fetch(`${url}/v1/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${as}`,
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(trace && { "x-kit-trace": trace }),
      },
      ...(body !== undefined && {
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    });
    const said = access.actions.map(({ ms, person, organization, ...done }) => {
      assert.ok(ms !== undefined && ms >= 0);
      assert.deepEqual([person, organization], [alex.id, team]);
      return done;
    });
    return { said, value: await response.json() };
  };
  const done = (
    action: string,
    item: string | null,
    outcome = "ok",
    trace: string | null = null,
  ) => [{ action, outcome, trace, item }];

  const trace = randomUUID();
  for (const kind of kinds) {
    const [create, update, more] = writes[kind];
    const data = {
      name: "Something secret",
      ...more,
      ...(kind === "deals" && { companyId }),
    };
    const made = await heard(`POST ${kind}`, data, token, trace);
    const { id } = made.value;
    assert.deepEqual(made.said, done(create, id, "ok", trace));
    const edit = { version: 1, changes: { name: "Other" } };
    const one = `${kind}/${id}`;
    const changed = await heard(`PATCH ${one}`, edit);
    assert.deepEqual(changed.said, done(update, id));
    const late = await heard(`PATCH ${one}`, edit);
    assert.deepEqual(late.said, done(update, id, "refused"));
    for (const [route, action, item] of [
      [`GET ${kind}?q=secret`, "search", null],
      [`GET ${one}`, "get", id],
      [`GET ${one}/context`, "get_context", id],
      [`GET ${one}/history`, "history", id],
    ] as const)
      assert.deepEqual((await heard(route)).said, done(action, item), route);

    // Refused, whatever the reason and however early.
    assert.deepEqual(
      (await heard(`POST ${kind}`, data, reader.token)).said,
      done(create, null, "refused"),
    );
    for (const body of ["{", undefined])
      assert.deepEqual(
        (await heard(`POST ${kind}`, body)).said,
        done(create, null, "refused"),
      );
    const never = randomUUID();
    assert.deepEqual(
      (await heard(`GET ${kind}/${never}`)).said,
      done("get", never, "refused"),
    );
    assert.deepEqual(
      (await heard(`GET ${kind}/Something-secret`)).said,
      done("get", null, "refused"),
    );
  }

  // These have no tool of their own.
  assert.deepEqual(
    (await heard("GET workspace")).said,
    done("workspace", null),
  );
  const csv = "name,email,company\nNoor,noor@example.com,";
  assert.deepEqual(
    (await heard("POST import", { csv, commit: true })).said,
    done("import_people", null),
  );

  // Not actions: who somebody is, and what CRM does not have.
  for (const route of ["GET me", "GET secrets", "DELETE people/1"])
    assert.deepEqual((await heard(route)).said, [], route);

  // The other door says the same, and people are nobody's agents.
  access.actions.length = 0;
  await call("crm_search", { kind: "people" });
  assert.deepEqual(
    access.actions.map(({ action }) => action),
    ["search"],
  );
  access.actions.length = 0;
  await browser(alex, team)("/v1/people", { name: "Ida" });
  assert.deepEqual(access.actions, []);
});

test("a request over HTTP that CRM itself could not do is reported as failed", async (t) => {
  const { access, agent } = await organizations(t);
  const team = access.organization("Team");
  const [alex, pat] = [access.person("Alex", team), access.person("Pat", team)];
  const { api } = agent(alex, team);
  const { me } = await agent(pat, team).api.workspace();
  const { call } = access;
  let calls = 0;
  access.call = ((...asked: Parameters<typeof call>) => {
    if (++calls > 1) access.away = true;
    return call(...asked);
  }) as typeof call;
  access.actions.length = 0;
  await assert.rejects(
    api.create("companies", { name: "Lumen", ownerId: me.id }),
    { code: "unavailable" },
  );
  assert.deepEqual(
    access.actions.map(({ action, outcome }) => [action, outcome]),
    [["create_company", "failed"]],
  );
});
