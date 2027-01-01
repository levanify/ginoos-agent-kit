/**
 * Every answer and refusal of HTTP and MCP, word for word, as they are in tests/answers. A program or an agent may
 * rest on any of them. UPDATE_ANSWERS=1 writes the files again, only for what callers should see from now on.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { local, membersOf, organizations } from "./crew.ts";
import { listener, NEVER, same, WRONG } from "./listener.ts";

test("HTTP says the same as ever, of a CRM on its own", async (t) => {
  const { url, a, b, viewer, db } = await local(t);
  const { ask, heard, note } = listener(url);
  for (const { id } of [a, b, viewer]) note(id);
  const as = a.token;
  const { id: company } = await ask("POST /v1/companies", {
    as,
    body: { name: " Lumen ", domain: "lumen.example", tags: ["a", "a"] },
  });
  const fill = (value: unknown) =>
    JSON.parse(JSON.stringify(value).replaceAll("$company", company));

  for (const [kind, wrong] of Object.entries(WRONG))
    for (const body of wrong)
      await ask(`POST /v1/${kind}`, { as, body: fill(body) });

  // The body and its headers.
  for (const body of ["{", "null", ""])
    await ask("POST /v1/people", { as, body });
  await ask("POST /v1/people", { as });
  await ask("POST /v1/people", {
    ...{ as, body: { name: "Noor" } },
    headers: { "content-type": "text/plain" },
  });
  const person = await ask("POST /v1/people", {
    ...{ as, body: { name: "Noor", email: null, companyId: null } },
    headers: { "content-type": "application/json; charset=utf-8" },
  });

  // Edits.
  const path = `/v1/companies/${company}`;
  for (const body of [
    {},
    { version: 1 },
    { version: "1", changes: {} },
    { version: 0, changes: {} },
    { version: 1.5, changes: {} },
    { version: 1, changes: [] },
    { version: 1, changes: {}, more: 1 },
    { version: 1, changes: { surprise: 1 } },
    { version: 1, changes: { name: "" } },
    { version: 1, changes: { version: 7 } },
    { version: 1, changes: { followUp: {} } },
    { version: 2, changes: { name: "Late" } },
    { version: 1, changes: {} },
    { version: 2, changes: { sector: "Energy", domain: "" } },
  ])
    await ask(`PATCH ${path}`, { as, body });
  await ask(`PATCH /v1/people/${company}`, {
    ...{ as, body: { version: 3, changes: {} } },
  });
  await ask(`PATCH /v1/companies/${NEVER}`, { as, body: {} });

  // What a record keeps from its creation.
  const deal = await ask("POST /v1/deals", {
    as,
    body: fill({
      ...{ name: "Round", companyId: "$company", pipeline: "Investment" },
      ...{ stage: "Sourced", team: [], amount: 5, probability: 12.5 },
      ...{ closeDate: null, roles: [{ personId: person.id, role: " CEO " }] },
    }),
  });
  for (const changes of [
    { team: [b.id] },
    { pipeline: "Sales", stage: "Won" },
    { stage: "Passed" },
    { stage: "Passed", reason: "Price" },
    { ownerId: b.id },
    { companyId: null },
  ])
    await ask(`PATCH /v1/deals/${deal.id}`, {
      ...{ as, body: { version: 1, changes } },
    });
  const meeting = await ask("POST /v1/interactions", {
    as,
    body: {
      ...{ name: "Intro", channel: "Meeting", personIds: [person.id] },
      ...{ occurredAt: "2026-05-01T09:00:00+08:00", dealIds: [deal.id] },
      followUp: { name: "Send deck", due: "2026-05-03" },
    },
  });
  await ask(`PATCH /v1/interactions/${meeting.id}`, {
    ...{ as, body: { version: 1, changes: { private: true } } },
  });
  await ask(`PATCH /v1/tasks/${meeting.followUpId}`, {
    ...{ as, body: { version: 1, changes: { interactionId: NEVER } } },
  });
  await ask(`PATCH /v1/tasks/${meeting.followUpId}`, {
    ...{ as, body: { version: 1, changes: { status: "Done" } } },
  });

  // Lists.
  for (const query of [
    "",
    "?q=lumen",
    "?q=",
    "?q=%00",
    "?limit=1",
    "?limit=0",
    "?limit=501",
    "?limit=abc",
    "?limit=",
    "?limit=1.5",
    "?limit=%201%20",
    "?limit=0x10",
    "?offset=1",
    "?offset=-1",
    "?offset=",
    "?related=x",
    `?related=${company}`,
    "?ownerId=x",
    `?ownerId=${a.id}`,
    "?status=Done",
    "?status=",
    "?dueThrough=soon",
    "?dueThrough=2026-05-03",
    "?surprise=1",
    "?q=lumen&q=other",
    "?limit=0&offset=-1&related=x&ownerId=y&dueThrough=z",
  ])
    await ask(
      `GET /v1/${query.includes("due") ? "tasks" : "companies"}${query}`,
      {
        as,
      },
    );

  // One record.
  for (const [kind, id] of [
    ["companies", company],
    ["people", person.id],
    ["deals", deal.id],
    ["interactions", meeting.id],
    ["tasks", meeting.followUpId],
    ["people", company],
    ["people", NEVER],
    ["people", "x"],
    ["people", "%00"],
    ["people", "a%2Fb"],
    ["people", "%E0%A4%A"],
    ["notes", company],
  ])
    for (const part of ["", "/context", "/history"])
      await ask(`GET /v1/${kind}/${id}${part}`, { as });

  // Repeated.
  const once = (body: unknown, key: string, to = "POST /v1/people") =>
    ask(to, { as, body, headers: { "idempotency-key": key } });
  await once({ name: "Ida" }, "one");
  await once({ name: "Ida" }, "one");
  await once({ name: "Ida", email: null }, "one");
  await once({ name: "Ida" }, "one", "POST /v1/companies");
  await once({ name: "" }, "one");
  await once({ name: "" }, "two");
  await once({ name: "Ida" }, "two");
  await once({ name: "Ida" }, "x".repeat(161));
  await once({ name: "" }, "x".repeat(161));
  await once({ name: "Empty key" }, "");
  await once({ version: 9, changes: {} }, "three", `PATCH ${path}`);
  await once({ version: 3, changes: {} }, "three", `PATCH ${path}`);
  await once({ version: 3, changes: {} }, "three", `PATCH ${path}`);

  // Import.
  for (const body of [
    {},
    { csv: "", commit: false },
    { csv: "name,email,company", commit: false },
    { csv: "name,email,company", commit: "no" },
    { csv: 'name,email,company\n"open', commit: false },
    { csv: "name,email,company\na,b", commit: false },
    { csv: "name,email\nIda,ida@example.com", commit: false },
    { csv: "x".repeat(500_001), commit: false, more: 1 },
    {
      csv: `name,email,company${"\na,,".repeat(1001)}`,
      commit: false,
    },
    {
      csv: "name,email,company\nLea,lea@example.com,LUMEN\nLea,LEA@example.com,\n,x@example.com,\nBo,no,\nBo,,",
      commit: true,
    },
  ])
    await ask("POST /v1/import", { as, body });

  // Who asks.
  for (const token of ["", "wrong", viewer.token, b.token]) {
    await ask("GET /v1/me", { as: token });
    await ask("GET /v1/workspace", { as: token });
    await ask(`GET /v1/deals/${deal.id}`, { as: token });
    await ask("POST /v1/people", { as: token, body: { name: "" } });
    await ask(`PATCH /v1/deals/${deal.id}`, { as: token, body: {} });
    await ask("POST /v1/import", { as: token, body: {} });
  }
  await ask("GET /v1/me", { headers: { authorization: `bearer  ${as}` } });
  await ask("GET /v1/me", { headers: { authorization: `Basic ${as}` } });
  for (const member of [a.id, b.id, ""])
    for (const route of ["GET /v1/me", "GET /v1/nothing"])
      await ask(route, { as, headers: { "x-member": member } });
  await ask("GET /v1/me", { as, headers: { "x-organization": "other" } });
  await membersOf(db, "local", (members) => members.revoke(b.id));
  await ask("GET /v1/me", { as: b.token });
  await ask("GET /v1/workspace", { as });

  // What there is not.
  for (const route of [
    "GET /v1",
    "GET /v1/",
    "GET /v1/people/",
    "GET /v1/me/",
    "GET /v1/notes",
    "POST /v1/notes",
    "POST /v1/me",
    "GET /v1/import",
    "GET /v1/import/x",
    "GET /v1/workspace/x",
    "PUT /v1/people",
    "DELETE /v1/people/x",
    "PATCH /v1/people",
    "POST /v1/people/x",
    "PATCH /v1/people/x/history",
    "GET /v1/people/x/y",
    "GET /v1/people/x/history/z",
    "OPTIONS /v1/people",
    "HEAD /v1/me",
    "HEAD /health",
    "GET /nothing",
    "POST /nothing",
    "POST /health",
    "DELETE /v1/people/x/y/z",
    "GET /assets/none.js",
    "GET /assets/none.png",
    "GET /assets/../package.json",
    "GET /Health",
    "POST /",
  ])
    await ask(route, { as });
  await ask("DELETE /v1/people/x");
  await ask("GET /health", {
    headers: { origin: "https://elsewhere.example" },
  });
  await ask("GET /nothing", { headers: { origin: url } });
  same("http-local", heard);
});

test("HTTP says the same as ever, with Agent Access", async (t) => {
  const { url, access, agent, browser } = await organizations(t);
  const { ask, heard, note } = listener(url);
  const team = access.organization("Team");
  const rival = access.organization("Rival");
  const alex = access.person("Alex", team, rival);
  const nobody = access.person("Nobody");
  for (const id of [team, rival, alex.id, nobody.id]) note(id);
  const cookie = alex.cookie.split(";")[0] ?? "";
  const page = (route: string, headers = {}, body?: unknown) =>
    ask(route, { headers: { cookie, ...headers }, ...(body ? { body } : {}) });
  const plain = heard;
  await ask("GET /");
  await ask("GET /v1/me");
  await ask("POST /v1/people", { body: { name: "Noor" } });
  await ask("GET /nothing");
  await ask("GET /v1/me", { as: "wrong" });
  await page("GET /v1/me");
  await page("GET /v1/me", { "x-organization": rival });
  await page("GET /v1/me", { "x-organization": "org_other" });
  await page("GET /v1/me", { "x-organization": "" });
  await page("POST /v1/people", {}, { name: "Noor" });
  await page("POST /v1/people", { origin: url }, { name: "Noor" });
  await page("DELETE /v1/people/x");
  await page("DELETE /v1/people/x", { origin: url });
  await ask("GET /v1/me", {
    headers: { cookie: nobody.cookie.split(";")[0] ?? "" },
  });
  const readOnly = agent(alex, team, { scopes: ["read"] });
  const writeOnly = agent(alex, team, { scopes: ["write"] });
  const personal = agent(alex, team, { kit: { personal: true } });
  const nowhere = agent(alex, null);
  const usual = agent(alex, team);
  for (const { token } of [readOnly, writeOnly, personal, nowhere, usual]) {
    await ask("GET /v1/me", { as: token });
    await ask("GET /v1/workspace", { as: token });
    await ask("POST /v1/people", { as: token, body: { name: "Bo" } });
    await ask("GET /v1/me", {
      as: token,
      headers: { "x-organization": rival },
    });
  }
  access.away = true;
  await ask("GET /v1/me", { as: usual.token });
  await page("GET /v1/me");
  access.away = false;
  access.leave(alex.id, team);
  await ask("GET /v1/me", { as: usual.token });
  assert.equal((await browser(alex)("/v1/me")).status, 200);
  // Cookies say nothing about CRM.
  for (const said of plain)
    said.ask = said.ask.replace(/cookie: [^|]+/, "cookie");
  same("http-access", heard);
});

test("the OpenAPI document says the same as ever", async (t) => {
  const { url } = await local(t);
  const { ask, heard } = listener(url);
  await ask("GET /openapi.json");
  same("openapi", heard);
});
