/** What HTTP adds to the tools: lists that can be narrowed, imports, the OpenAPI document and who asks. */
import assert from "node:assert/strict";
import { get } from "node:http";
import { failOnce } from "@miso-agent-stack/database/testing";
import { test } from "vitest";
import { type Filter, kinds } from "../src/client.ts";
import { application } from "../src/http.ts";
import { version } from "../src/version.ts";
import { local } from "./crew.ts";

test("when the database is away for a moment, the answer says so, and the same key saves it once", async (t) => {
  const { url, a, api } = await local(t);
  const write = async () => {
    const answer = await fetch(`${url}/v1/companies`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${a.token}`,
        "content-type": "application/json",
        "idempotency-key": "once",
      },
      body: '{"name":"Lumen"}',
    });
    return { status: answer.status, ...(await answer.json()) };
  };
  failOnce(t, /INSERT INTO records/);
  const first = await write();
  assert.deepEqual([first.status, first.code], [503, "unavailable"]);
  assert.match(first.error, /The database does not answer/);
  // This time everything was saved, and only the answer was lost.
  failOnce(t, /^COMMIT$/, { when: "after", nth: 2 });
  assert.equal((await write()).status, 503);
  const { status, id } = await write();
  assert.equal(status, 200);
  const { items } = await api.list("companies");
  assert.deepEqual(
    items.map((company) => company.id),
    [id],
  );
  // The client has the code too, and not only that something is wrong.
  failOnce(t, /FROM records/);
  await assert.rejects(api.list("companies"), { code: "unavailable", status: 503 });
});

test("a list is narrowed by each filter, and says how many there are", async (t) => {
  const { api, a, b } = await local(t);
  const person = await api.create("people", { name: "Noor" });
  const names = ["One", "Two", "Three"];
  for (const [i, name] of names.entries())
    await api.create("tasks", {
      name,
      due: `2026-05-0${i + 1}`,
      ...(i === 0 && { ownerId: b.id, notes: "About the memo" }),
      ...(i === 1 && { status: "Waiting", personIds: [person.id] }),
    });
  const wanted: [Filter, string[], number][] = [
    [{}, ["Three", "Two", "One"], 3],
    [{ q: "MEMO" }, ["One"], 1],
    [{ related: person.id }, ["Two"], 1],
    [{ ownerId: a.id }, ["Three", "Two"], 2],
    [{ status: "Waiting" }, ["Two"], 1],
    [{ dueThrough: "2026-05-02" }, ["Two", "One"], 2],
    [{ limit: 1 }, ["Three"], 3],
    [{ limit: 1, offset: 1 }, ["Two"], 3],
  ];
  for (const [filter, expected, count] of wanted) {
    const { items, total } = await api.list("tasks", filter);
    assert.deepEqual([items.map(({ name }) => name), total], [expected, count]);
  }
});

test("the document describes every route of the API and no other", async (t) => {
  const { db, url, a } = await local(t);
  const spec = await (await fetch(`${url}/openapi.json`)).json();
  assert.equal(spec.info.version, version);
  const described = Object.entries<object>(spec.paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((method) => `${method.toUpperCase()} /v1${path}`),
  );
  const { routes } = application(db, url);
  const offered = routes
    .filter(({ path }) => path.startsWith("/v1/") && !path.endsWith("*"))
    .flatMap(({ method, path }) =>
      (path.includes(":kind") ? kinds : [""]).map(
        (kind) => `${method} ${path.replace(":kind", kind).replace(":id", "{id}")}`,
      ),
    );
  assert.deepEqual(described.sort(), [...new Set(offered)].sort());
  // Each is really there: the answer is about the request, and never that there is no such route.
  for (const route of described) {
    const [method = "", path = ""] = route.split(" ");
    const response = await fetch(url + path.replace("{id}", a.id), {
      method,
      headers: {
        authorization: `Bearer ${a.token}`,
        "content-type": "application/json",
      },
      ...(method !== "GET" && { body: "{}" }),
    });
    const { error } = await response.json();
    assert.ok(![405, 500].includes(response.status), route);
    assert.notEqual(error, "Not found", route);
  }
});

test("a member of a CRM on its own learns who and where they are", async (t) => {
  const { api, a } = await local(t);
  assert.deepEqual(await api.me(), {
    organization: "local",
    organizations: [{ id: "local", name: "This computer" }],
  });
  const { me, members, pipelines, tasks } = await api.workspace();
  assert.deepEqual(me, { id: a.id, name: "Alex", role: "editor" });
  assert.equal(members.length, 3);
  assert.equal(pipelines.Sales[0], "Discovery");
  assert.deepEqual(tasks, []);
});

test("an answer is never kept, and a page elsewhere cannot show or read it", async (t) => {
  const { url } = await local(t);
  const { headers } = await fetch(`${url}/health`);
  assert.equal(headers.get("cache-control"), "no-store");
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("access-control-allow-origin"), null);
});

test("the character 0, which Postgres refuses in a text, breaks nothing", async (t) => {
  const { api, url, a } = await local(t);
  // As long as an id, which is looked up among the members.
  const notes = `\0${"x".repeat(35)}`;
  const { id } = await api.create("people", { name: "Noor \0 Khan", notes });
  const { name, notes: kept } = await api.get("people", id);
  assert.deepEqual([name, kept], ["Noor \0 Khan", notes]);
  assert.equal((await api.history("people", id)).length, 1);
  for (const path of ["people/%00", "people/%00/history", "people?q=%00"]) {
    const { status } = await fetch(`${url}/v1/${path}`, {
      headers: { authorization: `Bearer ${a.token}` },
    });
    assert.equal(status, path.includes("?") ? 200 : 404, path);
  }
});

test("another spelling of a path is never a way around who asks", async (t) => {
  const { url, a } = await local(t);
  const { hostname, port } = new URL(url);
  /** As it is written here. `fetch` would tidy it first. */
  const status = (path: string, token?: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      get({ hostname, port, path, headers }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).on("error", reject);
    });
  assert.equal(await status("/v1/companies"), 401);
  assert.equal(await status("/v1/companies", a.token), 200);
  for (const path of [
    ...["/V1/companies", "/v1//companies", "//v1/companies", "/v1/companies/"],
    ...["/%76%31/companies", "/v1;x/companies", "/health/../v1/companies"],
    ...["/v1/%63ompanies", "/v1/workspace/", "/v1/Workspace", "/MCP"],
    ...["/assets/../v1/companies", "/assets/%2e%2e/v1/companies"],
  ])
    assert.ok([400, 401, 404].includes((await status(path)) ?? 0), path);
});

test("a body that is too large is called that, also when nobody said how long it is", async (t) => {
  const { url, a, viewer } = await local(t);
  const send = async (path: string, token: string, size: number) => {
    const text = JSON.stringify({ name: "Lumen" }).padEnd(size);
    const init = {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      // A stream has no length to tell.
      body: new Blob([text]).stream(),
      duplex: "half",
    };
    const response = await fetch(`${url}${path}`, init);
    return [response.status, await response.json()];
  };
  const tooLarge = [413, { error: "Request too large", code: "too_large" }];
  for (const { token } of [a, viewer])
    for (const path of ["/v1/companies", "/v1/import", "/mcp"])
      assert.deepEqual(await send(path, token, 1_500_001), tooLarge, path);
  const [status] = await send("/v1/companies", a.token, 1_500_000);
  assert.equal(status, 200);
});
