/**
 * Every answer and refusal of HTTP and MCP, word for word, as they are in tests/answers. A program or an agent may
 * rest on any of them. UPDATE_ANSWERS=1 writes the files again, only for what callers should see from now on.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { local, membersOf, organizations } from "./crew.ts";

interface Said {
  ask: string;
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}
/** Headers that say something to a caller. */
const HEADERS = ["allow", "www-authenticate", "location", "content-type"];
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g;
const MOMENT = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;
/** A long text is only told by its length. */
const LONG = /(.{1,3}?)\1{39,}/g;

/** Writes down what a server says. IDs get a name by the order in which they come, and moments of now have none. */
function listener(url: string) {
  const heard: Said[] = [];
  const names = new Map<string, string>();
  const plain = (text: string) =>
    text
      .replaceAll(url, "http://crm")
      .replaceAll(encodeURIComponent(url), "http%3A%2F%2Fcrm")
      .replace(UUID, (id) => {
        if (id === NEVER) return id;
        const name = names.get(id) ?? `id-${names.size + 1}`;
        names.set(id, name);
        return name;
      })
      .replace(MOMENT, "<now>")
      .replace(/\b[0-9a-f]{64}\b/g, "<token>")
      .replace(LONG, (all, part) => `<${part} ${all.length / part.length}x>`);
  const ask = async (
    route: string,
    {
      body,
      headers = {},
      as = "",
    }: {
      body?: unknown;
      headers?: Record<string, string>;
      as?: string;
    } = {},
  ) => {
    const [method = "", path = ""] = route.split(" ");
    const text = typeof body === "string" ? body : JSON.stringify(body);
    const response = await fetch(url + path, {
      method,
      redirect: "manual",
      headers: {
        ...(as && { authorization: `Bearer ${as}` }),
        ...(body !== undefined && { "content-type": "application/json" }),
        ...headers,
      },
      ...(text !== undefined && { body: text }),
    });
    const said = await response.text();
    const isJson = response.headers.get("content-type")?.includes("json");
    const asked = { ...headers };
    const shown = Object.entries(asked).map(([k, v]) => `${k}: ${v}`);
    const value = isJson && said ? JSON.parse(said) : said;
    heard.push({
      ask: plain([route, ...shown, text ?? ""].filter(Boolean).join(" | ")),
      status: response.status,
      headers: Object.fromEntries(
        HEADERS.flatMap((name) => {
          const given = response.headers.get(name);
          return given === null ? [] : [[name, plain(given)]];
        }),
      ),
      body: JSON.parse(plain(JSON.stringify(value))),
    });
    return value;
  };
  return { ask, heard, note: (id: string) => void plain(id) };
}
/** An id that no record has. */
const NEVER = "99999999-9999-4999-8999-999999999999";

function same(name: string, heard: Said[]) {
  const file = new URL(`answers/${name}.json`, import.meta.url);
  if (process.env.UPDATE_ANSWERS)
    writeFileSync(file, `${JSON.stringify(heard, null, 1)}\n`);
  assert.ok(existsSync(file), "Run it with UPDATE_ANSWERS=1 first");
  const before: Said[] = JSON.parse(readFileSync(file, "utf8"));
  const by = (all: Said[]) => all.map(({ ask }) => ask);
  assert.deepEqual(by(heard), by(before));
  for (const [i, said] of heard.entries()) assert.deepEqual(said, before[i]);
}

/** Input that does not fit, for each kind of record. */
const WRONG: Record<string, unknown[]> = {
  companies: [
    {},
    { name: "" },
    { name: "  " },
    { name: 5 },
    { name: null },
    { name: "x".repeat(241) },
    { name: "Lumen", surprise: 1 },
    { name: "Lumen", surprise: 1, other: 2 },
    { name: "Lumen", notes: "x".repeat(16_001) },
    { name: "Lumen", tags: "a" },
    { name: "Lumen", tags: [""] },
    { name: "Lumen", tags: Array.from({ length: 51 }, () => "a") },
    { name: "Lumen", archived: "yes" },
    { name: "Lumen", ownerId: "me" },
    { name: "Lumen", ownerId: NEVER },
    { name: "Lumen", fields: { "1a": "x" } },
    { name: "Lumen", fields: { size: null } },
    { name: "Lumen", fields: { size: "x".repeat(501) } },
    { name: "Lumen", domain: 1, sector: 2 },
    [],
    "text",
    5,
  ],
  people: [
    { name: "Noor", email: "noor" },
    { name: "Noor", email: "" },
    { name: "Noor", email: 5 },
    { name: "Noor", companyId: "x" },
    { name: "Noor", companyId: NEVER },
    { name: "Noor", phone: "1".repeat(501) },
  ],
  deals: [
    { name: "Round" },
    { name: "Round", companyId: NEVER, pipeline: "Other", stage: "Won" },
    { name: "Round", companyId: NEVER, pipeline: "Sales", stage: "Won" },
    {
      name: "Round",
      companyId: "$company",
      pipeline: "Sales",
      stage: "Sourced",
    },
    { name: "Round", companyId: "$company", pipeline: "Sales", stage: "Lost" },
    ...[
      { amount: -1 },
      { amount: 1.5 },
      { amount: "5" },
      { amount: 1e300 },
      { currency: "JPY" },
      { probability: 101 },
      { probability: -1 },
      { closeDate: "2026-02-30" },
      { closeDate: "tomorrow" },
      { roles: [{ personId: "x" }] },
      { roles: [{ personId: NEVER, role: "Buyer" }] },
      { roles: [{ personId: NEVER, role: "Buyer", more: 1 }] },
      { team: [NEVER] },
      { team: ["x", "y", "z", "a", "b", "c"] },
      { team: Array.from({ length: 101 }, () => NEVER) },
    ].map((more) => ({
      ...{ name: "Round", companyId: "$company" },
      ...{ pipeline: "Sales", stage: "Discovery" },
      ...more,
    })),
  ],
  interactions: [
    { name: "Call" },
    { name: "Call", channel: "Fax", occurredAt: "2026-05-01T09:00:00Z" },
    { name: "Call", channel: "Call", occurredAt: "2026-05-01" },
    { name: "Call", channel: "Call", occurredAt: "2026-05-01T09:00:00" },
    ...[
      { direction: "Up" },
      { personIds: [NEVER] },
      { dealIds: [NEVER] },
      { companyIds: "x" },
      { private: 1 },
      { followUp: {} },
      { followUp: { name: "Next", due: "soon" } },
      { followUp: { name: "Next", due: "2026-05-01", private: true } },
      { followUp: { name: "Next", due: "2026-05-01", ownerId: NEVER } },
    ].map((more) => ({
      ...{ name: "Call", channel: "Call", occurredAt: "2026-05-01T09:00:00Z" },
      ...more,
    })),
  ],
  tasks: [
    { name: "Next" },
    { name: "Next", due: "2026-13-01" },
    ...[
      { timeZone: "Mars/Base" },
      { timeZone: "x".repeat(81) },
      { timeZone: 5 },
      { status: "Gone" },
      { priority: "Low" },
      { snoozeUntil: "x" },
      { interactionId: NEVER },
      { interactionId: null },
    ].map((more) => ({ name: "Next", due: "2026-05-01", ...more })),
  ],
};
const TOOL = {
  companies: "company",
  people: "person",
  deals: "deal",
  interactions: "interaction",
  tasks: "task",
} as const;
const accept = "application/json, text/event-stream";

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

test("MCP says the same as ever", async (t) => {
  const { url, access, agent } = await organizations(t);
  const { ask, heard, note } = listener(url);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  for (const id of [team, alex.id]) note(id);
  const direct = agent(alex, team);
  const kit = agent(alex, team, { kit: { personal: false } });
  const reader = agent(alex, team, { scopes: ["read"] });
  const rpc = (
    { token }: { token: string },
    method: string,
    params?: unknown,
    headers: Record<string, string> = {},
  ) =>
    ask("POST /mcp", {
      as: token,
      headers: { accept, ...headers },
      body: { jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) },
    });
  const { result } = await rpc(direct, "tools/call", {
    name: "crm_create_company",
    arguments: { key: "company", data: { name: "Lumen" } },
  });
  const company = result.structuredContent.value.id;
  const fill = (value: unknown) =>
    JSON.parse(JSON.stringify(value).replaceAll("$company", company));
  const call = (name: string, args?: unknown, as = direct) =>
    rpc(as, "tools/call", { name, ...(args ? { arguments: args } : {}) });
  for (const [kind, wrong] of Object.entries(WRONG)) {
    const verb = kind === "interactions" ? "log" : "create";
    const noun = TOOL[kind as keyof typeof TOOL];
    for (const [n, data] of wrong.entries())
      await call(`crm_${verb}_${noun}`, { key: `${n}`, data: fill(data) });
    await call(`crm_update_${noun}`, { key: "k", id: "x", version: 0 });
    await call(`crm_update_${noun}`, {
      ...{ key: "", id: company, version: 1, changes: { surprise: 1 } },
    });
  }
  await call("crm_create_company", { data: { name: "x" } });
  await call("crm_create_company", { key: "x".repeat(161), data: {} });
  await call("crm_create_company");
  for (const args of [
    { kind: "notes" },
    { kind: "companies", limit: 101 },
    { kind: "companies", limit: "5" },
    { kind: "companies", offset: -1 },
    { kind: "companies", related: "x" },
    { kind: "companies", q: 5 },
    { kind: "companies", surprise: 1 },
    { kind: "companies" },
  ])
    await call("crm_search", args);
  for (const name of ["get", "get_context", "history"])
    for (const args of [
      { kind: "companies", id: company },
      { kind: "people", id: company },
      { kind: "companies", id: "x" },
      { kind: "companies" },
    ]) {
      await call(`crm_${name}`, args);
      await call(name, args, kit);
    }
  await call("crm_settings", {});
  await call("crm_settings", { more: 1 });
  await call("crm_follow_ups", { dueThrough: "x", personId: 5 });
  await call("crm_follow_ups", {});
  await call("get", { kind: "companies", id: company });
  await call("crm_get", { kind: "companies", id: company }, kit);
  await call("crm_create_company", { key: "a", data: {} }, reader);
  await call("crm_create_company", { key: "a", data: { name: "x" } }, reader);
  for (const as of [direct, kit, reader]) await rpc(as, "tools/list");
  for (const as of [direct, kit]) {
    await rpc(as, "resources/list");
    await rpc(as, "resources/read", { uri: "ui://nothing" });
  }
  same("mcp-tools", heard.splice(0));

  // The protocol itself.
  for (const protocolVersion of ["2025-11-25", "2025-06-18", "2024-11-05", "1"])
    for (const as of [direct, kit])
      await rpc(as, "initialize", {
        ...{ protocolVersion, capabilities: {} },
        clientInfo: { name: "test", version: "1" },
      });
  await rpc(direct, "ping");
  await rpc(direct, "nothing/there");
  await rpc(direct, "prompts/list");
  await rpc(direct, "tools/call", {});
  await rpc(direct, "ping", undefined, {
    "mcp-protocol-version": "1999-01-01",
  });
  await rpc(direct, "ping", undefined, {
    "mcp-protocol-version": "2025-06-18",
  });
  await rpc(direct, "ping", undefined, { accept: "application/json" });
  await rpc(direct, "ping", undefined, { "content-type": "text/plain" });
  const raw = (body: unknown) =>
    ask("POST /mcp", { as: direct.token, headers: { accept }, body });
  await raw({ jsonrpc: "2.0", method: "notifications/initialized" });
  await raw("{");
  await raw({ hello: 1 });
  await raw([
    { jsonrpc: "2.0", id: 1, method: "ping" },
    { jsonrpc: "2.0", id: 2, method: "ping" },
  ]);
  await raw([]);
  for (const method of ["GET", "DELETE", "PUT"])
    await ask(`${method} /mcp`, { as: direct.token, headers: { accept } });
  await ask("GET /mcp");
  await ask("POST /mcp", { headers: { accept }, body: {} });
  await ask("POST /mcp/", { as: direct.token, headers: { accept }, body: {} });
  same("mcp-protocol", heard);
});

test("the OpenAPI document says the same as ever", async (t) => {
  const { url } = await local(t);
  const { ask, heard } = listener(url);
  await ask("GET /openapi.json");
  same("openapi", heard);
});
