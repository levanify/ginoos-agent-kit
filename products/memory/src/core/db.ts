/** The database, a server (`postgres://...`) or built into this process with its files in a folder. The SQL is the same for both. */
import {
  asOwner,
  Database,
  type DatabaseError,
  DatabaseNotOpened,
  DatabaseErrors,
  DatabaseUnavailable,
} from "@miso-agent-stack/database/effect";
import { Context, Effect, Layer, Schema } from "effect";
import { hold } from "./lock.js";
import { forLog } from "./problem.js";
import { MIGRATIONS } from "./schema.js";

export interface DbOptions {
  /** A copy of an embedded database to begin with. Making a new one takes ten times as long. */
  start?: Blob | undefined;
  /** Most connections to a server at once. */
  pool?: number | undefined;
}

/** Of the table that counts the steps, and the lock around them. Versions before 0.11 know only these. */
const VERSIONS = { table: "schema_version", lock: 727274 };

export const databaseAt = (url: string, options: DbOptions = {}) =>
  Layer.unwrap(
    Effect.gen(function* () {
      // Whoever finds all connections in use waits, however long that takes, as in every version before.
      const common = {
        ...options,
        pool: options.pool ?? 5,
        url,
        name: "memory",
        migrations: MIGRATIONS,
        versions: VERSIONS,
        longest: "Infinity" as const,
        patience: "Infinity" as const,
      };
      if (/^postgres(ql)?:\/\//.test(url)) return Database.layer(common);
      // A server with a database elsewhere never loads this one.
      const { vector } = yield* Effect.tryPromise({
        try: () => import("@electric-sql/pglite-pgvector"),
        catch: (e) =>
          new DatabaseNotOpened({ message: e instanceof Error ? e.message : String(e) }),
      });
      return Database.layer({ ...common, extensions: { vector }, hold });
    }),
  );

export type Value = NonNullable<Parameters<Database["Service"]["all"]>[1]>[number];

/** Of whom the rows are that a statement sees. Only `asUser` gives it, so what is written with `query` cannot run outside of it. */
class OneMemory extends Context.Service<OneMemory, { readonly userId: string }>()(
  "agent-memory-sdk/core/db/OneMemory",
) {}

/** What work inside `asUser` may need. */
export type InOneMemory = Database | OneMemory;
export const isOfDatabase = Schema.is(Schema.Union(DatabaseErrors));
/** For work that is saved in steps: when the database fails, something can be there already. */
export const inSteps = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.mapError(work, (error) =>
    isOfDatabase(error) ? new DatabaseUnavailable({ maybeSaved: true, reason: error._tag }) : error,
  );
/** Whoever asked only hears that they can try again, so the log is told which error it was. */
const noted = <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.tapError(work, (error) =>
    isOfDatabase(error) ? Effect.logWarning(`the database failed: ${forLog(error)}`) : Effect.void,
  );

/** What a statement gives. */
export type Asked<T extends object, R> = Effect.Effect<
  Effect.Success<ReturnType<typeof admin.query<T>>>,
  DatabaseError,
  R
>;

/** Sees everybody. Not for anything that a request asks to read. */
export const admin = {
  query: <T extends object = Record<string, unknown>>(
    text: string,
    values: readonly Value[] = [],
  ) => noted(Effect.flatMap(Database, (db) => db.query<T>(text, values))),
};
/** One statement in the transaction of `asUser`. */
export const query = <T extends object = Record<string, unknown>>(
  text: string,
  values?: readonly Value[],
) => Effect.flatMap(OneMemory, () => Effect.flatMap(Database, (db) => db.query<T>(text, values)));
/** Checking what is there and adding to it must not interleave, so each user has one writer at a time. Call it first. */
export const oneWriter = Effect.flatMap(OneMemory, ({ userId }) =>
  Effect.flatMap(Database, (db) => db.lock(userId)),
);

const ROLE = "agent_memory_app";
/** In the transaction of `asUser`, for what its role does not reach: who is connected, and what each may do. */
export const asDatabaseOwner = asOwner(ROLE);

/** Many rows as one value, for `jsonb_to_recordset`. Postgres takes no character 0 in text, so another one says that there was something. */
export const asJson = (rows: readonly object[]) =>
  JSON.stringify(rows, (_, value: unknown) =>
    typeof value === "string" ? value.replaceAll("\0", "\uFFFD") : value,
  );

/**
 * All of it happens or nothing, and it sees the rows of this one memory only. Nothing a request does should take long,
 * and one that does must let go of its connection.
 */
export const asUser =
  (userId: string) =>
  <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Database, (db) =>
      db.transaction(Effect.provideService(work, OneMemory, { userId }), {
        as: {
          role: ROLE,
          settings: { "app.user_id": userId, statement_timeout: "15s", lock_timeout: "10s" },
        },
      }),
    ).pipe(noted);
