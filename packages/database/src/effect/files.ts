/** Large files of a product: in its database, or in storage that speaks S3. The steps and tables are those of `openFiles`. */
import { randomUUID } from "node:crypto";
import { type Cause, Context, Effect, Exit, Layer, Schedule, Schema } from "effect";
import type { Bucket } from "../bucket.ts";
import {
  asker,
  type Method,
  MOST_IN_DATABASE,
  mayPass,
  NO_BUCKET,
  SQL,
  TOO_LARGE,
  USED_TWICE,
} from "../files.ts";
import { keep } from "../keep.ts";
import { Database } from "./database.ts";
import type { DatabaseError } from "./errors.ts";
import { repeating } from "./repeating.ts";
import { whyOf } from "./why.ts";

type Brand = { readonly brand: unique symbol };
/** The storage for files did not answer, also not after some tries. */
export class StorageUnavailable extends Schema.TaggedError<StorageUnavailable, Brand>()(
  "StorageUnavailable",
  { method: Schema.String, reason: Schema.String },
  { httpApiStatus: 503 },
) {
  static readonly tag = "StorageUnavailable";
  static readonly status = 503;
  static readonly code = "unavailable";
  readonly status = 503;
  readonly code = "unavailable";
  readonly anywhere = true;
  readonly next = "Try again in a moment.";
  override get message(): string {
    return "The storage for files does not answer.";
  }
}
export class FileTooLarge extends Schema.TaggedError<FileTooLarge, Brand>()(
  "FileTooLarge",
  { most: Schema.Finite },
  { httpApiStatus: 413 },
) {
  static readonly tag = "FileTooLarge";
  static readonly status = 413;
  static readonly code = "too_large";
  readonly status = 413;
  readonly code = "too_large";
  readonly next = "Send a smaller file.";
  override get message(): string {
    return TOO_LARGE;
  }
}

/** Bytes that are stored, and belong to nothing until they are saved. */
export interface Upload {
  /** In the transaction with what refers to the file. Replaces what the key had. Once for each upload. */
  readonly save: (key: string) => Effect.Effect<void, DatabaseError>;
}
export interface FilesService {
  /** Before the transaction, because it may take a while. If nobody saves it, `sweep` removes it. */
  readonly upload: (
    bytes: Uint8Array,
  ) => Effect.Effect<Upload, DatabaseError | StorageUnavailable | FileTooLarge>;
  readonly read: (
    key: string,
  ) => Effect.Effect<Uint8Array | undefined, DatabaseError | StorageUnavailable>;
  /** The file with this key, and all whose keys start with it and a slash. */
  readonly remove: (key: string) => Effect.Effect<void, DatabaseError>;
  /**
   * Removes objects that nothing has referred to for a day, as `Files.sweeping` does every hour. Gives how many. One that
   * cannot be removed is left for the next day, and the log says so.
   */
  readonly sweep: Effect.Effect<number, DatabaseError | StorageUnavailable>;
}

const Stored = Schema.Struct({
  bytes: Schema.NullOr(Schema.Uint8Array),
  object: Schema.NullOr(Schema.String),
});
const Unused = Schema.Struct({ object: Schema.String });
const Noted = Schema.Struct({ since: Schema.String });

export class Files extends Context.Service<Files, FilesService>()(
  "@miso-agent-stack/database/effect/files",
) {
  /** Needs `FILES_STEP` among the steps of the product. Without a bucket, files stay in the database. */
  static readonly layer = (bucket?: Bucket): Layer.Layer<Files, never, Database> =>
    Layer.effect(
      Files,
      Effect.gen(function* () {
        const db = yield* Database;
        const send = bucket && sender(bucket);
        // A part of a transaction that is open, or one of its own: the two statements belong together.
        const forget = (statements: string[], key: string) =>
          db.transaction(
            Effect.forEach(statements, (each) => db.run(each, [key]), {
              discard: true,
              concurrency: 1,
            }),
          );
        return Files.of({
          upload: Effect.fn("Files.upload")(function* (given) {
            // If it was taken back, nothing would know of the object any more.
            if (yield* db.isInside)
              return yield* Effect.die(
                new Error("Upload before the transaction, and save the upload in it."),
              );
            if (!send && given.length > MOST_IN_DATABASE)
              return yield* new FileTooLarge({ most: MOST_IN_DATABASE });
            const bytes = keep(given);
            const object = send && (yield* Effect.sync(() => randomUUID()));
            let since = "";
            if (object) {
              // Noted first, so that an object is never there without anything that knows of it.
              since = (yield* db.rows(Noted).one(SQL.note, [object]))?.since ?? "";
              yield* send("PUT", object, bytes);
            }
            const save = Effect.fnUntraced(function* (key: string) {
              yield* forget(SQL.forget, key);
              if (object && !(yield* db.run(SQL.use, [object, since])))
                return yield* Effect.die(new Error(USED_TWICE));
              yield* db.run(SQL.add, [
                ...[key, bytes.length],
                ...(object ? [null, object] : [bytes, null]),
              ]);
            });
            return { save: (key: string) => db.transaction(save(key)) };
          }),
          read: Effect.fn("Files.read")(function* (key) {
            const file = yield* db.rows(Stored).one(SQL.read, [key]);
            if (!file?.object) return file?.bytes ?? undefined;
            if (!send) return yield* Effect.die(new Error(NO_BUCKET));
            return yield* send("GET", file.object);
          }),
          remove: (key) => forget(SQL.forgetAll, key),
          sweep: Effect.gen(function* () {
            if (!send) return 0;
            const unused = yield* db.rows(Unused).all(SQL.unused);
            const wrong: Cause.Cause<unknown>[] = [];
            let count = 0;
            for (const { object } of unused) {
              if (!(yield* db.run(SQL.take, [object]))) continue;
              const end = yield* Effect.exit(send("DELETE", object));
              if (Exit.isFailure(end)) {
                wrong.push(end.cause);
                continue;
              }
              yield* db.run(SQL.gone, [object]);
              count++;
            }
            const [first] = wrong;
            if (first)
              yield* Effect.logWarning(
                `Old files that could not be removed, and are tried again in a day: ${wrong.length}`,
                whyOf(first),
              );
            return count;
          }).pipe(Effect.withSpan("Files.sweep")),
        });
      }),
    );
  /** Removes what an upload that nobody saved, or a change, left behind in the bucket: every hour, as long as it lives. */
  static readonly sweeping: Layer.Layer<never, never, Files> = Layer.effectDiscard(
    Effect.flatMap(Files, ({ sweep }) =>
      repeating("Removing old files", { every: "1 hour", longest: "30 minutes" }, sweep),
    ),
  );
}

const again = Schedule.exponential("100 millis").pipe(Schedule.jittered);

function sender(bucket: Bucket) {
  const ask = asker(bucket);
  return (method: Method, object: string, bytes?: Uint8Array) =>
    Effect.tryPromise({
      try: (signal) => ask(method, object, signal, bytes),
      catch: (error) =>
        new StorageUnavailable({ method, reason: error instanceof Error ? error.name : "unknown" }),
    }).pipe(
      Effect.timeoutOrElse({
        duration: "60 seconds",
        orElse: () => Effect.fail(new StorageUnavailable({ method, reason: "timeout" })),
      }),
      Effect.flatMap(({ isDone, status, said, answer }) => {
        if (isDone) return Effect.succeed(answer);
        return mayPass(status)
          ? Effect.fail(new StorageUnavailable({ method, reason: said }))
          : Effect.die(
              Object.assign(new Error(`The storage for files answered ${method} with ${said}`), {
                code: status,
              }),
            );
      }),
      Effect.retry({ schedule: again, times: 4 }),
      Effect.withSpan("Files.send", { attributes: { method } }),
    );
}
