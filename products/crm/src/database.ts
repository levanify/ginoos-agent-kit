import { existsSync } from "node:fs";
import {
  type Database as Postgres,
  openDatabase,
  type Sql,
  type Value,
} from "@agent-kit/database";
import { z } from "zod";
import { MIGRATIONS, ORGANIZATION, ROLE } from "./migrations.ts";
import { SQLITE } from "./sqlite.ts";

/**
 * SQL that names the organization it is about, which is always `$1`. The compiler refuses a statement that does
 * not. One that names it and still asks for others finds nothing, because of the rules in src/migrations.ts.
 */
type Scoped = `${string}organization${string}$1${string}`;

/** The rows of one organization. The values that are given stand in the text from `$2` on. */
export interface Rows {
  all<T extends object>(sql: Scoped, values?: readonly Value[]): Promise<T[]>;
  get<T extends object>(
    sql: Scoped,
    values?: readonly Value[],
  ): Promise<T | undefined>;
  /** Gives how many rows changed. */
  run(sql: Scoped, values?: readonly Value[]): Promise<number>;
}
/** There is no other way to read or change what is stored. */
export interface Organization {
  /**
   * Waits for nobody, and cannot write. Another request can write between two statements here, and the second one
   * then sees it.
   */
  read<T>(work: (rows: Rows) => Promise<T>): Promise<T>;
  /** All of it or nothing, one after the other in each organization. So what it read stays true until it ends. */
  write<T>(work: (rows: Rows) => Promise<T>): Promise<T>;
}

const rowsOf = (sql: Sql, organization: string): Rows => ({
  all: (text, values = []) => sql.all(text, [organization, ...values]),
  get: (text, values = []) => sql.one(text, [organization, ...values]),
  run: (text, values = []) => sql.run(text, [organization, ...values]),
});

interface Options {
  /** Most connections to a server. */
  pool?: number | undefined;
  /** Fills a new database on a server from the SQLite file of an earlier version. */
  file?: string | undefined;
  /** Starts from a copy that `copy` made. */
  start?: Blob | undefined;
}
export class Database {
  readonly #db: Postgres;
  private constructor(db: Postgres) {
    this.#db = db;
  }
  /** `url` is a server, a folder, `memory:` or the SQLite file of an earlier version. */
  static async open(url: string, { pool, file, start }: Options = {}) {
    return new Database(
      await openDatabase({
        url,
        name: "crm",
        migrations: MIGRATIONS,
        pool,
        start,
        sqlite: { ...SQLITE, file },
      }),
    );
  }
  /** The database that the settings name. A misspelled path makes no new one if `create` is false. */
  static async fromSettings({ create = true } = {}) {
    const { DATABASE_URL, DATABASE_POOL, SQLITE_FILE } = process.env;
    if (!DATABASE_URL) {
      const path = folder();
      if (!create && !existsSync(path))
        throw Error(`There is no database at ${path}`);
      return Database.open(path);
    }
    return Database.open(DATABASE_URL, {
      pool: DATABASE_POOL
        ? z.coerce.number().int().positive().parse(DATABASE_POOL)
        : undefined,
      file: SQLITE_FILE || undefined,
    });
  }
  of(organization: string): Organization {
    const as = (settings: Record<string, string> = {}) => ({
      role: ROLE,
      settings: { [ORGANIZATION]: organization, ...settings },
    });
    return {
      read: (work) =>
        this.#db.transaction((sql) => work(rowsOf(sql, organization)), {
          as: as({ transaction_read_only: "on" }),
        }),
      write: (work) =>
        this.#db.transaction((sql) => work(rowsOf(sql, organization)), {
          lock: `organization:${organization}`,
          as: as(),
        }),
    };
  }
  /** A copy of everything, only of a database that is not on a server. */
  copy() {
    return this.#db.copy();
  }
  close() {
    return this.#db.close();
  }
}

/** The file of versions before v0.4. */
const OLD = "data/crm.sqlite";
/**
 * Where the built-in database is. `CRM_DB` can still name the file of an earlier version. Its data moves into a folder
 * beside it, which is also found when somebody has removed the file since.
 */
function folder() {
  const moved = (path: string) => `${path}.postgres`;
  const path =
    process.env.CRM_DB ||
    ([OLD, moved(OLD)].some(existsSync) ? OLD : "data/crm");
  return !existsSync(path) && existsSync(moved(path)) ? moved(path) : path;
}
