/** The same as answers.test.ts, for MCP: every tool, every method and what is no message at all. */
import { test } from "node:test";
import { organizations } from "./crew.ts";
import { listener, same, WRONG } from "./listener.ts";

const TOOL = {
  companies: "company",
  people: "person",
  deals: "deal",
  interactions: "interaction",
  tasks: "task",
} as const;
const accept = "application/json, text/event-stream";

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
