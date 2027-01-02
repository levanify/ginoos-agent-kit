// Every address of the server: who may call it, and what the notifications of Google and Microsoft may do.

import assert from "node:assert/strict";
import { exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { test, vi } from "vitest";
import type { Provider } from "../src/sdk.ts";
import { client, fake, input, must, origin, post, setup, store, whoOf } from "./helpers.ts";

const push = {
  google: { topic: "t", subscription: "sub", serviceAccount: "push@example.com" },
  microsoft: true,
};
const syncs = (calls: { path: string }[]) =>
  calls.filter((c) => /^\/(labels|mailFolders\/inbox)/.test(c.path)).length;

/** A live account with a notification lease, and a clock that the test moves. */
async function notified(
  provider: Provider,
  answer: (path: string) => Response | Promise<Response> = () =>
    new Response(null, { status: 503 }),
) {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const f = await fake(provider, answer, push, await store(false));
  await f.db.change(f.a, {
    watch: { id: "lease", secret: "lease-secret", renew: Date.now() + 1e9 },
  });
  /** How many syncs have started one second later. */
  const later = async () => {
    vi.advanceTimersByTime(1000);
    // The sync asks Agent Access first, and both answer without a timer.
    await new Promise(setImmediate);
    await f.mail.idle();
    return syncs(f.calls);
  };
  return { ...f, later };
}

test("POST /hooks/outlook syncs only for the secret of the lease, and once for many events", async () => {
  const { app, later, db, a } = await notified("outlook");
  const send = async (value: unknown) =>
    (await app.request(origin + "/hooks/outlook", post({ value }))).status;
  const event = { subscriptionId: "lease", clientState: "lease-secret" };
  assert.equal(await send([{ ...event, clientState: "guess" }]), 202);
  assert.equal(await send([{ ...event, subscriptionId: "other" }]), 202);
  assert.equal(await later(), 0);
  assert.equal(await send([event, event]), 202);
  assert.equal(await send([event]), 202);
  assert.equal(await later(), 1);
  assert.equal(must((await db.account(whoOf(a), a.id)).watch).renew > Date.now(), true);
  await send([{ ...event, lifecycleEvent: "reauthorizationRequired" }]);
  assert.equal(must((await db.account(whoOf(a), a.id)).watch).renew, 0);
  assert.equal(await send([{ subscriptionId: "lease" }]), 400);
  assert.equal(await send(Array(501).fill(event)), 400);
});

test("POST /hooks/outlook during a sync still renews the lease afterwards", async () => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  const { app, db, a, box, calls, later } = await notified("outlook", async (path) => {
    const lease = { id: "lease", expirationDateTime: new Date(Date.now() + 1e9).toISOString() };
    if (path.includes("/subscriptions")) return Response.json(lease);
    await held;
    const folder = /^\/mailFolders\/(\w+)\?/.exec(path)?.[1];
    return Response.json(folder ? { id: folder } : { value: [] });
  });
  const renewals = () => calls.filter((c) => c.path.includes("/subscriptions")).length;
  const running = box.sync();
  while (!calls.length) await new Promise(setImmediate);
  const event = {
    subscriptionId: "lease",
    clientState: "lease-secret",
    lifecycleEvent: "reauthorizationRequired",
  };
  assert.equal(
    (await app.request(origin + "/hooks/outlook", post({ value: [event] }))).status,
    202,
  );
  release();
  await running;
  assert.equal(renewals(), 0);
  assert.equal((await db.account(whoOf(a), a.id)).watch?.renew, 0);
  await later();
  assert.equal(renewals(), 1);
  assert.ok(must((await db.account(whoOf(a), a.id)).watch).renew > Date.now());
});

test("POST /hooks/outlook repeats the question of Microsoft as plain text", async () => {
  const { app } = await fake("outlook", () => new Response(), push);
  const question = "<script>alert(1)</script>";
  const res = await app.request(
    origin + "/hooks/outlook?validationToken=" + encodeURIComponent(question),
    post({}),
  );
  assert.equal(await res.text(), question);
  assert.match(must(res.headers.get("content-type")), /^text\/plain/);
});

const google = await generateKeyPair("RS256"),
  stranger = await generateKeyPair("RS256");
const jwk = { ...(await exportJWK(google.publicKey)), kid: "k", alg: "RS256", use: "sig" };
const claims = { email: push.google.serviceAccount, email_verified: true };
type Token = {
  claims?: JWTPayload;
  issuer?: string;
  audience?: string;
  expires?: number;
  key?: CryptoKey;
};
const signed = (x: Token = {}) =>
  new SignJWT(x.claims ?? claims)
    .setProtectedHeader({ alg: "RS256", kid: "k" })
    .setIssuedAt()
    .setIssuer(x.issuer ?? "https://accounts.google.com")
    .setAudience(x.audience ?? origin + "/hooks/gmail")
    .setExpirationTime(Math.floor(Date.now() / 1000) + (x.expires ?? 600))
    .sign(x.key ?? google.privateKey);
const data = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");

test("POST /hooks/gmail syncs the named mailbox, and only when Google signed for this server", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ keys: [jwk] }));
  const { app, later, a } = await notified("gmail");
  const send = async (token: string, emailAddress = a.email, subscription = "sub") => {
    const body = { subscription, message: { data: data({ emailAddress }) } };
    return (
      await app.request(origin + "/hooks/gmail", post(body, { authorization: "Bearer " + token }))
    ).status;
  };
  const forged: Record<string, Token> = {
    "signed by somebody else": { key: stranger.privateKey },
    "for another server": { audience: "https://other.example/hooks/gmail" },
    "from another issuer": { issuer: "https://evil.example" },
    "of another service account": { claims: { ...claims, email: "other@example.com" } },
    "with an unproven address": { claims: { ...claims, email_verified: false } },
    "without an address": { claims: {} },
    "that is over": { expires: -600 },
  };
  for (const [what, token] of Object.entries(forged))
    assert.equal(await send(await signed(token)), 403, what);
  const unsigned = ["", "x", data({ alg: "none" }) + "." + data(claims) + "."];
  for (const token of unsigned) assert.equal(await send(token), 403, token);
  const good = await signed();
  assert.equal(await send(good, a.email, "another subscription"), 403);
  assert.equal(await send(good, "nobody@example.com"), 204);
  assert.equal(await later(), 0);
  assert.equal(await send(good), 204);
  assert.equal(await send(good), 204);
  assert.equal(await later(), 1);
});

test("the notifications do not exist until push is set up", async () => {
  const { app, one } = await setup();
  for (const path of ["/hooks/gmail", "/hooks/outlook"])
    assert.equal(
      (await app.request(origin + path, post({}, { cookie: one.cookie }))).status,
      404,
      path,
    );
});

test("no other spelling of an address leads past the check of who asks", async () => {
  const { app, a, one } = await setup();
  const known = (path: string) => path.replace(":id", a.id).replace(":op", "sync");
  for (const { method, path } of app.routes.filter((r) => r.path.startsWith("/api/"))) {
    const real = known(path),
      rest = real.slice("/api".length);
    const others = [
      "/API" + rest,
      "/Api" + rest,
      "//api" + rest,
      "/api/" + rest,
      real + "/",
      real + "//",
      "/api/." + rest + "/",
    ];
    const same = ["/%61pi" + rest, "/%61%70%69" + rest, "/api/x/.." + rest, real];
    const ask = async (url: string, headers: Record<string, string>) =>
      (
        await app.request(origin + url, {
          method,
          headers: { cookie: one.cookie, ...headers },
          ...(method === "POST" && { body: "{}" }),
        })
      ).status;
    for (const url of others) {
      assert.ok([403, 404].includes(await ask(url, {})), url);
      assert.equal(await ask(url, { "x-mail-client": "1" }), 404, url);
    }
    // The same address for a browser, so the check has to know it too.
    for (const url of same) {
      assert.equal(await ask(url, {}), 403, url);
      assert.equal(
        await ask(url, { "x-mail-client": "1", origin: "https://elsewhere.example" }),
        403,
        url,
      );
    }
  }
});

test("every address under /api refuses another site, whoever is signed in", async () => {
  const { app, a, one } = await setup();
  const routes = app.routes.filter((r) => r.path.startsWith("/api/"));
  assert.ok(routes.length >= 5);
  for (const { method, path } of routes) {
    const url = origin + path.replace(":id", a.id).replace(":op", "disconnect");
    const status = async (headers: Record<string, string>) =>
      (await app.request(url, { method, headers: { cookie: one.cookie, ...headers } })).status;
    assert.equal(await status({}), 403, path);
    assert.equal(await status({ "x-mail-client": "1", "sec-fetch-site": "cross-site" }), 403, path);
    assert.equal(await status({ "x-mail-client": "1", origin: "https://evil.example" }), 403, path);
    assert.notEqual(await status({ "x-mail-client": "1", origin }), 403, path);
  }
});

test("a request that is too large is refused before it is read", async () => {
  const f = await fake("outlook", () => new Response(), push);
  const status = async (path: string, size: number) => {
    const headers = { "content-length": String(size), cookie: f.one.cookie };
    return (await f.app.request(origin + path, post({}, headers))).status;
  };
  assert.equal(await status("/api/search", 39000001), 413);
  assert.equal(await status("/api/search", 38000000), 200);
  assert.equal(await status("/hooks/outlook", 1000001), 413);
});

test("the page, its style and its script are there for a signed-in person, and nobody else", async () => {
  const { app, one } = await setup();
  for (const [path, type, text] of [
    ["/", "text/html", '<div id="root">'],
    ["/app.css", "text/css", ".letter"],
    ["/app.js", "text/javascript", "X-Mail-Client"],
  ] as const) {
    const res = await app.request(origin + path, { headers: { cookie: one.cookie } });
    assert.equal(res.headers.get("content-type"), type + "; charset=utf-8");
    assert.ok((await res.text()).includes(text), path);
    assert.ok(!(await (await app.request(origin + path)).text()).includes(text), path);
  }
});

test("GET /oauth/:provider connects nothing without the state that this browser started with", async () => {
  // A provider that agrees to everything, so that only the state decides.
  const { app, db, one, people } = await fake("gmail", (path) =>
    Response.json(
      path === "/token"
        ? { access_token: "a", refresh_token: "r", expires_in: 3600 }
        : { id: "new", email: "new@example.com" },
    ),
  );
  const two = people.person("Two");
  const before = (await db.accounts()).length;
  const start = async () => {
    const connect = post({ provider: "gmail" }, { cookie: one.cookie + "; mailBrowser=mine" });
    const { url } = (await (await app.request(origin + "/api/connect", connect)).json()) as {
      url: string;
    };
    return "/oauth/gmail?code=x&state=" + new URL(url).searchParams.get("state");
  };
  const finish = async (path: string, cookie: string) =>
    (await app.request(origin + path, { headers: { cookie } })).headers.get("location");
  for (const [path, cookie] of [
    ["/oauth/gmail", one.cookie],
    ["/oauth/outlook?code=x&state=y", one.cookie],
    ["/oauth/other?code=x", one.cookie],
    ["/oauth/gmail?error=no", one.cookie],
    [await start(), one.cookie + "; mailBrowser=another"],
    [await start(), two.cookie + "; mailBrowser=mine"],
  ] as const)
    assert.equal(await finish(path, cookie), "/?connection=failed", path);
  assert.equal((await db.accounts()).length, before);
  assert.equal(await finish(await start(), one.cookie + "; mailBrowser=mine"), "/?connected=1");
  assert.equal((await db.accounts()).length, before + 1);
});

/** What the client of version 0.2.0 sends to each address, with no more than it has to. `:id` is an account. */
const sent: [path: string, body: object][] = [
  ["connect", { provider: "gmail" }],
  ["find", { term: "retreat" }],
  ["search", { folder: "inbox" }],
  [":id/settings", { name: "Work", signature: "Alex" }],
  [":id/open", { messageId: "none" }],
  [":id/thread", { thread: "none" }],
  [":id/draft", input],
  [":id/discard", { draftId: "none", revision: "r" }],
  [":id/send", { draftId: "none", revision: "r", key: "k" }],
  [":id/status", { key: "none" }],
  [":id/update", { ids: ["none"], action: { type: "archive" } }],
];
test("a released client still finds every address, and is asked for nothing more", async () => {
  const { app, a, one } = await setup({ gmail: client });
  const ask = async (path: string, body: unknown) => {
    const cookie = one.cookie + "; mailBrowser=b";
    const url = origin + "/api/" + path.replace(":id", a.id);
    const answer = await app.request(url, post(body, { cookie }));
    const { code } = await answer.json();
    return { status: answer.status, code };
  };
  for (const [path, body] of sent) {
    const wrong = await ask(path, null);
    assert.deepEqual(wrong, { status: 400, code: "invalid" }, path);
    assert.notEqual((await ask(path, body)).code, "invalid", path);
  }
  // These take nothing. The last one ends the account.
  for (const path of [":id/sync", ":id/disconnect"])
    assert.equal((await ask(path, {})).status, 200, path);
});
