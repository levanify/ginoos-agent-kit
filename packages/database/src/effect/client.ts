/**
 * Effect's own SQL client over the driver that the promise entry uses. `Database` and Effect's queue both work through
 * it, so all of them are in one transaction.
 */
import { Context, Effect, Fiber, type Scope } from "effect";
import { SqlClient, type SqlConnection, type SqlError, Statement } from "effect/sql";
import { type As, type Handle, settingsOf } from "../database.ts";
import {
  type Answer,
  allowed,
  BUSY,
  type Connection,
  type Open,
  Turns,
  type Value,
} from "../driver.ts";
import { after, type Wait } from "../waiting.ts";
import { type Operation, sqlErrorOf } from "./errors.ts";

export type Isolation = "read committed" | "repeatable read" | "serializable";
/** How the next transaction begins. */
export interface Begins {
  readonly as?: As | undefined;
  readonly isolation?: Isolation | undefined;
}
export const Beginning = Context.Reference<Begins>("@miso-agent-stack/database/Beginning", {
  defaultValue: () => ({}),
});
/** The transaction of promise code that the next one happens in. */
export const Joining = Context.Reference<Connection | undefined>(
  "@miso-agent-stack/database/Joining",
  {
    defaultValue: () => undefined,
  },
);

/** Where new code in a transaction of promise code leaves what waits for the commit. */
export interface Waits {
  readonly handle: Handle;
  readonly add: (work: Effect.Effect<void>) => void;
}
export const Outside = Context.Reference<Waits | undefined>("@miso-agent-stack/database/Outside", {
  defaultValue: () => undefined,
});

/**
 * What a driver promises, as an Effect. If it is interrupted, nobody waits for the answer any more. The time that it may
 * take begins when there is a connection.
 */
const asking =
  (longest: number) =>
  <A>(ask: (wait: Wait) => Promise<A>, operation: Operation, text?: string) =>
    Effect.callback<A, SqlError.SqlError>((resume, signal) => {
      const start = () =>
        after(longest, () => resume(Effect.fail(sqlErrorOf(new Error(BUSY), operation, text))));
      let stop = start();
      const isWaiting = (is: boolean) => {
        stop();
        if (!is) stop = start();
      };
      ask({ signal, isWaiting }).then(
        (answer) => {
          stop();
          resume(Effect.succeed(answer));
        },
        (error: unknown) => {
          stop();
          resume(Effect.fail(sqlErrorOf(error, operation, text)));
        },
      );
      return Effect.sync(() => stop());
    });

/** How a transaction ends. */
interface Ends {
  readonly commit: Effect.Effect<void, SqlError.SqlError>;
  readonly rollback: Effect.Effect<void>;
}
type Level = Context.Service<
  SqlClient.TransactionConnection,
  SqlClient.TransactionConnection.Service
>;
/** What all connections of one client share. */
interface Shared {
  readonly asked: ReturnType<typeof asking>;
  /** Tells in which part of a transaction a fiber is. */
  readonly level: Level;
}
/** How Effect's client opens and ends a part of a transaction. */
const PART = /^(SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK TO SAVEPOINT) effect_sql_(\d+)$/;

class Lease implements SqlConnection.Connection {
  readonly connection: Connection;
  readonly shared: Shared;
  readonly turns = new Turns();
  readonly ends: Ends | undefined;
  constructor(connection: Connection, shared: Shared, ends?: (turns: Turns) => Ends) {
    this.connection = connection;
    this.shared = shared;
    this.ends = ends?.(this.turns);
  }
  readonly executeRaw = (text: string, values: ReadonlyArray<unknown>): Raw =>
    Effect.withFiber((fiber) => {
      const level = Context.getOrUndefined(fiber.context, this.shared.level);
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the only place where values without a type arrive: from the statements of Effect itself
      let given = values as readonly Value[];
      const ask = this.shared.asked<Answer | undefined>(
        (wait) => {
          const turn = this.turns.wait(level?.[1] ?? 0);
          if (!turn) return this.connection.query(text, given, wait);
          // As they are now, because the caller may change them before its turn.
          if (given === values) given = given.map(allowed);
          return turn.then(() => undefined);
        },
        this.ends ? "inside" : "statement",
        text,
      );
      // After it waited for its turn, because the part that it is in can have ended meanwhile.
      const check = Effect.suspend(() =>
        level ? Effect.asVoid(SqlClient.activeTransactionConnection(level)) : Effect.void,
      );
      const all: Raw = Effect.filterOrElse(
        ask,
        (answer) => answer !== undefined,
        () => Effect.andThen(check, all),
      );
      return all;
    });
  readonly execute: SqlConnection.Connection["execute"] = (text, values, transform) =>
    Effect.map(this.executeRaw(text, values), ({ rows }) => (transform ? transform(rows) : rows));
  readonly executeUnprepared: SqlConnection.Connection["execute"] = (text, values, transform) => {
    const [, what, id] = PART.exec(text) ?? [];
    if (!what) return this.execute(text, values, transform);
    const depth = Number(id);
    const say = this.shared.asked(
      () => {
        // At the same moment as it is sent, because the connection keeps the order.
        if (what === "SAVEPOINT") this.turns.set(depth);
        if (what === "RELEASE SAVEPOINT") this.turns.set(depth - 1);
        return this.connection.query(text);
      },
      "inside",
      text,
    );
    const rows = Effect.map(say, (answer) => answer.rows);
    if (what === "SAVEPOINT")
      // If the part could not be opened, nothing closes it any more. Nobody may wait for that.
      return Effect.tapError(rows, () => Effect.sync(() => this.turns.set(depth - 1)));
    return Effect.catch(rows, (error) => {
      this.turns.set(depth - 1);
      // The connection is lost, and with it all that the transaction did: whatever comes next fails too, also COMMIT.
      // Effect makes a defect of an error in here, and then nobody hears "try again".
      return error.reason._tag === "ConnectionError" ? Effect.succeed([]) : Effect.fail(error);
    });
  };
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
const begun = (
  handle: Handle,
  shared: Shared,
): Effect.Effect<Lease, SqlError.SqlError, Scope.Scope> =>
  Effect.gen(function* () {
    let isOver = false;
    let open: Open | undefined;
    // Before it begins, because it can be interrupted while it waits for a connection and get one after all.
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => {
        isOver = true;
        const mine = open;
        return mine ? Effect.promise(() => mine.rollback()) : Effect.void;
      }),
    );
    const mine = yield* shared.asked(
      (wait) =>
        handle.driver.begin(wait).then((mine) => {
          open = mine;
          return isOver ? mine.rollback().then(() => mine) : mine;
        }),
      "inside",
    );
    // Whoever still waits for a turn is told that it is over.
    const last = (turns: Turns, end: Promise<void>) => {
      turns.set(0);
      return end;
    };
    return new Lease(mine, shared, (turns) => ({
      commit: shared.asked(() => last(turns, mine.commit()), "commit", "COMMIT"),
      rollback: Effect.promise(() => last(turns, mine.rollback())),
    }));
  });

let saved = 0;
/** A part of the transaction of promise code, which goes on after it. */
const savepoint = (
  connection: Connection,
  shared: Shared,
): Effect.Effect<Lease, SqlError.SqlError> => {
  const name = `agent_kit_${++saved}`;
  const say = (text: string) => shared.asked(() => connection.script(text), "inside", text);
  return Effect.as(
    say(`SAVEPOINT ${name}`),
    new Lease(connection, shared, () => ({
      commit: say(`RELEASE SAVEPOINT ${name}`),
      // If this fails, the connection is lost, and with it all that the transaction did.
      rollback: Effect.ignore(say(`ROLLBACK TO SAVEPOINT ${name}`)),
    })),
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
let named = 0;
export const clientOf = Effect.fnUntraced(function* (handle: Handle) {
  const known = clients.get(handle);
  if (known) return known;
  // A name of its own for each client: a transaction in one database can be inside one in another.
  const level: Level = Context.Service(`@miso-agent-stack/database/Transaction/${++named}`);
  const shared: Shared = { asked: asking(handle.driver.longest), level };
  const client = yield* SqlClient.make({
    driver: "agent-kit",
    transactionService: level,
    compiler,
    spanAttributes: [["db.system.name", "postgresql"]],
    acquirer: Effect.succeed(new Lease(handle.driver, shared)),
    transactionAcquirer: Effect.flatMap(Joining, (outer) =>
      outer ? savepoint(outer, shared) : begun(handle, shared),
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
  // In a transaction of promise code, this client thinks that all is saved once its own part is.
  const { afterCommit } = client;
  const afterAll: SqlClient.SqlClient["afterCommit"] = (work) =>
    Effect.withFiber((fiber) => {
      const outside = fiber.getRef(Outside);
      if (outside?.handle !== handle) return afterCommit(work);
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a fiber has all that its work needs, and its type does not say so
      const context = Context.omit(level)(fiber.context) as Context.Context<
        Effect.Services<typeof work>
      >;
      const later = work.pipe(
        Effect.provideService(Outside, undefined),
        Effect.provideContext(context),
      );
      return afterCommit(Effect.sync(() => outside.add(later)));
    });
  Object.assign(client, { afterCommit: afterAll });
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
