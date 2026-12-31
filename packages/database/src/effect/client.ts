/**
 * Effect's own SQL client over the driver that the promise entry uses. `Database` and Effect's queue both work through
 * it, so all of them are in one transaction.
 */
import { Context, Effect, Fiber, type Scope } from "effect";
import { SqlClient, type SqlConnection, type SqlError, Statement } from "effect/sql";
import { type As, type Handle, settingsOf } from "../database.ts";
import type { Answer, Connection, Open, Value } from "../driver.ts";
import { type Operation, sqlErrorOf } from "./errors.ts";

export type Isolation = "read committed" | "repeatable read" | "serializable";
/** How the next transaction begins. */
export interface Begins {
  readonly as?: As | undefined;
  readonly isolation?: Isolation | undefined;
}
export const Beginning = Context.Reference<Begins>("@agent-kit/database/Beginning", {
  defaultValue: () => ({}),
});
/** The transaction of promise code that the next one happens in. */
export const Joining = Context.Reference<Connection | undefined>("@agent-kit/database/Joining", {
  defaultValue: () => undefined,
});

/** Longer than anything may take, so it only ends code that waits for itself. */
const LONGEST_WAIT = 60_000;
const BUSY = "The database was busy for a minute. Code in a transaction may be waiting for itself.";

/** What a driver promises, as an Effect. If it is interrupted, nobody waits for the answer any more. */
const asked = <A>(ask: () => Promise<A>, operation: Operation, text?: string) =>
  Effect.callback<A, SqlError.SqlError>((resume) => {
    const late = setTimeout(
      () => resume(Effect.fail(sqlErrorOf(new Error(BUSY), operation, text))),
      LONGEST_WAIT,
    );
    late.unref();
    ask().then(
      (answer) => {
        clearTimeout(late);
        resume(Effect.succeed(answer));
      },
      (error: unknown) => {
        clearTimeout(late);
        resume(Effect.fail(sqlErrorOf(error, operation, text)));
      },
    );
    return Effect.sync(() => clearTimeout(late));
  });

/** How a transaction ends. */
interface Ends {
  readonly commit: Effect.Effect<void, SqlError.SqlError>;
  readonly rollback: Effect.Effect<void>;
}
class Lease implements SqlConnection.Connection {
  readonly connection: Connection;
  readonly ends: Ends | undefined;
  constructor(connection: Connection, ends?: Ends) {
    this.connection = connection;
    this.ends = ends;
  }
  readonly executeRaw = (text: string, values: ReadonlyArray<unknown>): Raw =>
    asked(
      // The only place where values without a type arrive: from the statements of Effect itself.
      () => this.connection.query(text, values as readonly Value[]),
      this.ends ? "inside" : "statement",
      text,
    );
  readonly execute: SqlConnection.Connection["execute"] = (text, values, transform) =>
    Effect.map(this.executeRaw(text, values), ({ rows }) => (transform ? transform(rows) : rows));
  readonly executeUnprepared = this.execute;
  readonly executeValues = (text: string, values: ReadonlyArray<unknown>) =>
    Effect.map(this.executeRaw(text, values), ({ rows }) => rows.map((row) => Object.values(row)));
  readonly executeValuesUnprepared = this.executeValues;
  readonly executeStream: SqlConnection.Connection["executeStream"] = () => {
    throw new Error("Read rows in parts with LIMIT. This client has no streams.");
  };
}
type Raw = Effect.Effect<Answer, SqlError.SqlError>;
const leaseOf = (connection: SqlConnection.Connection) =>
  connection instanceof Lease ? connection : undefined;

/** A transaction that ends with the scope at the latest. */
const begun = (handle: Handle): Effect.Effect<Lease, SqlError.SqlError, Scope.Scope> =>
  Effect.gen(function* () {
    let isOver = false;
    let open: Open | undefined;
    // Before it begins, because it can be interrupted while it waits for a connection and get one after all.
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        isOver = true;
        await open?.rollback();
      }),
    );
    const mine = yield* asked(async () => {
      const mine = await handle.driver.begin();
      if (isOver) await mine.rollback();
      open = mine;
      return mine;
    }, "inside");
    return new Lease(mine, {
      commit: asked(() => mine.commit(), "commit", "COMMIT"),
      rollback: Effect.promise(() => mine.rollback()),
    });
  });

let saved = 0;
/** A part of the transaction of promise code, which goes on after it. */
const savepoint = (connection: Connection): Effect.Effect<Lease, SqlError.SqlError> => {
  const name = `agent_kit_${++saved}`;
  const say = (text: string) => asked(() => connection.script(text), "inside", text);
  return Effect.as(
    say(`SAVEPOINT ${name}`),
    new Lease(connection, {
      commit: say(`RELEASE SAVEPOINT ${name}`),
      // If this fails, the connection is lost, and with it all that the transaction did.
      rollback: Effect.ignore(say(`ROLLBACK TO SAVEPOINT ${name}`)),
    }),
  );
};

const quoted = Statement.defaultEscape('"');
const compiler = Statement.makeCompiler({
  dialect: "pg",
  placeholder: (index) => `$${index}`,
  onIdentifier: quoted,
  onRecordUpdate: (placeholders, alias, columns, values, returning) => [
    `(values ${placeholders}) AS ${alias}${columns}${returning ? ` RETURNING ${returning[0]}` : ""}`,
    returning ? [...values.flat(), ...returning[1]] : values.flat(),
  ],
  onCustom: () => ["", []],
});

/** One for each open database, however many layers use it: two could each wait for the connection of the other. */
const clients = new WeakMap<Handle, SqlClient.SqlClient>();
export const clientOf = Effect.fnUntraced(function* (handle: Handle) {
  const known = clients.get(handle);
  if (known) return known;
  const client = yield* SqlClient.make({
    driver: "agent-kit",
    compiler,
    spanAttributes: [["db.system.name", "postgresql"]],
    acquirer: Effect.succeed(new Lease(handle.driver)),
    transactionAcquirer: Effect.flatMap(Joining, (outer) =>
      outer ? savepoint(outer) : begun(handle),
    ),
    // It has begun already. This is the first statement in it.
    begin: (connection) =>
      Effect.gen(function* () {
        if (yield* Joining) return;
        const { as, isolation } = yield* Beginning;
        if (isolation)
          yield* connection.executeRaw(
            `SET TRANSACTION ISOLATION LEVEL ${isolation.toUpperCase()}`,
            [],
          );
        yield* connection.executeRaw(...settingsOf(as));
      }),
    commit: (connection) => leaseOf(connection)?.ends?.commit ?? Effect.void,
    rollback: (connection) => leaseOf(connection)?.ends?.rollback ?? Effect.void,
    onCommitFailure: () => Effect.void,
    releaseSavepoint: (name) => `RELEASE SAVEPOINT ${name}`,
  });
  // Promise code that starts here would wait for the connection that this transaction has.
  handle.isInside = () => {
    const fiber = Fiber.getCurrent();
    return fiber !== undefined && isOpen(client, fiber.context);
  };
  clients.set(handle, client);
  return client;
});
export const isOpen = (client: SqlClient.SqlClient, context: Context.Context<never>) =>
  Context.getOrUndefined(context, client.transactionService) !== undefined;
export const connectionOf = (client: SqlClient.SqlClient, context: Context.Context<never>) => {
  const transaction = Context.getOrUndefined(context, client.transactionService);
  return transaction && leaseOf(transaction[0])?.connection;
};
