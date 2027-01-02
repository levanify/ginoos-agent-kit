/**
 * What holds inside one brain. The database itself, a Postgres server or one built in, is that of `@miso-agent-stack/database`.
 */
import {
  asOwner,
  ConstraintViolation,
  Database,
  type DatabaseError,
  DatabaseErrors,
  type DatabaseService,
  QueryFailed,
  type Statements,
  UniqueViolation,
} from "@miso-agent-stack/database/effect";
import { Context, Effect, Option, Result, Schema } from "effect";
import { Conflict, NotFound } from "../errors.js";
import { RANK, type Role } from "../types.js";

/**
 * Work inside one brain, seeing only that brain's rows. Only `inBrain` gives one, so a function that needs it cannot be
 * handed the owner's connection, which sees every brain.
 */
export class InBrain extends Context.Service<
  InBrain,
  Pick<Statements, "all" | "one" | "run"> & { readonly brainId: string }
>()("agent-brain-sdk/core/db/InBrain") {}

/** What lets somebody in, and as what, when they opened the brain. */
export interface Standing {
  readonly principals: readonly string[];
  readonly role: Role;
}
/** On whose behalf a brain is changed. Null for upkeep, which nobody asked for. */
export const OnBehalf = Context.Reference<Standing | null>("agent-brain-sdk/core/db/OnBehalf", {
  defaultValue: () => null,
});

const ROLE = "agent_brain_app";
/** The rights of one brain. Indexing a very large document may take longer than the usual limits of a statement, so there are none. */
export const rightsOf = (brainId: string) => ({
  role: ROLE,
  settings: { "app.brain_id": brainId, statement_timeout: "0", lock_timeout: "0" },
});

const transaction = <A, E, R>(
  brainId: string,
  work: Effect.Effect<A, E, R>,
  settings: Readonly<Record<string, string>> = {},
) =>
  Effect.flatMap(Database, (db) => {
    const { role, settings: usual } = rightsOf(brainId);
    return db.transaction(
      Effect.provideService(work, InBrain, { all: db.all, one: db.one, run: db.run, brainId }),
      { as: { role, settings: { ...usual, ...settings } } },
    ) as Effect.Effect<A, E | DatabaseError, Exclude<R, InBrain>>;
  });
/** To look and change nothing, which Postgres makes sure of. */
export const looking = <A, E, R>(brainId: string, work: Effect.Effect<A, E, R>) =>
  transaction(brainId, work, { transaction_read_only: "on" });
/** What upkeep saves, which nobody asked for. Whatever somebody did ask for is `inBrain`, or `asUpkeep` if it does not need them. */
export const tending = <A, E, R>(brainId: string, work: Effect.Effect<A, E, R>) =>
  Effect.flatMap(OnBehalf, (standing) =>
    standing
      ? Effect.die(new Error("Somebody asked for this. Save it with `inBrain`."))
      : transaction(brainId, work),
  );
/** Goes on also if whoever set it off may not open the brain any more: upkeep would do the same. */
export const asUpkeep = Effect.provideService(OnBehalf, null);
/**
 * To change a brain: all of it happens or nothing. Inside another one of the same brain it becomes a part of that one.
 * Whoever it is for has to be allowed to until it is saved, so this is the only way to change one. `alone`: who may open
 * it changes too, or the brain goes, so nobody else changes it meanwhile.
 */
export const inBrain = <A, E, R>(
  brainId: string,
  work: Effect.Effect<A, E, R>,
  { alone = false }: { readonly alone?: boolean } = {},
) =>
  Effect.gen(function* () {
    const standing = yield* OnBehalf;
    const outer = yield* Effect.serviceOption(InBrain);
    return yield* transaction(
      brainId,
      Option.isSome(outer) || !(standing || alone)
        ? work
        : Effect.andThen(asDatabaseOwner(stillAllowed(brainId, standing, alone)), work),
    );
  });
const stillAllowed = Effect.fn("db.stillAllowed")(function* (
  brainId: string,
  standing: Standing | null,
  alone: boolean,
) {
  const db = yield* Database;
  // Whoever changes the shares takes the whole row, so they wait for this to end, and this for them.
  yield* db.run(`select 1 from brains where id = $1 for ${alone ? "update" : "key share"}`, [
    brainId,
  ]);
  if (!standing) return;
  const now = yield* db.all<{ role: Role }>(
    "select role from shares where brain_id = $1 and principal = any($2::text[])",
    [brainId, [...standing.principals]],
  );
  if (!now.length) return yield* notShared();
  if (!now.some(({ role }) => RANK[role] >= RANK[standing.role]))
    return yield* new Conflict({ message: HAS_CHANGED });
});
const HAS_CHANGED = "What you may do in this brain has just changed. Open it again.";
const NOT_SHARED = "There is no such brain, or it is not shared with you.";
/** One that is not shared with them is answered like one that does not exist. */
export const notShared = () => new NotFound({ message: NOT_SHARED });
/** It is about the brain as a whole, and not about the one thing that somebody asked for in it. */
export const isOfBrain = ({ message }: Error) => message === HAS_CHANGED || message === NOT_SHARED;
/** In a transaction of a brain, for the few tables that work inside a brain does not reach, such as `brains` and `shares`. */
export const asDatabaseOwner = asOwner(ROLE);

/** What this program wrote itself. If it does not fit, that is a fault of ours. */
export const stored = <T, E>(schema: Schema.Codec<T, E>, value: unknown): Effect.Effect<T> =>
  Result.match(Schema.decodeUnknownResult(schema)(value), {
    onSuccess: (read) => Effect.succeed(read),
    onFailure: ({ message }) =>
      Effect.die(new Error(`What is stored is not as it should be: ${message}`)),
  });
/** The row of a statement that always gives one, such as a count, or what it has just written. Without one, that is a fault of ours. */
export const always = <T extends object, E, R>(row: Effect.Effect<T | undefined, E, R>) =>
  Effect.filterOrElse(
    row,
    (found) => found !== undefined,
    () => Effect.die(new Error("A statement gave no row, and it always has one.")),
  );
/** Whether the server can do anything at all. */
export const isUp = Effect.fn("db.isUp")(function* () {
  yield* (yield* Database).one("select 1");
});
/** The database could not do it. */
export const isOfDatabase = Schema.is(Schema.Union(DatabaseErrors));

const isRefused = Schema.is(QueryFailed);
/** Why something went wrong, for people in the dashboard. They cannot do anything with a statement of ours, so that is only in the log. */
export const reasonOf = (why: unknown): string =>
  isRefused(why)
    ? `The database could not do it${why.code && ` [${why.code}]`}.`
    : why instanceof Error
      ? why.message
      : String(why);

const isBroken = Schema.is(Schema.Union([ConstraintViolation, UniqueViolation]));
/**
 * The same database, for this product. It asks before it writes, so a rule of the database that is broken is a fault of
 * ours: nobody hears the name of that rule, and it is written down. So is a database that could not do it, once.
 */
export const watched = (db: DatabaseService, atWork = { transactions: 0 }): DatabaseService => {
  const watch = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    work.pipe(
      // oxlint-disable-next-line kit/no-or-die -- it asks before it writes, so a broken rule of the database is a bug of ours
      Effect.catchIf(isBroken, (e) => Effect.die(e)),
      Effect.tapError((e) =>
        isOfDatabase(e)
          ? Effect.flatMap(db.isInside, (inside) =>
              inside ? Effect.void : Effect.logError(e.message),
            )
          : Effect.void,
      ),
    );
  return {
    ...db,
    all: (text, values) => watch(db.all(text, values)),
    one: (text, values) => watch(db.one(text, values)),
    run: (text, values) => watch(db.run(text, values)),
    transaction: (work, options) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          atWork.transactions++;
        }),
        () => watch(db.transaction(work, options)),
        () =>
          Effect.sync(() => {
            atWork.transactions--;
          }),
      ),
  };
};
