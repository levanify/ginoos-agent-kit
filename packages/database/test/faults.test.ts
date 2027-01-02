/** What the tests of a product get for its database: a statement that fails once, and a sign that the jobs are done. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { pooled } from "@miso-agent-stack/testing";
import { heard, sweep } from "@miso-agent-stack/testing/effect";
import { Cause, Effect, Exit, Layer, Schema } from "effect";
import {
  type Database,
  type DatabaseUnavailable,
  JOBS_STEP,
  Jobs,
  job,
} from "../src/effect/index.ts";
import { jobsDone, testLayer } from "../src/effect/testing.ts";
import { openDatabase } from "../src/index.ts";
import { failOnce } from "../src/testing.ts";
import { ADD, CARDS, isServer, newUrl, opened, titles, use } from "./effect-support.ts";

const add = (title: string) => use((db) => db.run(ADD, [title]));
const both = (one: string, other: string) =>
  use((db) => db.transaction(Effect.andThen(add(one), add(other))));

test("A statement fails once: before it arrives, or so that only its answer is lost", async (t) => {
  const { runPromise: run } = await opened(t);
  const isLost = (error: unknown) => (error as DatabaseUnavailable)._tag === "DatabaseUnavailable";
  failOnce(t, /INSERT INTO cards/);
  await assert.rejects(run(add("never")), isLost);
  await run(add("one"));
  assert.deepEqual(await run(titles), ["one"]);

  failOnce(t, /INSERT INTO cards/, { when: "after" });
  await assert.rejects(run(add("two")), isLost);
  assert.deepEqual(await run(titles), ["one", "two"]);

  // The connection has gone, so nothing of the transaction stays, also if the code goes on.
  failOnce(t, /INSERT INTO cards/, { nth: 2 });
  await assert.rejects(run(both("three", "four")), isLost);
  failOnce(t, /INSERT INTO cards/);
  const goesOn = use((db) =>
    db.transaction(Effect.andThen(Effect.ignore(add("three")), add("four"))),
  );
  await assert.rejects(run(goesOn), isLost);
  failOnce(t, /^COMMIT$/);
  await assert.rejects(run(both("three", "four")), isLost);
  assert.deepEqual(await run(titles), ["one", "two"]);

  failOnce(t, /^COMMIT$/, { when: "after" });
  const exit = await run(Effect.exit(both("three", "four")));
  assert(Exit.isFailure(exit));
  assert.deepEqual(await run(titles), ["one", "two", "three", "four"]);
});

test("A connection that is lost in a part of a transaction is an error that a caller can act on, and no crash", async (t) => {
  const { runPromise: run } = await opened(t);
  const inside = use((db) => db.transaction(add("one")));
  const causeOf = async (work: Effect.Effect<unknown, Effect.Error<typeof inside>, Database>) => {
    const exit = await run(Effect.exit(use((db) => db.transaction(work))));
    assert(Exit.isFailure(exit));
    return exit.cause.reasons.map((reason) =>
      Cause.isFailReason(reason) ? reason.error._tag : reason._tag,
    );
  };
  // At the statement, and after it, when the part is closed.
  for (const statement of [/INSERT INTO cards/, /^RELEASE SAVEPOINT/]) {
    failOnce(t, statement);
    assert.deepEqual(await causeOf(inside), ["DatabaseUnavailable"]);
  }
  // Whoever goes on after it saves nothing either.
  failOnce(t, /INSERT INTO cards/);
  const goesOn = Effect.andThen(Effect.ignoreCause(inside), add("two"));
  assert.deepEqual(await causeOf(goesOn), ["DatabaseUnavailable"]);
  failOnce(t, /INSERT INTO cards/);
  assert.deepEqual(await causeOf(Effect.ignoreCause(inside)), ["DatabaseUnavailable"]);
  // The built-in database has no connection that can be cut.
  if (isServer) {
    const cut = use((db) => db.run("SELECT pg_terminate_backend(pg_backend_pid())"));
    const cutInside = use((db) => db.transaction(Effect.andThen(add("three"), cut)));
    assert.deepEqual(await causeOf(cutInside), ["DatabaseUnavailable"]);
  }
  assert.deepEqual(await run(titles), []);
});

test("It also fails for old code, and a fault that never came fails the test", async (t) => {
  const db = await openDatabase({
    ...{ url: await newUrl(t), name: "boards", migrations: [CARDS] },
  });
  const works: (() => unknown)[] = [];
  const inside = { onTestFinished: (work: () => unknown) => works.push(work) };
  failOnce(inside, /INSERT INTO cards/);
  await assert.rejects(
    db.transaction((sql) => sql.run(ADD, ["one"])),
    { message: "Connection terminated unexpectedly" },
  );
  failOnce(inside, /UPDATE cards/);
  await db.transaction((sql) => sql.run(ADD, ["two"]));
  assert.deepEqual(await db.all("SELECT title FROM cards"), [{ title: "two" }]);
  works[0]?.();
  assert.throws(() => works[1]?.(), { message: /^No statement matched \/UPDATE cards\// });
  await db.close();
});

test("`jobsDone` waits for every try of every job", async (t) => {
  const log = heard(t);
  log.expect(/^A try of a job failed/);
  const print = job({ name: "print", payload: Schema.String, tries: 3 });
  const printer = Jobs.worker(print, (title, { number }) =>
    number < 2 ? Effect.fail(new Error("No paper")) : Effect.orDie(add(title)),
  );
  const layer = printer.pipe(
    Layer.provideMerge(Jobs.layer()),
    Layer.provideMerge(testLayer({ name: "boards", migrations: [CARDS, JOBS_STEP] })),
    Layer.provideMerge(log.layer),
  );
  const offer = (title: string) =>
    Effect.flatMap(Jobs, (jobs) => jobs.offer(print, title, { id: title }));
  const work = Effect.gen(function* () {
    yield* offer("one");
    yield* offer("two");
    yield* jobsDone();
    return yield* titles;
  });
  const found = await Effect.runPromise(Effect.scoped(Effect.provide(work, layer)));
  assert.deepEqual(found.toSorted(), ["one", "two"]);
  const never = Effect.gen(function* () {
    yield* (yield* Jobs).offer(print, "three", { id: "three", delay: "1 hour" });
    yield* jobsDone("50 millis");
  });
  await assert.rejects(Effect.runPromise(Effect.scoped(Effect.provide(never, layer))), {
    message: /These jobs did not end: print three/,
  });
});

test("A transaction that is stopped at any step leaves nothing behind, and two changes without one do", async (t) => {
  const { runPromise: run } = await opened(t);
  let cards = 0;
  const swept = (work: (title: string) => Effect.Effect<unknown, unknown, Database>) =>
    sweep({
      start: Effect.sync(() => {
        cards += 1;
        return `card ${cards}`;
      }),
      work: (title) =>
        Effect.gen(function* () {
          const [known] = yield* use((db) =>
            db.all("SELECT 1 FROM cards WHERE title = $1", [title]),
          );
          if (!known) yield* work(title);
        }),
      check: (title) =>
        Effect.map(
          use((db) => db.all("SELECT 1 FROM cards WHERE title IN ($1, $2)", [title, `${title}!`])),
          (rows) => assert.equal(rows.length, 2),
        ),
      most: 60,
    });
  const { rounds } = await run(swept((title) => both(title, `${title}!`)));
  assert(rounds >= 50, String(rounds));
  await assert.rejects(run(swept((title) => Effect.andThen(add(title), add(`${title}!`)))), {
    message: /^Stopped (before|during) step \d+ of \d+: what is there is wrong\./,
  });
});

const noPooler = { skip: !isServer && "a pooler stands in front of a server" };
test(
  "Behind a pooler each transaction has another connection, and the database works there",
  noPooler,
  async (t) => {
    const direct = await newUrl(t);
    const url = await pooled(t, direct);
    const { runPromise: run } = await opened(t, { url });
    const pid = use((db) => db.one<{ pid: number }>("SELECT pg_backend_pid() AS pid"));
    const first = await run(pid);
    assert.notDeepEqual(await run(pid), first);
    const inOne = use((db) => db.transaction(Effect.zip(pid, pid)));
    const [one, other] = await run(inOne);
    assert.deepEqual(one, other);
    const many = Array.from({ length: 12 }, (_, at) => both(`${at}`, `${at}!`));
    await run(Effect.all(many, { concurrency: "unbounded" }));
    assert.equal((await run(titles)).length, 24);
    for (const text of ["SET search_path TO a", "SELECT pg_advisory_lock(1)", "LISTEN news"])
      await assert.rejects(run(use((db) => Effect.promise(() => db.promises.run(text)))), {
        message: `The pooler refuses what needs a session: ${text}`,
      });
    // Who was refused lost the connection, and others get a new one.
    assert.equal((await run(titles)).length, 24);
  },
);
