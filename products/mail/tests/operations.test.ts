// What each function of the SDK does, through the server, for everybody who can try: its owner once and
// twice, a stranger, somebody whose account ended, an agent, and nobody at all.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MailError,
  type Detail,
  type Message,
  type Overview,
  type Page,
  type Submission,
} from "../src/sdk.ts";
import type { createMail } from "../src/sdk.ts";
import { browserOf, client, input, must, setup, whoOf } from "./helpers.ts";
import { operation } from "./promised.ts";

type Mail = ReturnType<typeof createMail>;
type Box = ReturnType<Mail["account"]>;
/** Every function that the SDK has. A new one does not compile until it has an example below. */
type Name =
  | Exclude<keyof Mail, "account">
  | `account.${Exclude<keyof Box, "drafts">}`
  | `account.drafts.${keyof Box["drafts"]}`;

/** A mailbox `a` with the letter `m`, the draft `d`, and a message that was sent with the key `sent`. */
async function known() {
  const s = await setup({ gmail: client });
  const m = must(
    (await s.db.list(s.a)).find((m) => m.subject.startsWith("A few ideas") && m.folder === "inbox"),
  );
  const d = await s.box.drafts.save({ ...input, subject: "Waiting" });
  const { id, revision } = await s.box.drafts.save({ ...input, subject: "Gone out" });
  const sent = await s.box.send(id, revision, "sent");
  await s.db.change(s.a, { synced: 0 });
  return { ...s, m, d, sent };
}
type Known = Awaited<ReturnType<typeof known>>;
type Example = {
  run: (mail: Mail, k: Known) => Promise<unknown>;
  /** What the owner gets, and what is different afterwards. */
  proves: (result: never, k: Known) => unknown;
  /** What a second call says. It never does the thing once more. Left out: the same as the first. */
  again?: RegExp | ((result: never, k: Known) => unknown);
  /** Set when anybody may call it, because it answers only with what the caller owns. */
  own?: true;
};
const at = async (k: Known, folder: Message["folder"], subject: string) =>
  (await k.db.list(k.a)).filter((m) => m.folder === folder && m.subject === subject).length;
const authorizes = ({ url }: { url: string }) => {
  const { host, searchParams } = new URL(url);
  assert.equal(host, "accounts.google.com");
  assert.equal(searchParams.get("code_challenge_method"), "S256");
  assert.ok(searchParams.get("state"));
};
const examples: Record<Name, Example> = {
  overview: {
    own: true,
    run: (mail) => mail.overview(),
    async proves({ accounts, counts, pending, providers }: Overview, { a, b, db }) {
      assert.deepEqual(
        accounts.map((x) => x.id),
        [a.id, b.id],
      );
      const lists = [await db.list(a), await db.list(b)];
      const unread = lists.map(
        (list) => list.filter((m) => m.folder === "inbox" && m.unread).length,
      );
      assert.deepEqual([counts[a.id], counts[b.id]], unread);
      assert.equal(
        counts.inbox,
        unread.reduce((x, y) => x + y),
      );
      assert.equal(counts.drafts, 1);
      assert.deepEqual([pending, providers], [[], ["gmail"]]);
    },
  },
  connect: {
    run: (mail, { a }) => mail.connect("gmail", a.id),
    proves: authorizes,
    again: authorizes,
  },
  search: {
    own: true,
    run: (mail) => mail.search({ subject: "ideas", folder: "inbox", unread: false }),
    async proves({ items, total }: Page, { m }) {
      assert.deepEqual([items, total], [[JSON.parse(JSON.stringify(m))], 1]);
    },
  },
  searchProvider: {
    run: (mail, { a }) => mail.searchProvider("SEPTEMBER RETREAT", a.id),
    async proves({ items }: Page, { m }) {
      assert.deepEqual(
        items.map((x) => x.id),
        [m.id],
      );
    },
  },
  "account.settings": {
    run: (mail, { a }) => mail.account(a.id).settings("Work", "Best,\nAlex"),
    async proves(_, { a, db }) {
      const { name, signature, email } = await db.account(whoOf(a), a.id);
      assert.deepEqual([name, signature, email], ["Work", "Best,\nAlex", a.email]);
    },
  },
  "account.sync": {
    run: (mail, { a }) => mail.account(a.id).sync(),
    async proves(_, { a, db }) {
      assert.ok(Date.now() - (await db.account(whoOf(a), a.id)).synced < 60000);
    },
  },
  "account.open": {
    run: (mail, { a, m }) => mail.account(a.id).open(m.id),
    async proves(detail: Detail, { a, m, db }) {
      assert.match(detail.text, /place on the coast/);
      assert.equal(detail.files[0]?.name, "Retreat itinerary.txt");
      assert.deepEqual(must(await db.find(a, m.id)).unread, m.unread);
    },
  },
  "account.thread": {
    run: (mail, { a, m }) => mail.account(a.id).thread(m.thread),
    async proves(rows: Message[], { m }) {
      assert.deepEqual(
        rows.map((x) => x.folder),
        ["sent", "inbox"],
      );
      assert.equal(rows[1]?.id, m.id);
    },
  },
  "account.update": {
    run: (mail, { a, m }) => mail.account(a.id).update([m.id], { type: "archive" }),
    async proves(results: unknown, { a, m, db }) {
      assert.deepEqual(results, [{ id: m.id }]);
      assert.equal((await db.get(a, m.id)).folder, "archive");
    },
  },
  "account.drafts.save": {
    run: (mail, { a, d }) =>
      mail
        .account(a.id)
        .drafts.save({ ...input, draftId: d.id, revision: d.revision, subject: "Changed" }),
    async proves(saved: Detail, k) {
      assert.notEqual(saved.revision, k.d.revision);
      assert.deepEqual(
        [await at(k, "drafts", "Changed"), await at(k, "drafts", "Waiting")],
        [1, 0],
      );
    },
    again: /changed elsewhere/,
  },
  "account.drafts.discard": {
    run: (mail, { a, d }) => mail.account(a.id).drafts.discard(d.id, d.revision),
    proves: async (_, k) => assert.equal(await at(k, "drafts", "Waiting"), 0),
    again: /unavailable/,
  },
  "account.send": {
    run: (mail, { a, d }) => mail.account(a.id).send(d.id, d.revision, "now"),
    async proves(result: Submission, k) {
      assert.equal(result.state, "sent");
      assert.deepEqual([await at(k, "sent", "Waiting"), await at(k, "drafts", "Waiting")], [1, 0]);
      assert.equal((await k.db.get(k.a, must(result.messageId))).text, input.text);
    },
  },
  "account.status": {
    run: (mail, { a }) => mail.account(a.id).status("sent"),
    proves: (result: Submission, { sent }) => assert.deepEqual(result, sent),
  },
  "account.disconnect": {
    run: (mail, { a }) => mail.account(a.id).disconnect(),
    async proves(_, { a, b, db }) {
      assert.deepEqual(
        (await db.accounts(whoOf(a))).map((x) => x.id),
        [b.id],
      );
      assert.deepEqual([await db.list(a), await db.submission(a, "sent")], [[], undefined]);
      assert.ok((await db.list(b)).length);
    },
    again: /unavailable/,
  },
};
const everything = async ({ db }: Known) => {
  const tables = await db.db.all<{ name: string }>(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'meta' ORDER BY 1",
  );
  assert.ok(tables.length > 5);
  return Promise.all(
    tables.map(({ name }) => db.db.all("SELECT * FROM " + name + " t ORDER BY t::text")),
  );
};
const refuses = (status: number) => (e: unknown) => e instanceof MailError && e.status === status;

const asked = new Set<string>();
for (const [name, { run, proves, again = proves, own }] of Object.entries(examples)) {
  test(name + " does its work for the owner, and a repeat does no harm", async () => {
    const k = await known();
    k.app.request = ((send) => (url: string, init: RequestInit) => {
      asked.add(must(new URL(url).pathname.split("/").at(-1)));
      return send(url, init);
    })(k.app.request.bind(k.app)) as typeof k.app.request;
    const mail = browserOf(k.app, k.one.cookie);
    await proves((await run(mail, k)) as never, k);
    const second = run(mail, k);
    if (again instanceof RegExp) await assert.rejects(second, again);
    else await again((await second) as never, k);
  });
  test(name + " gives and changes nothing for anybody else", async () => {
    const k = await known(),
      before = await everything(k);
    if (own) {
      const answer = JSON.stringify(await run(k.other, k));
      for (const secret of [k.a.id, k.b.id, k.m.id]) assert.ok(!answer.includes(secret));
    } else await assert.rejects(run(k.other, k), refuses(404));
    await assert.rejects(run(browserOf(k.app), k), refuses(401));
    const agent = browserOf({
      request: (url: string, init: RequestInit) =>
        k.app.request(url, {
          ...init,
          headers: {
            ...init.headers,
            cookie: "",
            authorization: "Bearer " + k.people.allow(k.one.id),
          },
        }),
    } as typeof k.app);
    await assert.rejects(run(agent, k), refuses(401));
    // Somebody who left the organization has nothing any more of what they connected there, also not in another one.
    k.people.leave(k.one.id, k.home);
    k.people.join(k.one.id, k.away);
    if (own) {
      const answer = JSON.stringify(await run(k.sdk, k));
      for (const secret of [k.a.id, k.b.id, k.m.id]) assert.ok(!answer.includes(secret));
    } else await assert.rejects(run(k.sdk, k), refuses(404));
    k.people.leave(k.one.id, k.away);
    k.people.join(k.one.id, k.home);
    k.people.away = true;
    await assert.rejects(run(k.sdk, k), refuses(500));
    k.people.away = false;
    k.people.remove(k.one.id);
    await assert.rejects(run(k.sdk, k), refuses(401));
    assert.deepEqual(await everything(k), before);
  });
}
test("the examples reach every operation of the server", () => {
  for (const op of operation.options) assert.ok(asked.has(op), op);
});
