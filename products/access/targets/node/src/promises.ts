/** Every function with a promise, and where the server is put together from what this computer has. */

import { mkdirSync } from "node:fs";
import type { Server } from "node:http";
import { join } from "node:path";
import { AccessUnreachable } from "@agent-access/client/effect";
import {
  AccessError,
  ConfigError,
  createAccess,
  type Env,
  GuardFailed,
  migrate,
  type Outbound,
  type SendMail,
  type Sql,
} from "@agent-access/core";
import * as core from "@agent-access/core/effect";
import { DatabaseFailed, SettingsWrong } from "@agent-access/core/effect";
import {
  serveWeb,
  type WebHandler,
  type WebServerOptions,
  webServer,
} from "@miso-agent-stack/product/effect/web-server";
import { Cause, Console, DateTime, Effect, Exit, FiberSet, Logger, Schema, Scope } from "effect";
import { environment } from "./environment.ts";
import { failed, SystemFailed } from "./errors.ts";
import { type MailSettings, mailer } from "./parts/mail.ts";
import { outbound } from "./parts/outbound.ts";
import { type Settings, settingsOf } from "./parts/settings.ts";
import * as sqlite from "./parts/sqlite.ts";

/** As it was, or as the class that everybody without Effect knows. */
const errorOf = (failure: unknown): unknown => {
  if (Schema.is(SystemFailed)(failure) || Schema.is(DatabaseFailed)(failure)) return failure.cause;
  if (Schema.is(AccessUnreachable)(failure)) return new AccessError("upstream", failure.message);
  if (Schema.is(core.GuardFailed)(failure)) return new GuardFailed();
  if (Schema.is(SettingsWrong)(failure)) return new ConfigError(failure.message);
  return failure;
};
const start = <A, E>(work: Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromiseExit(work).then((exit) =>
    Exit.isSuccess(exit) ? exit.value : Promise.reject(errorOf(Cause.squash(exit.cause))),
  );

export function readSettings(env: Env): Settings {
  const read = Effect.runSyncExit(settingsOf(env));
  if (Exit.isSuccess(read)) return read.value;
  throw errorOf(Cause.squash(read.cause));
}

export function createOutbound(): Outbound {
  return (request) => start(outbound(request));
}

export function openMail(settings: MailSettings): SendMail {
  const send = mailer(settings);
  return (mail) => start(send(mail));
}

/** For several servers on one database, use Postgres. */
export function openSqlite(path: string): Sql & { close(): void } {
  const db = sqlite.openFile(path);
  return {
    dialect: "sqlite",
    batch: (statements) => start(sqlite.batch(db, statements)),
    close: () => db.close(),
  };
}

export function openPostgres(
  connectionString: string,
  max: number,
): Sql & { close(): Promise<void> } {
  // Loaded when used: many servers do not need a Postgres client.
  const opened = import("./parts/postgres.ts").then(({ batch, openPool }) => ({
    batch,
    pool: openPool(connectionString, max, (line) => Effect.runFork(Console.error(line))),
  }));
  return {
    dialect: "postgres",
    batch: (statements) => opened.then(({ batch, pool }) => start(batch(pool, statements))),
    close: () => opened.then(({ pool }) => pool.end()),
  };
}

type Handler = (request: Request) => Promise<Response>;
export type HttpOptions = Pick<WebServerOptions, "scheme" | "trustProxy">;
const answering =
  (handler: Handler): WebHandler<SystemFailed> =>
  (request) =>
    // Without types, some give the answer itself.
    Effect.tryPromise({ try: () => Promise.resolve(handler(request)), catch: failed });
/** One line for what failed, and then the error as it was. */
const plainLog = Logger.layer([
  Logger.make(({ message, cause }) =>
    Effect.runSync(Console.error(String(message), errorOf(Cause.squash(cause)))),
  ),
]);
/** A Node HTTP server in front of a `fetch` handler. Bodies stream in both directions. */
export function createHttpServer(handler: Handler, options: HttpOptions): Server {
  return webServer(answering(handler), options, (answer) =>
    Effect.runFork(Effect.provide(answer, plainLog)),
  );
}

export interface RunningServer {
  port: number;
  /** Stop accepting, give running requests a moment, finish deferred work, close the database. */
  close(): Promise<void>;
}

const now = () => DateTime.toDateUtc(DateTime.nowUnsafe());
const print = (line: string) => Effect.runSync(Console.log(line));

/** For what the database still works on. One that is gone would never say that it is done. */
const LAST_ANSWERS = "2 seconds";
const databaseOf = ({ databaseUrl, databasePool, dataDir }: Settings) =>
  Effect.acquireRelease(
    Effect.try({
      try: (): Sql & { close(): void | Promise<void> } =>
        databaseUrl
          ? openPostgres(databaseUrl, databasePool)
          : openSqlite(join(dataDir, "agent-access.db")),
      catch: failed,
    }),
    (db) =>
      Effect.timeoutOption(
        Effect.promise(() => Promise.resolve(db.close())),
        LAST_ANSWERS,
      ),
  );

/** Runs until its scope closes, which undoes this from the last line to the first. */
export const running = Effect.fn("server.running")(function* (settings: Settings) {
  yield* Effect.try({ try: () => mkdirSync(settings.dataDir, { recursive: true }), catch: failed });
  const db = yield* databaseOf(settings);
  yield* Effect.tryPromise({ try: () => migrate(db), catch: failed });

  const deferred = yield* Effect.acquireRelease(FiberSet.make<void>(), FiberSet.awaitEmpty);
  const later = yield* FiberSet.runtime(deferred)();
  const access = createAccess(
    {
      db,
      audit(entry) {
        // From here and not from the settings, which a program may have made itself.
        if (environment.AGENT_ACCESS_AUDIT === "1")
          print(JSON.stringify({ at: now().toISOString(), event: "access", ...entry }));
      },
      outbound: createOutbound(),
      mail: settings.mail && openMail(settings.mail),
      now,
      defer(work) {
        later(
          Effect.tryPromise({ try: () => work, catch: failed }).pipe(
            Effect.catchTag("SystemFailed", ({ cause }) =>
              Console.error("Background work failed:", cause),
            ),
            Effect.asVoid,
          ),
        );
      },
    },
    settings.config,
  );
  const { port } = yield* serveWeb(answering(access), {
    ...{ port: settings.port, trustProxy: settings.trustProxy },
    scheme: settings.config.appOrigin.startsWith("https:") ? "https:" : "http:",
  }).pipe(
    Effect.provide(plainLog),
    Effect.mapError(({ cause }) => failed(cause)),
  );
  return port;
});

export const startServer = (settings: Settings): Promise<RunningServer> =>
  start(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const close = Scope.close(scope, Exit.void);
      const port = yield* Scope.provide(running(settings), scope).pipe(Effect.onError(() => close));
      return { port, close: () => start(close) };
    }),
  );
