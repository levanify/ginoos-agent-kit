/** Starts the server, and stops it when it is told to. */
import { SettingsWrong } from "@agent-access/core/effect";
import { Cause, Console, Effect, Exit, Fiber, Schema, Scope } from "effect";
import { environment } from "./environment.ts";
import { SystemFailed } from "./errors.ts";
import { type Settings, settingsOf } from "./parts/settings.ts";
import { running } from "./promises.ts";

/** Docker kills the process ten seconds after SIGTERM, and other hosts later. */
const SHUTDOWN = "9 seconds";

const announce = Effect.fnUntraced(function* (settings: Settings) {
  const { config, databaseUrl, showOwnerKey, dataDir } = settings;
  const database = databaseUrl ? "Postgres" : `SQLite in ${dataDir}`;
  yield* Console.log(`Agent Access is running at ${config.appOrigin}`);
  yield* Console.log(`Data: ${database}.`);
  const signIn = `Sign in at ${config.appOrigin}/signin with the owner key`;
  yield* Console.log(showOwnerKey ? `\n${signIn}:\n  ${config.ownerKey}\n` : `${signIn}.`);
});

const SIGNALS = ["SIGTERM", "SIGINT"] as const;
const told = Effect.callback<void>((resume) => {
  for (const signal of SIGNALS) process.once(signal, () => resume(Effect.void));
});
/** Nobody waits longer than this, and nobody who asks twice waits at all. */
const giveUp = Effect.gen(function* () {
  for (const signal of SIGNALS) process.on(signal, () => process.exit(1));
  yield* Effect.sleep(SHUTDOWN);
  process.exit(1);
});
const toldToStop = Effect.gen(function* () {
  yield* told;
  yield* Console.log("Stopping: finishing requests in progress");
  yield* Effect.forkDetach(giveUp, { startImmediately: true });
});

const program = Effect.gen(function* () {
  // Before anything else. Whoever reads that it runs may stop it at once, and without somebody who listens Node ends it there.
  const stopping = yield* Effect.forkChild(toldToStop, { startImmediately: true });
  // The database and key file are for this user only.
  process.umask(0o077);
  const settings = yield* settingsOf(environment);
  const scope = yield* Scope.make();
  const serving = Scope.provide(running(settings), scope).pipe(
    Effect.andThen(announce(settings)),
    Effect.andThen(Effect.never),
  );
  yield* Effect.raceFirst(serving, Fiber.join(stopping));
  yield* Scope.close(scope, Exit.void);
  return 0;
}).pipe(
  Effect.catchCause((cause) => {
    const why = Cause.squash(cause);
    const said = Schema.is(SettingsWrong)(why)
      ? `Cannot start. ${why.message}`
      : Schema.is(SystemFailed)(why)
        ? why.cause
        : why;
    return Effect.as(Console.error(said), 1);
  }),
);

Effect.runCallback(program, {
  onExit: (exit) => process.exit(Exit.isSuccess(exit) ? exit.value : 1),
});
