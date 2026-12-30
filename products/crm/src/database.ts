import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import {
  backup,
  DatabaseSync,
  type SQLInputValue,
  type SQLOutputValue,
} from "node:sqlite";
import { MIGRATIONS } from "./migrations.ts";

export const dbPath = () => process.env.CRM_DB ?? "data/crm.sqlite";

/** SQL that names the organization it is about. The compiler refuses a statement that does not. */
type Scoped = `${string}:organization${string}`;
type Values = Record<string, SQLInputValue>;
type Found = Record<string, SQLOutputValue>;

/** The rows of one organization. There is no other way to read or change what is stored. */
export interface Rows {
  all(sql: Scoped, values?: Values): Found[];
  get(sql: Scoped, values?: Values): Found | undefined;
  /** Gives how many rows changed. */
  run(sql: Scoped, values?: Values): number;
}

export class Database {
  #db: DatabaseSync;
  /** Creates the file if there is none, and brings an older one up to date. */
  constructor(path: string) {
    if (path !== ":memory:")
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;");
      this.transaction("write", () => this.#migrate());
    } catch (error) {
      this.close();
      throw error;
    }
  }
  #migrate() {
    const version = Number(
      this.#db.prepare("PRAGMA user_version").get()?.user_version,
    );
    if (version > MIGRATIONS.length)
      throw Error("A newer version of CRM made this database. Update CRM.");
    for (const step of MIGRATIONS.slice(version)) this.#db.exec(step);
    this.#db.exec(`PRAGMA user_version=${MIGRATIONS.length}`);
  }
  of(organization: string): Rows {
    const values = (given?: Values) => ({ ...given, organization });
    return {
      all: (sql, given) => this.#db.prepare(sql).all(values(given)),
      get: (sql, given) => this.#db.prepare(sql).get(values(given)),
      run: (sql, given) =>
        Number(this.#db.prepare(sql).run(values(given)).changes),
    };
  }
  /** All of it or nothing. A write waits until no other process writes. */
  transaction<T>(kind: "read" | "write", work: () => T): T {
    this.#db.exec(kind === "write" ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const result = work();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
      throw error;
    }
  }
  close() {
    this.#db.close();
  }
}

/** Copies a database that may be in use to a new file, as it is and without a migration. */
export async function snapshot(path: string, target: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    closeSync(openSync(target, "wx", 0o600));
    await backup(db, target);
  } finally {
    db.close();
  }
  const copy = new DatabaseSync(target, { readOnly: true });
  try {
    if (copy.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok")
      throw Error("Backup failed integrity check");
  } finally {
    copy.close();
  }
}
