// What the server does with a provider that is silent, a browser that leaves and a stop, and what it tells meanwhile.

import assert from "node:assert/strict";
import { Agent, type IncomingMessage, request } from "node:http";
import { setTimeout as pause } from "node:timers/promises";
import { Deferred, Effect, Exit, Layer, Logger, Scope, Tracer } from "effect";
import { test, vi } from "vitest";
import { createMail } from "../src/client.ts";
import { listen } from "../src/http.ts";
import { TooLate } from "../src/outside.ts";
import {
  client,
  closed,
  fake,
  input,
  must,
  origin,
  setup,
  signedIn,
  store,
  withHeaders,
} from "./helpers.ts";
import { appFor, backgroundSync, mime, newAccount, Service } from "./promised.ts";

const raw = await mime({ ...input, subject: "Private subject", text: "Private text" });
const draft = {
  ...{ id: "v1", threadId: "t", labelIds: ["DRAFT"], raw },
  payload: { headers: [{ name: "From", value: input.from }] },
};
/** Gmail with the draft `d`. `send` answers the request to send it. */
const gmail = (send: (init: RequestInit) => Response | Promise<Response>) => {
  const seen = { sends: 0 };
  return {
    seen,
    answer: (path: string, init: RequestInit) => {
      if (path === "/drafts/send") {
        seen.sends++;
        return send(init);
      }
      if (path.startsWith("/drafts/d?")) return Response.json({ message: draft });
      return new Response(null, { status: 404 });
    },
  };
};
/** Never answers. Ends as `fetch` does when the one who asked gives up. */
const silent = ({ signal }: RequestInit) =>
  new Promise<Response>((_, reject) =>
    signal?.addEventListener("abort", () => reject(signal.reason)),
  );
const until = async (check: () => boolean) => {
  while (!check()) await pause(5);
};
/** Listens as the program does. */
async function listening(answer: Parameters<typeof listen<never, never>>[1]) {
  const scope = Scope.makeUnsafe();
  const port = await Effect.runPromise(
    Scope.provide(listen({ port: 0, host: "127.0.0.1" }, answer), scope),
  );
  return {
    url: "http://127.0.0.1:" + port,
    close: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  };
}

test("a provider that says nothing for 20 seconds leaves the send unclear, and it is asked once", async () => {
  const { seen, answer } = gmail(silent);
  const { box } = await fake("gmail", answer, {}, await store(false));
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const sending = box.send("d", "v1", "key");
  while (!seen.sends) await new Promise(setImmediate);
  vi.advanceTimersByTime(19999);
  assert.equal(
    await Promise.race([sending, new Promise((r) => setImmediate(r, "waits"))]),
    "waits",
  );
  vi.advanceTimersByTime(1);
  assert.equal((await sending).state, "checking");
  vi.useRealTimers();
  assert.equal((await box.status("key")).state, "checking");
  assert.equal(seen.sends, 1);
});

test("a browser that leaves in the middle of a send changes nothing about it", async () => {
  let answered = () => {};
  const wait = new Promise<void>((r) => (answered = r));
  const { seen, answer } = gmail(() => wait.then(() => Response.json({ id: "sent" })));
  const { app, one, a, box } = await fake("gmail", answer);
  const server = await listening(app.answer);
  const leave = new AbortController();
  const asked = fetch(server.url + "/api/" + a.id + "/send", {
    ...{
      method: "POST",
      signal: leave.signal,
      body: '{"draftId":"d","revision":"v1","key":"key"}',
    },
    headers: { "x-mail-client": "1", cookie: one.cookie },
  });
  await until(() => seen.sends === 1);
  leave.abort();
  await assert.rejects(asked);
  // The server stops now too, and waits for the end of the send.
  let hasStopped = false;
  const stopped = server.close().then(() => (hasStopped = true));
  await closed(server.url);
  // One that does not wait would be gone in this time.
  for (let i = 0; i < 30 && !hasStopped; i++) await pause(10);
  assert.equal(hasStopped, false);
  answered();
  await stopped;
  assert.equal((await box.status("key")).state, "submitted");
  assert.equal(seen.sends, 1);
});

/** As `src/main.ts` does it. */
const program =
  (answer: (request: Request) => Effect.Effect<Response>) =>
  (request: Request, tooLate: Deferred.Deferred<void>) =>
    Effect.provideService(answer(request), TooLate, tooLate);
const asker = (url: string, cookie: string) => (path: string, body: object) =>
  fetch(url + path, {
    ...{ method: "POST", body: JSON.stringify(body) },
    headers: { "x-mail-client": "1", cookie },
  });
const codeIn = async (asked: Promise<Response>) => {
  const answer = await asked;
  const { code } = (await answer.json()) as { code: string };
  return [answer.status, code];
};

test.concurrent("a stop says that a save is unclear, and that nothing was done for who waits behind it", async () => {
  let writes = 0;
  const { app, one, a } = await fake("gmail", (path, init) => {
    if (path.startsWith("/drafts/d?")) return Response.json({ message: draft });
    if (init.method !== "PUT") return new Response(null, { status: 404 });
    writes++;
    return silent(init);
  });
  let begun = 0;
  const server = await listening(
    program((request) => {
      begun++;
      return app.answer(request);
    }),
  );
  const ask = asker(server.url, one.cookie);
  const saved = codeIn(ask(`/api/${a.id}/draft`, { ...input, draftId: "d", revision: "v1" }));
  await until(() => writes > 0);
  const opened = codeIn(ask(`/api/${a.id}/open`, { messageId: "v1" }));
  await until(() => begun === 2);
  const stopped = server.close();
  assert.deepEqual(await saved, [409, "draft_unknown"]);
  assert.deepEqual(await opened, [409, "busy"]);
  await stopped;
  assert.equal(writes, 1);
});

test.concurrent("a sync that a stop ends does not say that the provider is away", async () => {
  let asked = 0;
  const { app, db, one, a } = await fake("gmail", (_, init) => {
    asked++;
    return silent(init);
  });
  const server = await listening(program(app.answer));
  const syncing = asker(server.url, one.cookie)(`/api/${a.id}/sync`, {});
  await until(() => asked > 0);
  await Promise.all([server.close(), syncing.then((answer) => assert.equal(answer.status, 500))]);
  assert.equal(must((await db.accounts())[0]).error, undefined);
});

test("an idle connection stays open for longer than a load balancer keeps it, and ends at once with the server", async () => {
  let answered = () => {};
  const slow = new Promise<void>((done) => (answered = done));
  let wasTooLate = () => true;
  const server = await listening((request, tooLate) => {
    wasTooLate = () => Deferred.isDoneUnsafe(tooLate);
    return Effect.promise(async () => {
      if (request.url.endsWith("/slow")) await slow;
      return new Response("here");
    });
  });
  const agent = new Agent({ keepAlive: true });
  const get = (path: string) =>
    new Promise<IncomingMessage>((done, fail) => {
      const asked = request(server.url + path, { agent }, (said) => {
        said.resume().on("end", () => done(said));
      });
      asked.on("error", fail).end();
    });
  const first = await get("/");
  assert.equal(first.headers["keep-alive"], "timeout=250");
  // One connection is idle when the server stops, and the other one has its last answer after that.
  const busy = [get("/slow"), get("/")];
  await busy[1];
  const stopped = server.close();
  await closed(server.url);
  answered();
  await busy[0];
  await stopped;
  assert.equal(wasTooLate(), false, "An idle connection held the server up.");
  agent.destroy();
});

test("a body that is too large is refused over HTTP, with its length and without, and answers say theirs", async () => {
  const { app, a, one } = await setup();
  const server = await listening(app.answer);
  const large = new Uint8Array(39000001);
  for (const body of [large, new Blob([large]).stream()]) {
    const res = await fetch(server.url + "/api/" + a.id + "/draft", {
      ...{ method: "POST", duplex: "half", body },
      headers: { "x-mail-client": "1", cookie: one.cookie },
    });
    assert.equal(res.status, 413);
    assert.deepEqual(await res.json(), { code: "size", message: "Message is too large." });
  }
  const page = await fetch(server.url, { headers: { cookie: one.cookie } });
  const { byteLength } = await page.arrayBuffer();
  assert.equal(
    page.headers.get("content-length"),
    String(byteLength),
    "An answer says how long it is.",
  );
  await server.close();
});

test("a stop in the middle of a background sync leaves the mailbox free and due, and the next one ends it", async () => {
  const db = await store(),
    people = signedIn(),
    one = people.person("One");
  const a = newAccount(one.id, "gmail", input.from, {
    ...{
      access: "mock-access",
      refresh: "mock-refresh",
      expires: Date.now() + 600000,
      subject: "s",
    },
  });
  await db.insert(a);
  let answer: (init: RequestInit) => Response | Promise<Response> = silent,
    asked = 0;
  const fetched: typeof fetch = async (_, init = {}) => {
    asked++;
    return answer(init);
  };
  const serverOf = () => new Service(db, { origin, clients: { gmail: client }, fetch: fetched });
  const state = async () => {
    const { busy_by } = must(
      await db.db.one<{ busy_by: string | null }>("SELECT busy_by FROM accounts"),
    );
    const now = must((await db.accounts())[0]);
    return { busy_by, synced: now.synced, error: now.error };
  };
  const first = serverOf();
  const polling = (await backgroundSync(first, people)).poll().catch(() => "stopped");
  await until(() => asked > 0);
  assert.notEqual((await state()).busy_by, null);
  await first.auth.runtime.dispose();
  assert.equal(await polling, "stopped");
  assert.deepEqual(await state(), { busy_by: null, synced: 0, error: undefined });
  answer = () => Response.json({ historyId: "1" });
  const second = await backgroundSync(serverOf(), people);
  await Promise.all([second.poll(), second.poll()]);
  assert.ok((await state()).synced > 0);
  // It is not due any more, so a poll at once asks nothing.
  asked = 0;
  await second.poll();
  assert.equal(asked, 0);
});

test("no span, log or refusal holds a token, a key, a mail or an address", async () => {
  const heard: string[] = [],
    names = new Set<string>();
  const say = (...parts: unknown[]) => {
    for (const p of parts)
      heard.push(JSON.stringify(p) + String(p) + (p instanceof Error ? p.stack : ""));
  };
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      const end = span.end.bind(span);
      span.end = (time, exit) => {
        names.add(span.name);
        say([...span.attributes], span.events);
        // A trace says why something failed, and never what came out of it.
        if (Exit.isFailure(exit)) say(exit);
        if (Exit.isFailure(exit))
          for (const reason of exit.cause.reasons) say("error" in reason && reason.error);
        end(time, exit);
      };
      return span;
    },
  });
  const watching = Layer.merge(
    Layer.succeed(Tracer.Tracer, tracer),
    Logger.layer([Logger.make(({ message, cause }) => say(message, cause))]),
  );
  const secrets = [
    ...[
      "mock-code",
      "secret-access",
      "secret-refresh",
      "secret-of-the-client",
      "person@example.com",
    ],
    ...["Private subject", "Private text", "somebody@example.org", "what-I-look-for"],
  ];
  const db = await store(false),
    people = signedIn(),
    one = people.person("One");
  let isBroken = false;
  const { answer } = gmail(() => new Response('{"id": "somebody@example.org secret-access'));
  const grant = {
    access_token: "secret-access",
    refresh_token: "secret-refresh",
    expires_in: 3600,
  };
  const provider: typeof fetch = async (url, init = {}) => {
    const { pathname, search } = new URL(String(url));
    const path = pathname.replace("/gmail/v1/users/me", "") + search;
    if (isBroken)
      throw new TypeError("fetch failed for " + String(url), { cause: Error("secret-access") });
    if (path === "/token") return Response.json(grant);
    if (path.endsWith("/userinfo")) return Response.json({ id: "s", email: input.from });
    if (path === "/profile") return Response.json({ historyId: "1" });
    if (path === "/labels") return Response.json({ labels: "somebody@example.org" });
    return answer(path, init);
  };
  const clients = { gmail: { id: "id", secret: "secret-of-the-client" } };
  const service = new Service(db, { origin, clients, fetch: provider }, watching);
  const app = await appFor(service, people);
  const ask = async (path: string, body?: string) => {
    const res = await app.request(origin + path, {
      ...(body !== undefined && { method: "POST", body }),
      headers: { "x-mail-client": "1", cookie: one.cookie + "; mailBrowser=browser" },
    });
    const text = await res.text();
    if (!res.ok) say(text);
    return { status: res.status, text };
  };
  const { url } = JSON.parse((await ask("/api/connect", '{"provider":"gmail"}')).text);
  const state = must(new URL(url).searchParams.get("state"));
  secrets.push(state);
  await ask("/oauth/gmail?code=mock-code&state=" + state);
  await service.idle();
  const box = "/api/" + must((await db.accounts())[0]).id;
  const send = (key: string) =>
    ask(box + "/send", JSON.stringify({ draftId: "d", revision: "v1", key }));
  assert.equal(JSON.parse((await send("key")).text).state, "checking");
  assert.equal((await ask(box + "/sync", "{}")).status, 502);
  assert.equal(
    (await ask(box + "/draft", '{"to":["person@example.com"],"text":"Private text"}')).status,
    400,
  );
  assert.equal((await ask(box + "/draft", '{"text": "Private text')).status, 500);
  isBroken = true;
  assert.equal((await ask("/api/find", '{"term":"what-I-look-for"}')).status, 200);
  assert.equal((await ask(box + "/sync", "{}")).status, 500);
  isBroken = false;
  await db.db.run("DROP TABLE sends");
  assert.equal((await send("other")).status, 500);
  for (const name of ["Server.answer", "Outside.ask", "Mailboxes.sendOnce", "Authorization.token"])
    assert.ok(names.has(name), name + " is not among " + [...names].join(", "));
  for (const secret of secrets)
    assert.deepEqual(
      heard.filter((line) => line.includes(secret) || line.includes(encodeURIComponent(secret))),
      [],
      secret,
    );
});

test("the SDK for Effect gives the same answers, and says whether there was one", async () => {
  const { app, one, a } = await setup();
  const mail = createMail({
    baseUrl: origin,
    fetch: (url, init) => app.request(String(url), withHeaders(init, { cookie: one.cookie })),
  });
  const run = Effect.runPromise;
  assert.equal((await run(mail.overview())).accounts[0]?.id, a.id);
  const { items } = await run(mail.search({ accountId: a.id }));
  const opened = await run(mail.account(a.id).open(must(items[0]).id));
  assert.equal(opened.subject, items[0]?.subject);
  const { code, status, message } = await run(
    Effect.flip(Effect.catchTag(mail.account(a.id).open("unknown"), "MailUnreachable", Effect.die)),
  );
  assert.deepEqual([code, status, message], ["missing", 404, "This item is unavailable."]);
  const cut = createMail({ fetch: () => Promise.reject(new Error("connection lost")) });
  const lost = await run(Effect.flip(cut.overview()));
  assert.deepEqual([lost._tag, lost.message], ["MailUnreachable", "connection lost"]);
  const between = createMail({ fetch: async () => Response.json("Bad gateway", { status: 502 }) });
  assert.equal((await run(Effect.flip(between.overview())))._tag, "MailUnreachable");
});
