/** The services of Video with promises, for tests that ask one thing after the other, and what such a test needs. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Principal, Scope } from "@agent-access/client";
import { type Database as OpenDatabase, openDatabase } from "@miso-agent-stack/database";
import { Database, DatabaseUnavailable, Files } from "@miso-agent-stack/database/effect";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { bridge, reading } from "@miso-agent-stack/product/effect";
import { atEnd, type Ending } from "@miso-agent-stack/testing";
import { Clock, Effect, Layer, Result, Schema } from "effect";
import type { ActorShape } from "../src/actor.ts";
import { type Cut, cut, type Media, type Video } from "../src/cut.ts";
import { RenderFailed } from "../src/errors.ts";
import type { Share } from "../src/projects.ts";
import { Renders, type Task } from "../src/renders.ts";
import { MIGRATIONS } from "../src/schema.ts";
import { type StoreOptions, storage, storageOver } from "../src/storage.ts";
import { Store as Projects } from "../src/store.ts";

/** For tests of what goes wrong under the services. */
export { DatabaseUnavailable, Files };

/** Brings an empty database to where a release with so many steps left it. */
export async function leftBy(url: string, steps: number) {
  const migrations = MIGRATIONS.slice(0, steps);
  const db = await openDatabase({ url, name: "video", migrations });
  await db.close();
}

export const cutOf = Schema.decodeUnknownSync(cut);

/** Work as if it were this time. */
const at = (now: number | undefined) => (clock: Clock.Clock) =>
  now === undefined
    ? clock
    : {
        ...{ currentTimeMillisUnsafe: () => now, currentTimeMillis: Effect.succeed(now) },
        ...{ currentTimeNanosUnsafe: () => BigInt(now) * 1_000_000n },
        currentTimeNanos: Effect.succeed(BigInt(now) * 1_000_000n),
        ...{ monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe() },
        ...{ monotonicTimeNanos: clock.monotonicTimeNanos, sleep: clock.sleep.bind(clock) },
      };
const then = <A, E, R>(now: number | undefined, work: Effect.Effect<A, E, R>) =>
  Effect.flatMap(Effect.service(Clock.Clock), (clock) =>
    Effect.provideService(work, Clock.Clock, at(now)(clock)),
  );

function promisesOf<E>(layer: Layer.Layer<Projects | Renders | Files, E>) {
  const { run, close, runtime } = bridge(layer);
  const projects = <A, E>(work: (store: (typeof Projects)["Service"]) => Effect.Effect<A, E>) =>
    run(Effect.flatMap(Projects, work));
  const renders = <A, E>(
    now: number | undefined,
    work: (renders: (typeof Renders)["Service"]) => Effect.Effect<A, E>,
  ) => run(then(now, Effect.flatMap(Renders, work)));
  type Who = ActorShape;
  return {
    ready: () => runtime.context(),
    close,
    sweep: () => run(Effect.flatMap(Files, (files) => files.sweep)),
    access: (who: Who, id: string) => projects((s) => s.access(who, id)),
    list: (who: Who, text: string) => projects((s) => s.list(who, text)),
    create: (who: Who, input: Cut, key?: string) => projects((s) => s.create(who, input, key)),
    read: (who: Who, id: string) => projects((s) => s.read(who, id)),
    edit: (who: Who, id: string, revision: number, make: (now: Video) => Cut) =>
      projects((s) =>
        s.edit(who, id, revision, (now) =>
          Effect.try({ try: () => make(now), catch: (refusal) => refusal }),
        ),
      ),
    restore: (who: Who, id: string, revision: number, from: number) =>
      projects((s) => s.edit(who, id, revision, (_now, before) => before(from))),
    history: (who: Who, id: string) => projects((s) => s.history(who, id)),
    past: (who: Who, id: string, revision: number) => projects((s) => s.past(who, id, revision)),
    shares: (who: Who, id: string) => projects((s) => s.shares(who, id)),
    share: (who: Who, id: string, share: Share) => projects((s) => s.share(who, id, share)),
    unshare: (who: Who, id: string, principal: Share["principal"]) =>
      projects((s) => s.unshare(who, id, principal)),
    notes: (who: Who, id: string) => projects((s) => s.notes(who, id)),
    comment: (who: Who, id: string, revision: number, at: number, body: string, key?: string) =>
      projects((s) => s.comment(who, id, { revision, at, body }, key)),
    resolve: (who: Who, id: string, note: string, resolved: boolean) =>
      projects((s) => s.resolve(who, id, note, resolved)),
    assets: (who: Who, id: string) => projects((s) => s.assets(who, id)),
    asset: (who: Who, id: string, asset: string) => projects((s) => s.asset(who, id, asset)),
    add: (who: Who, id: string, meta: Media, bytes: Uint8Array, key?: string) =>
      projects((s) => s.add(who, id, meta, bytes, key)),
    begin: (who: Who, id: string, revision: number, now?: number) =>
      renders(now, (r) => r.begin(who, id, revision)),
    save: (task: Task, bytes: Uint8Array, now?: number) =>
      renders(now, (r) => r.finish(task, bytes)),
    keep: (task: Task, now?: number) => renders(now, (r) => r.keep(task)),
    fail: (task: Task, now?: number) =>
      renders(now, (r) => r.fail(task, new RenderFailed({ message: "It failed" }))),
    job: (who: Who, id: string, revision: number, now?: number) =>
      renders(now, (r) => r.last(who, id, revision)),
    rendered: (who: Who, id: string, revision: number) =>
      renders(undefined, (r) => r.isReady(who, id, revision)),
    video: (who: Who, id: string, revision: number) =>
      renders(undefined, (r) => r.film(who, id, revision)),
  };
}
export type Store = ReturnType<typeof promisesOf>;

export async function openStore(options: StoreOptions): Promise<Store> {
  const store = promisesOf(storage(options));
  await store.ready();
  return store;
}
/** Over a database that the test opened and closes. */
const servicesOver = (db: OpenDatabase) =>
  storageOver().pipe(Layer.provide(Database.layerFrom(db)));
export const createStore = (db: OpenDatabase): Store => promisesOf(servicesOver(db));

const Taken = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));
/** Set at night, when random tests try this many times more cases. */
export const isNight = Boolean(process.env.RUNS);
export const runs = (usual: number) => ({ numRuns: usual * Number(process.env.RUNS || 1) });

/** An empty database: built in, or a new one on the server in TEST_DATABASE_URL. */
export async function database(t: Ending) {
  const { url, remove } = await testDatabase();
  atEnd(t, remove);
  return url;
}
/** One that is still there when it is opened again. */
export async function lasting(t: Ending) {
  const url = await database(t);
  return url === "memory:" ? join(folder(t), "video") : url;
}

/**
 * Lets real work go on while the clock is pretended, such as a query to this database. It waits for no time: if the
 * work has not ended after this, a test fails, or has to ask for more.
 */
export async function giveWay(db?: OpenDatabase) {
  for (let i = 0; i < 20; i++) {
    await db?.one("SELECT 1 AS way");
    await new Promise(setImmediate);
  }
}

/**
 * The rows about projects and their renders, which a test can take out and put back, and new stores over them. A store
 * remembers nothing, so a new one is what a restart gives. It closes the one before it, whose timers would keep the
 * test from ending.
 */
export async function rows(t: Ending) {
  const db = await openDatabase({ url: await database(t), name: "video", migrations: MIGRATIONS });
  atEnd(t, () => db.close());
  let open: Store | undefined;
  atEnd(t, () => open?.close());
  const tables = ["projects", "shares", "versions", "jobs", "files", "agent_jobs"];
  return {
    db,
    services: servicesOver(db),
    async store() {
      await open?.close();
      open = createStore(db);
      return open;
    },
    async take() {
      const each = tables.map((table) => `'${table}',(SELECT json_agg(t) FROM ${table} t)`);
      const row = await db.one(`SELECT json_build_object(${each})::text AS taken`);
      return Schema.decodeSync(Taken)(String(row?.taken));
    },
    /** Two statements, as it is done thousands of times. References are checked at the end of each. */
    async putBack(taken: Record<string, unknown>) {
      const all = (each: (table: string, i: number) => string) =>
        `WITH ${tables.map((table, i) => `new_${table} AS (${each(table, i)})`)} SELECT`;
      await db.all(all((table) => `DELETE FROM ${table}`));
      await db.all(
        all(
          (table, i) =>
            `INSERT INTO ${table} SELECT * FROM json_populate_recordset(NULL::${table},$${i + 1})`,
        ),
        tables.map((table) => JSON.stringify(taken[table] ?? [])),
      );
    },
  };
}

const principalsOf = (id: string, organization: string | null): Principal[] =>
  organization ? [`person:${id}`, `member:${organization}:${id}`] : [`person:${id}`];
/** An agent of somebody, for tests that use the store directly. Without an organization it is personal work. */
export function actor(name: string, organization: string | null = "studio", connection = "claude") {
  const id = name.toLowerCase();
  return {
    person: { id, name, email: id + "@example.com", confirmed: true },
    organization,
    organizations: organization
      ? [
          {
            id: organization,
            name: organization,
            role: "member" as const,
            rules: { shareOutside: false, sharePublicly: false },
          },
        ]
      : [],
    principals: principalsOf(id, organization),
    signedOutAt: null,
    scopes: ["read", "write"] as Scope[],
    trace: null,
    agent: { id: connection, name: connection },
  };
}

/** A folder that is gone after the test. */
export function folder(t: Ending) {
  const path = mkdtempSync(join(tmpdir(), "video-test-"));
  atEnd(t, () => rmSync(path, { recursive: true, force: true }));
  return path;
}

/** For files. `deepEqual` takes minutes to show the difference between two of them. */
export const sameFile = (found: Uint8Array, sent: Uint8Array) =>
  assert.ok(
    Buffer.from(found).equals(sent),
    `Not the file that was sent, which has ${sent.length} bytes`,
  );

/** What a schema makes of a value, with what is left out filled in. */
export const made = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  value: unknown,
): S["Type"] => Schema.decodeUnknownSync(schema)(value, reading);
export const takes = (schema: Schema.ConstraintDecoder<unknown>, value: unknown) =>
  Result.isSuccess(Schema.decodeUnknownResult(schema)(value, reading));
