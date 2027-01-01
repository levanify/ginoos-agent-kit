/** What happens at the same moment in one transaction, and what comes after its end. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { SqlClient } from "effect/sql";
import { Database } from "../src/effect/index.ts";
import { openDatabase, type Sql, type Transaction } from "../src/index.ts";
import { ADD, atEnd, CARDS, newUrl, opened, runtimeOf, titles, use } from "./effect-support.ts";

const add = (title: string) => use((db) => db.run(ADD, [title]));

test("Promise code that goes on after its transaction ended can write nothing", async (t) => {
  const app = await opened(t, { pool: 1 });
  const said: string[] = [];
  /** Is stopped after its first statement, and sends the second one while `next` runs. */
  const left = (next: Effect.Effect<unknown, unknown, Database>) =>
    Effect.gen(function* () {
      const db = yield* Database;
      const began = yield* Deferred.make<void>();
      const goOn = yield* Deferred.make<void>();
      const done = yield* Deferred.make<void>();
      const old = async (sql: Transaction) => {
        await sql.run(ADD, ["lost"]);
        Effect.runSync(Deferred.succeed(began, undefined));
        await Effect.runPromise(Deferred.await(goOn));
        await sql.run(ADD, ["late"]).catch((error: Error) => said.push(error.message));
        Effect.runSync(Deferred.succeed(done, undefined));
      };
      const running = yield* Effect.forkChild(db.withPromises(old));
      yield* Deferred.await(began);
      yield* Fiber.interrupt(running);
      const late = Effect.andThen(Deferred.succeed(goOn, undefined), Deferred.await(done));
      yield* db.transaction(Effect.andThen(late, next));
    });
  // The next transaction has the same connection.
  await app.runPromise(left(add("mine")));
  assert.deepEqual(await app.runPromise(titles), ["mine"]);
  // Also if only a part was taken back, and the transaction around it goes on.
  await app.runPromise(use((db) => db.transaction(left(add("more")))));
  assert.deepEqual(await app.runPromise(titles), ["mine", "more"]);
  assert.equal(said.length, 2);
  for (const each of said) assert.match(each, /Transaction is closed/);
});

test("The `sql` of a promise transaction is of no use after its end", async (t) => {
  const db = await openDatabase({
    ...{ url: await newUrl(t), name: "boards", migrations: [CARDS], pool: 1 },
  });
  atEnd(t, () => db.close());
  let left: Sql | undefined;
  await db.transaction(async (sql) => {
    left = sql;
  });
  assert(left);
  await assert.rejects(left.run(ADD, ["late"]), /Transaction is closed/);
  assert.deepEqual(await db.all("SELECT * FROM cards"), []);
});

test("A lock in a fiber that outlives its transaction is refused", async (t) => {
  const app = await opened(t);
  const late = await app.runPromise(
    use((db) => db.transaction(Effect.forkDetach(Effect.andThen(Effect.sleep(50), db.lock("x"))))),
  );
  assert(Exit.isFailure(await app.runPromise(Fiber.await(late))));
});

test("A lock that would not protect what is read after it is refused", async (t) => {
  const app = await opened(t);
  const run = (isolation: "repeatable read" | "serializable") =>
    app.runPromiseExit(use((db) => db.transaction(db.lock("x"), { isolation })));
  assert(Exit.isFailure(await run("repeatable read")));
  assert(Exit.isSuccess(await run("serializable")));
});

test("Work after the commit waits for the transaction of the promise code around it", async (t) => {
  const old = await openDatabase({ url: await newUrl(t), name: "boards", migrations: [CARDS] });
  atEnd(t, () => old.close());
  const app = await runtimeOf(t, Database.layerFrom(old));
  const seen: string[] = [];
  const tell = Effect.andThen(Effect.orDie(titles), (all) =>
    Effect.sync(() => void seen.push(all.join())),
  );
  const saveNew = use((db) => Effect.andThen(add("new"), db.afterCommit(tell)));
  const join = (sql: Transaction, part = saveNew) =>
    app.runPromise(use((db) => db.join(sql, part)));
  const lost = old.transaction(async (sql) => {
    await join(sql);
    throw new Error("no");
  });
  await assert.rejects(lost);
  assert.deepEqual(seen, []);
  await old.transaction(async (sql) => {
    await join(sql);
    // A part that was taken back tells nobody.
    await assert.rejects(join(sql, Effect.andThen(saveNew, Effect.die(new Error("no")))));
    assert.deepEqual(seen, []);
    await sql.run(ADD, ["old"]);
  });
  assert.deepEqual(seen, ["new,old"]);
  // New code around old code around new code.
  seen.length = 0;
  const around = (end: Effect.Effect<void, string>) =>
    use((db) => db.transaction(Effect.all([db.withPromises((sql) => join(sql)), end])));
  await app.runPromiseExit(around(Effect.fail("no")));
  assert.deepEqual(seen, []);
  await app.runPromise(around(Effect.sync(() => assert.deepEqual(seen, []))));
  assert.deepEqual(seen, ["new,old,new"]);
});

test("A statement beside a part of the transaction does not fall into that part", async (t) => {
  const app = await opened(t);
  const failing = use((db) =>
    Effect.ignore(db.transaction(Effect.andThen(Effect.sleep("60 millis"), Effect.fail("no")))),
  );
  const later = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.andThen(Effect.sleep("20 millis"), work);
  const beside = use((db) =>
    db.transaction(
      Effect.all(
        [
          failing,
          later(add("plain")),
          later(db.transaction(add("part"))),
          later(Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(ADD, ["by effect"]))),
          later(db.withPromises((sql) => sql.run(ADD, ["old"]))),
        ],
        { concurrency: "unbounded" },
      ),
    ),
  );
  await app.runPromise(beside);
  const all = ["by effect", "old", "part", "plain"];
  assert.deepEqual((await app.runPromise(titles)).sort(), all);
});

test("Promise code beside new code in its transaction does not fall into that part either", async (t) => {
  const old = await openDatabase({ url: await newUrl(t), name: "boards", migrations: [CARDS] });
  atEnd(t, () => old.close());
  const app = await runtimeOf(t, Database.layerFrom(old));
  const isInPart = Promise.withResolvers<void>();
  const failing = Effect.sync(isInPart.resolve).pipe(
    Effect.andThen(Effect.sleep("60 millis")),
    Effect.andThen(Effect.die(new Error("no"))),
  );
  await old.transaction(async (sql) => {
    const part = assert.rejects(app.runPromise(use((db) => db.join(sql, failing))));
    await isInPart.promise;
    await Promise.all([part, sql.run(ADD, ["kept"])]);
  });
  assert.deepEqual(await app.runPromise(titles), ["kept"]);
});

test("Statements that wait for each other end in an error, and a waiting one can be stopped", async (t) => {
  const app = await opened(t, { longest: "300 millis" });
  const program = use((db) =>
    db.transaction(
      Effect.gen(function* () {
        const done = yield* Deferred.make<void>();
        const part = yield* Effect.forkChild(db.transaction(Deferred.await(done)));
        yield* Effect.sleep("20 millis");
        const stopped = yield* Effect.forkChild(add("stopped"));
        yield* Effect.sleep("20 millis");
        yield* Fiber.interrupt(stopped);
        const error = yield* Effect.flip(add("waits for itself"));
        yield* Deferred.succeed(done, undefined);
        yield* Fiber.join(part);
        yield* add("goes on");
        return error;
      }),
    ),
  );
  assert.equal((await app.runPromise(program))._tag, "DatabaseUnavailable");
  assert.deepEqual(await app.runPromise(titles), ["goes on"]);
});
