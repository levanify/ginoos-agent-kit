import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Schedule, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { Database, UniqueViolation } from "../src/effect/index.ts";
import { openDatabase, type Database as Promised, type Transaction } from "../src/index.ts";
import {
  ADD,
  atEnd,
  CARDS,
  Card,
  isServer,
  newUrl,
  opened,
  RULES,
  runtimeOf,
  titles,
  use,
} from "./effect-support.ts";

/** The defect that an effect ends with, or its error. */
const failureOf = <A, E>(exit: Exit.Exit<A, E>) => {
  assert(Exit.isFailure(exit), "It should have failed");
  return Cause.squash(exit.cause) as Error & Record<string, unknown>;
};
const isDefect = <A, E>(exit: Exit.Exit<A, E>) =>
  Exit.isFailure(exit) && exit.cause.reasons.some(Cause.isDieReason);

test("Statements give what the promise entry gives", async (t) => {
  const app = await opened(t);
  await app.runPromise(
    use((db) =>
      Effect.gen(function* () {
        const add = "INSERT INTO cards (org, title, picture) VALUES ($1, $2, $3)";
        assert.equal(yield* db.run(add, ["a", "é\0", new Uint8Array([0, 255])]), 1);
        assert.equal(yield* db.run(add, ["a", "second", null]), 1);
        const card = yield* db.one<{ picture: Uint8Array; title: string }>(
          "SELECT * FROM cards WHERE id = $1",
          [1],
        );
        assert.equal(card?.title, "é\uFFFD");
        assert.deepEqual([...(card?.picture ?? [])], [0, 255]);
        assert.deepEqual(yield* db.one("SELECT count(*) AS n, sum(id) AS sum FROM cards"), {
          n: 2,
          sum: 3,
        });
        assert.equal(yield* db.run("UPDATE cards SET done = true"), 2);
        assert.equal(yield* db.one("SELECT * FROM cards WHERE id = 9"), undefined);
        const ask = "SELECT id, title FROM cards WHERE title = ANY($1)";
        assert.deepEqual(yield* db.rows(Card).all(ask, [["second"]]), [{ id: 2, title: "second" }]);
        assert.equal(
          yield* db.rows(Card).one("SELECT id, title FROM cards WHERE id = 9"),
          undefined,
        );
      }),
    ),
  );
});

test("A row that does not fit is a defect that names the query and the column, and not the data", async (t) => {
  const app = await opened(t);
  const Wrong = Schema.Struct({ id: Schema.Number, title: Schema.Literal("fine") });
  const exit = await app.runPromiseExit(
    use((db) =>
      Effect.andThen(db.run(ADD, ["my secret"]), db.rows(Wrong).all("SELECT id, title FROM cards")),
    ),
  );
  assert(isDefect(exit));
  const { message } = failureOf(exit);
  assert.match(message, /\(title\): SELECT id, title FROM cards/);
  assert.doesNotMatch(Cause.pretty((exit as Exit.Failure<never, never>).cause), /my secret/);
});

test("What a caller can act on has a type, and no error repeats what was sent", async (t) => {
  const step = `${CARDS}; ALTER TABLE cards ADD CONSTRAINT one_title UNIQUE (title), ADD CONSTRAINT short CHECK (length(title) < 20)`;
  const app = await opened(t, { migrations: [step] });
  const failed = async (work: Effect.Effect<unknown, unknown, Database>) => {
    const exit = await app.runPromiseExit(work);
    assert(Exit.isFailure(exit));
    for (const said of [
      Cause.pretty(exit.cause),
      JSON.stringify(exit),
      String(failureOf(exit).stack),
    ])
      assert.doesNotMatch(said, /secret/);
    return { error: failureOf(exit), isDefect: isDefect(exit) };
  };
  await app.runPromise(use((db) => db.run(ADD, ["secret"])));
  const twice = await failed(use((db) => db.run(ADD, ["secret"])));
  assert(twice.error instanceof UniqueViolation);
  assert.deepEqual(
    [
      twice.isDefect,
      twice.error.constraint,
      twice.error.table,
      twice.error.status,
      twice.error.code,
    ],
    [false, "one_title", "cards", 409, "conflict"],
  );
  const long = await failed(use((db) => db.run(ADD, ["secret".repeat(5)])));
  assert.deepEqual(
    [long.error._tag, long.error.kind, long.error.constraint],
    ["ConstraintViolation", "check", "short"],
  );
  const nothing = await failed(use((db) => db.run(ADD, [null])));
  assert.deepEqual(
    [nothing.error._tag, nothing.error.kind, nothing.error.constraint],
    ["ConstraintViolation", "not_null", "title"],
  );
  // Not a number, so Postgres itself would repeat the text.
  const wrong = await failed(use((db) => db.one("SELECT $1::text::int", ["secret"])));
  assert.deepEqual(
    [wrong.isDefect, wrong.error._tag, wrong.error.code],
    [true, "QueryFailed", "22P02"],
  );
  assert.match(wrong.error.message, /SELECT \$1::text::int/);
  const missing = await failed(use((db) => db.all("SELECT * FROM nowhere")));
  assert.match(
    missing.error.message,
    /relation "nowhere" does not exist \[42P01\] in: SELECT \* FROM nowhere/,
  );
});

test("A transaction happens whole or not at all, however it ends", async (t) => {
  const app = await opened(t);
  const add = (title: string) => use((db) => db.run(ADD, [title]));
  const ended = (end: Effect.Effect<unknown, unknown>) =>
    app.runPromiseExit(use((db) => db.transaction(Effect.andThen(add("lost"), end))));
  assert.equal(failureOf(await ended(Effect.fail(new Error("stop")))).message, "stop");
  assert.equal(failureOf(await ended(Effect.die(new Error("bug")))).message, "bug");
  await ended(Effect.interrupt);
  assert.deepEqual(await app.runPromise(titles), []);
  await app.runPromise(use((db) => db.transaction(add("kept"))));
  assert.deepEqual(await app.runPromise(titles), ["kept"]);
});

test("An interruption from outside takes back what was done, also in the middle of a statement", async (t) => {
  const app = await opened(t);
  await app.runPromise(
    Effect.gen(function* () {
      const db = yield* Database;
      const began = yield* Deferred.make<void>();
      const running = yield* db
        .transaction(
          Effect.gen(function* () {
            yield* db.run(ADD, ["lost"]);
            yield* Deferred.succeed(began, undefined);
            yield* isServer ? db.one("SELECT pg_sleep(20)") : Effect.never;
          }),
        )
        .pipe(Effect.forkChild);
      yield* Deferred.await(began);
      yield* Effect.sleep(100);
      const before = performance.now();
      yield* Fiber.interrupt(running);
      assert(performance.now() - before < 5000);
      assert.deepEqual(yield* titles, []);
      // The connection, or a new one, can be used again.
      yield* db.transaction(db.run(ADD, ["next"]));
      assert.deepEqual(yield* titles, ["next"]);
    }),
  );
});

test("Interrupted while it waits for a connection, a transaction leaves none behind", async (t) => {
  const app = await opened(t, { pool: 1 });
  await app.runPromise(
    Effect.gen(function* () {
      const db = yield* Database;
      const gate = yield* Deferred.make<void>();
      const holder = yield* Effect.forkChild(db.transaction(Deferred.await(gate)));
      yield* Effect.sleep(50);
      const waiting = yield* Effect.forEach([1, 2, 3], () =>
        Effect.forkChild(db.transaction(db.run(ADD, ["lost"]))),
      );
      yield* Effect.sleep(50);
      yield* Fiber.interruptAll(waiting);
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(holder);
      yield* db.run(ADD, ["next"]);
      assert.deepEqual(yield* titles, ["next"]);
    }),
  );
});

test("A transaction in a transaction is a part of it, and is taken back alone", async (t) => {
  const app = await opened(t);
  await app.runPromise(
    use((db) =>
      Effect.gen(function* () {
        const part = (title: string, end: Effect.Effect<unknown, string>) =>
          db.transaction(Effect.andThen(db.run(ADD, [title]), end));
        yield* db.transaction(
          Effect.gen(function* () {
            yield* db.run(ADD, ["outer"]);
            yield* part("kept", Effect.void);
            assert.equal(yield* Effect.flip(part("lost", Effect.fail("no"))), "no");
          }),
        );
        assert.deepEqual(yield* titles, ["outer", "kept"]);
        // The part is not saved before the whole is.
        yield* Effect.flip(
          db.transaction(Effect.andThen(part("kept too soon", Effect.void), Effect.fail("no"))),
        );
        assert.deepEqual(yield* titles, ["outer", "kept"]);
      }),
    ),
  );
});

test("After a statement that failed, the rest is not said to be saved", async (t) => {
  const app = await opened(t, { migrations: [`${CARDS}; ALTER TABLE cards ADD UNIQUE (title)`] });
  const again = use((db) => db.run(ADD, ["same"])).pipe(
    Effect.catchTag("UniqueViolation", () => Effect.succeed(0)),
  );
  await app.runPromise(again);
  // Postgres has given up this transaction by then.
  const exit = await app.runPromiseExit(
    use((db) => db.transaction(Effect.andThen(db.run(ADD, ["lost"]), again))),
  );
  assert(isDefect(exit));
  assert.match(failureOf(exit).message, /Nothing was saved/);
  // A part of its own is the way to go on.
  await app.runPromise(
    use((db) =>
      db.transaction(
        Effect.andThen(
          db.run(ADD, ["kept"]),
          db
            .transaction(use((db) => db.run(ADD, ["same"])))
            .pipe(Effect.catchTag("UniqueViolation", () => Effect.void)),
        ),
      ),
    ),
  );
  assert.deepEqual(await app.runPromise(titles), ["same", "kept"]);
});

test("What depends on what was read stays right when many ask at once", async (t) => {
  const app = await opened(t);
  const addNext = use((db) =>
    db.transaction(
      Effect.gen(function* () {
        const row = yield* db.one<{ n: number }>("SELECT count(*) AS n FROM cards");
        yield* db.run(ADD, [String(row?.n)]);
      }),
      { lock: "board:a" },
    ),
  );
  await app.runPromise(
    Effect.all(
      Array.from({ length: 20 }, () => addNext),
      { concurrency: "unbounded" },
    ),
  );
  assert.equal(new Set(await app.runPromise(titles)).size, 20);
  // Without a lock, Postgres finds it itself if asked to, and says so in a way that can be repeated.
  const strict = use((db) =>
    db.transaction(
      Effect.gen(function* () {
        const row = yield* db.one<{ n: number }>("SELECT count(*) AS n FROM cards");
        yield* Effect.sleep(20);
        yield* db.run(ADD, [String(row?.n)]);
      }),
      { isolation: "serializable" },
    ),
  ).pipe(
    Effect.retry({
      while: (error) => error._tag === "SerializationFailure",
      schedule: Schedule.jittered(Schedule.spaced("30 millis")),
      times: 100,
    }),
  );
  await app.runPromise(Effect.all([strict, strict, strict, strict], { concurrency: "unbounded" }));
  assert.equal(new Set(await app.runPromise(titles)).size, 24);
});

test("Rules on rows hold inside, and a part cannot have other rights", async (t) => {
  const app = await opened(t, { migrations: [CARDS, RULES] });
  const as = (org: string) => ({ as: { role: "agent_boards_app", settings: { "app.org": org } } });
  const add = (org: string) =>
    use((db) => db.run("INSERT INTO cards (org, title) VALUES ($1, 'x')", [org]));
  const all = use((db) => db.all<{ org: string }>("SELECT org FROM cards ORDER BY id"));
  const run = <A, E>(org: string, work: Effect.Effect<A, E, Database>) =>
    app.runPromiseExit(use((db) => db.transaction(work, as(org))));
  await run("a", add("a"));
  await run("b", add("b"));
  assert.deepEqual(await run("a", all), Exit.succeed([{ org: "a" }]));
  assert.match(failureOf(await run("a", add("b"))).message, /row-level security/);
  // The same rights, or none named, go on with those that are there.
  assert.deepEqual(
    await run(
      "a",
      use((db) => db.transaction(all, as("a"))),
    ),
    Exit.succeed([{ org: "a" }]),
  );
  assert.deepEqual(
    await run(
      "a",
      use((db) => db.transaction(all)),
    ),
    Exit.succeed([{ org: "a" }]),
  );
  assert.match(
    failureOf(
      await run(
        "a",
        use((db) => db.transaction(all, as("b"))),
      ),
    ).message,
    /other rights/,
  );
  assert.match(
    failureOf(await app.runPromiseExit(use((db) => db.transaction(db.transaction(all, as("a"))))))
      .message,
    /other rights/,
  );
  assert.equal((await app.runPromise(all)).length, 2);
});

test("Work after a transaction runs only when it was saved", async (t) => {
  const app = await opened(t);
  const seen: string[] = [];
  const tell = (what: string) =>
    use((db) =>
      db.afterCommit(
        Effect.andThen(Effect.orDie(titles), (all) =>
          Effect.sync(() => void seen.push(`${what}:${all}`)),
        ),
      ),
    );
  const work = (end: Effect.Effect<void, string>) =>
    use((db) => db.transaction(Effect.all([tell("told"), db.run(ADD, ["one"]), end])));
  await app.runPromiseExit(work(Effect.fail("no")));
  assert.deepEqual(seen, []);
  await app.runPromise(work(Effect.void));
  assert.deepEqual(seen, ["told:one"]);
});

test("A fiber that outlives its transaction cannot use it any more, and a lock needs one", async (t) => {
  const app = await opened(t);
  const late = await app.runPromise(
    use((db) =>
      db.transaction(Effect.forkDetach(Effect.andThen(Effect.sleep(50), db.run(ADD, ["late"])))),
    ),
  );
  const exit = await app.runPromise(Fiber.await(late));
  assert.match(failureOf(exit).message, /already ended/);
  assert.deepEqual(await app.runPromise(titles), []);
  assert.match(
    failureOf(await app.runPromiseExit(use((db) => db.lock("x")))).message,
    /Open one first/,
  );
});

test("Effect's own client works in the same transaction", async (t) => {
  const app = await opened(t);
  const program = Effect.gen(function* () {
    const db = yield* Database;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO cards (org, title) VALUES (${"a"}, ${"by effect"})`;
    const inside = yield* sql`SELECT title FROM ${sql("cards")}`;
    assert.deepEqual(inside, yield* db.all("SELECT title FROM cards"));
    return yield* Effect.fail("no");
  });
  await app.runPromiseExit(use((db) => db.transaction(program)));
  await app.runPromiseExit(
    Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(program)),
  );
  assert.deepEqual(await app.runPromise(titles), []);
});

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

test("Old and new code share one open database without losing anything", async (t) => {
  const { old, app } = await both(t);
  // The trial that lost rows: one writes while the other is in a transaction that is taken back.
  const taken = app.runPromiseExit(
    use((db) =>
      db.transaction(Effect.all([db.run(ADD, ["lost"]), Effect.sleep(100), Effect.fail("no")])),
    ),
  );
  await pause(30);
  await old.run(ADD, ["old, outside"]);
  await taken;
  const back = old.transaction(async (sql) => {
    await sql.run(ADD, ["lost"]);
    await pause(100);
    throw new Error("no");
  });
  await pause(30);
  await app.runPromise(use((db) => db.run(ADD, ["new, outside"])));
  await assert.rejects(back);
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
          await pause(5);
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

test("Statements about one organization give it themselves", async (t) => {
  const app = await opened(t, {
    migrations: ["CREATE TABLE notes (organization text, title text)"],
  });
  await app.runPromise(
    Effect.gen(function* () {
      const [a, b] = yield* Effect.all([Database.about("a"), Database.about("b")]);
      yield* a.run("INSERT INTO notes (organization, title) VALUES ($1, $2)", ["mine"]);
      const ask = "SELECT title FROM notes WHERE organization = $1";
      const Title = Schema.Struct({ title: Schema.String });
      assert.deepEqual(yield* a.rows(Title).all(ask), [{ title: "mine" }]);
      assert.equal(yield* b.one(ask), undefined);
      // @ts-expect-error It does not say whose rows.
      yield* Effect.exit(a.all("SELECT title FROM notes"));
    }),
  );
});

test("A database that cannot be opened says why", async (t) => {
  const url = await newUrl(t);
  const open = (options: { url: string; name: string }) =>
    Effect.runPromiseExit(
      Effect.scoped(Layer.build(Database.layer({ migrations: [CARDS], ...options }))),
    );
  const nobody = failureOf(await open({ url: "postgres://localhost:1/x", name: "boards" }));
  assert.deepEqual(
    [nobody._tag, nobody.maybeSaved, nobody.reason],
    ["DatabaseUnavailable", false, "ECONNREFUSED"],
  );
  if (!isServer) return;
  await open({ url, name: "boards" });
  const other = failureOf(await open({ url, name: "video" }));
  assert.deepEqual(
    [other._tag, other.message],
    ["DatabaseNotOpened", "This is the database of boards. Give video one of its own."],
  );
});

test("A lost connection is told apart from a mistake", { skip: !isServer }, async (t) => {
  const app = await opened(t);
  const killed = "SELECT pg_terminate_backend(pg_backend_pid())";
  const lost = await app.runPromiseExit(
    use((db) => db.transaction(Effect.andThen(db.run(ADD, ["lost"]), db.run(killed)))),
  );
  assert.deepEqual(
    [failureOf(lost)._tag, failureOf(lost).maybeSaved],
    ["DatabaseUnavailable", false],
  );
  const alone = failureOf(
    await app.runPromiseExit(
      use((db) =>
        db.run(`WITH x AS (${killed}) INSERT INTO cards (org, title) SELECT 'a', 'x' FROM x`),
      ),
    ),
  );
  assert.deepEqual([alone._tag, alone.maybeSaved], ["DatabaseUnavailable", true]);
  assert.deepEqual(await app.runPromise(titles), []);
});

test("A lock that somebody else keeps ends in an error with a type", {
  skip: !isServer,
}, async (t) => {
  const app = await opened(t);
  await app.runPromise(
    use((db) =>
      Effect.gen(function* () {
        const holder = yield* Effect.forkChild(db.transaction(Effect.never, { lock: "x" }));
        yield* Effect.sleep(100);
        const wait = db.transaction(
          Effect.andThen(db.run("SET LOCAL lock_timeout = '100ms'"), db.lock("x")),
        );
        assert.equal((yield* Effect.flip(wait))._tag, "LockTimeout");
        yield* Fiber.interrupt(holder);
        yield* wait;
      }),
    ),
  );
});
