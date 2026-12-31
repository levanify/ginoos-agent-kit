import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { builtIn, type Connection, type Driver, type Row, server, type Value } from "./driver.ts";
import { isSqlite, moveFrom, type SqliteSource } from "./sqlite.ts";

export type { Row, Value };

/** Values stand in the text as `$1`, `$2`. */
export interface Sql {
  all<T extends object = Row>(text: string, values?: readonly Value[]): Promise<T[]>;
  one<T extends object = Row>(text: string, values?: readonly Value[]): Promise<T | undefined>;
  /** Gives how many rows changed. */
  run(text: string, values?: readonly Value[]): Promise<number>;
}

export interface Transaction extends Sql {
  /** One more lock, like the option `lock`. Take several in the same order everywhere, or two wait for each other. */
  lock(name: string): Promise<void>;
}

/** Work as a role that the rules on rows hold for, with what those rules look at. */
export interface As {
  role: string;
  settings: Record<string, string>;
}
export interface TransactionOptions {
  /**
   * Transactions with the same name here run one after the other, on every server that shares the database. Use it
   * wherever what is written depends on what was read, such as `board:<id>`.
   */
  lock?: string;
  as?: As;
}
export interface Database extends Sql {
  /** All of it happens or nothing. Only use the `sql` it is given: anything else waits for another connection. */
  transaction<T>(work: (sql: Transaction) => Promise<T>, options?: TransactionOptions): Promise<T>;
  /** A copy of a built-in database, to keep or to start another one from. */
  copy(): Promise<Blob>;
  close(): Promise<void>;
}

export interface DatabaseOptions {
  /** `postgres://...`, a folder for the built-in one, `memory:`, or the SQLite file of an earlier version. */
  url: string;
  /** The product, in small letters. */
  name: string;
  /** Each runs once, in order. Add one at the end, and never change one that was released. */
  migrations: readonly string[];
  /** Most connections to a server at once. */
  pool?: number | undefined;
  /** Start a built-in database from a copy. */
  start?: Blob | undefined;
  /** How to take over the SQLite file of an earlier version. `file` is one to fill a new database on a server from. */
  sqlite?: (SqliteSource & { file?: string | undefined }) | undefined;
}

export async function openDatabase(options: DatabaseOptions): Promise<Database> {
  const { url, sqlite } = options;
  if (/^postgres(ql)?:\/\//.test(url))
    return open(server(url, options.pool ?? 5), options, sqlite?.file);
  if (url === "memory:" || url === ":memory:") return inMemory(options);
  const folder = `${url}.postgres`;
  // The old file may be thrown away once its data has moved.
  if (!existsSync(url) && existsSync(folder)) return open(await builtIn(folder), options);
  if (!(await isSqlite(url))) return open(await builtIn(url, options.start), options);
  if (!sqlite) throw new Error(`${url} is a SQLite file, and ${options.name} cannot take it over.`);
  if (!existsSync(folder)) {
    // Made under another name first, so that one that was interrupted is never taken for a complete one.
    const unfinished = `${folder}.unfinished`;
    await rm(unfinished, { recursive: true, force: true });
    await (await open(await builtIn(unfinished), options, url)).close();
    await rename(unfinished, folder);
  }
  return open(await builtIn(folder), options);
}

/** Making a new built-in database takes five times as long as copying one, and tests open many. */
const made = new Map<string, Promise<Blob>>();
async function inMemory(options: DatabaseOptions): Promise<Database> {
  if (options.start) return open(await builtIn(undefined, options.start), options);
  const key = JSON.stringify([options.name, options.migrations]);
  let copy = made.get(key);
  if (!copy) {
    copy = (async () => {
      const first = await open(await builtIn(undefined), options);
      return first.copy().finally(() => first.close());
    })();
    made.set(key, copy);
    copy.catch(() => made.delete(key));
  }
  return open(await builtIn(undefined, await copy), options);
}

async function open(driver: Driver, options: DatabaseOptions, file?: string): Promise<Database> {
  try {
    await migrate(driver, options, file);
  } catch (error) {
    await driver.close().catch(() => {});
    throw error;
  }
  const inside = new AsyncLocalStorage<{ over: boolean }>();
  const guard = () => {
    // The built-in database has one connection, so this would wait for itself. On a server it would not see what the
    // transaction wrote.
    if (inside.getStore()?.over === false)
      throw new Error("Inside a transaction, use the `sql` that it was given.");
  };
  return {
    ...sqlOver({
      query: (text, values) => {
        guard();
        return driver.query(text, values);
      },
    }),
    transaction: async (work, { lock, as } = {}) => {
      guard();
      const state = { over: false };
      try {
        return await driver.transaction(async (connection) => {
          const lockOn = async (name: string) => {
            await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [name]);
          };
          const settings = Object.entries({
            statement_timeout: "30s",
            lock_timeout: "20s",
            ...as?.settings,
            ...(as && { role: roleName(as.role) }),
          });
          // In one statement, because each one is a trip to the server.
          const each = settings.map((_, i) => `set_config($${2 * i + 1}, $${2 * i + 2}, true)`);
          await connection.query(`SELECT ${each.join(", ")}`, settings.flat());
          if (lock !== undefined) await lockOn(lock);
          return inside.run(state, () => work({ ...sqlOver(connection), lock: lockOn }));
        });
      } finally {
        state.over = true;
      }
    },
    copy: () => driver.copy(),
    close: () => driver.close(),
  };
}

const sqlOver = (connection: Pick<Connection, "query">): Sql => ({
  all: async <T extends object>(text: string, values?: readonly Value[]) =>
    (await connection.query(text, values)).rows as T[],
  one: async <T extends object>(text: string, values?: readonly Value[]) =>
    (await connection.query(text, values)).rows[0] as T | undefined,
  run: async (text, values) => (await connection.query(text, values)).count,
});

/** In one transaction with what is taken over, so a database is never half made. */
async function migrate(
  driver: Driver,
  { name, migrations, sqlite }: DatabaseOptions,
  file: string | undefined,
): Promise<void> {
  await driver.transaction(async (connection) => {
    // Several servers may start at once: the first one migrates, and the others wait here.
    await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `migrate:${name}`,
    ]);
    await connection.script(
      "CREATE TABLE IF NOT EXISTS schema_version (product text NOT NULL, version integer NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (product, version))",
    );
    const { rows } = await connection.query(
      "SELECT product, max(version) AS version FROM schema_version GROUP BY product",
    );
    const other = rows.find((row) => row.product !== name);
    if (other)
      throw new Error(
        `This is the database of ${String(other.product)}. Give ${name} one of its own.`,
      );
    const done = Number(rows[0]?.version ?? 0);
    if (done > migrations.length)
      throw new Error(
        `The database is at version ${done}, and this ${name} knows ${migrations.length}. Install the newer version again.`,
      );
    for (const [index, step] of migrations.entries()) {
      if (index < done) continue;
      await connection.script(step);
      await connection.query("INSERT INTO schema_version (product, version) VALUES ($1, $2)", [
        name,
        index + 1,
      ]);
    }
    if (done > 0 || file === undefined) return;
    if (!sqlite) throw new Error(`${name} cannot take over a SQLite file.`);
    const moved = await moveFrom(file, sqlite, connection);
    // Not to the standard output, which is the connection itself in an MCP server over stdio.
    console.error(`Moved ${moved.rows} rows from ${file} to Postgres. The file stays as it was.`);
    if (moved.replaced)
      console.error(
        `Postgres refuses the character 0 in text. It was replaced in ${moved.replaced} places.`,
      );
  });
}

const roleName = (role: string) => {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(role)) throw new Error(`Not the name of a role: ${role}`);
  return role;
};

/**
 * The start of a migration that makes rules on rows: a role that they hold for, which nobody signs in as. Roles belong
 * to the whole server, so all databases of one product there need the same login.
 */
export const roleStep = (role: string) => `
DO $$ BEGIN
  -- Other databases may make the same role right now. Then this waits for them, fails, and finds it there.
  FOR attempt IN 1..20 LOOP
    BEGIN
      IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${roleName(role)}') THEN
        CREATE ROLE ${role} NOLOGIN;
      END IF;
      IF NOT pg_has_role(current_user, '${role}', 'SET') THEN
        EXECUTE format('GRANT ${role} TO %I', current_user);
      END IF;
      RETURN;
    EXCEPTION
      WHEN duplicate_object OR unique_violation OR internal_error THEN PERFORM pg_sleep(0.05);
      WHEN insufficient_privilege THEN
        RAISE EXCEPTION 'This login may not make or use the role ${role}. It needs CREATEROLE, and all databases of one product on a server need the same login.';
    END;
  END LOOP;
  RAISE EXCEPTION 'The role ${role} could not be made.';
END $$;
GRANT USAGE ON SCHEMA public TO ${role};
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role};
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${role};
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role};
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role};
REVOKE ALL ON schema_version FROM ${role};
`;
