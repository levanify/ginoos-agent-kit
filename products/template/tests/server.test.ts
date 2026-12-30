/** Signing in, pages, addresses that need no action, and how the server starts and stops. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { type AddressInfo, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pretendPeople } from "@agent-access/client/testing";
import { product, projectAt } from "../src/product.ts";
import { createServer } from "../src/server.ts";
import { setup } from "./support.ts";

test("whoever is not signed in gets no further than signing in", async (t) => {
  const { app, alice } = setup(t);
  const page = await app.request("/?note=1");
  assert.equal(page.headers.get("location"), "/access/signin?return=%2F%3Fnote%3D1");
  for (const path of ["/api/me", "/api/org_0001/notes", "/v1/notes", "/mcp"])
    assert.equal((await app.request(path)).status, 401, path);
  const signedIn = await app.request("/", { headers: { cookie: alice.cookie } });
  assert.match(await signedIn.text(), new RegExp(`<title>${product.title}</title>`));
  assert.match(signedIn.headers.get("content-security-policy") ?? "", /default-src 'self'/);
});

test("the page gets its scripts and styles", async (t) => {
  const { app } = setup(t);
  for (const [path, type] of [
    ["/page.js", "text/javascript"],
    ["/share-element.js", "text/javascript"],
    ["/share-words.js", "text/javascript"],
    ["/style.css", "text/css"],
  ] as const) {
    const answer = await app.request(path);
    assert.deepEqual([answer.status, answer.headers.get("content-type")], [200, type], path);
  }
});

test("a person learns who they are and how to connect an agent", async (t) => {
  const { browse, alice, studio, other } = setup(t);
  const me = await (await browse(alice.cookie, "GET", "/api/me")).json();
  assert.deepEqual(
    [me.name, me.organizations.map(({ id }: { id: string }) => id), me.connecting.address],
    ["Alice", [studio, other], "http://localhost:4700/mcp"],
  );
});

test("a person and their agent work on the same notes, and only the agent is reported", async (t) => {
  const { browse, send, alice, bob, key, studio, other, people } = setup(t);
  const made = await (await browse(alice.cookie, "POST", `/api/${studio}/notes`, { title: "Mine" })).json();
  assert.deepEqual(people.actions, []);
  assert.equal((await (await send(key, "GET", `/v1/notes/${made.id}`)).json()).title, "Mine");
  assert.equal(people.actions.length, 1);
  const status = async (cookie: string, organization: string) =>
    (await browse(cookie, "GET", `/api/${organization}/notes/${made.id}`)).status;
  assert.equal(await status(alice.cookie, other), 404);
  assert.equal(await status(bob.cookie, studio), 404);
});

test("the owner shares on the page, an agent cannot, and others cannot either", async (t) => {
  const { app, browse, send, share, alice, bob, key, studio } = setup(t);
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
  assert.equal((await app.request(path, { headers: { authorization: `Bearer ${key}` } })).status, 401);
  assert.equal((await share(id, bob.in(studio), null)).status, 200);
  assert.equal((await browse(bob.cookie, "GET", `/api/${studio}/notes/${id}`)).status, 404);
});

test("another site cannot use somebody's session or agent", async (t) => {
  const { app, browse, alice, key, studio } = setup(t);
  const path = `/api/${studio}/notes`;
  assert.equal((await browse(alice.cookie, "POST", path, {}, "https://elsewhere.example")).status, 403);
  assert.equal((await app.request(path, { method: "POST", headers: { cookie: alice.cookie } })).status, 403);
  assert.deepEqual((await (await browse(alice.cookie, "GET", path)).json()).notes, []);
  const headers = { authorization: `Bearer ${key}`, origin: "https://elsewhere.example" };
  assert.equal((await app.request("/mcp", { method: "POST", headers })).status, 403);
});

test("what is no JSON object or too long is refused, and nothing is made", async (t) => {
  const { app, send, key } = setup(t);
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
  const { send, key, people } = setup(t);
  people.away = true;
  assert.equal((await send(key, "GET", "/v1/notes")).status, 502);
});

test("it is healthy only while it can read, and closes after everything was reported", async (t) => {
  t.mock.method(console, "error", () => {});
  const { origin } = projectAt("http://localhost:4700");
  const people = pretendPeople(projectAt(origin));
  const { promise, resolve } = Promise.withResolvers<void>();
  const { app, close } = createServer({
    origin,
    database: ":memory:",
    people: { ...people, recorded: () => promise },
  });
  const closing = close();
  assert.equal((await app.request("/healthz")).status, 200);
  resolve();
  await closing;
  assert.equal((await app.request("/healthz")).status, 500);
});

test("the server starts with an owner key, stops when asked, and keeps what was saved", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "server-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const probe = createNetServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  const origin = `http://127.0.0.1:${port}`;
  const OWNER_KEY = "a long owner key";
  const env = {
    PATH: process.env.PATH,
    OWNER_KEY,
    ORIGIN: origin,
    PORT: `${port}`,
    DATABASE: join(folder, "new/db"),
  };
  async function during(work: (cookie: string) => Promise<void>) {
    const child = spawn(process.execPath, ["src/main.ts"], { env, stdio: ["ignore", "pipe", "inherit"] });
    t.after(() => child.kill("SIGKILL"));
    const [line] = await once(child.stdout, "data");
    assert.match(String(line), new RegExp(`${product.title} is at ${origin}`));
    const signIn = { method: "POST", headers: { origin }, body: new URLSearchParams({ key: OWNER_KEY }) };
    const answer = await fetch(`${origin}/access/signin`, { ...signIn, redirect: "manual" });
    await work(answer.headers.getSetCookie().join("; "));
    child.kill("SIGTERM");
    assert.deepEqual(await once(child, "exit"), [0, null]);
    assert.ok(!existsSync(`${env.DATABASE}-wal`), "The database was closed");
  }
  const notes = `${origin}/api/home/notes`;
  await during(async (cookie) => {
    assert.equal((await fetch(notes, { method: "POST", headers: { origin, cookie } })).status, 200);
  });
  await during(async (cookie) => {
    const { notes: found } = await (await fetch(notes, { headers: { cookie } })).json();
    assert.equal(found.length, 1);
  });
});
