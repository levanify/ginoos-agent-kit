import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { Effect } from "effect";
import { Database } from "../src/effect/index.ts";
import { openDatabase, type Database as Promised, type Transaction } from "../src/index.ts";
import { ADD, atEnd, CARDS, newUrl, runtimeOf, titles, use } from "./effect-support.ts";

/** One open database for old and new code. */
async function both(t: Parameters<typeof newUrl>[0]) {
  const old: Promised = await openDatabase({
    url: await newUrl(t),
    name: "boards",
    migrations: [CARDS],
    pool: 2,
  });
  atEnd(t, () => old.close());
  return { old, app: await runtimeOf(t, Database.layerFrom(old)) };
}

/** A place in the middle of some work, where it waits until the test lets it go on. */
function halfway() {
  const there = Promise.withResolvers<void>();
  const mayGoOn = Promise.withResolvers<void>();
  const pause = () => {
    there.resolve();
    return mayGoOn.promise;
  };
  return { pause, reached: there.promise, goOn: mayGoOn.resolve };
}

test("Old and new code share one open database without losing anything", async (t) => {
  const { old, app } = await both(t);
  // The trial that lost rows: one writes while the other is in a transaction that is taken back.
  const first = halfway();
  const taken = app.runPromiseExit(
    use((db) =>
      db.transaction(
        Effect.all([db.run(ADD, ["lost"]), Effect.promise(first.pause), Effect.fail("no")]),
      ),
    ),
  );
  await first.reached;
  const outside = old.run(ADD, ["old, outside"]);
  first.goOn();
  await Promise.all([outside, taken]);
  const second = halfway();
  const back = old.transaction(async (sql) => {
    await sql.run(ADD, ["lost"]);
    await second.pause();
    throw new Error("no");
  });
  const fails = assert.rejects(back);
  await second.reached;
  const beside = app.runPromise(use((db) => db.run(ADD, ["new, outside"])));
  second.goOn();
  await Promise.all([beside, fails]);
  assert.deepEqual(await app.runPromise(titles), ["old, outside", "new, outside"]);
  const addMany = (each: number) => [
    old.transaction((sql) => sql.run(ADD, [`old ${each}`]), { lock: "x" }),
    app.runPromise(use((db) => db.transaction(db.run(ADD, [`new ${each}`]), { lock: "x" }))),
  ];
  await Promise.all(Array.from({ length: 20 }, (_, each) => addMany(each)).flat());
  assert.equal((await app.runPromise(titles)).length, 42);
});

test("Promise code works inside a transaction of new code, and is stopped from waiting for itself", async (t) => {
  const { old, app } = await both(t);
  class OldRefusal extends Error {}
  const saveOld = async (sql: Transaction, title: string, refuses = false) => {
    await sql.lock(title);
    await sql.run(ADD, [title]);
    if (refuses) throw new OldRefusal("no");
    return title;
  };
  const inOne = (refuses: boolean) =>
    use((db) =>
      db.transaction(
        Effect.andThen(
          db.run(ADD, ["new"]),
          db.withPromises((sql) => saveOld(sql, "old", refuses)),
        ),
      ),
    );
  // The caller of old code still gets the very error that it threw.
  await assert.rejects(app.runPromise(inOne(true)), OldRefusal);
  assert.deepEqual(await app.runPromise(titles), []);
  assert.equal(await app.runPromise(inOne(false)), "old");
  assert.deepEqual(await app.runPromise(titles), ["new", "old"]);
  await assert.rejects(
    app.runPromise(
      use((db) =>
        db.withPromises(async () => {
          await nextTurn();
          await old.run(ADD, ["x"]);
        }),
      ),
    ),
    /use the `sql`/,
  );
  await assert.rejects(
    app.runPromise(use((db) => db.transaction(Effect.promise(async () => old.run(ADD, ["x"]))))),
    /use the `sql`/,
  );
});

test("New code works inside a transaction of promise code, together with it", async (t) => {
  const { old, app } = await both(t);
  const saveNew = (title: string) => use((db) => db.transaction(db.run(ADD, [title])));
  const join = <A, E>(sql: Transaction, work: Effect.Effect<A, E, Database>) =>
    app.runPromise(use((db) => db.join(sql, work)));
  await assert.rejects(
    old.transaction(async (sql) => {
      await sql.run(ADD, ["old"]);
      await join(sql, saveNew("new"));
      throw new Error("no");
    }),
  );
  assert.deepEqual(await app.runPromise(titles), []);
  let left: Transaction | undefined;
  await old.transaction(async (sql) => {
    left = sql;
    await sql.run(ADD, ["old"]);
    await Promise.all([
      join(sql, saveNew("new 1")),
      join(sql, saveNew("new 2")),
      assert.rejects(join(sql, Effect.andThen(saveNew("lost"), Effect.fail(new Error("no"))))),
    ]);
  });
  assert.deepEqual((await app.runPromise(titles)).sort(), ["new 1", "new 2", "old"]);
  assert(left);
  await assert.rejects(join(left, saveNew("late")), /transaction that is open/);
});
