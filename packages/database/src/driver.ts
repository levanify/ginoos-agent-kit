/** Two ways to run Postgres, a server or built into this process, that answer the same. */
import { PGlite, type Transaction } from "@electric-sql/pglite";
import pg from "pg";
import { hold } from "./hold.ts";

export type Value = string | number | bigint | boolean | null | Date | Uint8Array | string[];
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
export interface Driver extends Connection {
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
const allowed = (value: Value): Value =>
  typeof value === "string"
    ? withoutZero(value)
    : Array.isArray(value)
      ? value.map(withoutZero)
      : value;

export function server(url: string, max: number): Driver {
  // Limits on time are set inside each transaction. As settings of a connection, a pooler such as PgBouncer refuses them.
  const pool = new pg.Pool({
    connectionString: url,
    max,
    types,
    connectionTimeoutMillis: 10_000,
    query_timeout: 60_000,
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
  return {
    ...over(pool),
    async transaction(work) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query("BEGIN");
        const result = await work(over(client));
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch((failure: Error) => {
          broken = failure;
        });
        throw error;
      } finally {
        client.release(broken);
      }
    },
    copy: () => Promise.reject(new Error("Use pg_dump to copy a database that is on a server.")),
    close: () => pool.end(),
  };
}

/** `folder` is undefined for a database that ends with the process. */
export async function builtIn(folder: string | undefined, start?: Blob): Promise<Driver> {
  const release = folder === undefined ? async () => {} : await hold(folder);
  const db = await PGlite.create({
    ...(folder !== undefined && { dataDir: folder }),
    ...(start && { loadDataDir: start }),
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
    transaction: (work) => db.transaction((client) => work(over(client))),
    copy: () => db.dumpDataDir("none"),
    close: () => db.close().finally(release),
  };
}
