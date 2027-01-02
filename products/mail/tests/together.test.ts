// What has to happen once although several requests, and several servers with one database, ask for it at the
// same moment. Two services with one store are two servers: they share nothing else.

import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { test } from "vitest";
import type { MailError } from "../src/sdk.ts";
import {
  browserOf,
  client,
  fake,
  giveWay,
  grant,
  header,
  input,
  key,
  must,
  origin,
  person,
  post,
} from "./helpers.ts";
import { backgroundSync } from "./promised.ts";
import { appFor, newAccount } from "./promised.ts";
import { Service } from "./promised.ts";
import { mime } from "./promised.ts";
import { Store } from "./promised.ts";

const json = Response.json.bind(Response),
  absent = () => new Response(null, { status: 404 });
const times = <T>(n: number, work: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => work(i));
const raw = await mime(input);
type Fake = Awaited<ReturnType<typeof fake>>;
/** Another server with the same database and the same provider. */
async function another({ mail, people, one, a }: Fake) {
  const service = new Service(mail.db, mail.auth.config);
  const app = await appFor(service, people);
  return { mail: service, app, box: browserOf(app, one.cookie).account(a.id) };
}

/** Gmail that ends the access of whoever uses a refresh token twice, as providers may. */
async function strict(expires: number) {
  const live = { access: grant.access, refresh: grant.refresh, renewals: 0, cut: false };
  const m = await fake("gmail", async (path, init) => {
    if (path === "/token") {
      const asked = new URLSearchParams(String(init.body)).get("refresh_token");
      const right = asked === live.refresh;
      live.renewals++;
      live.refresh = right ? "refresh-" + live.renewals : "none";
      live.access = right ? "access-" + live.renewals : "none";
      await giveWay(m.db);
      if (!right) return new Response(null, { status: 400 });
      return json({ access_token: live.access, refresh_token: live.refresh, expires_in: 3600 });
    }
    if (header(init, "authorization") !== "Bearer " + live.access)
      return new Response(null, { status: 401 });
    if (path.startsWith("/messages?")) {
      if (live.cut) live.access = "ended by the provider";
      live.cut = false;
      return json({ messages: times(4, (i) => ({ id: "m" + i })) });
    }
    if (path.startsWith("/messages/"))
      return json({ id: path.slice(10, 12), threadId: "t", labelIds: ["INBOX"], raw });
    return json({ historyId: "1" });
  });
  await m.db.change(m.a, { grant: { ...grant, expires } });
  return { ...m, live };
}

test("two servers that need a new token at the same moment ask the provider once", async () => {
  const m = await strict(0),
    other = await another(m);
  await Promise.all([m.box.sync(), other.box.sync(), m.box.open("m1"), other.box.open("m2")]);
  assert.equal(m.live.renewals, 1);
  const stored = await m.db.account(m.who, m.a.id);
  assert.equal(stored.grant?.refresh, m.live.refresh);
  assert.equal(stored.error, undefined);
});

test("requests of one sync whose token ends in the middle share one renewal", async () => {
  const m = await strict(grant.expires);
  m.live.cut = true;
  await m.box.sync();
  assert.equal(m.live.renewals, 1);
  assert.equal((await m.db.list(m.a)).length, 4);
});

test("requests that need a new token at the same moment share a renewal that fails too", async () => {
  let asked = 0;
  const m = await fake("gmail", async (path) => {
    if (path !== "/token") return absent();
    asked++;
    await giveWay(m.db);
    return new Response(null, { status: 503 });
  });
  await m.db.change(m.a, { grant: { ...grant, expires: 0 } });
  const a = await m.db.account(m.who, m.a.id);
  const tokens = () => Promise.allSettled(times(4, () => m.mail.auth.token(a)));
  assert.deepEqual(new Set((await tokens()).map((r) => r.status)), new Set(["rejected"]));
  assert.equal(asked, 1);
  // It is not kept: the next one asks again.
  await tokens();
  assert.equal(asked, 2);
});

test("a renewal that ends after the mailbox was connected again keeps the newer access", async () => {
  const m = await strict(0);
  const newer = { ...grant, access: "newer", refresh: "newer-refresh" };
  const old = await m.db.account(m.who, m.a.id);
  const token = m.mail.auth.token(old);
  await m.db.change(m.a, { grant: newer });
  assert.equal(await token, "newer");
  assert.deepEqual((await m.db.account(m.who, m.a.id)).grant, newer);
});

test("eight requests to send one draft, on two servers, deliver it once", async () => {
  let deliveries = 0;
  const m = await fake("gmail", async (path) => {
    if (path === "/drafts/send") {
      deliveries++;
      await giveWay(m.db);
      return json({ id: "sent" });
    }
    const payload = { headers: [{ name: "From", value: input.from }] };
    if (path.startsWith("/drafts/d?"))
      return json({ message: { id: "v1", threadId: "t", labelIds: ["DRAFT"], payload, raw } });
    return absent();
  });
  const boxes = [m.box, (await another(m)).box];
  const results = await Promise.allSettled(
    times(8, (i) => must(boxes[i % 2]).send("d", "v1", "key " + Math.floor(i / 2))),
  );
  assert.equal(deliveries, 1);
  const states = results.map((r) =>
    r.status === "fulfilled" ? r.value.state : (r.reason as MailError).code,
  );
  // The key of the send that worked was used twice, and both hear the same.
  assert.deepEqual(states.sort(), [...times(6, () => "duplicate"), "submitted", "submitted"]);
});

test("the background syncs of two servers sync a mailbox once", async () => {
  const m = await fake("gmail", async () => {
    await giveWay(m.db);
    return json({ historyId: "1" });
  });
  const other = await another(m);
  await Promise.all(
    [m.mail, other.mail].map((mail) => backgroundSync(mail, m.people).then(({ poll }) => poll())),
  );
  assert.equal(m.calls.filter((c) => c.path === "/profile").length, 1);
});

test("a mailbox that is connected twice at the same moment is one account", async () => {
  const m = await fake("gmail", absent),
    other = await another(m);
  const fresh = { email: "second@example.com", grant: { ...grant, subject: "second" } };
  const made = await Promise.all(
    times(6, (i) => (i % 2 ? m : other).mail.attach(m.who, "gmail", fresh)),
  );
  assert.equal(new Set(made.map((a) => a.id)).size, 1);
  assert.equal((await m.db.accounts(m.who)).length, 2);
});

test("a sign-in at a provider that began on one server ends on another, and only once", async () => {
  const m = await fake("gmail", (path) => {
    if (path === "/token") return json({ access_token: "x", refresh_token: "y", expires_in: 3600 });
    if (path === "/oauth2/v2/userinfo") return json({ id: "second", email: "second@example.com" });
    return json({ historyId: "1" });
  });
  const other = await another(m);
  const root = await m.app.request(origin + "/", { headers: { cookie: m.one.cookie } });
  const cookie = m.one.cookie + "; " + must(root.headers.get("set-cookie")).split(";")[0];
  const begun = await m.app.request(
    origin + "/api/connect",
    post({ provider: "gmail" }, { cookie }),
  );
  const state = new URL(((await begun.json()) as { url: string }).url).searchParams.get("state");
  const back = origin + "/oauth/gmail?code=ok&state=" + state;
  const answers = await Promise.all(
    times(4, () => other.app.request(back, { headers: { cookie } })),
  );
  const connected = answers.filter((r) => r.headers.get("location")?.includes("connected=1"));
  assert.equal(connected.length, 1);
  assert.equal(m.calls.filter((c) => c.path === "/token").length, 1);
  await other.mail.idle();
});

test("changes of different fields at the same moment all stay", async () => {
  const { db, a, who } = await fake("gmail", absent);
  const copies = await Promise.all(times(6, () => db.account(who, a.id)));
  await Promise.all(
    copies.map((copy, i) =>
      db.change(copy, (now) => ({ folders: { ...now.folders, ["f" + i]: "inbox" as const } })),
    ),
  );
  assert.equal(Object.keys((await db.account(who, a.id)).folders).length, 6);
});

test("a mailbox waits for the server that works with it, and is free again when that one stopped", async () => {
  const { db, a, one, who, box, sdk } = await fake("gmail", () => json({ historyId: "1" }));
  const free = newAccount(one.id, "gmail", "free@example.com", grant);
  await db.insert(free);
  const stopped = await db.claim(who, a.id);
  let synced = false;
  const sync = box.sync().then(() => (synced = true));
  // Another mailbox, whose sync began later, is done.
  await sdk.account(free.id).sync();
  assert.equal(synced, false);
  // As it is 30 seconds after a server went away.
  await db.db.run("UPDATE accounts SET busy_until = now() - interval '1 second'");
  await sync;
  // The one that was slow and not gone must not free what another server holds now.
  const { release } = await db.claim(who, a.id);
  await stopped.release();
  assert.ok(
    (
      await db.db.one<{ by: string | null }>("SELECT busy_by AS by FROM accounts WHERE id = $1", [
        a.id,
      ])
    )?.by,
  );
  await release();
});

/** A person in two organizations, with one mailbox in each and one of their own. */
async function between() {
  const m = await fake("gmail", () => json({ historyId: "1" }));
  const [red, blue] = [m.people.organization("Red"), m.people.organization("Blue")];
  m.people.join(m.one.id, red);
  m.people.join(m.one.id, blue);
  const who = person(m.one.id, red, blue);
  const connect = (organization: string, subject = "work") =>
    m.mail.attach(who, "gmail", {
      email: "work@example.com",
      grant: { ...grant, subject },
      organization,
    });
  return { ...m, who, red, blue, inRed: await connect(red), inBlue: await connect(blue), connect };
}

test("one mailbox in two organizations is two accounts, and leaving one closes only its own", async () => {
  const m = await between();
  assert.notEqual(m.inRed.id, m.inBlue.id);
  assert.equal((await m.connect(m.red)).id, m.inRed.id);
  const info = await m.sdk.overview();
  assert.deepEqual(
    info.accounts.map((a) => a.organization),
    [undefined, m.red, m.blue],
  );
  assert.deepEqual(info.organizations?.map((o) => o.name).sort(), ["Blue", "Red"]);
  m.people.leave(m.one.id, m.red);
  assert.deepEqual(
    (await m.sdk.overview()).accounts.map((a) => a.id),
    [m.a.id, m.inBlue.id],
  );
  await assert.rejects(m.sdk.account(m.inRed.id).sync(), { status: 404 });
  await m.sdk.account(m.inBlue.id).sync();
  // Nor does the server itself work with it any more.
  m.calls.length = 0;
  const before = (await m.db.account(m.who, m.inRed.id)).synced;
  await m.db.change(m.a, { synced: Date.now() });
  await (await backgroundSync(m.mail, m.people)).poll();
  assert.equal(m.calls.length, 0);
  assert.equal((await m.db.account(m.who, m.inRed.id)).synced, before);
});

test("a person in several organizations says which one a new mailbox is for, and only their own", async () => {
  const m = await between();
  const elsewhere = m.people.organization("Elsewhere");
  await assert.rejects(m.sdk.connect("gmail"), { code: "organization", status: 400 });
  await assert.rejects(m.sdk.connect("gmail", undefined, elsewhere), {
    code: "organization",
    status: 403,
  });
  assert.match((await m.sdk.connect("gmail", undefined, m.blue)).url, /accounts\.google\.com/);
  // To connect one again needs no choice.
  assert.match((await m.sdk.connect("gmail", m.inRed.id)).url, /accounts\.google\.com/);
});

test("a file of the first release moves to any database, stays as it was, and opens only with its key", async () => {
  const folder = mkdtempSync(join(tmpdir(), "agent-mail-")),
    file = join(folder, "mail.sqlite"),
    first = "tests/fixtures/first-database.db";
  copyFileSync(first, file);
  const { url, remove } = await testDatabase();
  // On a server it fills the new database. Without one it moves into a folder beside the file.
  const place = url === "memory:" ? { url: file } : { url, file };
  try {
    await assert.rejects(Store.open({ ...place, key: Buffer.alloc(32, 1) }));
    const db = await Store.open({ ...place, key });
    assert.deepEqual(
      (await db.accounts(person("me"))).map((a) => [a.id, a.organization]),
      [
        ["live", null],
        ["demo", null],
      ],
    );
    assert.ok(readFileSync(file).equals(readFileSync(first)));
    const mail = new Service(db, { origin, clients: { gmail: client } });
    await mail.run(person("me", "any"), "demo", "sync", {});
    await db.close();
  } finally {
    await remove();
    rmSync(folder, { recursive: true, force: true });
  }
});
