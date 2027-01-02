import {
  Context,
  Duration,
  Effect,
  Layer,
  Redacted,
  Result,
  Schema,
  type Scope,
  Semaphore,
} from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, SqlError } from "effect/sql";
import {
  type As,
  type DatabaseOptions,
  handleOf,
  type Later,
  LOCK,
  lentTo,
  openDatabase,
  type Database as PromiseDatabase,
  type Transaction as PromiseTransaction,
  type Rows,
  rowsAs,
} from "../database.ts";
import type { Answer, Row, Turns, Value } from "../driver.ts";
import {
  Beginning,
  clientOf,
  connectionOf,
  type Isolation,
  isOpen,
  Joining,
  Outside,
} from "./client.ts";
import { closing } from "./closing.ts";
import {
  type DatabaseError,
  DatabaseNotOpened,
  type DatabaseUnavailable,
  errorOf,
  QueryFailed,
  short,
  sqlErrorOf,
} from "./errors.ts";

export interface Options extends Omit<DatabaseOptions, "url" | "longest" | "patience"> {
  /** `postgres://...`, a folder for the built-in one, `memory:`, or the SQLite file of an earlier version. */
  readonly url: string | Redacted.Redacted;
  /**
   * How long one waits for a connection while all of them are in use. Ten seconds if not given, and "Infinity" is as long
   * as it takes; whoever is interrupted waits no longer. It does not count in `longest`. A server that does not answer
   * fails after ten seconds in any case. The built-in database has one connection, and there the wait counts in `longest`.
   */
  readonly patience?: Duration.Input | undefined;
  /**
   * How long one statement may take, also in a migration, such as "10 minutes" or "Infinity". A minute if not given. In
   * a transaction, `statement_timeout` is 30 seconds, and the settings of `as` can change that.
   */
  readonly longest?: Duration.Input | undefined;
}

/** Statements with `$1`, `$2`. In `Database.transaction` they are in that transaction, wherever they are written. */
export interface Statements {
  /** `T` is only what you say it is. New code uses `rows`, which looks. */
  readonly all: <T extends object = Row>(
    text: string,
    values?: readonly Value[],
  ) => Effect.Effect<T[], DatabaseError>;
  readonly one: <T extends object = Row>(
    text: string,
    values?: readonly Value[],
  ) => Effect.Effect<T | undefined, DatabaseError>;
  /** Gives how many rows changed. */
  readonly run: (text: string, values?: readonly Value[]) => Effect.Effect<number, DatabaseError>;
  /** Both from one statement, such as `UPDATE … RETURNING`. */
  readonly query: <T extends object = Row>(
    text: string,
    values?: readonly Value[],
  ) => Effect.Effect<Rows<T>, DatabaseError>;
  /** The same with rows that a schema has read. One that does not fit is a defect: our own code wrote it. */
  readonly rows: <S extends Schema.ConstraintDecoder<unknown>>(schema: S) => Decoded<S["Type"]>;
}
export interface Decoded<T> {
  readonly all: (text: string, values?: readonly Value[]) => Effect.Effect<T[], DatabaseError>;
  readonly one: (
    text: string,
    values?: readonly Value[],
  ) => Effect.Effect<T | undefined, DatabaseError>;
}

export interface TransactionOptions {
  /**
   * Transactions with the same name here run one after the other, on every server that shares the database. Use it
   * wherever what is written depends on what was read, such as `board:<id>`.
   */
  readonly lock?: string | undefined;
  /** Work as a role that the rules on rows hold for, with what those rules look at. */
  readonly as?: As | undefined;
  /** `read committed` if not given. `repeatable read` cannot have a lock. With `serializable`, repeat all of it after a `SerializationFailure`. */
  readonly isolation?: Isolation | undefined;
}
type Failures<E> = Exclude<E, SqlError.SqlError> | DatabaseError;

export interface DatabaseService extends Statements {
  /**
   * All of it happens or nothing. An error, a defect and an interruption take everything back.
   *
   * Inside another transaction this becomes a part of that one: if it fails and somebody catches the error, only this
   * part is taken back. It is a defect if it asks for other rights (`as`) or another isolation than the one it is in.
   */
  readonly transaction: <A, E, R>(
    work: Effect.Effect<A, E, R>,
    options?: TransactionOptions,
  ) => Effect.Effect<A, Failures<E>, R>;
  /** One more lock, in a transaction. Take several in the same order everywhere, or two wait for each other. */
  readonly lock: (name: string) => Effect.Effect<void, DatabaseError>;
  /** Whether this code is in a transaction, for work that must not wait or be taken back in one. */
  readonly isInside: Effect.Effect<boolean>;
  /** Runs once everything is saved, and not if it is taken back. Without a transaction, now. */
  readonly afterCommit: <R>(work: Effect.Effect<void, never, R>) => Effect.Effect<void, never, R>;
  /** A copy of a built-in database, to keep or to start another one from. */
  readonly copy: Effect.Effect<Blob>;
  /** For code that has not moved: the same open database with promises. Not in a transaction, see `withPromises`. */
  readonly promises: PromiseDatabase;
  /** Lets promise code work in this transaction, or in a new one. What it throws is a defect with the same object. */
  readonly withPromises: <A>(
    work: (sql: PromiseTransaction) => Promise<A>,
    options?: TransactionOptions,
  ) => Effect.Effect<A, DatabaseError>;
  /** The other way round: lets an Effect work in the transaction that promise code has open. */
  readonly join: <A, E, R>(
    sql: PromiseTransaction,
    work: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, Failures<E>, R>;
}

/** What promises would throw stays a defect. What a caller can act on becomes an error with a type. */
const typed = <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, Failures<E>, R> =>
  Effect.catch(work, (error): Effect.Effect<never, Failures<E>> => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- TypeScript does not narrow a type that it does not know yet
    if (!SqlError.isSqlError(error)) return Effect.fail(error as Exclude<E, SqlError.SqlError>);
    const ours = errorOf(error);
    return ours._tag === "QueryFailed" ? Effect.die(ours) : Effect.fail(ours);
  });

const decoder = <S extends Schema.ConstraintDecoder<unknown>>(schema: S) => {
  const read = Schema.decodeUnknownResult(schema);
  return (row: unknown, text: string): Effect.Effect<S["Type"]> => {
    const result = read(row);
    if (Result.isSuccess(result)) return Effect.succeed(result.success);
    return Effect.die(
      new QueryFailed({
        code: "",
        message: `A row does not have the shape that this expects (${columnsIn(result.failure.issue)}): ${short(text)}`,
      }),
    );
  };
};
/** The columns, without what was in them. */
function columnsIn(issue: unknown): string {
  const found = new Set<string>();
  const look = (at: unknown): void => {
    if (typeof at !== "object" || at === null) return;
    if ("path" in at && Array.isArray(at.path) && at.path.length > 0) {
      found.add(String(at.path[0]));
      return;
    }
    if ("issue" in at) look(at.issue);
    if ("issues" in at && Array.isArray(at.issues)) for (const each of at.issues) look(each);
  };
  look(issue);
  return [...found].join(", ") || "the whole row";
}

const statementsOf = (
  ask: (text: string, values: readonly Value[]) => Effect.Effect<Answer, DatabaseError>,
): Statements => ({
  all: <T extends object>(text: string, values: readonly Value[] = []) =>
    Effect.map(ask(text, values), (answer) => rowsAs<T>(answer).rows),
  one: <T extends object>(text: string, values: readonly Value[] = []) =>
    Effect.map(ask(text, values), (answer) => rowsAs<T>(answer).rows[0]),
  run: (text, values = []) => Effect.map(ask(text, values), ({ count }) => count),
  query: <T extends object>(text: string, values: readonly Value[] = []) =>
    Effect.map(ask(text, values), (answer) => rowsAs<T>(answer)),
  rows: (schema) => {
    const read = decoder(schema);
    return {
      all: (text, values = []) =>
        Effect.flatMap(ask(text, values), ({ rows }) =>
          Effect.forEach(rows, (row) => read(row, text), { concurrency: 1 }),
        ),
      one: (text, values = []) =>
        Effect.flatMap(ask(text, values), ({ rows: [row] }) =>
          row === undefined ? Effect.undefined : read(row, text),
        ),
    };
  },
});

/** How the transaction began that this code is in. */
const Rights = Context.Reference<{
  readonly as?: As | undefined;
  readonly isolation?: Isolation | undefined;
}>("@miso-agent-stack/database/Rights", { defaultValue: () => ({}) });
const isSame = (one: As | undefined, other: As | undefined) => {
  const key = (as: As | undefined) =>
    as &&
    JSON.stringify([
      as.role,
      Object.entries(as.settings).sort(([one], [other]) => (one < other ? -1 : 1)),
    ]);
  return key(one) === key(other);
};
/** Those of one transaction happen one after the other, because savepoints lie inside each other. */
const joins = new WeakMap<Turns, Semaphore.Semaphore>();

/** For promise code to run after its commit, which no longer can fail. */
const promised = (work: Effect.Effect<void>) => () =>
  Effect.runPromise(Effect.ignoreCause(work, { log: "Error" }));

const make = Effect.fnUntraced(function* (promises: PromiseDatabase) {
  const handle = handleOf(promises);
  if (!handle)
    return yield* Effect.die(new Error("This is not a database that `openDatabase` gave."));
  const client = yield* clientOf(handle);
  const ask = (text: string, values: readonly Value[]) =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the client says that this is unknown, and it is what our own connection gave
    typed(client.unsafe(text, values).raw as Effect.Effect<Answer, SqlError.SqlError>);

  const lock = (name: string) =>
    Effect.flatMap(Effect.context<never>(), (context) => {
      if (!isOpen(client, context))
        return Effect.die(new Error("`lock` only holds until a transaction ends. Open one first."));
      if (Context.get(context, Rights).isolation === "repeatable read")
        return Effect.die(
          new Error(
            "With `repeatable read`, what is read after a lock is older than the lock. Leave out one of them.",
          ),
        );
      return Effect.asVoid(ask(LOCK, [name]));
    });

  const transaction = <A, E, R>(
    work: Effect.Effect<A, E, R>,
    { lock: name, as, isolation }: TransactionOptions = {},
  ): Effect.Effect<A, Failures<E>, R> =>
    Effect.gen(function* () {
      const context = yield* Effect.context<never>();
      const isPart = isOpen(client, context);
      const rights = yield* Rights;
      if (isPart && as && !isSame(as, rights.as))
        return yield* Effect.die(
          new Error(
            "This is in a transaction with other rights. Open that one with the same `as`.",
          ),
        );
      if (isPart && isolation)
        return yield* Effect.die(
          new Error("Only the outermost transaction chooses its isolation."),
        );
      const all = name === undefined ? work : Effect.andThen(lock(name), work);
      return yield* typed(
        client.withTransaction(
          isPart ? all : Effect.provideService(all, Rights, { as, isolation }),
        ),
      ).pipe(isPart ? (same) => same : Effect.provideService(Beginning, { as, isolation }));
    });

  const withPromises: DatabaseService["withPromises"] = (work, options) =>
    transaction(
      Effect.gen(function* () {
        const context = yield* Effect.context<never>();
        const connection = connectionOf(client, context);
        if (!connection) return yield* Effect.die(new Error("There is no transaction."));
        const { as } = yield* Rights;
        const later: Later = [];
        const [end] = yield* Effect.promise((signal) =>
          Promise.allSettled([handle.lend(connection, as, work, { signal, later })]),
        );
        if (end.status === "fulfilled") {
          for (const each of later) yield* client.afterCommit(Effect.promise(each));
          return end.value;
        }
        const known = errorOf(sqlErrorOf(end.reason, "inside"));
        return yield* known._tag === "QueryFailed" ? Effect.die(end.reason) : Effect.fail(known);
      }),
      options,
    );

  const join: DatabaseService["join"] = (sql, work) =>
    Effect.suspend(() => {
      const open = lentTo(sql);
      if (!open)
        return Effect.die(new Error("This is not the `sql` of a transaction that is open."));
      const { connection, as, turns, later } = open;
      let one = joins.get(turns);
      if (!one) {
        one = Semaphore.makeUnsafe(1);
        joins.set(turns, one);
      }
      const add = (each: Effect.Effect<void>) => void later.push(promised(each));
      const inner = work.pipe(
        Effect.provideService(Joining, undefined),
        Effect.provideService(Rights, { as }),
        Effect.provideService(Outside, { handle, add }),
      );
      const part = typed(client.withTransaction(inner)).pipe(
        Effect.provideService(Joining, connection),
      );
      const turn = (depth: number) => Effect.sync(() => turns.set(depth));
      return one.withPermit(
        Effect.acquireUseRelease(
          turn(1),
          () => part,
          () => turn(0),
        ),
      );
    });

  const service: DatabaseService = {
    ...statementsOf(ask),
    transaction,
    lock,
    isInside: Effect.map(Effect.context<never>(), (context) => isOpen(client, context)),
    afterCommit: client.afterCommit,
    copy: Effect.promise(() => promises.copy()),
    promises,
    withPromises,
    join,
  };
  return Context.make(Database, service).pipe(Context.add(SqlClient.SqlClient, client));
});

const inMillis = (time: Duration.Input | undefined) =>
  time === undefined ? undefined : Duration.toMillis(time);
const open = ({ url, longest, patience, ...options }: Options) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        openDatabase({
          ...options,
          longest: inMillis(longest),
          patience: inMillis(patience),
          url: Redacted.isRedacted(url) ? Redacted.value(url) : url,
        }),
      catch: (error) => {
        const known = errorOf(sqlErrorOf(error, "open"));
        if (known._tag === "DatabaseUnavailable") return known;
        // Without a code, it is a sentence of ours that says what to do.
        const isOurs = error instanceof Error && !("code" in error);
        return new DatabaseNotOpened({ message: isOurs ? error.message : known.message });
      },
    }),
    // A server that no longer answers must not hold up the end of the process.
    (database) =>
      closing(
        "the database",
        Effect.promise(() => database.close()).pipe(Effect.timeoutOption("2 seconds")),
      ),
  );
const layerOf = <E>(database: Effect.Effect<PromiseDatabase, E, Scope.Scope>) =>
  Layer.effectContext(Effect.flatMap(database, make)).pipe(Layer.provide(Reactivity.layer));

/**
 * The database of a product. Everything inside `transaction` uses its connection by itself, because the fiber carries it:
 * there is no `sql` to hand on, and no way to wait for a second connection by mistake.
 */
export class Database extends Context.Service<Database, DatabaseService>()(
  "@miso-agent-stack/database/effect/database",
) {
  /** Opens it, runs the steps that are missing, and closes it with the scope. */
  static readonly layer = (
    options: Options,
  ): Layer.Layer<Database | SqlClient.SqlClient, DatabaseNotOpened | DatabaseUnavailable> =>
    layerOf(open(options));
  /** Over a database that promise code has opened already and closes itself. Both use the same connections. */
  static readonly layerFrom = (
    database: PromiseDatabase,
  ): Layer.Layer<Database | SqlClient.SqlClient> => layerOf(Effect.succeed(database));
  /** Statements that begin with whose rows they are about, which is always `$1`. The other values start at `$2`. */
  static readonly about = (whose: Value) =>
    Effect.map(Database, (db): Scoped => {
      const { all, one, run, rows } = db;
      return {
        all: (text, values = []) => all(text, [whose, ...values]),
        one: (text, values = []) => one(text, [whose, ...values]),
        run: (text, values = []) => run(text, [whose, ...values]),
        rows: (schema) => {
          const { all, one } = rows(schema);
          return {
            all: (text, values = []) => all(text, [whose, ...values]),
            one: (text, values = []) => one(text, [whose, ...values]),
          };
        },
      };
    });
}
/** The compiler refuses a statement that does not name the organization. Only rules on rows stop one that names it wrongly. */
export type AboutOrganization = `${string}organization${string}$1${string}`;
type Asks<Args extends unknown[], T> = (...args: Args) => T;
type With = [text: AboutOrganization, values?: readonly Value[]];
export interface Scoped {
  readonly all: <T extends object = Row>(...given: With) => Effect.Effect<T[], DatabaseError>;
  readonly one: <T extends object = Row>(
    ...given: With
  ) => Effect.Effect<T | undefined, DatabaseError>;
  readonly run: Asks<With, Effect.Effect<number, DatabaseError>>;
  readonly rows: <S extends Schema.ConstraintDecoder<unknown>>(
    schema: S,
  ) => {
    readonly all: Asks<With, Effect.Effect<S["Type"][], DatabaseError>>;
    readonly one: Asks<With, Effect.Effect<S["Type"] | undefined, DatabaseError>>;
  };
}
