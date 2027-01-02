import assert from "node:assert/strict";
import { failOnce } from "@miso-agent-stack/database/testing";
import { atEnd } from "@miso-agent-stack/testing";
import { test, vi } from "vitest";
import { Kanban } from "../src/index.ts";
import { toolNames } from "../src/tools.ts";
import { create, lastingPlace, openKanban, origin, project, setup } from "./support.ts";

test("everybody gets the files of the page, and only who is signed in the page", async () => {
  const { app, a } = await setup();
  const get = (path: string, headers = {}) => app.request(origin + path, { headers });
  for (const [path, type] of [
    ["/app.js", /javascript/],
    ["/style.css", /css/],
  ] as const) {
    const response = await get(path);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type") ?? "", type);
    assert((await response.text()).length > 1000);
  }
  assert.equal((await get("/favicon.ico")).status, 204);
  const ask = await get("/");
  assert.equal(ask.status, 303);
  assert.equal(ask.headers.get("location"), "/access/signin?return=%2F");
  const page = await get("/", { cookie: a.cookie });
  assert.match(await page.text(), /<script src="\/app\.js" defer>/);
  assert.equal(page.headers.get("cache-control"), "no-store");
  const rules = page.headers.get("content-security-policy") ?? "";
  assert.match(rules, /default-src 'self'.*frame-ancestors 'none'/);
});

test("when the database is away for a moment, the answer says so, and the same change is saved once", async (t) => {
  const { post, a, agent, db, org } = await setup();
  const as = { cookie: a.cookie };
  const change = { ...create(null), expectedRevision: 0, requestId: "one" };
  const list = async () => (await (await post("/api/projects", {}, as)).json()).projects.length;

  failOnce(t, /INSERT INTO projects/);
  const before = await post("/api/commit", change, as);
  assert.equal(before.status, 503);
  const said = await before.json();
  assert.deepEqual([said.status, said.error], [503, "unavailable"]);
  assert.equal(await list(), 0);

  // It is saved, and only the answer is lost. An agent hears that nobody knows. The first COMMIT is of looking whom it concerns.
  const { call } = agent(["read", "write"]);
  failOnce(t, /^COMMIT$/, { when: "after", nth: 2 });
  const { _meta: about } = await call("commit", change);
  assert.deepEqual(about, { kit: { unconfirmed: true }, error: { code: "unavailable" } });
  assert.equal(await list(), 1);
  const { isError } = await call("commit", change);
  assert.equal(isError, undefined);
  assert.equal(await list(), 1);

  failOnce(t, /FROM projects/);
  const member = { id: a.id, name: "Anna" };
  const session = { organization: org, actor: member, members: [member] };
  const { _meta: reading } = await call("project", { project });
  assert.deepEqual(reading, { kit: {}, error: { code: "unavailable" } });
  failOnce(t, /FROM projects/);
  const board = db.for({ ...session, admin: true, write: true });
  await assert.rejects(board.get(project), { code: "unavailable", maybeSaved: false });
});

test("another spelling of an address leads nowhere", async () => {
  const { app, a, agent } = await setup();
  const { headers } = agent(["read", "write"]);
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
  for (const [good, body, others] of [
    ["/mcp", list, ["/MCP", "//mcp", "/%6dcp", "/mcp/", "/x/../MCP"]],
    ["/api/commit", create(null), ["/API/commit", "/api/COMMIT", "/api//commit", "/%61pi/commit"]],
  ] as const)
    for (const who of [{ cookie: a.cookie, origin }, headers]) {
      const send = async (path: string) => {
        const response = await app.request(origin + path, {
          method: "POST",
          headers: {
            ...who,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
          },
          body: JSON.stringify(body),
        });
        return response.status;
      };
      for (const path of others) assert([401, 403, 404].includes(await send(path)), path);
      // The real address is found, but with a cookie nobody comes in where the agents do.
      const isShut = [401, 404].includes(await send(good));
      assert.equal(isShut, good === "/mcp" && who !== headers, good);
    }
});

test("the page learns who somebody is and how to connect an agent", async () => {
  const { org, other, a, c, post, agent } = await setup();
  const me = async (cookie: string) => (await post("/api/me", {}, { cookie })).json();
  const { organizations, connecting } = await me(a.cookie);
  assert.deepEqual(organizations, [
    { id: org, name: "Team" },
    { id: other, name: "Other" },
  ]);
  assert.equal(connecting.address, origin + "/mcp");
  assert.equal((await me(c.cookie)).organizations.length, 1);
  assert.equal((await post("/api/me")).status, 401);
  // It is for the page. An agent has the tool `workspace`.
  const { headers } = agent(["read"]);
  assert.equal((await post("/api/me", {}, headers)).status, 404);
});

test("a page of one person does nothing for another who signed in", async () => {
  const { a, b, post } = await setup();
  const page = (cookie: string) => ({ cookie, "x-member": a.id });
  const send = (path: string, body: object, cookie: string) => post(path, body, page(cookie));
  const me = await post("/api/me", {}, { cookie: a.cookie });
  assert.deepEqual((await me.json()).person, { id: a.id, name: "Anna" });
  const refused = await send("/api/commit", create(null), b.cookie);
  assert.equal(refused.status, 401);
  assert.equal((await send("/api/workspace", {}, b.cookie)).status, 401);
  const none = await send("/api/project", { project }, a.cookie);
  assert.equal(none.status, 404, "Nothing was made");
  const made = await send("/api/commit", create(null), a.cookie);
  assert.equal(made.status, 200);
});

test("the page gets the names of the people in a project", async () => {
  const { people, org, a, b, c, post, agent } = await setup();
  const cookie = { cookie: b.cookie };
  const left = people.person("Lea", org);
  await post("/api/commit", create(a.id), cookie);
  const fields = { title: "Second", assignee: left.id };
  const edits = [{ type: "create", fields }];
  await post("/api/commit", { project, edits }, cookie);
  people.leave(left.id, org);
  const names = await post("/api/people", { project }, cookie);
  assert.deepEqual(await names.json(), [
    { id: a.id, name: "Anna" },
    { id: b.id, name: "Bob" },
  ]);
  for (const [body, who, status] of [
    [{ project }, { cookie: c.cookie }, 403],
    [{ project }, {}, 401],
    [{ project: "NONE" }, cookie, 404],
    [{ project: "no key" }, cookie, 400],
    [{ project }, agent(["read"]).headers, 404],
  ] as const)
    assert.equal((await post("/api/people", body, who)).status, status);
});

test("each address takes only what it is for", async () => {
  const { app, a, other, post, agent } = await setup();
  const { headers } = agent(["read"]);
  const cookie = { cookie: a.cookie };
  const get = async (path: string, headers: Record<string, string>) =>
    (await app.request(origin + path, { headers })).status;
  for (const path of ["/mcp", ...toolNames.map((name) => "/api/" + name)])
    assert.equal(await get(path, headers), 405, path);
  for (const path of ["/api/nothing", "/api/toString", "/nothing", "/api/"])
    assert.equal((await post(path, {}, cookie)).status, 404, path);
  assert.equal((await post("/mcp", {}, cookie)).status, 401, "Not for people");
  const large = { text: "x".repeat(2 * 1024 * 1024) };
  assert.equal((await post("/api/projects", large, cookie)).status, 413);
  // Without a choice it is the first organization of a person.
  await post("/api/commit", create(null), cookie);
  const { headers: json } = new Request(origin, {
    headers: { ...cookie, origin, "content-type": "application/json" },
  });
  const list = await app.request(origin + "/api/projects", {
    method: "POST",
    headers: json,
    body: "{}",
  });
  assert.equal((await list.json()).projects[0].key, project);
  const elsewhere = { ...cookie, "x-organization": other };
  const none = await post("/api/projects", {}, elsewhere);
  assert.deepEqual((await none.json()).projects, []);
});

test("whoever watches the server learns whether the database answers", async (t) => {
  const { app, db } = await setup(await openKanban(t));
  const health = () => app.request(origin + "/healthz");
  const well = await health();
  assert.equal(well.status, 200);
  assert.deepEqual(await well.json(), { ok: true });
  await db.close();
  const ill = await health();
  assert.equal(ill.status, 503);
  assert.deepEqual(await ill.json(), { ok: false });
});

test("the end of the boards waits for the saves that began", async (t) => {
  const place = await lastingPlace(t);
  const first = await Kanban.open(place);
  atEnd(t, () => first.close());
  const { post, a } = await setup(first);
  const save = (key: string) =>
    post("/api/commit", { ...create(null), project: key }, { cookie: a.cookie });
  const saves = ["ONE", "TWO", "THREE"].map(save);
  const end = first.close();
  // It comes too late, so it starts nothing.
  const late = await save("LATE");
  assert.equal(late.status, 500);
  const statuses = (await Promise.all(saves)).map(({ status }) => status);
  assert.deepEqual(statuses, [200, 200, 200]);
  await end;

  const second = await Kanban.open(place);
  atEnd(t, () => second.close());
  const again = await setup(second);
  const { projects: kept } = await (
    await again.post("/api/projects", {}, { cookie: again.a.cookie })
  ).json();
  assert.deepEqual(kept.map(({ key }: { key: string }) => key).sort(), ["ONE", "THREE", "TWO"]);
  await second.close();
});

test("a request that never ends does not hold up the end for ever, and gets an answer", async (t) => {
  const { app, db, people, agent, post } = await setup(await openKanban(t));
  const { headers } = agent(["read", "write"]);
  people.who = () => new Promise(() => undefined);
  people.agent = () => new Promise(() => undefined);
  const logged: string[] = [];
  for (const level of ["log", "error"] as const)
    vi.spyOn(console, level).mockImplementation((...said: unknown[]) => {
      logged.push(said.join(" "));
    });
  const page = app.request(origin + "/");
  const unknown = app.request(origin + "/words-of-somebody");
  const message = {
    ...{ jsonrpc: "2.0", id: 7, method: "tools/call" },
    params: { name: "commit", arguments: create(null) },
  };
  const calls = [message, [message, { ...message, id: 8 }]].map((body) =>
    post("/mcp", body, headers),
  );
  let sent = 0;
  const endless = app.fetch(
    new Request(origin + "/mcp", {
      ...{ method: "POST", headers, duplex: "half" },
      body: new ReadableStream({
        pull(body) {
          sent += 1;
          body.enqueue(new Uint8Array(64 * 1024));
        },
      }),
    }),
  );
  // How long it waits for such a request is in packages/product. Here that time goes by at once.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  let isClosed = false;
  const closing = db.close().then(() => (isClosed = true));
  while (!isClosed) await vi.advanceTimersByTimeAsync(1_000);
  await closing;
  vi.useRealTimers();

  assert.equal((await page).status, 500);
  assert.equal((await unknown).status, 500);
  for (const answer of await Promise.all([...calls, endless])) {
    assert.equal(answer.status, 500);
    assert.deepEqual(await answer.json(), {
      ...{ status: 500, error: "internal" },
      message: "It may have been saved. Look before you send it again.",
    });
  }
  // Nobody reads a body that is not needed any more.
  assert(sent < 10, `${sent} parts were read`);
  const cut = logged.filter((line) => line.includes("was cut"));
  const named = ["GET / ", "GET another address ", "POST /mcp "];
  assert.deepEqual(
    named.map((name) => cut.filter((line) => line.includes(name)).length),
    [1, 1, 3],
  );
  assert.doesNotMatch(logged.join("\n"), /words-of-somebody/);
});

test("a body that somebody holds already gets an answer", async () => {
  const { app, agent } = await setup();
  const { headers } = agent(["read"]);
  const request = new Request(origin + "/mcp", {
    ...{ method: "POST", headers, body: "{}" },
  });
  request.body?.getReader();
  const { status } = await app.fetch(request);
  assert(status >= 400, String(status));
});
