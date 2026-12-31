/** Two ways to run Postgres, a server or built into this process, that answer the same. */
import { PGlite, type PGliteOptions, type Transaction } from "@electric-sql/pglite";
import pg from "pg";
import { hold } from "./hold.ts";

export type Value =
  string | number | bigint | boolean | null | Date | Uint8Array | string[] | number[];
/** For the built-in database. On a server, a migration makes them. */
export type Extensions = NonNullable<PGliteOptions["extensions"]>;
export type Row = Record<string, unknown>;
export interface Answer {
  rows: Row[];
  count: number;
}
export interface Connection {
  query(text: string, values?: readonly Value[]): Promise<Answer>;
  /** Several statements at once, without values. */
  script(text: string): Promise<void>;
}
/** A transaction that has begun. The first of its three ends counts, and the others then do nothing. */
export interface Open extends Connection {
  /** Fails if Postgres took back what was done, because a statement had failed and somebody went on. */
  commit(): Promise<void>;
  /** Never fails. A connection that does not answer within a few seconds is thrown away, which takes back the same. */
  rollback(): Promise<void>;
}
export interface Driver extends Connection {
  /** Milliseconds that one statement may take. */
  readonly longest: number;
  begin(): Promise<Open>;
  transaction<T>(work: (connection: Connection) => Promise<T>): Promise<T>;
  /** A copy of all files of the built-in database. */
  copy(): Promise<Blob>;
  close(): Promise<void>;
}

// COUNT gives a bigint, and SUM of those a numeric. Both drivers would give text or a BigInt for some.
const { BYTEA, INT8, NUMERIC } = pg.types.builtins;
const types: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === INT8 || oid === NUMERIC
      ? Number
      : pg.types.getTypeParser(oid, format)) as pg.CustomTypesConfig["getTypeParser"],
};

/** Postgres refuses the character 0 in text, and people can send it. What it takes instead stands for a character that is unknown. */
export const withoutZero = (text: string) => text.replaceAll("\0", "\uFFFD");
const isTexts = (list: string[] | number[]): list is string[] => typeof list[0] === "string";
const allowed = (value: Value): Value => {
  if (typeof value === "string") return withoutZero(value);
  return Array.isArray(value) && isTexts(value) ? value.map(withoutZero) : value;
};

const LONGEST_ROLLBACK = 3000;
const A_MINUTE = 60_000;
/** A clock that is set to more than this rings at once. */
const LONGEST_CLOCK = 2 ** 31 - 1;
/** Gives what stops the clock. */
export function after(milliseconds: number, then: () => void): () => void {
  const late = setTimeout(then, milliseconds);
  late.unref();
  return () => clearTimeout(late);
}
export const GIVEN_UP =
  "Nothing was saved. A statement in this transaction failed before, and Postgres then takes back all of it.";

export function server(url: string, max: number, limit = A_MINUTE): Driver {
  const longest = Math.min(limit, LONGEST_CLOCK);
  // Limits on time are set inside each transaction. As settings of a connection, a pooler such as PgBouncer refuses them.
  const pool = new pg.Pool({
    connectionString: url,
    max,
    types,
    connectionTimeoutMillis: 10_000,
    query_timeout: longest,
  });
  // A connection that drops while idle is replaced on the next query. Unhandled, its error would end the process.
  pool.on("error", (error) => console.error(`Postgres connection lost: ${error.message}`));
  // One that drops while busy fails its query, and that is where it is dealt with.
  pool.on("connect", (client) => client.on("error", () => {}));
  const over = (client: pg.Pool | pg.PoolClient): Connection => ({
    async query(text, values) {
      const { rows, rowCount } = await client.query<Row>(text, values?.map(allowed));
      return { rows, count: rowCount ?? 0 };
    },
    async script(text) {
      await client.query(text);
    },
  });
  const begin = async (): Promise<Open> => {
    const client = await pool.connect();
    let isOpen = true;
    const release = (broken?: Error) => {
      if (isOpen) client.release(broken);
      isOpen = false;
    };
    const rollback = async () => {
      if (!isOpen) return;
      const late = setTimeout(() => release(new Error("ROLLBACK took too long")), LONGEST_ROLLBACK);
      try {
        await client.query("ROLLBACK");
        release();
      } catch (error) {
        release(error as Error);
      } finally {
        clearTimeout(late);
      }
    };
    try {
      await client.query("BEGIN");
    } catch (error) {
      await rollback();
      throw error;
    }
    return {
      ...over(client),
      rollback,
      async commit() {
        if (!isOpen) return;
        try {
          // What a server answers when a statement had failed. It is no error to it.
          if ((await client.query("COMMIT")).command === "ROLLBACK") throw new Error(GIVEN_UP);
        } catch (error) {
          await rollback();
          throw error;
        }
        release();
      },
    };
  };
  return {
    ...over(pool),
    longest,
    begin,
    async transaction(work) {
      const open = await begin();
      let result: Awaited<ReturnType<typeof work>>;
      try {
        result = await work(open);
      } catch (error) {
        await open.rollback();
        throw error;
      }
      await open.commit();
      return result;
    },
    copy: () => Promise.reject(new Error("Use pg_dump to copy a database that is on a server.")),
    close: () => pool.end(),
  };
}

export interface BuiltInOptions {
  start?: Blob | undefined;
  extensions?: Extensions | undefined;
  /** Keeps other processes out of the folder, and gives what lets go of it. */
  hold?: ((folder: string) => Promise<() => void | Promise<void>>) | undefined;
  longest?: number | undefined;
}
/** `folder` is undefined for a database that ends with the process. */
export async function builtIn(
  folder: string | undefined,
  { start, extensions, hold: own = hold, longest = A_MINUTE }: BuiltInOptions = {},
): Promise<Driver> {
  const release = folder === undefined ? () => {} : await own(folder);
  const db = await PGlite.create({
    ...(folder !== undefined && { dataDir: folder }),
    ...(start && { loadDataDir: start }),
    ...(extensions && { extensions }),
    parsers: {
      [INT8]: Number,
      [NUMERIC]: Number,
      [BYTEA]: (hex: string) => new Uint8Array(Buffer.from(hex.slice(2), "hex")),
    },
    // Its own way makes a string for each byte. A file of 128 MB then takes all memory of the process.
    serializers: {
      [BYTEA]: (bytes: Uint8Array | string) =>
        typeof bytes === "string"
          ? bytes
          : `\\x${Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("hex")}`,
    },
  }).catch(async (error: unknown) => {
    await release();
    throw error;
  });
  const over = (client: Pick<Transaction, "query" | "exec">): Connection => ({
    async query(text, values) {
      const { rows, affectedRows } = await client.query<Row>(text, values?.map(allowed));
      // Unlike a server, it says that a SELECT affected no rows.
      return { rows, count: Math.max(affectedRows ?? 0, rows.length) };
    },
    async script(text) {
      await client.exec(text);
    },
  });
  return {
    ...over(db),
    longest: Math.min(longest, LONGEST_CLOCK),
    begin: () =>
      new Promise((resolve, reject) => {
        let end = (_: "commit" | "rollback") => {};
        const ended = new Promise<"commit" | "rollback">((resolve) => {
          end = resolve;
        });
        // PGlite only has transactions around a function. This one waits until somebody says how it ends.
        const all = db.transaction(async (client) => {
          const finish = (how: "commit" | "rollback") => {
            end(how);
            return all;
          };
          resolve({
            ...over(client),
            commit: () => finish("commit"),
            rollback: () => finish("rollback").catch(() => {}),
          });
          if ((await ended) === "rollback") await client.rollback();
        });
        all.catch(reject);
      }),
    transaction: (work) => db.transaction((client) => work(over(client))),
    copy: () => db.dumpDataDir("none"),
    close: () => db.close().finally(release),
  };
}
