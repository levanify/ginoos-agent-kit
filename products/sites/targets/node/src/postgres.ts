import { GuardFailed, refuse, type Sql, type SqlResult } from "@agent-sites/core";
import {
  ConstraintViolation,
  Database,
  DatabaseUnavailable,
  LockTimeout,
  QueryFailed,
  type Row,
  type Rows,
  SerializationFailure,
  UniqueViolation,
} from "@miso-agent-stack/database/effect";
import { Cause, Context, Effect, Exit, Layer, Random, type Redacted, Schema } from "effect";
import { type Query, toPostgres } from "./postgres-query.ts";

interface Limits {
  /** How many connections may be open at once. */
  max?: number | undefined;
  /** Milliseconds that one statement may take. A minute if not given. */
  longest?: number | undefined;
}

/** The connections of `@miso-agent-stack/database`, which every product has. What it keeps is made by `migrate`, also there. */
export const openPostgres = (url: Redacted.Redacted, { max = 5, longest }: Limits = {}) =>
  Effect.map(
    Layer.build(Database.layer({ url, name: "sites", migrations: [], pool: max, longest })),
    (made) => postgresSql(Context.get(made, Database)),
  );

function postgresSql(db: Database["Service"]): Sql {
  const all = (queries: Query[]) =>
    db.transaction(
      Effect.forEach(
        queries,
        ({ text, values }) => Effect.map(db.query(text, values), (rows) => resultOf(text, rows)),
        { concurrency: 1 },
      ),
      { isolation: "serializable" },
    );
  const run = Effect.fnUntraced(function* (
    queries: Query[],
    attempt: number,
  ): Effect.fn.Return<SqlResult[], Effect.Error<ReturnType<Sql["batch"]>>> {
    // A batch that has begun goes on to its COMMIT or ROLLBACK, whoever stops waiting for it.
    const done = yield* Effect.exit(Effect.uninterruptible(all(queries)));
    if (Exit.isSuccess(done)) return done.value;
    const error = Cause.squash(done.cause);
    if (Schema.is(ConstraintViolation)(error) && error.table === "guards")
      return yield* new GuardFailed();
    if (attempt >= attemptsFor(error)) {
      if (!passes(error)) return yield* Effect.die(error);
      const reason = "reason" in error ? error.reason : error._tag;
      yield* Effect.logError(`Postgres did not do what it was asked: ${reason}`);
      return yield* refuse("unavailable", error.message);
    }
    yield* Effect.sleep((yield* Random.next) * Math.min(10 * 2 ** attempt, 500));
    return yield* run(queries, attempt + 1);
  });
  return {
    dialect: "postgres",
    batch: (statements) => Effect.suspend(() => run(statements.map(toPostgres), 1)),
  };
}

/** As SQLite gives it: booleans are 0 or 1, and only what writes has changes. */
const resultOf = (text: string, { rows, count }: Rows<Row>): SqlResult => ({
  rows: rows.map(
    (row) =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our tables have only texts, numbers and booleans
      Object.fromEntries(
        Object.entries(row).map(([name, value]) => [
          name,
          typeof value === "boolean" ? Number(value) : value,
        ]),
      ) as SqlResult["rows"][number],
  ),
  changes: /^\s*(insert|update|delete)\b/i.test(text) ? count : 0,
});

/** Nothing is wrong with the batch, and trying again can help. */
const passes = Schema.is(Schema.Union([DatabaseUnavailable, LockTimeout, SerializationFailure]));

/** Somebody else has just made the table, or the type that comes with it. */
const MADE_MEANWHILE = ["42P07", "42710"];

/** How often a batch may run when it fails like this. Each run sees what others have committed. */
function attemptsFor(error: unknown): number {
  // Also a deadlock.
  if (Schema.is(SerializationFailure)(error)) return 20;
  // Two batches passed their guards and inserted the same key, or both found no table and created
  // it. Next time the loser sees the winner's work, as if they had run in turn. A real duplicate
  // fails the same way again.
  if (Schema.is(UniqueViolation)(error)) return 3;
  return Schema.is(QueryFailed)(error) && MADE_MEANWHILE.includes(error.code) ? 3 : 1;
}
