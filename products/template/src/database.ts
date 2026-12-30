/** The only way to the rows. A statement that does not say whose rows it means does not compile. */
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from "node:sqlite";
import { fold } from "./model.ts";
import { STEPS } from "./schema.ts";

/** SQL about one organization, and SQL about one note in it. */
type InOrganization = `${string}:organization${string}`;
type InNote = `${string}:organization${string}:note${string}`;
type Values = Record<string, SQLInputValue>;
type Row = Record<string, SQLOutputValue>;

export interface Rows<Sql extends string> {
  all(sql: Sql, values?: Values): Row[];
  get(sql: Sql, values?: Values): Row | undefined;
  /** Gives how many rows changed. */
  run(sql: Sql, values?: Values): number;
}
export type NoteRows = Rows<InNote>;

export function openDatabase(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL");
  db.function("fold", { deterministic: true }, (text) => fold(String(text)));
  try {
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }
  function rows<Sql extends string>(whose: Values): Rows<Sql> {
    return {
      all: (sql, values) => db.prepare(sql).all({ ...values, ...whose }),
      get: (sql, values) => db.prepare(sql).get({ ...values, ...whose }),
      run: (sql, values) => Number(db.prepare(sql).run({ ...values, ...whose }).changes),
    };
  }
  return {
    of: (organization: string) => rows<InOrganization>({ organization }),
    about: (organization: string, note: string): NoteRows => rows({ organization, note }),
    transaction: <T>(work: () => T) => transaction(db, work),
    /** Throws if the database cannot be read. */
    check: () => void db.prepare("SELECT 1 FROM notes LIMIT 1").get(),
    close: () => db.close(),
  };
}

/** Saves all that `work` did, or nothing. */
function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

/** Takes a database to the last step. `user_version` counts the steps that it has had. */
export function migrate(db: DatabaseSync, steps = STEPS) {
  // SQLite rebuilds a table that others refer to only while this is off. The result is checked instead.
  db.exec("PRAGMA foreign_keys=OFF");
  try {
    transaction(db, () => {
      const done = Number(db.prepare("PRAGMA user_version").get()?.user_version);
      if (done > steps.length) throw Error("A newer version made this database. Update this server.");
      for (const step of steps.slice(done)) db.exec(step);
      if (db.prepare("PRAGMA foreign_key_check").get()) throw Error("A step leaves broken references.");
      db.exec(`PRAGMA user_version=${steps.length}`);
    });
  } finally {
    db.exec("PRAGMA foreign_keys=ON");
  }
}
