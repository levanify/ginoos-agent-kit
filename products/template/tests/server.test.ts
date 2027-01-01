/** Signing in, pages, and addresses that need no action. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer as createHttpServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";
import { atEnd, freePort } from "@agent-kit/testing";
import { test, vi } from "vitest";
import { product } from "../src/product.ts";
import { actor, must, setup } from "./support.ts";

test("whoever is not signed in gets no further than signing in", async (t) => {
  const { app, alice } = await setup(t);
  const page = await app.request("/?note=1");
  assert.equal(page.headers.get("location"), "/access/signin?return=%2F%3Fnote%3D1");
  for (const path of ["/api/me", "/api/org_0001/notes", "/v1/notes", "/mcp"])
    assert.equal((await app.request(path)).status, 401, path);
  const signedIn = await app.request("/", { headers: { cookie: alice.cookie } });
  assert.match(await signedIn.text(), new RegExp(`<title>${product.title}</title>`));
  assert.match(signedIn.headers.get("content-security-policy") ?? "", /default-src 'self'/);
});

test("the page gets its scripts and styles", async (t) => {
  const { app } = await setup(t);
  for (const [path, type] of [
    ["/page.js", "text/javascript"],
    ["/state.js", "text/javascript"],
    ["/share-element.js", "text/javascript"],
    ["/share-words.js", "text/javascript"],
    ["/style.css", "text/css"],
  ] as const) {
    const answer = await app.request(path);
    assert.deepEqual([answer.status, answer.headers.get("content-type")], [200, type], path);
  }
});

test("a person learns who they are and how to connect an agent", async (t) => {
  const { browse, alice, studio, other } = await setup(t);
  const me = await (await browse(alice.cookie, "GET", "/api/me")).json();
  assert.deepEqual(
    [me.name, me.organizations.map(({ id }: { id: string }) => id), me.connecting.address],
    ["Alice", [studio, other], "http://localhost:4700/mcp"],
  );
});

test("a person and their agent work on the same notes, and only the agent is reported", async (t) => {
  const { browse, send, alice, bob, key, studio, other, people } = await setup(t);
  const made = await (
    await browse(alice.cookie, "POST", `/api/${studio}/notes`, { title: "Mine" })
  ).json();
  assert.deepEqual(people.actions, []);
  assert.equal((await (await send(key, "GET", `/v1/notes/${made.id}`)).json()).title, "Mine");
  assert.equal(people.actions.length, 1);
  const status = async (cookie: string, organization: string) =>
    (await browse(cookie, "GET", `/api/${organization}/notes/${made.id}`)).status;
  assert.equal(await status(alice.cookie, other), 404);
  assert.equal(await status(bob.cookie, studio), 404);
});

test("the owner shares on the page, an agent cannot, and others cannot either", async (t) => {
  const { app, browse, send, share, alice, bob, key, studio } = await setup(t);
  const { id } = await (await send(key, "POST", "/v1/notes", {})).json();
  const path = `/api/${studio}/notes/${id}/sharing`;
  assert.equal((await share(id, bob.in(studio), "editor")).status, 200);
  const { shares, roles } = await (await browse(alice.cookie, "GET", path)).json();
  assert.deepEqual([shares.length, roles], [2, ["viewer", "editor", "owner"]]);
  assert.equal((await browse(bob.cookie, "GET", `/api/${studio}/notes/${id}`)).status, 200);
  assert.deepEqual((await (await browse(bob.cookie, "GET", path)).json()).roles, []);
  assert.equal(
    (await browse(bob.cookie, "POST", path, { principal: bob.in(studio), role: "owner" })).status,
    403,
  );
  assert.equal((await share(id, "everyone", "viewer")).status, 403);
  assert.equal(
    (await app.request(path, { headers: { authorization: `Bearer ${key}` } })).status,
    401,
  );
  assert.equal((await share(id, bob.in(studio), null)).status, 200);
  assert.equal((await browse(bob.cookie, "GET", `/api/${studio}/notes/${id}`)).status, 404);
});

test("another site cannot use somebody's session or agent", async (t) => {
  const { app, browse, alice, key, studio } = await setup(t);
  const path = `/api/${studio}/notes`;
  assert.equal(
    (await browse(alice.cookie, "POST", path, {}, "https://elsewhere.example")).status,
    403,
  );
  assert.equal(
    (await app.request(path, { method: "POST", headers: { cookie: alice.cookie } })).status,
    403,
  );
  assert.deepEqual((await (await browse(alice.cookie, "GET", path)).json()).notes, []);
  const headers = { authorization: `Bearer ${key}`, origin: "https://elsewhere.example" };
  assert.equal((await app.request("/mcp", { method: "POST", headers })).status, 403);
});

test("what is no JSON object or too long is refused, and nothing is made", async (t) => {
  const { app, send, key } = await setup(t);
  const headers = { authorization: `Bearer ${key}` };
  for (const body of ["{", "[]", '"text"', "null", "x".repeat(300_000)])
    assert.equal(
      (await app.request("/v1/notes", { method: "POST", headers, body })).status,
      400,
      body.slice(0, 9),
    );
  assert.deepEqual((await (await send(key, "GET", "/v1/notes")).json()).notes, []);
});

test("nothing is shown while Agent Access is away", async (t) => {
  const { send, key, people } = await setup(t);
  people.away = true;
  assert.equal((await send(key, "GET", "/v1/notes")).status, 502);
});

test("it is healthy only while it can read", async (t) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { app } = await setup(t);
  assert.equal((await app.request("/healthz")).status, 200);
  await app.close();
  assert.equal((await app.request("/healthz")).status, 500);
});

test("the last call is answered, and reports that wait are sent, before the server ends", async (t) => {
  const { identity, agent: claude, scopes } = actor("Alice");
  const rules = { shareOutside: false, sharePublicly: false };
  const organizations = [{ id: "studio", name: "Studio", role: "member", rules }];
  const agent = { ...identity, organizations, agent: claude, scopes, organization: "studio" };
  const reports: ServerResponse[] = [];
  const reported: string[] = [];
  /** Who asks for the last time, which takes a while to find out. */
  let last: (() => void) | undefined;
  const access = createHttpServer(async (request, response) => {
    const said = await text(request);
    const known = () => response.end(JSON.stringify(agent));
    if (request.url === "/v1/agent") {
      if (said.includes('"last"')) last = known;
      else known();
    } else {
      reported.push(said);
      reports.push(response);
    }
  }).listen(0, "127.0.0.1");
  atEnd(t, () => access.close());
  await once(access, "listening");
  const port = await freePort();
  const env = {
    ...{ PATH: process.env.PATH, PORT: `${port}`, DATABASE_URL: "memory:" },
    AGENT_ACCESS_URL: `http://127.0.0.1:${(access.address() as AddressInfo).port}`,
    ...{ AGENT_ACCESS_ID: "notes", AGENT_ACCESS_SECRET: "a long secret" },
  };
  const child = spawn(process.execPath, ["src/main.ts"], {
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
  atEnd(t, () => child.kill("SIGKILL"));
  await once(child.stdout, "data");
  const list = () =>
    fetch(`http://127.0.0.1:${port}/v1/notes`, { headers: { authorization: "Bearer key" } });
  assert.equal((await list()).status, 200);
  assert.equal((await list()).status, 200);
  const created = fetch(`http://127.0.0.1:${port}/v1/notes`, {
    ...{ method: "POST", body: JSON.stringify({ title: "Last" }) },
    headers: { authorization: "Bearer last" },
  });
  while (!last) await setTimeout(5);
  const ended = once(child, "exit");
  child.kill("SIGTERM");
  // It has begun to stop when nobody new comes in.
  const isOpen = () =>
    fetch(`http://127.0.0.1:${port}/healthz`).then(
      () => true,
      () => false,
    );
  while (await isOpen()) await setTimeout(5);
  // It needs the database now.
  last();
  assert.equal((await created).status, 200);
  // The second report waits until the first one is taken, and has all that came since.
  for (const count of [1, 2]) {
    while (reports.length < count && child.exitCode === null) await setTimeout(5);
    assert.equal(child.exitCode, null, "It ended before it was done");
    must(reports[count - 1]).end("{}");
  }
  assert.deepEqual(await ended, [0, null]);
  assert.match(reported.join(), /list_notes.*list_notes.*create_note/);
});
