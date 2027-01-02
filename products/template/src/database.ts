/** The only way to the rows. A statement that does not say whose rows it means does not compile. */
import type { Database, DatabaseError, Value } from "@miso-agent-stack/database/effect";
import type { Effect, Schema } from "effect";

/** SQL about one organization, which is `$1`. */
type InOrganization = `${string}organization${string}$1${string}`;
/** SQL about one note in it, which is `$2`: a condition, or the columns and values of a new row. */
type InNote =
  | `${string}organization${string}$1${string}note${string}$2${string}`
  | `${string}organization${string}note${string}$1${string}$2${string}`;

type Row = Schema.ConstraintDecoder<unknown>;
/** The other values start after those that say whose rows they are. */
export interface Rows<Sql extends string> {
  readonly all: <S extends Row>(
    row: S,
    sql: Sql,
    ...values: Value[]
  ) => Effect.Effect<S["Type"][], DatabaseError>;
  readonly one: <S extends Row>(
    row: S,
    sql: Sql,
    ...values: Value[]
  ) => Effect.Effect<S["Type"] | undefined, DatabaseError>;
  /** Gives how many rows changed. */
  readonly run: (sql: Sql, ...values: Value[]) => Effect.Effect<number, DatabaseError>;
}
export type NoteRows = Rows<InNote>;

export function rowsIn(db: Database["Service"]) {
  const rows = <Sql extends string>(...whose: string[]): Rows<Sql> => ({
    all: (row, sql, ...values) => db.rows(row).all(sql, [...whose, ...values]),
    one: (row, sql, ...values) => db.rows(row).one(sql, [...whose, ...values]),
    run: (sql, ...values) => db.run(sql, [...whose, ...values]),
  });
  return {
    of: (organization: string) => rows<InOrganization>(organization),
    about: (organization: string, note: string): NoteRows => rows(organization, note),
  };
}
