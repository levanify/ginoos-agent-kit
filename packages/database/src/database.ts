import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, openAsBlob } from "node:fs";
import { link, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  allowed,
  BUSY,
  type BuiltInOptions,
  between,
  builtIn,
  type Connection,
  closed,
  type Driver,
  type Extensions,
  type Row,
  server,
  Turns,
  type Value,
  type Answer,
} from "./driver.ts";
import { isSqlite, moveFrom, type SqliteSource } from "./sqlite.ts";
import { after } from "./waiting.ts";

export type { Extensions, Row, Value };

export interface Rows<T> {
  rows: T[];
  count: number;
}
/** Values stand in the text as `$1`, `$2`. */
export interface Sql {
  all<T extends object = Row>(text: string, values?: readonly Value[]): Promise<T[]>;
  one<T extends object = Row>(text: string, values?: readonly Value[]): Promise<T | undefined>;
  /** Gives how many rows changed. */
  run(text: string, values?: readonly Value[]): Promise<number>;
  /** Both from one statement, such as `UPDATE … RETURNING`. */
  query<T extends object = Row>(text: string, values?: readonly Value[]): Promise<Rows<T>>;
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
  /**
   * Milliseconds that one waits for a connection while all of them are in use. Ten seconds if not given, and
   * `Infinity` is as long as it takes. A server that does not answer fails after ten seconds in any case. The built-in
   * database has one connection and no such limit.
   */
  patience?: number | undefined;
  /**
   * Milliseconds that one statement may take, also in a migration. A minute if not given. In a transaction,
   * `statement_timeout` is 30 seconds, and the settings of `as` can change that.
   */
  longest?: number | undefined;
  /** Start a built-in database from a copy. */
  start?: Blob | undefined;
  /** How to take over the SQLite file of an earlier version. `file` is one to fill a new database on a server from. */
  sqlite?: (SqliteSource & { file?: string | undefined }) | undefined;
  /** What the built-in database needs besides Postgres, such as `{ vector }` from `@electric-sql/pglite-pgvector`. */
  extensions?: Extensions | undefined;
  /**
   * For a product that counted its steps in a table of its own before it used this package: that table, with the columns
   * `version` and `at`, and the number of the lock that it took. Older versions of the product then still understand
   * it, and a database that is too new is refused in the words that these products had.
   */
  versions?: { table: string; lock: number } | undefined;
  /** Such a product may also have its own way to keep other processes out of the folder. */
  hold?: BuiltInOptions["hold"];
}

export async function openDatabase(options: DatabaseOptions): Promise<Database> {
  const { url, sqlite } = options;
  if (/^postgres(ql)?:\/\//.test(url))
    return open(
      server(url, options.pool ?? 5, options.longest, options.patience),
      options,
      sqlite?.file,
    );
  if (url === "memory:" || url === ":memory:") return inMemory(options);
  const folder = `${url}.postgres`;
  const { start, ...how } = options;
  // The old file may be thrown away once its data has moved.
  if (!existsSync(url) && existsSync(folder)) return open(await builtIn(folder, how), options);
  if (!(await isSqlite(url))) return open(await builtIn(url, { ...how, start }), options);
  if (!sqlite) throw new Error(`${url} is a SQLite file, and ${options.name} cannot take it over.`);
  if (!existsSync(folder)) {
    // Made under another name first, so that one that was interrupted is never taken for a complete one.
    const unfinished = `${folder}.unfinished`;
    await rm(unfinished, { recursive: true, force: true });
    await (await open(await builtIn(unfinished, how), options, url)).close();
    await rename(unfinished, folder);
  }
  return open(await builtIn(folder, how), options);
}

/** Making a new built-in database takes five times as long as copying one, and tests open many. */
const made = new Map<string, Promise<Blob>>();
/** Where one run of tests keeps the copies for all of its files. `guard` of `@miso-agent-stack/testing` says it. */
const COPIES = Symbol.for("agent-kit.test-copies");
async function sharedCopy(key: string, make: () => Promise<Blob>): Promise<Blob> {
  const folder: unknown = Reflect.get(globalThis, COPIES);
  if (typeof folder !== "string") return make();
  const file = join(folder, createHash("sha256").update(key).digest("hex"));
  if (!existsSync(file)) {
    const mine = `${file}.${randomUUID()}`;
    await writeFile(mine, (await make()).stream());
    // Several may make one at the same moment. The first stays, because whoever has opened it goes on reading it.
    await link(mine, file).catch((error: unknown) => {
      if (!existsSync(file)) throw error;
    });
    await rm(mine);
  }
  return openAsBlob(file);
}
async function inMemory(options: DatabaseOptions): Promise<Database> {
  const { start, extensions, longest, name, migrations } = options;
  if (start) return open(await builtIn(undefined, { start, extensions, longest }), options);
  const key = JSON.stringify([name, migrations, Object.keys(extensions ?? {})]);
  let copy = made.get(key);
  if (!copy) {
    copy = sharedCopy(key, async () => {
      const first = await open(await builtIn(undefined, { extensions, longest }), options);
      return first.copy().finally(() => first.close());
    });
    made.set(key, copy);
    copy.catch(() => made.delete(key));
  }
  return open(await builtIn(undefined, { start: await copy, extensions, longest }), options);
}

async function open(given: Driver, options: DatabaseOptions, file?: string): Promise<Database> {
  const driver = between.wrap?.(given) ?? given;
  try {
    await migrate(driver, options, file);
  } catch (error) {
    await driver.close().catch(() => {});
    throw error;
  }
  const inside = new AsyncLocalStorage<{ over: boolean }>();
  const handle: Handle = {
    driver,
    isInside: () => false,
    async lend(connection, as, work, { signal, later }) {
      const state = { over: false };
      const isClosed = () => state.over || signal?.aborted === true;
      const mine: Connection = {
        query: (text, values) =>
          isClosed() ? Promise.reject(closed()) : connection.query(text, values),
        script: (text) => (isClosed() ? Promise.reject(closed()) : connection.script(text)),
      };
      const turns = new Turns();
      const query: Connection["query"] = async (text, values) => {
        let given = values;
        for (let wait = turns.wait(0); wait; wait = turns.wait(0)) {
          given = given?.map(allowed);
          await inTime(wait, driver.longest);
        }
        return mine.query(text, given);
      };
      const sql: Transaction = { ...sqlOver({ query }), lock: (name) => lockOn({ query }, name) };
      lent.set(sql, { connection: mine, as, turns, later });
      try {
        return await inside.run(state, () => work(sql));
      } finally {
        state.over = true;
        lent.delete(sql);
      }
    },
  };
  const guard = () => {
    // The built-in database has one connection, so this would wait for itself. On a server it would not see what the
    // transaction wrote.
    if (inside.getStore()?.over === false || handle.isInside())
      throw new Error("Inside a transaction, use the `sql` that it was given.");
  };
  const db: Database = {
    ...sqlOver({
      query: (text, values) => {
        guard();
        return driver.query(text, values);
      },
    }),
    transaction: async (work, { lock, as } = {}) => {
      guard();
      const later: Later = [];
      const [text, values] = settingsOf(as);
      const result = await driver.transaction(async (connection) => {
        await connection.query(text, values);
        if (lock !== undefined) await lockOn(connection, lock);
        return handle.lend(connection, as, work, { later });
      });
      for (const each of later) await each();
      return result;
    },
    copy: () => driver.copy(),
    close: () => driver.close(),
  };
  handles.set(db, handle);
  return db;
}

/** What the Effect entry needs to use the same open database. It is not public. */
export interface Handle {
  driver: Driver;
  /** Whether the code that runs now is in a transaction of the Effect entry. That entry sets it. */
  isInside: () => boolean;
  /** Lets promise code use a transaction that is open, and nothing else until it is done. */
  lend<T>(
    connection: Connection,
    as: As | undefined,
    work: (sql: Transaction) => Promise<T>,
    /** `signal` ends it before the work does. `later` gets what waits for the commit. */
    how: { signal?: AbortSignal; later: Later },
  ): Promise<T>;
}
/** What new code in this transaction wants to do once all of it is saved. None of it fails. */
export type Later = (() => Promise<void>)[];
interface Lent {
  connection: Connection;
  as: As | undefined;
  turns: Turns;
  later: Later;
}
const handles = new WeakMap<Database, Handle>();
export const handleOf = (db: Database) => handles.get(db);
/** Transactions that promise code uses now, and what they run on. */
const lent = new WeakMap<Transaction, Lent>();
export const lentTo = (sql: Transaction) => lent.get(sql);

export const LOCK = "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))";
export const lockOn = async (connection: Pick<Connection, "query">, name: string) => {
  await connection.query(LOCK, [name]);
};
/** Limits on time, and whose rows a transaction may see. In one statement, because each one is a trip to the server. */
export function settingsOf(as: As | undefined): [text: string, values: string[]] {
  const settings = Object.entries({
    statement_timeout: "30s",
    lock_timeout: "20s",
    ...as?.settings,
    ...(as && { role: roleName(as.role) }),
  });
  const each = settings.map((_, i) => `set_config($${2 * i + 1}, $${2 * i + 2}, true)`);
  return [`SELECT ${each.join(", ")}`, settings.flat()];
}

function inTime(wait: Promise<void>, longest: number): Promise<void> {
  let stop = () => {};
  const late = new Promise<void>((_, reject) => {
    stop = after(longest, () => reject(new Error(BUSY)));
  });
  return Promise.race([wait, late]).finally(stop);
}
/** The caller of `sql` says what the columns hold. Who wants them checked reads with a schema. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a driver knows nothing of the types of a query
export const rowsAs = <T extends object>(answer: Answer) => answer as Rows<T>;
const sqlOver = (connection: Pick<Connection, "query">): Sql => ({
  all: async <T extends object>(text: string, values?: readonly Value[]) =>
    rowsAs<T>(await connection.query(text, values)).rows,
  one: async <T extends object>(text: string, values?: readonly Value[]) =>
    rowsAs<T>(await connection.query(text, values)).rows[0],
  run: async (text, values) => (await connection.query(text, values)).count,
  query: async <T extends object>(text: string, values?: readonly Value[]) =>
    rowsAs<T>(await connection.query(text, values)),
});

/** In one transaction with what is taken over, so a database is never half made. */
async function migrate(
  driver: Driver,
  { name, migrations, sqlite, versions }: DatabaseOptions,
  file: string | undefined,
): Promise<void> {
  await driver.transaction(async (connection) => {
    // Several servers may start at once: the first one migrates, and the others wait here.
    const { done, note } = await (versions
      ? stepsIn(connection, versions)
      : stepsOf(connection, name));
    if (done > migrations.length)
      throw new Error(
        versions
          ? `The database is at version ${done}, newer than this program (${migrations.length}). Upgrade agent-${name}.`
          : `The database is at version ${done}, and this ${name} knows ${migrations.length}. Install the newer version again.`,
      );
    for (const [index, step] of migrations.entries()) {
      if (index < done) continue;
      await connection.script(step);
      await note(index + 1);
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

/** The first statement takes the lock: several servers may start at once, and all but one wait there. */
async function stepsOf(connection: Connection, name: string) {
  await lockOn(connection, `migrate:${name}`);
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
  return {
    done: Number(rows[0]?.version ?? 0),
    note: (version: number) =>
      connection.query("INSERT INTO schema_version (product, version) VALUES ($1, $2)", [
        name,
        version,
      ]),
  };
}
async function stepsIn(connection: Connection, { table, lock }: { table: string; lock: number }) {
  if (!/^[a-z][a-z0-9_]{0,62}$/.test(table)) throw new Error(`Not the name of a table: ${table}`);
  await connection.query("SELECT pg_advisory_xact_lock($1)", [lock]);
  await connection.script(
    `CREATE TABLE IF NOT EXISTS ${table} (version int PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())`,
  );
  const { rows } = await connection.query(`SELECT max(version) AS version FROM ${table}`);
  return {
    done: Number(rows[0]?.version ?? 0),
    note: (version: number) =>
      connection.query(`INSERT INTO ${table} (version) VALUES ($1)`, [version]),
  };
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
  -- Other databases may make the same role right now. Then this waits for them, fails, and finds it there. For a moment
  -- it may also find the role without the right to it, because Postgres shows the one before the other.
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
        IF attempt < 20 THEN PERFORM pg_sleep(0.05); CONTINUE; END IF;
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
