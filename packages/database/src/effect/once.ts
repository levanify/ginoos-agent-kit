/** A change that may be sent twice: it happens once, and the second time gets the first answer. */
import { createHash } from "node:crypto";
import { Effect, Schema } from "effect";
import type { SqlError } from "effect/sql";
import { Database, type TransactionOptions } from "./database.ts";
import type { DatabaseError } from "./errors.ts";

export class ChangeIdReused extends Schema.TaggedError<
  ChangeIdReused,
  { readonly brand: unique symbol }
>()("ChangeIdReused", {}, { httpApiStatus: 409 }) {
  static readonly tag = "ChangeIdReused";
  static readonly status = 409;
  static readonly code = "change_id_reused";
  readonly status = 409;
  readonly code = "change_id_reused";
  readonly next = "Use a new ID for a new change. Send the same ID only with the same content.";
  override get message(): string {
    return "This ID was used for a different change already.";
  }
}

/** What is kept of a change that was done. */
export interface Receipt<A> {
  /** Says what was asked. The same words always give the same print. */
  readonly print: string;
  readonly answer: A;
}
/**
 * Where the receipts of a product are. `receiptsIn` makes one for a new table. A product that has kept them until now
 * writes these two functions for the table that it has, so what was stored stays readable.
 */
export interface Receipts<A, E = never, R = never> {
  readonly find: (id: string) => Effect.Effect<Receipt<A> | undefined, E, R>;
  /** In the same transaction as the change. A product whose change keeps its own ID does nothing here. */
  readonly keep: (id: string, receipt: Receipt<A>) => Effect.Effect<void, E, R>;
}

export interface Once<A, E, R> extends TransactionOptions {
  /**
   * The ID that the caller gave, with all that makes it theirs, such as `[organization, member, id]`. Without one, the
   * change just happens in a transaction.
   */
  readonly id: string | readonly string[] | undefined;
  /** What was asked. Give `printOf(request)`, or the digest that the product has stored until now. */
  readonly print: string;
  /**
   * The same ID with other content.
   * - `"refuse"`, for programs: `ChangeIdReused`, 409.
   * - `"new change"`, for agents. They give simple IDs such as undo-1, and use them again for something else.
   */
  readonly reused: "refuse" | "new change";
  readonly receipts: Receipts<A, E, R>;
}

/**
 * The ID, the change and its answer are saved together or not at all. Of two at the same moment, the second waits for
 * the first. A change that failed has no receipt, so it may be sent again.
 *
 *   once({ id: [org, me, changeId], print: printOf(input), reused: "refuse", receipts, lock: `board:${id}` }, change)
 */
export const once = <A, E, R, E2 = never, R2 = never>(
  { id, print, reused, receipts, ...options }: Once<A, E2, R2>,
  change: Effect.Effect<A, E, R>,
): Effect.Effect<
  A,
  Exclude<E | E2 | ChangeIdReused, SqlError.SqlError> | DatabaseError,
  R | R2 | Database
> =>
  Effect.flatMap(Database, (db) => {
    if (id === undefined) return db.transaction(change, options);
    const given = typeof id === "string" ? id : JSON.stringify(id);
    const key = reused === "refuse" ? given : printOf([given, print]);
    return db.transaction(
      Effect.gen(function* () {
        yield* db.lock(`once:${key}`);
        const receipt = yield* receipts.find(key);
        if (receipt && receipt.print !== print) return yield* new ChangeIdReused();
        if (receipt) return receipt.answer;
        const answer = yield* change;
        yield* receipts.keep(key, { print, answer });
        return answer;
      }),
      options,
    );
  });

function sorted(key: string, value: unknown) {
  const isLost =
    typeof value === "function" ||
    typeof value === "symbol" ||
    (typeof value === "number" && !Number.isFinite(value));
  if (isLost) throw new Error(`JSON cannot hold what is in \`${key}\`. Give plain data.`);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const fields = Object.entries(value);
  // A Map, a Set and the like look empty to JSON, so two that differ would have the same print.
  if (fields.length === 0 && Object.prototype.toString.call(value) !== "[object Object]")
    throw new Error(`JSON cannot hold what is in \`${key}\`. Give plain data.`);
  return Object.fromEntries(fields.sort(([a], [b]) => (a < b ? -1 : 1)));
}
/** A digest of data as JSON. The order of the fields does not matter. What JSON would lose is a defect. */
export const printOf = (data: unknown): string =>
  createHash("sha256")
    .update(JSON.stringify(data, sorted) ?? "")
    .digest("base64url");

/** A step for a product that has no table for receipts yet. */
export const ONCE_STEP = `
CREATE TABLE agent_receipts (
  scope text COLLATE "C" NOT NULL,
  id text COLLATE "C" NOT NULL,
  print text NOT NULL,
  answer text NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, id)
);
CREATE INDEX agent_receipts_at ON agent_receipts (at);
`;
/** Receipts in the table of `ONCE_STEP`. `scope` is the name of the action, so two actions never share an ID. */
export const receiptsIn = <A, Stored>(
  scope: string,
  answer: Schema.ConstraintCodec<A, Stored>,
): Receipts<A, DatabaseError, Database> => {
  const Kept = Schema.Struct({
    print: Schema.String,
    answer: Schema.fromJsonString(Schema.toCodecJson(answer)),
  });
  const encode = Schema.encodeEffect(Kept);
  return {
    find: (id) =>
      Effect.flatMap(Database, (db) =>
        db
          .rows(Kept)
          .one("SELECT print, answer FROM agent_receipts WHERE scope = $1 AND id = $2", [
            scope,
            id,
          ]),
      ),
    keep: (id, receipt) =>
      Effect.gen(function* () {
        const db = yield* Database;
        // An answer that does not fit its own schema is a mistake of ours.
        const kept = yield* Effect.orDie(encode(receipt));
        yield* db.run(
          "INSERT INTO agent_receipts (scope, id, print, answer) VALUES ($1, $2, $3, $4)",
          [scope, id, kept.print, kept.answer],
        );
      }),
  };
};
/** Forgets receipts after a time, so that the table does not grow for ever. Gives how many. */
export const forgetReceipts = (days: number) =>
  Effect.flatMap(Database, (db) =>
    db.run("DELETE FROM agent_receipts WHERE at < now() - make_interval(days => $1::int)", [days]),
  );
