/** The settings that every product has for its database, see docs/database.md. */
import { Config, Effect, Option, type Redacted, Schema } from "effect";
import { type Bucket, bucketFrom } from "../bucket.ts";

export interface DatabaseSettings {
  /** The server, or else `place`. A server's address holds its password. */
  readonly url: string | Redacted.Redacted;
  readonly pool: number | undefined;
  /** Fills a new database on a server from the SQLite file of an earlier version. Goes into `sqlite.file`. */
  readonly file: string | undefined;
}
const given = <A>(config: Config.Config<A>) =>
  Config.map(Config.option(config), (value) => Option.getOrUndefined(value));
/** An empty one is one that is not set, as in the lines of a `.env` file that nobody filled in. */
const text = (name: string) =>
  Config.map(given(Config.String(name)), (value) => value || undefined);
/** With none, every request would wait for a connection that never comes. */
const Pool = Schema.NumberFromString.check(
  Schema.isInt({ message: "It is a number of connections, such as 5" }),
  Schema.isGreaterThan(0, { message: "It is a number of connections, such as 5" }),
);

/** `place` is the folder or file that the product uses without a server. */
export const databaseSettings = (place: string): Config.Config<DatabaseSettings> =>
  Config.map(
    Config.all({
      url: given(Config.Redacted("DATABASE_URL")),
      isSet: text("DATABASE_URL"),
      pool: given(Config.schema(Pool, "DATABASE_POOL")),
      file: text("SQLITE_FILE"),
    }),
    ({ url, isSet, pool, file }) => ({ url: url && isSet ? url : place, pool, file }),
  );

const NAMES = [
  "S3_BUCKET",
  "S3_ENDPOINT",
  "S3_REGION",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
] as const;
/** Undefined keeps files in the database. Half of these settings are a mistake that ends the start. */
export const bucketSettings: Effect.Effect<Bucket | undefined, Config.ConfigError> = Effect.gen(
  function* () {
    const env: Record<string, string | undefined> = {};
    for (const name of NAMES) env[name] = yield* text(name);
    return yield* Effect.sync(() => bucketFrom(env));
  },
);
