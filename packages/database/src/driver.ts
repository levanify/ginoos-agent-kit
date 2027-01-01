/** Two ways to run Postgres, a server or built into this process, that answer the same. */
import { PGlite, type Transaction } from "@electric-sql/pglite";
import pg from "pg";
import { hold } from "./hold.ts";
import { keep } from "./keep.ts";
import { LONGEST_CLOCK, Places, type Wait, waitedTooLong } from "./waiting.ts";

export type Value =
  | string
  | number
  | bigint
  | boolean
  | null
  | Date
  | Uint8Array
  | string[]
  | number[];
/**
 * Extensions of the built-in database, such as `{ vector }`. On a server, a migration makes them. Not the type of
 * PGlite: its declarations have errors in a program without `skipLibCheck`, and those of every product lead to ours.
 */
export interface Extensions {
  readonly [name: string]:
    | URL
    | {
        readonly name: string;
        // A method, so that an extension may ask for the exact type of the database.
        setup(database: object, options: unknown, clientOnly?: boolean): Promise<ExtensionParts>;
      };
}
interface ExtensionParts {
  emscriptenOpts?: unknown;
  namespaceObj?: unknown;
  bundlePath?: URL;
  sharedPreloadLibraries?: string[];
  init?: () => Promise<void>;
  close?: () => Promise<void>;
}
export type Row = Record<string, unknown>;
export interface Answer {
  rows: Row[];
  count: number;
}
export interface Connection {
  /** `wait` is for a connection that has to be found first. In a transaction there is one. */
  query(text: string, values?: readonly Value[], wait?: Wait): Promise<Answer>;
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
  begin(wait?: Wait): Promise<Open>;
  transaction<T>(work: (connection: Connection) => Promise<T>): Promise<T>;
  /** A copy of all files of the built-in database. */
  copy(): Promise<Blob>;
  close(): Promise<void>;
}
/** Where a test gets between a product and its database. Only `testing.ts` sets it, and nothing that ships loads that. */
export const between: { wrap?: (driver: Driver) => Driver } = {};

// COUNT gives a bigint, and SUM of those a numeric. Both drivers would give text or a BigInt for some.
const { BYTEA, INT8, NUMERIC } = pg.types.builtins;
const types: pg.CustomTypesConfig = {
  getTypeParser: (oid: number, format?: "text" | "binary"): ((value: string) => unknown) =>
    // oxlint-disable-next-line typescript/no-unsafe-return -- `pg` gives this as an `any`
    oid === INT8 || oid === NUMERIC ? Number : pg.types.getTypeParser(oid, format),
};

/** Postgres refuses the character 0 in text, and people can send it. What it takes instead stands for a character that is unknown. */
export const withoutZero = (text: string) => text.replaceAll("\0", "\uFFFD");
const isTexts = (list: string[] | number[]): list is string[] => typeof list[0] === "string";
/** What Postgres takes, as it is at this moment: the caller may change it before it is sent. */
export const allowed = (value: Value): Value => {
  if (typeof value === "string") return withoutZero(value);
  if (value instanceof Uint8Array) return keep(value);
  if (value instanceof Date) return new Date(value);
  if (!Array.isArray(value)) return value;
  return isTexts(value) ? value.map(withoutZero) : [...value];
};

const LONGEST_ROLLBACK = 3000;
const A_MINUTE = 60_000;
export const BUSY =
  "The database was busy for too long. Code in a transaction may be waiting for itself.";
/** What the built-in database says by itself. On a server the connection belongs to somebody else by then. */
export const closed = () => new Error("Transaction is closed");

/**
 * Whose turn it is in one transaction. A part of it that can be taken back alone is open until it ends, and a statement
 * from outside that part would be taken back with it. So such a statement waits.
 */
export class Turns {
  #depth = 0;
  readonly #waiting: (() => void)[] = [];
  /** Undefined if code that is this deep may go now. If not, ask again afterwards. */
  wait(depth: number): Promise<void> | undefined {
    if (this.#depth <= depth) return undefined;
    return new Promise((resolve) => this.#waiting.push(resolve));
  }
  /** How many parts are open now, one inside the other. */
  set(depth: number): void {
    this.#depth = depth;
    for (const go of this.#waiting.splice(0)) go();
  }
}
export const GIVEN_UP =
  "Nothing was saved. A statement in this transaction failed before, and Postgres then takes back all of it.";

/** Errors from before there was a connection. Nothing was sent, whatever they say. */
export const unsent = new WeakSet<object>();

/** The words of `pg`. */
const CLOSED = "Cannot use a pool after calling end on the pool";
/** Milliseconds that `pg` waits for a server that does not answer. */
const LONGEST_CONNECT = 10_000;
/** Then those who wait know enough. A little less than one attempt takes, because they asked a little after it began. */
const LONGEST_SILENCE = LONGEST_CONNECT - 1000;
/** The server said nothing. Everything else is an answer, also a refusal. */
const SILENT =
  /^(ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|timeout exceeded|Connection terminated due to connection timeout)/;

/** `patience` is how long somebody waits for a connection while all of them are in use. */
export function server(
  url: string,
  max: number,
  limit = A_MINUTE,
  patience = LONGEST_CONNECT,
): Driver {
  const longest = Math.min(limit, LONGEST_CLOCK);
  // Limits on time are set inside each transaction. As settings of a connection, a pooler such as PgBouncer refuses them.
  const pool = new pg.Pool({
    connectionString: url,
    max,
    types,
    connectionTimeoutMillis: LONGEST_CONNECT,
    query_timeout: longest,
    // Only a connection that somebody uses keeps the process alive.
    allowExitOnIdle: true,
  });
  // A connection that drops while idle is replaced on the next query. Unhandled, its error would end the process.
  pool.on("error", (error) => console.error(`Postgres connection lost: ${error.message}`));
  // One that drops while busy fails its query, and that is where it is dealt with.
  pool.on("connect", (client) => client.on("error", () => {}));
  const places = new Places(pool.options.max, patience);
  let isClosed = false;
  let inUse = 0;
  /** When the server last gave an answer of any kind. */
  let heard = Number.NEGATIVE_INFINITY;
  const failed = (error: Error & { code?: unknown }) => {
    unsent.add(error);
    const now = performance.now();
    if (!SILENT.test(typeof error.code === "string" ? error.code : error.message)) heard = now;
    // After a refusal the next one tries: it can go well. After a long silence, each would only wait as long again.
    const isSilent = inUse === 0 && pool.idleCount === 0 && now - heard > LONGEST_SILENCE;
    if (isSilent) places.refuse(waitedTooLong(), now - LONGEST_SILENCE);
  };
  /** `release` once. With an error, the connection is thrown away. */
  const connect = async (wait?: Wait) => {
    if (isClosed) throw new Error(CLOSED);
    await places.take(wait);
    const client = await pool.connect().catch((error: Error) => {
      failed(error);
      places.give();
      throw error;
    });
    inUse++;
    const release = (broken?: Error) => {
      inUse--;
      heard = performance.now();
      client.release(broken);
      places.give();
    };
    if (wait?.signal?.aborted) {
      release();
      throw wait.signal.reason;
    }
    return { client, release };
  };
  const over = (
    use: <A>(ask: (client: pg.PoolClient) => Promise<A>, wait?: Wait) => Promise<A>,
  ): Connection => ({
    query(text, values, wait) {
      // Now and not in its turn, which can be later.
      const given = values?.map(allowed);
      return use(async (client) => {
        const { rows, rowCount } = await client.query<Row>(text, given);
        return { rows, count: rowCount ?? 0 };
      }, wait);
    },
    script: (text) =>
      use(async (client) => {
        await client.query(text);
      }),
  });
  const begin = async (wait?: Wait): Promise<Open> => {
    const { client, release: letGo } = await connect(wait);
    let last: Promise<unknown> = Promise.resolve();
    /**
     * One statement after the other. `pg` itself will no longer keep a line for them.
     */
    const inLine = <A>(ask: () => Promise<A>): Promise<A> => {
      const answer = last.then(ask, ask);
      last = answer;
      return answer;
    };
    let isOpen = true;
    // From the moment that it begins to end: what comes later would run after the ROLLBACK, for itself.
    let isOver = false;
    const release = (broken?: Error) => {
      if (isOpen) letGo(broken);
      isOpen = false;
    };
    const rollback = async () => {
      isOver = true;
      if (!isOpen) return;
      const late = setTimeout(() => release(new Error("ROLLBACK took too long")), LONGEST_ROLLBACK);
      try {
        await inLine(() => client.query("ROLLBACK"));
        release();
      } catch (error) {
        release(error instanceof Error ? error : new Error("ROLLBACK failed", { cause: error }));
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
      ...over((ask) => (isOver ? Promise.reject(closed()) : inLine(() => ask(client)))),
      rollback,
      async commit() {
        if (isOver) return;
        isOver = true;
        try {
          // What a server answers when a statement had failed. It is no error to it.
          const { command } = await inLine(() => client.query("COMMIT"));
          if (command === "ROLLBACK") throw new Error(GIVEN_UP);
        } catch (error) {
          await rollback();
          throw error;
        }
        release();
      },
    };
  };
  return {
    ...over(async (ask, wait) => {
      const { client, release } = await connect(wait);
      const answer = await ask(client).catch((error: Error) => {
        release(error);
        throw error;
      });
      release();
      return answer;
    }),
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
    close() {
      isClosed = true;
      places.refuse(new Error(CLOSED));
      return pool.end();
    },
  };
}

/**
 * Opening files that nobody closed, such as those of a copy, starts a clock for lines about its progress. PGlite never
 * stops that clock, so a program that does not close its database would never end by itself.
 */
const NO_PROGRESS = ["-c", "log_startup_progress_interval=0"];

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
    startParams: [...PGlite.defaultStartParams, ...NO_PROGRESS],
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
