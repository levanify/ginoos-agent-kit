/** For tests: servers with a database of their own, time that stands still, and what is closed when a test is over. */

import { readFile } from "node:fs/promises";
import { Database as DatabaseService } from "@agent-kit/database/effect";
import { testDatabase } from "@agent-kit/database/testing";
import { Effect, Layer } from "effect";
import { afterAll, afterEach, inject } from "vitest";
import type { Clock } from "./server.ts";
import { type Settings, tablesOn } from "./server.ts";
import { type GivenDatabase, layerOfGiven } from "./services/given-database.ts";
import { type Database, openStore } from "./store.ts";

export { testDatabase };
/** What to do after the test, the last one first. */
export const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

let working = 0;
async function counted<T>(work: Promise<T>): Promise<T> {
  working++;
  try {
    return await work;
  } finally {
    working--;
  }
}
/** The databases behind those that count. */
const counts = new WeakMap<object, Database>();
const counting = <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => working++),
    () => work,
    () => Effect.sync(() => working--),
  );
/** The same database for effects, where what goes on is counted too. */
const countedLayer = (database: GivenDatabase) =>
  Layer.effect(
    DatabaseService,
    Effect.map(DatabaseService, (db) =>
      DatabaseService.of({
        ...db,
        all: (text, values) => counting(db.all(text, values)),
        one: (text, values) => counting(db.one(text, values)),
        query: (text, values) => counting(db.query(text, values)),
        run: (text, values) => counting(db.run(text, values)),
        transaction: (work, options) => counting(db.transaction(work, options)),
      }),
    ),
  ).pipe(Layer.provide(layerOfGiven(counts.get(database) ?? database)));
/** The server on a database of `emptyStore`, or on any other. */
export const tablesFor = (settings: Settings) =>
  tablesOn(countedLayer(settings.database), settings);
/** Until nothing reads or writes a database any more, so that all that a request set off has happened. */
export async function quiet(): Promise<void> {
  for (let calm = 0; calm < 8; calm = working === 0 ? calm + 1 : 0)
    await new Promise((done) => setImmediate(done));
}

let template: Promise<Blob> | undefined;
/** A copy of what template.testing.ts made, or an empty one on the server. */
export async function opened(url: string): Promise<Database> {
  const file = inject("template");
  if (file === "") return openStore({ url });
  template ??= readFile(file).then((bytes) => new Blob([new Uint8Array(bytes)]));
  return openStore({ url, start: await template });
}
const ends = new Map<Database, () => Promise<void>>(),
  /** Databases that no test of this file needs now. Emptying one is much faster than making another. */
  unused: Database[] = [];
afterAll(async () => {
  for (const end of ends.values()) await end();
});
async function made(): Promise<Database> {
  const { url, remove } = await testDatabase(),
    db = await opened(url);
  ends.set(db, async () => {
    ends.delete(db);
    await db.close();
    await remove();
  });
  return db;
}
async function empty(db: Database): Promise<void> {
  const found = await db.all<{ name: string }>(
    "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename NOT LIKE '%version'",
  );
  await db.run(`TRUNCATE ${found.map(({ name }) => name).join()} RESTART IDENTITY CASCADE`);
}
/** An empty database, for who ends it by themselves. */
export async function emptyStore(): Promise<{
  readonly database: Database;
  readonly end: () => Promise<void>;
  /** For a test where the database has gone away. */
  readonly lose: () => Promise<void>;
}> {
  const used = unused.pop(),
    db = used ?? (await made());
  if (used !== undefined) await empty(used);
  const database: Database = {
    all: (text, values) => counted(db.all(text, values)),
    one: (text, values) => counted(db.one(text, values)),
    query: (text, values) => counted(db.query(text, values)),
    run: (text, values) => counted(db.run(text, values)),
    transaction: (work, options) => counted(db.transaction(work, options)),
    copy: db.copy,
    close: async () => undefined,
  };
  counts.set(database, db);
  return {
    database,
    end: async () => void unused.push(db),
    lose: async () => ends.get(db)?.(),
  };
}
/** An empty database for one test. It stays when a server closes it, so that the next one can go on with it. */
export async function newStore(): Promise<Database> {
  const { database, end } = await emptyStore();
  closing.push(end);
  return database;
}
/** A server, on a new database if none is given. */
export async function serve({
  database,
  ...settings
}: Omit<Settings, "database"> & { database?: GivenDatabase }) {
  const tables = tablesFor({ ...settings, database: database ?? (await newStore()) });
  closing.push(tables.close);
  return tables;
}

/** Time that stands still until a test moves it. */
export class TestClock implements Clock {
  #now: number;
  readonly #waiting = new Set<{ readonly at: number; readonly wake: () => Promise<void> }>();
  constructor(start = "2026-01-05T10:00:00Z") {
    this.#now = Date.parse(start);
  }
  readonly now = () => this.#now;
  /** How much waits for its time. Nothing any more once a server stops. */
  get planned(): number {
    return this.#waiting.size;
  }
  /** Days pass in a test, and looking each minute would take it long. */
  readonly lookEvery = 60 * 60_000;
  readonly after = (milliseconds: number, wake: () => Promise<void>) => {
    const one = { at: this.#now + milliseconds, wake };
    this.#waiting.add(one);
    return () => void this.#waiting.delete(one);
  };
  /** Moves on, and lets everything happen that is due in between. */
  async pass(milliseconds: number): Promise<void> {
    const end = this.#now + milliseconds;
    for (;;) {
      await quiet();
      const [next] = [...this.#waiting].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at);
      if (next === undefined) break;
      this.#waiting.delete(next);
      this.#now = Math.max(this.#now, next.at);
      await next.wake();
    }
    this.#now = end;
  }
}
