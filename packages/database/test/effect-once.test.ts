import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { Effect, Schema } from "effect";
import {
  ChangeIdReused,
  Database,
  type DatabaseError,
  forgetReceipts,
  ONCE_STEP,
  once,
  printOf,
  type Receipts,
  receiptsIn,
} from "../src/effect/index.ts";
import { ADD, CARDS, opened, titles, use } from "./effect-support.ts";

const Answer = Schema.Struct({ title: Schema.String, at: Schema.Date });
const receipts = receiptsIn("add_card", Answer);
const AT = new Date(0);
const add = (title: string) => use((db) => Effect.as(db.run(ADD, [title]), { title, at: AT }));
const send = (id: string, title: string, reused: "refuse" | "new change" = "refuse") =>
  once({ id: ["org", "me", id], print: printOf({ title }), reused, receipts }, add(title));

test("A change that is sent twice happens once and gets the first answer", async (t) => {
  const app = await opened(t, { migrations: [CARDS, ONCE_STEP] });
  const first = await app.runPromise(send("1", "one"));
  assert.deepEqual(first, { title: "one", at: AT });
  assert.deepEqual(await app.runPromise(send("1", "one")), first);
  // Many at the same moment, too.
  const all = Effect.all(
    Array.from({ length: 10 }, () => send("2", "two")),
    { concurrency: "unbounded" },
  );
  assert.equal((await app.runPromise(all)).length, 10);
  assert.deepEqual(await app.runPromise(titles), ["one", "two"]);
});

test("The same ID with other content is refused for programs, and a new change for agents", async (t) => {
  const app = await opened(t, { migrations: [CARDS, ONCE_STEP] });
  await app.runPromise(send("1", "one"));
  const refused = await app.runPromise(Effect.flip(send("1", "other")));
  assert(Schema.is(ChangeIdReused)(refused));
  assert.deepEqual([refused.status, refused.code], [409, "change_id_reused"]);
  assert.deepEqual(await app.runPromise(titles), ["one"]);
  for (const title of ["undo", "undo", "again", "again", "undo"])
    await app.runPromise(send("undo-1", title, "new change"));
  assert.deepEqual(await app.runPromise(titles), ["one", "undo", "again"]);
});

test("A change that failed left no receipt, and one without an ID just happens", async (t) => {
  const app = await opened(t, { migrations: [CARDS, ONCE_STEP] });
  let tries = 0;
  const change = Effect.suspend(() =>
    ++tries === 1 ? Effect.andThen(add("lost"), Effect.fail("no" as const)) : add("kept"),
  );
  const sent = once({ id: "1", print: "p", reused: "refuse", receipts }, change);
  assert.equal(await app.runPromise(Effect.flip(sent)), "no");
  assert.equal((await app.runPromise(sent)).title, "kept");
  const without = once({ id: undefined, print: "p", reused: "refuse", receipts }, add("free"));
  await app.runPromise(Effect.all([without, without]));
  assert.deepEqual(await app.runPromise(titles), ["kept", "free", "free"]);
  assert.equal(await app.runPromise(forgetReceipts(1)), 0);
  assert.equal(await app.runPromise(forgetReceipts(-1)), 1);
});

test("The order of the fields in a request does not matter", () => {
  assert.equal(
    printOf({ a: 1, b: { c: [1, 2], d: 2 } }),
    printOf({ b: { d: 2, c: [1, 2] }, a: 1 }),
  );
  assert.notEqual(printOf({ a: [1, 2] }), printOf({ a: [2, 1] }));
  assert.equal(printOf({ at: new Date(0) }), printOf({ at: "1970-01-01T00:00:00.000Z" }));
  for (const lost of [new Map([[1, 2]]), new Set([1]), () => 1, Number.NaN])
    assert.throws(() => printOf({ a: lost }), /JSON cannot hold what is in `a`/);
});

/** What CRM has stored until now: a table of its own, its own digest, and receipts that were withdrawn. */
class Withdrawn extends Schema.TaggedError<Withdrawn, { readonly brand: unique symbol }>()(
  "Withdrawn",
  {},
) {}
type Made = { id: string };
const crmReceipts = (
  org: string,
  actor: string,
): Receipts<Made, Withdrawn | DatabaseError, Database> => ({
  find: (key) =>
    Effect.gen(function* () {
      const db = yield* Database;
      const row = yield* db.one<{ digest: string; result: string | null }>(
        "SELECT digest, result FROM receipts WHERE organization = $1 AND actor = $2 AND key = $3",
        [org, actor, key],
      );
      if (!row) return undefined;
      if (row.result === null) return yield* new Withdrawn();
      return { print: row.digest, answer: JSON.parse(row.result) as Made };
    }),
  keep: (key, { print, answer }) =>
    use((db) =>
      db.run("INSERT INTO receipts VALUES ($1, $2, $3, $4, $5)", [
        org,
        actor,
        key,
        print,
        JSON.stringify(answer),
      ]),
    ).pipe(Effect.asVoid),
});

test("A product goes on with the receipts that it has stored before", async (t) => {
  const digest = (request: unknown) =>
    createHash("sha256").update(JSON.stringify(request)).digest("hex");
  const request = ["POST", "/people", { name: "Ada" }];
  const app = await opened(t, {
    migrations: [
      `CREATE TABLE receipts (organization text, actor text, key text, digest text, result text, PRIMARY KEY (organization, actor, key));
       INSERT INTO receipts VALUES ('o', 'me', 'old', '${digest(request)}', '{"id":"first"}'), ('o', 'me', 'gone', 'x', NULL)`,
    ],
  });
  const sent = (id: string, print = digest(request)) =>
    once(
      { id, print, reused: "refuse", receipts: crmReceipts("o", "me"), lock: "organization:o" },
      Effect.succeed({ id: "second" }),
    );
  assert.deepEqual(await app.runPromise(sent("old")), { id: "first" });
  assert.equal((await app.runPromise(Effect.flip(sent("old", "other"))))._tag, "ChangeIdReused");
  assert.equal((await app.runPromise(Effect.flip(sent("gone"))))._tag, "Withdrawn");
  assert.deepEqual(await app.runPromise(sent("new")), { id: "second" });
  assert.deepEqual(await app.runPromise(sent("new")), { id: "second" });
});
