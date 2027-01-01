// What is stored stays readable, for this version and for the one before. tests/fixtures/stored.json holds the rows and
// the tables of version 0.2.0. `SAVE_STORED=1` with the code of an older version writes them again.

import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import type { Detail, Submission } from "../src/sdk.ts";
import { client, grant, input, key, must, origin, person, setup, store } from "./helpers.ts";
import { newAccount, type Store } from "./promised.ts";

type Row = Record<string, string | number | null>;
const file = "tests/fixtures/stored.json";
const tables = ["accounts", "messages", "submissions", "doubted", "sends", "connecting"];
const kept: { rows: Record<string, Row[]>; columns: Row[]; indexes: Row[] } = JSON.parse(
  readFileSync(file, "utf8"),
);
/** What a sealed body says, read without the code of the store. */
function opened(body: unknown): Record<string, unknown> {
  const b = Buffer.from(String(body), "base64");
  const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString());
}
/** Any body as an older version may have sealed it. */
function sealed(body: object) {
  const nonce = Buffer.alloc(12, 1);
  const c = createCipheriv("aes-256-gcm", key, nonce);
  const data = Buffer.concat([c.update(JSON.stringify(body)), c.final()]);
  return Buffer.concat([nonce, c.getAuthTag(), data]).toString("base64");
}
const all = async (db: Store, table: string) =>
  (await db.db.all<Row>("SELECT * FROM " + table)).map(
    ({ number: _, busy_until: __, ...row }) => row,
  );
const plain = (rows: Row[]) =>
  rows
    .map((row) => JSON.stringify("body" in row ? { ...row, body: opened(row.body) } : row))
    .sort()
    .map((row): Row => JSON.parse(row));
const structure = async (db: Store) => ({
  columns: await db.db.all<Row>(
    `SELECT table_name, column_name, data_type, is_nullable, column_default, collation_name, is_identity
     FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
  ),
  indexes: await db.db.all<Row>(
    "SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname",
  ),
});
const states = ["checking", "submitted", "sent", "rejected"] as const;
const message = (accountId: string, id: string): Detail => ({
  accountId,
  id,
  thread: "t",
  revision: "r",
  date: 1767225600000,
  from: { email: "maya@example.com", name: "Maya" },
  to: [{ email: input.from }],
  cc: [],
  bcc: [],
  replyTo: [],
  subject: "Ideas",
  preview: "Hi Alex",
  folder: "inbox",
  unread: true,
  starred: false,
  tags: ["Team"],
  hasFiles: true,
  internetId: "<a@example.com>",
  references: ["<b@example.com>"],
  text: "Hi Alex",
  html: "<p>Hi Alex</p>",
  files: [
    { name: "a.txt", type: "text/plain", size: 5, data: "SGVsbG8=", cid: "c", remoteId: "f" },
  ],
  omitted: ["Attached mail"],
});
/** Fills an empty store with one of everything that it can hold. */
async function fill(db: Store) {
  const live = newAccount(
      "me",
      "gmail",
      input.from,
      { ...grant, expires: 1767225600000 },
      "studio",
    ),
    demo = newAccount("me", "outlook", input.from);
  Object.assign(live, {
    watch: { id: "lease", renew: 1767225600000, secret: "lease-secret" },
    checkpoints: { history: "7", complete: "1", settings: "1767225600000" },
    folders: { INBOX: "inbox", own: "other" },
    collections: [{ id: "Team", name: "Team", kind: "label" }],
    missed: ["m9"],
    backoff: 1767225600000,
    error: "Provider limit reached. Retry later.",
    pushError: true,
    synced: 1767225600000,
    signature: "Best,\nAlex",
  });
  for (const a of [live, demo]) {
    await db.insert(a);
    await db.put(a, message(a.id, "m1"));
  }
  await db.doubt(live, [message(live.id, "m1")]);
  for (const state of states) {
    const s: Submission = { id: state, draftId: "d-" + state, revision: "r", state: "checking" };
    await db.reserve(live, { ...s, at: 1767225600000, subject: "Ideas" });
    await db.record(live, { ...s, at: 1767225600000, subject: "Ideas", state, messageId: "m2" });
  }
  const about = {
    owner: "me",
    verifier: "v",
    browser: "b",
    provider: "gmail" as const,
    expires: 4102444800000,
  };
  await db.begin("state", { ...about, accountId: live.id, organization: "studio" });
  await db.begin("new", { ...about, accountId: undefined, organization: null });
}

if (process.env.SAVE_STORED)
  test("save what this version stores", async () => {
    const db = await store(false);
    await fill(db);
    const rows = Object.fromEntries(
      await Promise.all(tables.map(async (name) => [name, await all(db, name)] as const)),
    );
    writeFileSync(file, JSON.stringify({ rows, ...(await structure(db)) }, null, 1) + "\n");
  });

test("rows of the version before are read, and written again so that it could read them", async () => {
  const db = await store(false);
  for (const table of tables)
    for (const row of must(kept.rows[table])) {
      const names = Object.keys(row);
      const marks = names.map((_, i) => "$" + (i + 1)).join(", ");
      await db.db.run(
        `INSERT INTO ${table}(${names.join(", ")}) VALUES(${marks})`,
        Object.values(row),
      );
    }
  const before = plain(must(kept.rows.accounts));
  for (const a of await db.accounts(person("me", "studio"))) {
    await db.change(a, {});
    for (const { id } of await db.list(a)) await db.put(a, await db.get(a, id));
    for (const state of states) {
      const s = await db.submission(a, state);
      if (s) await db.record(a, s);
    }
  }
  assert.deepEqual(plain(await all(db, "accounts")), before);
  assert.deepEqual(plain(await all(db, "messages")), plain(must(kept.rows.messages)));
  assert.deepEqual(plain(await all(db, "submissions")), plain(must(kept.rows.submissions)));
  const state = await db.finish("state");
  await db.begin("state", must(state));
  const started = await db.finish("new");
  await db.begin("new", must(started));
  assert.deepEqual(plain(await all(db, "connecting")), plain(must(kept.rows.connecting)));
  assert.equal(await db.finish("unknown"), undefined);
});

test("a message or an account with odd fields closes no mailbox", async () => {
  const { app, db, a, one } = await setup({ gmail: client });
  const samples = (await db.list(a)).length,
    good = message(a.id, "good");
  await db.put(a, good);
  const put = (id: string, body: object) =>
    db.db.run("INSERT INTO messages VALUES($1, $2, $3)", [a.id, id, sealed({ ...body, id })]);
  // What version 0.1.0-beta.1 kept when Outlook named only what changed, and a sender without an address.
  const odd = {
    accountId: a.id,
    thread: "m1",
    date: 0,
    folder: "other",
    unread: false,
    starred: false,
  };
  await put("beta 1", {
    ...odd,
    tags: [null],
    subject: "",
    preview: "",
    from: { name: "Printer" },
    to: [],
  });
  await put("beta 2", {
    ...odd,
    tags: ["inbox", null],
    hasFiles: null,
    from: { email: null, name: null },
  });
  let rows = 3;
  const { accountId: _, id: __, ...fields } = good;
  for (const [name, value] of Object.entries(fields))
    for (const other of [undefined, null, 5, "odd", {}, [null]]) {
      await put("odd " + rows++, { ...good, [name]: other });
      const inner = Array.isArray(value) ? value[0] : value;
      if (inner && typeof inner === "object")
        for (const deep of Object.keys(inner)) {
          const changed = { ...inner, [deep]: other };
          await put("odd " + rows++, {
            ...good,
            [name]: Array.isArray(value) ? [changed] : changed,
          });
        }
    }
  const listed = await db.list(a);
  assert.equal(listed.length, samples + rows);
  assert.deepEqual(
    listed.find((m) => m.id === "beta 1"),
    {
      ...{
        ...odd,
        id: "beta 1",
        from: { email: "", name: "Printer" },
        to: [],
        cc: [],
        bcc: [],
        replyTo: [],
      },
      ...{ tags: [], subject: "", preview: "", revision: "", hasFiles: false },
    },
  );
  // Each of them can be written again.
  for (const { id } of listed) await db.put(a, await db.get(a, id));

  const before = must(
    await db.db.one<{ body: string }>("SELECT body FROM accounts WHERE id = $1", [a.id]),
  );
  const account = opened(before.body);
  const watched = {
    ...account,
    watch: { id: "lease", renew: 1, secret: "s" },
    collections: [{ id: "f" }],
  };
  const kept = ["id", "owner", "provider", "demo"];
  const ask = (path: string, init = {}) =>
    app.request(origin + path, { ...init, headers: { "x-mail-client": "1", cookie: one.cookie } });
  for (const name of Object.keys(watched).filter((field) => !kept.includes(field)))
    for (const other of [undefined, null, 5, {}]) {
      const body = sealed({ ...watched, [name]: other });
      await db.db.run("UPDATE accounts SET body = $1 WHERE id = $2", [body, a.id]);
      assert.equal((await ask("/api/overview")).status, 200, name + " " + JSON.stringify(other));
    }
  const found = await ask("/api/search", { method: "POST", body: '{"folder":"all"}' });
  assert.equal(found.status, 200);
});

/** The order of the fields means nothing. */
const ordered = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(ordered);
  if (typeof value !== "object" || !value) return value;
  const fields = Object.entries(value).map(([name, inner]) => [name, ordered(inner)] as const);
  return Object.fromEntries(fields.sort(([a], [b]) => (a < b ? -1 : 1)));
};
test("what is stored today has the same shape as before", async () => {
  const db = await store(false);
  await fill(db);
  const ids = new Map<unknown, string>();
  /** Without the ids of accounts, which are new each time. */
  const steady = (rows: Row[]) => {
    for (const { id, body, account } of rows)
      if (body && account === undefined && id) ids.set(id, "account " + opened(body).provider);
    const named = JSON.stringify(plain(rows), (_, value) => ids.get(value) ?? value);
    return (JSON.parse(named) as Row[]).map((row) => JSON.stringify(ordered(row))).sort();
  };
  for (const table of tables.filter((name) => name !== "sends")) {
    assert.deepEqual(steady(await all(db, table)), steady(must(kept.rows[table])), table);
  }
});

test("the tables of the version before are still there, column by column", async () => {
  const { columns, indexes } = await structure(await store());
  for (const row of [...kept.columns, ...kept.indexes])
    assert.ok(
      [...columns, ...indexes].some((one) => JSON.stringify(one) === JSON.stringify(row)),
      JSON.stringify(row),
    );
});
