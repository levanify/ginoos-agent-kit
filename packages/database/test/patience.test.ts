/** How long somebody waits for a connection when all of them are in use. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { openDatabase } from "../src/database.ts";
import { server } from "../src/driver.ts";
import type { Options } from "../src/effect/index.ts";
import { ADD, atEnd, CARDS, isServer, newUrl, opened, titles, use } from "./effect-support.ts";

/** What each of them ended with, and after how long. */
const ends = async (all: Promise<unknown>[]) => {
  const began = performance.now();
  const answers = await Promise.allSettled(all);
  const said = answers.map((each) =>
    each.status === "rejected" ? String(each.reason?.code ?? each.reason?.message) : "an answer",
  );
  return { said, took: performance.now() - began };
};

test("A server that refuses or does not answer fails soon, however long one may wait for a connection", async (t) => {
  const refused = server("postgres://me@127.0.0.1:1/x", 1, 60_000, Number.POSITIVE_INFINITY);
  atEnd(t, () => refused.close());
  const now = await ends([1, 2, 3].map(() => refused.query("SELECT 1")));
  assert.deepEqual(now.said, ["ECONNREFUSED", "ECONNREFUSED", "ECONNREFUSED"]);

  const sockets = new Set<Socket>();
  const silent = createServer((socket) => sockets.add(socket.on("error", () => {})));
  silent.listen(0, "127.0.0.1");
  await once(silent, "listening");
  atEnd(t, async () => {
    for (const each of sockets) each.destroy();
    silent.close();
  });
  const address = silent.address();
  assert(typeof address === "object" && address);
  const url = `postgres://me@127.0.0.1:${address.port}/x`;
  const deaf = server(url, 1, 60_000, Number.POSITIVE_INFINITY);
  atEnd(t, () => deaf.close());
  const later = await ends([deaf.begin(), deaf.query("SELECT 1"), deaf.begin()]);
  for (const each of later.said) assert.match(each, /connection timeout/);
  // Once for all of them, and not one after the other.
  assert(later.took < 19_000, `${later.took}`);
});

test("What was sent is read at once, so the caller may change it right after the call", async (t) => {
  const db = await openDatabase({ url: await newUrl(t), name: "boards", migrations: [CARDS] });
  atEnd(t, () => db.close());
  const read = () => db.all("SELECT title, encode(picture, 'hex') AS hex FROM cards ORDER BY id");
  const add = "INSERT INTO cards (org, title, picture) VALUES ('a', $1, $2)";
  await db.transaction(async (sql) => {
    const picture = new Uint8Array([1, 2]);
    const values = ["sent", picture];
    const adding = sql.run(add, values);
    picture.fill(0);
    values[0] = "changed";
    await adding;
  });
  assert.deepEqual(await read(), [{ title: "sent", hex: "0102" }]);
  const values = ["sent too", null];
  const adding = db.run(add, values);
  values[0] = "changed";
  await adding;
  assert.equal((await read())[1]?.title, "sent too");
});

if (isServer) {
  /** All connections are in use until `free`. */
  const full = async (t: Parameters<typeof opened>[0], more: Partial<Options>) => {
    const app = await opened(t, { pool: 2, ...more });
    const gate = Deferred.makeUnsafe<void>();
    const holder = use((db) => db.transaction(Deferred.await(gate)));
    const held = app.runPromise(Effect.all([holder, holder], { concurrency: 2 }));
    await pause(300);
    const free = async () => {
      Effect.runSync(Deferred.succeed(gate, undefined));
      await held;
    };
    return { app, free };
  };
  const work = use((db) =>
    Effect.all([db.run(ADD, ["alone"]), db.transaction(db.run(ADD, ["together"]))], {
      concurrency: 2,
      discard: true,
    }),
  );

  test("With all connections in use, one waits as long as the product says", async (t) => {
    const short = await full(t, { patience: "200 millis" });
    for (const each of [
      use((db) => db.run(ADD, ["x"])),
      use((db) => db.transaction(Effect.void)),
    ]) {
      const error = await short.app.runPromise(Effect.flip(each));
      assert(error._tag === "DatabaseUnavailable");
      assert.equal(error.maybeSaved, false);
    }
    await short.free();
    await short.app.runPromise(work);

    // Neither the ten seconds of a new connection nor the longest time of a statement count.
    const long = await full(t, { patience: "Infinity", longest: "1 second" });
    const waiting = long.app.runPromise(work);
    await pause(11_000);
    await long.free();
    await waiting;
    assert.deepEqual((await long.app.runPromise(titles)).sort(), ["alone", "together"]);
  });

  test("Who no longer waits for a connection takes none away and writes nothing", async (t) => {
    const { app, free } = await full(t, { patience: "Infinity" });
    const fibers = Array.from({ length: 20 }, () => app.runFork(work));
    await pause(200);
    const before = performance.now();
    await Effect.runPromise(Fiber.interruptAll(fibers));
    assert(performance.now() - before < 1000);
    // And some at the very moment when a connection becomes free.
    const last = Array.from({ length: 20 }, () => app.runFork(work));
    await pause(200);
    await Promise.all([free(), Effect.runPromise(Fiber.interruptAll(last))]);
    const kept = (await app.runPromise(titles)).length;
    // Both connections are there, and hold nothing any more.
    const both = Effect.all(
      [1, 2].map(() => use((db) => db.transaction(Effect.sleep("300 millis")))),
      {
        concurrency: 2,
      },
    );
    const began = performance.now();
    await app.runPromise(both);
    assert(performance.now() - began < 2000);
    assert.equal((await app.runPromise(titles)).length, kept);
    const open = await app.runPromise(
      use((db) =>
        db.one<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in%'",
        ),
      ),
    );
    assert.equal(open?.n, 0);
  });

  test("A database that closes tells those who wait, and the promise entry has the same limit", async (t) => {
    const url = await newUrl(t);
    const about = { url, name: "boards", migrations: [CARDS], pool: 1 };
    const db = await openDatabase({ ...about, patience: Number.POSITIVE_INFINITY });
    const gate = Promise.withResolvers<void>();
    const held = db.transaction(() => gate.promise);
    await pause(200);
    const waiting = [db.run(ADD, ["x"]), db.transaction((sql) => sql.run(ADD, ["x"]))];
    const told = ends(waiting);
    const closing = db.close();
    const { said, took } = await told;
    for (const each of said) assert.match(each, /Cannot use a pool after/);
    assert(took < 1000);
    gate.resolve();
    await Promise.all([held, closing]);
  });

  test("After a connection was lost in a part of a transaction, nobody waits for that part", async (t) => {
    const app = await opened(t, { longest: "Infinity" });
    const exit = await app.runPromiseExit(
      use((db) =>
        db.transaction(
          Effect.gen(function* () {
            const kill = db.one("SELECT pg_terminate_backend(pg_backend_pid())");
            yield* Effect.exit(db.transaction(kill));
            yield* db.run(ADD, ["lost"]);
          }),
        ),
      ).pipe(Effect.timeout("5 seconds")),
    );
    assert(Exit.isFailure(exit));
    assert.doesNotMatch(String(exit.cause), /Timeout/);
    assert.deepEqual(await app.runPromise(titles), []);
  });
}
