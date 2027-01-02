// What a sync leaves in the list, whatever Gmail and Outlook answer.

import assert from "node:assert/strict";
import * as fc from "fast-check";
import { test } from "vitest";
import { fake, finished, must, runs, whoOf } from "./helpers.ts";

const json = Response.json.bind(Response),
  status = (n: number) => new Response(null, { status: n });
const who = (address: string) => ({ emailAddress: { address, name: "Name of " + address } });
type Row = Record<string, unknown> & { id: string };
const outlookRow = (id: string, folder = "inbox"): Row => ({
  id,
  conversationId: "c-" + id,
  receivedDateTime: "2026-12-30T10:00:00Z",
  lastModifiedDateTime: "2026-12-30T10:00:00Z",
  subject: "About " + id,
  bodyPreview: "Please sign",
  from: who("boss@example.com"),
  toRecipients: [who("me@example.com")],
  ccRecipients: [who("cc@example.com")],
  bccRecipients: [],
  replyTo: [who("reply@example.com")],
  isRead: false,
  flag: { flagStatus: "notFlagged" },
  categories: ["Work"],
  parentFolderId: folder,
  hasAttachments: true,
  isDraft: false,
  changeKey: "k1",
  internetMessageId: "<" + id + "@example.com>",
});
/**
 * An Outlook mailbox. `news` holds what the next deltas of a folder bring, two messages in each, and `mails`
 * what Outlook has. It no longer knows the last delta of the folders in `expired`.
 */
async function outlook() {
  const mails = new Map<string, Row>(),
    news: Record<string, Row[]> = {},
    broken = new Set<string>(),
    expired = new Set<string>();
  const m = await fake("outlook", (path) => {
    const url = new URL("https://x.example" + path),
      [, kind, id = ""] = url.pathname.split("/");
    if (url.pathname.endsWith("/delta")) {
      if (url.searchParams.has("$deltatoken") && expired.delete(id)) return status(410);
      const value = news[id]?.splice(0, 2) ?? [];
      const [link, token] = news[id]?.length ? ["next", "skip"] : ["delta", "delta"];
      return json({
        value,
        [`@odata.${link}Link`]: `https://graph.microsoft.com/v1.0/me/mailFolders/${id}/messages/delta?$${token}token=1`,
      });
    }
    if (kind === "mailFolders") return json(id ? { id } : { value: [] });
    if (broken.has(id)) return status(500);
    return mails.has(id) ? json(mails.get(id)) : status(404);
  });
  return { ...m, mails, news, broken, expired, list: () => m.db.list(m.a) };
}
/** A Gmail mailbox. Its history is the ids in `history`, and it no longer knows points before `oldest`. */
async function gmail() {
  const mails = new Set<string>(),
    history: string[] = [],
    broken = new Map<string, number>(),
    box = { oldest: 0 };
  const m = await fake("gmail", (path) => {
    const url = new URL("https://x.example" + path),
      ask = (name: string) => Number(url.searchParams.get(name) ?? 0),
      [, kind, id = ""] = url.pathname.split("/");
    const historyId = String(history.length);
    if (kind === "profile") return json({ historyId });
    if (kind === "history") {
      const from = ask("startHistoryId");
      if (from < box.oldest) return status(404);
      return json({
        historyId,
        history: [{ messages: history.slice(from).map((id) => ({ id })) }],
      });
    }
    if (kind !== "messages") return json({});
    if (id) {
      if (broken.has(id)) return status(must(broken.get(id)));
      return mails.has(id) ? json({ id, threadId: id, labelIds: ["INBOX"] }) : status(404);
    }
    const from = ask("pageToken"),
      to = from + ask("maxResults");
    const messages = [...mails].reverse().map((id) => ({ id }));
    return json({
      messages: messages.slice(from, to),
      ...(to < messages.length && { nextPageToken: String(to) }),
    });
  });
  return {
    ...m,
    mails,
    history,
    broken,
    gmail: box,
    list: async () => (await m.db.list(m.a)).map((x) => x.id).sort(),
    account: async () => must((await m.db.accounts())[0]),
    arrive(...ids: string[]) {
      for (const id of ids) {
        mails.add(id);
        history.push(id);
      }
    },
    leave(id: string) {
      mails.delete(id);
      history.push(id);
    },
  };
}
const many = (count: number, name = "m") =>
  Array.from({ length: count }, (_, n) => name + String(n).padStart(4, "0"));

test("Outlook may name only what changed in a message, and the rest stays as it was", async () => {
  const changed: Partial<Row> = {
    conversationId: "other",
    receivedDateTime: "2026-12-31T10:00:00Z",
    subject: null,
    bodyPreview: "New",
    from: who("else@example.com"),
    toRecipients: [],
    ccRecipients: [who("x@example.com")],
    bccRecipients: [who("y@example.com")],
    replyTo: [],
    isRead: true,
    flag: { flagStatus: "flagged" },
    categories: ["Home"],
    parentFolderId: "archive",
    hasAttachments: false,
    internetMessageId: "<new@example.com>",
  };
  /** Outlook gives the new version in one of two ways. Without it the message could not be changed. */
  const versions = { key: { changeKey: "k2" }, etag: { "@odata.etag": 'W/"k2"' }, none: {} };
  const after = async (change: Row, now: Row) => {
    const { box, mails, news, list, db } = await outlook();
    mails.set("m1", now);
    news.inbox = [outlookRow("m1")];
    await box.sync();
    news.inbox = [change];
    await box.sync();
    const shown = must((await list())[0]);
    finished(db);
    return shown;
  };
  const names = Object.keys(changed),
    ways = ["key", "etag", "none"] as const,
    version = fc.constantFrom(...ways);
  await fc.assert(
    fc.asyncProperty(fc.subarray(names), version, async (some, how) => {
      const change = { id: "m1", ...Object.fromEntries(some.map((name) => [name, changed[name]])) };
      const now = { ...outlookRow("m1"), ...change, changeKey: "k2" };
      const { accountId: _a, ...partly } = await after({ ...change, ...versions[how] }, now);
      const { accountId: _b, ...whole } = await after(now, now);
      assert.equal(partly.revision, "k2");
      assert.deepEqual(partly, whole);
    }),
    {
      numRuns: runs,
      examples: names.map((name, n): [string[], (typeof ways)[number]] => [
        [name],
        must(ways[n % ways.length]),
      ]),
    },
  );
});

test("a change of an Outlook message that is not here yet brings the whole message", async () => {
  const { box, mails, news, list } = await outlook();
  mails.set("m1", outlookRow("m1"));
  news.inbox = [
    { id: "m1", isRead: true },
    { id: "gone", isRead: true },
  ];
  await box.sync();
  assert.deepEqual(
    (await list()).map((m) => [m.subject, m.from.email]),
    [["About m1", "boss@example.com"]],
  );
});

test("a message that Gmail cannot give holds up no other, is counted, and comes when Gmail can give it", async () => {
  const m = await gmail(),
    synced = async (missing: number | undefined) => {
      const account = await m.box.sync();
      assert.deepEqual([account.missing, account.error], [missing, undefined]);
    };
  await m.box.sync();
  m.broken.set("m0001", 500);
  m.arrive(...many(9));
  await synced(1);
  assert.deepEqual(
    await m.list(),
    many(9).filter((id) => id !== "m0001"),
  );
  m.arrive(...many(5, "n"));
  await synced(1);
  assert.equal((await m.list()).length, 13);
  m.broken.clear();
  await synced(undefined);
  assert.equal((await m.list()).length, 14);
  // The same for one that was deleted in the meantime.
  m.broken.set("o0000", 500);
  m.arrive(...many(2, "o"));
  await synced(1);
  m.broken.clear();
  m.mails.delete("o0000");
  await synced(undefined);
  assert.equal((await m.list()).length, 15);
});

test("one message that Outlook cannot give holds up no other", async () => {
  const { box, mails, news, broken, list } = await outlook();
  mails.set("bad", outlookRow("bad"));
  broken.add("bad");
  news.inbox = [{ id: "bad", isRead: true }, outlookRow("good")];
  assert.equal((await box.sync()).missing, 1);
  assert.deepEqual(
    (await list()).map((m) => m.id),
    ["good"],
  );
  broken.clear();
  assert.equal((await box.sync()).missing, undefined);
  assert.equal((await list()).length, 2);
});

test("an outage of Gmail ends the sync early, and then everything comes, whatever stays broken", async () => {
  const m = await gmail();
  await m.box.sync();
  const news = many(60);
  m.arrive(...news);
  for (const [answer, asked] of [
    [429, 4],
    [500, 4],
  ] as const) {
    for (const id of news) m.broken.set(id, answer);
    const before = m.calls.length;
    await assert.rejects(m.box.sync());
    assert.ok(
      m.calls.length - before <= asked + 2,
      "asked " + (m.calls.length - before) + " times",
    );
    assert.deepEqual(await m.list(), []);
    await m.db.change(await m.account(), { backoff: 0 });
  }
  // A limit concerns the account, and not the one message that met it.
  m.broken.clear();
  await m.box.sync().catch(() => {});
  m.arrive("late");
  m.broken.set("late", 429);
  await assert.rejects(m.box.sync(), { code: "throttled" });
  assert.deepEqual((await m.account()).missed, []);
  await m.db.change(await m.account(), { backoff: 0 });
  m.leave("late");
  for (const id of news) await m.db.drop(m.a, id);
  m.arrive(...news);
  // More broken messages than one group holds, and next to each other.
  m.broken.clear();
  for (const id of news.slice(0, 10)) m.broken.set(id, 500);
  for (let pass = 0; pass < 4; pass++) await m.box.sync().catch(() => {});
  assert.deepEqual(await m.list(), news.slice(10));
  assert.equal((await m.account()).missed?.length, 10);
  // Known by now, so they are no sign of an outage.
  assert.equal((await m.box.sync()).missing, 10);
});

test("the list stays while Gmail is read again after its history expired, and only what is gone goes", async () => {
  const m = await gmail(),
    done = async () => {
      let passes = 0;
      do {
        await m.box.sync();
        passes++;
        for (const id of m.mails)
          assert.ok(
            (await m.list()).some((found) => found === id),
            id + " is away in pass " + passes,
          );
      } while ((await m.account()).partial);
      return passes;
    };
  for (const id of many(250)) m.mails.add(id);
  do await m.box.sync();
  while ((await m.account()).partial);
  // Nobody hears of these, because Gmail no longer has the history.
  m.leave("m0007");
  m.arrive("n0001");
  m.gmail.oldest = m.history.length;
  m.broken.set("m0100", 500);
  await m.box.sync();
  assert.ok((await m.account()).partial);
  assert.equal((await m.account()).error, undefined);
  // This one goes and that one comes while the rest is read again.
  m.leave("m0008");
  m.arrive("n0002");
  assert.ok((await done()) > 1);
  assert.deepEqual(await m.list(), [...m.mails].sort());
});

test("the list stays while an Outlook folder is read again, and only what is gone goes", async () => {
  const { box, news, list, expired, broken, a, db } = await outlook();
  const ids = async () => (await list()).map((m) => m.id).sort();
  const folder = ["a", "b", "c", "d", "e"].map((id) => outlookRow(id));
  news.inbox = folder.slice();
  news.archive = [outlookRow("other", "archive")];
  const again = async () => {
    do await box.sync();
    while ((await db.account(whoOf(a), a.id)).partial);
  };
  await again();
  assert.equal((await ids()).length, 6);
  expired.add("inbox");
  // Without `b`, and `e` cannot be read when its turn comes.
  news.inbox = [...folder.filter((m) => !["b", "e"].includes(m.id)), { id: "e", isRead: true }];
  broken.add("e");
  await box.sync();
  assert.deepEqual(await ids(), ["a", "b", "c", "d", "e", "other"]);
  await again();
  assert.deepEqual(await ids(), ["a", "c", "d", "e", "other"]);
});

test("new mail comes before older mail, which comes a hundred messages at a time", async () => {
  const m = await gmail();
  for (const id of many(250)) m.mails.add(id);
  await m.box.sync();
  assert.equal((await m.list()).length, 100);
  m.arrive("new");
  const before = m.calls.length;
  await m.box.sync();
  const asked = m.calls.slice(before).map((c) => c.path.replace(/\?.*/, ""));
  assert.deepEqual(asked.slice(0, 3), ["/history", "/messages/new", "/messages"]);
  assert.equal((await m.list()).length, 200);
});
