/** Large files of a product: in its database, or in storage that speaks S3, such as Cloudflare R2. */
import { AwsClient } from "aws4fetch";
import type { Database, Sql } from "./database.ts";
import { keep } from "./keep.ts";

/** A migration of each product that keeps files. `files_unused` has objects that no file refers to (any more). */
export const FILES_STEP = `
CREATE TABLE files (
  key text COLLATE "C" PRIMARY KEY,
  size bigint NOT NULL,
  bytes bytea,
  object text UNIQUE,
  CHECK ((bytes IS NULL) <> (object IS NULL))
);
ALTER TABLE files ALTER COLUMN bytes SET STORAGE EXTERNAL;
CREATE TABLE files_unused (object text PRIMARY KEY, since timestamptz NOT NULL DEFAULT now());
`;

/** Postgres hands out bytes as text with two letters for each, and the longest text in Node has 2^29 letters. */
export const MOST_IN_DATABASE = 200 * 1024 * 1024;

export interface Bucket {
  /** With the bucket: `https://<account>.r2.cloudflarestorage.com/<bucket>`. */
  url: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Undefined keeps files in the database. The names are those that Agent Sites uses too. */
export function bucketFrom(env: Record<string, string | undefined>): Bucket | undefined {
  const { S3_BUCKET, S3_ENDPOINT, S3_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY } = env;
  if (!S3_BUCKET) return undefined;
  if (!S3_ENDPOINT || !AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY)
    throw new Error("S3_BUCKET needs S3_ENDPOINT, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY.");
  return {
    url: `${S3_ENDPOINT.replace(/\/$/, "")}/${S3_BUCKET}`,
    region: S3_REGION || "auto",
    accessKeyId: AWS_ACCESS_KEY_ID,
    secretAccessKey: AWS_SECRET_ACCESS_KEY,
  };
}

/** Bytes that are stored, and belong to nothing until they are saved. */
export interface Upload {
  /** In the transaction with what refers to the file. Replaces what the key had. */
  save(sql: Sql, key: string): Promise<void>;
}
export interface Files {
  /** Before the transaction, because it may take a while. If nobody saves it, `sweep` removes it. */
  upload(bytes: Uint8Array): Promise<Upload>;
  read(sql: Sql, key: string): Promise<Uint8Array | undefined>;
  /** The file with this key, and all whose keys start with it and a slash. */
  remove(sql: Sql, key: string): Promise<void>;
  /**
   * Removes objects that nothing has referred to for a day. Call it now and then. Gives how many. One that cannot be
   * removed is left for the next day, and after the others this throws what was wrong with it.
   */
  sweep(): Promise<number>;
}

/** What both entries ask the database. */
const KEY = "key = $1";
const UNDER_KEY = "(key = $1 OR starts_with(key, $1 || '/'))";
const forgets = (which: string) => [
  `INSERT INTO files_unused (object) SELECT object FROM files WHERE ${which} AND object IS NOT NULL ON CONFLICT (object) DO NOTHING`,
  `DELETE FROM files WHERE ${which}`,
];
export const SQL = {
  note: "INSERT INTO files_unused (object) VALUES ($1) RETURNING since::text AS since",
  /** Not any more once a sweep took it, which sets `since` to a later time. */
  use: "DELETE FROM files_unused WHERE object = $1 AND since <= $2::timestamptz",
  add: "INSERT INTO files (key, size, bytes, object) VALUES ($1, $2, $3, $4)",
  read: "SELECT bytes, object FROM files WHERE key = $1",
  unused:
    "SELECT object FROM files_unused WHERE since < now() - interval '1 day' ORDER BY since LIMIT 1000",
  /**
   * Before the object is removed, so that from here on nobody can save it. Passes over one that is being saved. If it
   * cannot be removed, it is at the end of the line, and tried again after a day.
   */
  take: `UPDATE files_unused SET since = now() WHERE object = (
    SELECT object FROM files_unused WHERE object = $1 AND since < now() - interval '1 day' FOR UPDATE SKIP LOCKED)`,
  gone: "DELETE FROM files_unused WHERE object = $1",
  forget: forgets(KEY),
  forgetAll: forgets(UNDER_KEY),
};
export const USED_TWICE = "An upload can be saved once, and within a day.";
export const NO_BUCKET = "This file is in a bucket. Set S3_BUCKET and what belongs to it.";
export const TOO_LARGE =
  "Without a bucket, a file can have at most 200 MB. Set S3_BUCKET for larger ones.";

export function openFiles(db: Database, bucket?: Bucket): Files {
  const send = bucket && sender(bucket);
  const forget = async (sql: Sql, statements: string[], key: string) => {
    for (const each of statements) await sql.run(each, [key]);
  };
  return {
    async upload(given) {
      if (!send && given.length > MOST_IN_DATABASE) throw new Error(TOO_LARGE);
      const bytes = keep(given);
      const object = send && crypto.randomUUID();
      let since = "";
      if (object) {
        // Noted first, so that an object is never there without anything that knows of it.
        since = (await db.one<{ since: string }>(SQL.note, [object]))?.since ?? "";
        await send("PUT", object, bytes);
      }
      return {
        async save(sql, key) {
          await forget(sql, SQL.forget, key);
          if (object && !(await sql.run(SQL.use, [object, since]))) throw new Error(USED_TWICE);
          await sql.run(SQL.add, [key, bytes.length, ...(object ? [null, object] : [bytes, null])]);
        },
      };
    },
    async read(sql, key) {
      const file = await sql.one<{ bytes: Uint8Array | null; object: string | null }>(SQL.read, [
        key,
      ]);
      if (!file?.object) return file?.bytes ?? undefined;
      if (!send) throw new Error(NO_BUCKET);
      return new Uint8Array(await (await send("GET", file.object)).arrayBuffer());
    },
    remove: (sql, key) => forget(sql, SQL.forgetAll, key),
    async sweep() {
      if (!send) return 0;
      const unused = await db.all<{ object: string }>(SQL.unused);
      const wrong: unknown[] = [];
      let count = 0;
      for (const { object } of unused) {
        if (!(await db.run(SQL.take, [object]))) continue;
        try {
          await send("DELETE", object);
        } catch (error) {
          wrong.push(error);
          continue;
        }
        await db.run(SQL.gone, [object]);
        count++;
      }
      if (wrong.length) throw wrong[0];
      return count;
    },
  };
}

/** What `fetch` takes. It refuses memory that threads share. */
const sendable = (bytes: Uint8Array) => (isOfOneThread(bytes) ? bytes : new Uint8Array(bytes));
const isOfOneThread = (bytes: Uint8Array): bytes is Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer;

export type Method = "PUT" | "GET" | "DELETE";
/** Asks once. The caller says what happens when the storage is busy. */
export function asker({ url, ...keys }: Bucket) {
  const client = new AwsClient({ ...keys, service: "s3" });
  return async (method: Method, object: string, signal: AbortSignal, bytes?: Uint8Array) => {
    const body = bytes && { body: sendable(bytes) };
    const response = await fetch(await client.sign(`${url}/${object}`, { method, ...body }), {
      signal,
    });
    const answer = new Uint8Array(await response.arrayBuffer());
    const isDone = response.ok || (method === "DELETE" && response.status === 404);
    const code = new TextDecoder().decode(answer).match(/<Code>(\w+)<\/Code>/)?.[1] ?? "";
    return { isDone, status: response.status, said: `${response.status} ${code}`.trim(), answer };
  };
}
/** What a storage says when it is busy or broken. Anything else that is wrong will stay wrong. */
export const mayPass = (status: number) => status === 429 || status >= 500;

function sender({ url, ...keys }: Bucket) {
  // It signs, and tries 429 and 5xx again after a pause.
  const client = new AwsClient({ ...keys, service: "s3", retries: 4 });
  return async (method: Method, object: string, bytes?: Uint8Array) => {
    const response = await client.fetch(`${url}/${object}`, {
      method,
      ...(bytes && { body: sendable(bytes) }),
      signal: AbortSignal.timeout(60_000),
    });
    if (response.ok || (method === "DELETE" && response.status === 404)) {
      if (method !== "GET") await response.body?.cancel();
      return response;
    }
    const code = (await response.text()).match(/<Code>(\w+)<\/Code>/)?.[1] ?? "";
    throw new Error(`The storage for files answered ${method} with ${response.status} ${code}`);
  };
}
