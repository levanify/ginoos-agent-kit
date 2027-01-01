/** How long somebody waits for a connection when all of them are in use. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { test } from "node:test";
import { setImmediate as nextTurn, setTimeout as pause } from "node:timers/promises";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { openDatabase } from "../src/database.ts";
import { server } from "../src/driver.ts";
import type { Options } from "../src/effect/index.ts";
import { ADD, atEnd, CARDS, isServer, newUrl, opened, titles, use } from "./effect-support.ts";

/** What each of them ended with. */
const ends = async (all: Promise<unknown>[]) => {
  const answers = await Promise.allSettled(all);
  return answers.map((each) =>
    each.status === "rejected" ? String(each.reason?.code ?? each.reason?.message) : "an answer",
  );
};

// Ten seconds once for all of them, and not one after the other.
test(
  "A server that refuses or does not answer fails soon, however long one may wait for a connection",
  { timeout: 19_000 },
  async (t) => {
    const refused = server("postgres://me@127.0.0.1:1/x", 1, 60_000, Number.POSITIVE_INFINITY);
    atEnd(t, () => refused.close());
    const now = await ends([1, 2, 3].map(() => refused.query("SELECT 1")));
    assert.deepEqual(now, ["ECONNREFUSED", "ECONNREFUSED", "ECONNREFUSED"]);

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
    for (const each of later)
      assert.match(
        each,
        /^(Connection terminated due to connection timeout|timeout exceeded when trying to connect)$/,
      );
  },
);

if (isServer) {
  /** All connections are in use until `free`. */
  const full = async (t: Parameters<typeof opened>[0], more: Partial<Options>) => {
    const app = await opened(t, { pool: 2, ...more });
    const gate = Deferred.makeUnsafe<void>();
    const isFull = Promise.withResolvers<void>();
    let inUse = 0;
    const hold = Effect.sync(() => {
      if (++inUse === 2) isFull.resolve();
    });
    const holder = use((db) => db.transaction(Effect.andThen(hold, Deferred.await(gate))));
    const held = app.runPromise(Effect.all([holder, holder], { concurrency: 2 }));
    await isFull.promise;
    const free = async () => {
      Effect.runSync(Deferred.succeed(gate, undefined));
      await held;
    };
    return { app, free };
  };
  /** Whoever began waits for a connection by then, because nothing else holds them up. */
  const allWait = async () => {
    for (let turn = 0; turn < 50; turn++) await nextTurn();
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
    // oxlint-disable-next-line kit/no-real-wait -- the driver counts its ten seconds on the real clock
    await pause(11_000);
    await long.free();
    await waiting;
    assert.deepEqual((await long.app.runPromise(titles)).sort(), ["alone", "together"]);
  });

  test(
    "Who no longer waits for a connection takes none away and writes nothing",
    { timeout: 30_000 },
    async (t) => {
      const { app, free } = await full(t, { patience: "Infinity" });
      const fibers = Array.from({ length: 20 }, () => app.runFork(work));
      await allWait();
      await Effect.runPromise(Fiber.interruptAll(fibers));
      // And some at the very moment when a connection becomes free.
      const last = Array.from({ length: 20 }, () => app.runFork(work));
      await allWait();
      await Promise.all([free(), Effect.runPromise(Fiber.interruptAll(last))]);
      const kept = (await app.runPromise(titles)).length;
      // Both connections are there, and hold nothing any more.
      const both = Effect.forEach(
        [1, 2],
        () => use((db) => db.transaction(Effect.sleep("300 millis"))),
        { concurrency: 2 },
      );
      await app.runPromise(both);
      assert.equal((await app.runPromise(titles)).length, kept);
      const open = await app.runPromise(
        use((db) =>
          db.one<{ n: number }>(
            "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in%'",
          ),
        ),
      );
      assert.equal(open?.n, 0);
    },
  );

  test(
    "A database that closes tells those who wait, and the promise entry has the same limit",
    { timeout: 30_000 },
    async (t) => {
      const url = await newUrl(t);
      const about = { url, name: "boards", migrations: [CARDS], pool: 1 };
      const db = await openDatabase({ ...about, patience: Number.POSITIVE_INFINITY });
      const gate = Promise.withResolvers<void>();
      const isHeld = Promise.withResolvers<void>();
      const held = db.transaction(() => {
        isHeld.resolve();
        return gate.promise;
      });
      await isHeld.promise;
      const waiting = [db.run(ADD, ["x"]), db.transaction((sql) => sql.run(ADD, ["x"]))];
      const told = ends(waiting);
      const closing = db.close();
      const said = await told;
      for (const each of said) assert.match(each, /Cannot use a pool after/);
      gate.resolve();
      await Promise.all([held, closing]);
    },
  );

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
