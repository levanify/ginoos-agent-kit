import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { REFUSALS } from "../src/errors.ts";
import { version } from "../src/version.ts";
import { local, organizations } from "./crew.ts";

const read = (path: string) =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

/**
 * Agents call these names with these inputs, and Kit reads the rest. The files are what v0.2.0 answered. Change
 * them only for a change that agents are meant to see.
 */
test("every tool keeps its name, input and contract, directly and through Kit", async (t) => {
  const { access, agent } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const direct = await agent(alex, team).rpc("tools/list");
  assert.deepEqual(direct.tools, read("contract/tools-direct.json"));
  const kit = await agent(alex, team, { kit: { personal: false } }).rpc(
    "tools/list",
  );
  assert.deepEqual(kit.tools, read("contract/tools-kit.json"));
});

test("refusals keep their codes and statuses", () => {
  assert.deepEqual(REFUSALS, {
    invalid: 400,
    unauthorized: 401,
    signed_out: 401,
    forbidden: 403,
    not_found: 404,
    unsupported: 405,
    stale: 409,
    key_reused: 409,
    key_withdrawn: 409,
    too_large: 413,
    not_json: 415,
    internal: 500,
    unavailable: 502,
  });
});

test("the version is the one of the package", async (t) => {
  const { url } = await local(t);
  assert.equal(version, read("../package.json").version);
  const health = await (await fetch(`${url}/health`)).json();
  assert.equal(health.version, version);
});

test("every refusal over HTTP has a code beside its message", async (t) => {
  const { url, a, viewer } = await local(t);
  const ask = async (
    path: string,
    { token = a.token, ...init }: RequestInit & { token?: string } = {},
  ) => {
    const response = await fetch(url + path, {
      ...init,
      headers: { authorization: `Bearer ${token}`, ...init.headers },
    });
    const { error, code } = await response.json();
    assert.equal(typeof error, "string");
    return [response.status, code];
  };
  const json = { "content-type": "application/json" };
  const post = (body: string, headers = {}) => ({
    method: "POST",
    body,
    headers: { ...json, ...headers },
  });
  assert.deepEqual(await ask("/v1/workspace", { token: "wrong" }), [
    401,
    "unauthorized",
  ]);
  assert.deepEqual(
    await ask("/v1/people", {
      ...post('{"name":"Noor"}'),
      token: viewer.token,
    }),
    [403, "forbidden"],
  );
  assert.deepEqual(await ask("/v1/people/unknown"), [404, "not_found"]);
  assert.deepEqual(await ask("/v1/people/unknown/other"), [404, "not_found"]);
  assert.deepEqual(await ask("/v1/unknown"), [400, "invalid"]);
  assert.deepEqual(await ask("/v1/people?limit=0"), [400, "invalid"]);
  assert.deepEqual(await ask("/v1/people", post("{")), [400, "invalid"]);
  assert.deepEqual(await ask("/v1/people", { method: "POST", body: "x" }), [
    415,
    "not_json",
  ]);
  assert.deepEqual(await ask("/v1/people/unknown", { method: "DELETE" }), [
    405,
    "unsupported",
  ]);
  assert.deepEqual(await ask("/mcp"), [405, "unsupported"]);
  assert.deepEqual(
    await ask("/v1/workspace", {
      headers: { origin: "https://elsewhere.example" },
    }),
    [403, "forbidden"],
  );

  const key = { "idempotency-key": "once" };
  const created = await fetch(`${url}/v1/people`, {
    ...post('{"name":"Noor"}', { ...key, authorization: `Bearer ${a.token}` }),
  });
  const { id } = await created.json();
  assert.deepEqual(await ask("/v1/people", post('{"name":"Other"}', key)), [
    409,
    "key_reused",
  ]);
  const edit = {
    method: "PATCH",
    headers: json,
    body: '{"version":7,"changes":{}}',
  };
  assert.deepEqual(await ask(`/v1/people/${id}`, edit), [409, "stale"]);
  // Last, because the server closes the connection of whoever sends too much.
  assert.deepEqual(
    await ask("/v1/people", post(`"${"x".repeat(1_500_000)}"`)),
    [413, "too_large"],
  );
});
