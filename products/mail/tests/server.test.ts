import { strict as assert } from "node:assert";
import { Redacted } from "effect";
import { test } from "vitest";
import type { Overview } from "../src/sdk.ts";
import { browserOf, must, origin, store } from "./helpers.ts";
import { appFor, justMe } from "./promised.ts";
import { Service } from "./promised.ts";
const cookieOf = (res: Response) => must(must(res.headers.get("set-cookie")).split(";")[0]);
test("SDK through HTTP uses cookie isolation, origin checks and redacts account internals", async () => {
  const db = await store();
  const app = await appFor(new Service(db, { origin, clients: {} }));
  const first = browserOf(app),
    second = browserOf(app);
  const overview = await first.overview();
  assert.equal(overview.accounts.length, 2);
  assert.ok(!("grant" in must(overview.accounts[0])));
  const m = must((await first.search({ folder: "inbox" })).items[0]);
  await second.overview();
  await assert.rejects(second.account(m.accountId).open(m.id), /unavailable/);
  assert.equal((await first.account(m.accountId).open(m.id)).subject, m.subject);
  assert.equal((await app.request("/api/overview")).status, 403);
  assert.equal(
    (
      await app.request("/api/overview", {
        headers: { "sec-fetch-site": "cross-site", "x-mail-client": "1" },
      })
    ).status,
    403,
  );
});
test("private mode requires sign-in and never seeds demo data", async () => {
  const db = await store();
  const people = await justMe({
    origin,
    project: "mail",
    ownerKey: Redacted.make("long-test-key-not-real"),
    scopes: [],
    resource: origin + "/mcp",
  });
  const app = await appFor(new Service(db, { origin, clients: {} }), people);
  assert.equal(
    (await app.request(origin + "/api/overview", { headers: { "x-mail-client": "1" } })).status,
    401,
  );
  const session = await app.request(origin + "/access/signin", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ key: "long-test-key-not-real" }),
  });
  const cookie = cookieOf(session);
  const info = await app.request(origin + "/api/overview", {
    headers: { "x-mail-client": "1", cookie },
  });
  assert.equal(info.status, 200);
  assert.deepEqual(((await info.json()) as Overview).accounts, []);
  const denied = await app.request(origin + "/api/connect", {
    method: "POST",
    headers: { "x-mail-client": "1", origin: "https://outside.example", cookie },
  });
  assert.equal(denied.status, 403);
});
test("private OAuth callback binds only the signed-in session and starts a real adapter sync with a simulated Gmail API", async () => {
  const db = await store();
  const people = await justMe({
    origin,
    project: "mail",
    ownerKey: Redacted.make("private-owner-example"),
    scopes: [],
    resource: origin + "/mcp",
  });
  const service = new Service(db, {
    origin,
    clients: { gmail: { id: "example-client", secret: "example-secret" } },
    fetch: async (url) => {
      const path = new URL(String(url)).pathname;
      if (path === "/token")
        return Response.json({
          access_token: "mock-token",
          refresh_token: "private-value",
          expires_in: 3600,
        });
      if (path.endsWith("/userinfo"))
        return Response.json({ id: "123", email: "first@example.org" });
      if (path.endsWith("/history") || path.endsWith("/profile"))
        return Response.json({ historyId: "5" });
      if (path.endsWith("/labels")) return Response.json({ labels: [] });
      if (path.endsWith("/sendAs")) return Response.json({ sendAs: [] });
      if (path.endsWith("/messages")) return Response.json({ messages: [{ id: "hello" }] });
      if (path.endsWith("/messages/hello"))
        return Response.json({
          id: "hello",
          threadId: "thread",
          internalDate: "1234567890000",
          labelIds: ["INBOX"],
          payload: { headers: [{ name: "subject", value: "Signed-in sync" }] },
        });
      throw Error("Unknown route " + path);
    },
  });
  const app = await appFor(service, people);
  const session = await app.request(origin + "/access/signin", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ key: "private-owner-example" }),
  });
  const owner = cookieOf(session);
  const root = await app.request(origin + "/", { headers: { cookie: owner } });
  const cookie = owner + "; " + cookieOf(root);
  const headers = { cookie, origin, "x-mail-client": "1", "content-type": "application/json" };
  const connect = await app.request(origin + "/api/connect", {
    method: "POST",
    headers,
    body: JSON.stringify({ provider: "gmail" }),
  });
  const url = new URL(((await connect.json()) as { url: string }).url);
  const callback = origin + "/oauth/gmail?code=test&state=" + url.searchParams.get("state");
  const result = await app.request(callback, { headers: { cookie } });
  assert.match(result.headers.get("location") ?? "", /connected=1/);
  await service.idle();
  const overview = await app.request(origin + "/api/overview", { headers });
  const body = await overview.text();
  assert.match(body, /first@example.org/);
  assert.doesNotMatch(body, /private-value|mock-token|example-secret|checkpoints/);
  const search = await app.request(origin + "/api/search", {
    headers,
    method: "POST",
    body: '{"folder":"inbox"}',
  });
  assert.match(await search.text(), /Signed-in sync/);
  const replay = await app.request(callback, { headers: { cookie } });
  assert.match(replay.headers.get("location") ?? "", /failed/);
});
