import { mkdirSync } from "node:fs";
import { People, layer as peopleOf } from "@agent-access/client/effect";
import { NodeRuntime } from "@effect/platform-node";
import { Cause, Console, Effect, Exit, Layer, Option, Redacted, References } from "effect";
import { backgroundLayer, backgroundOfSamples, clock } from "./background.ts";
import { listen } from "./http.ts";
import { mail } from "./layers.ts";
import { TooLate } from "./outside.ts";
import { makeServer } from "./server.ts";
import { settings } from "./settings.ts";
import { placeInFolder, storeLayer } from "./store.ts";

type Given = Effect.Success<typeof settings>;
/** Runs until somebody stops it. */
const serve = ({ port, host, live, setup }: Given, people?: People["Service"]) =>
  Effect.gen(function* () {
    const { answer } = yield* makeServer(people);
    yield* listen({ port, host }, (request, tooLate) =>
      Effect.provideService(answer(request), TooLate, tooLate),
    );
    yield* Console.log("Agent Mail · " + (live ? "private" : "demo") + " · " + setup.origin);
    return yield* Effect.never;
    // It has a scope of its own, so that the requests that still run end before the database closes.
  }).pipe(Effect.scoped);
const inFolder = Effect.andThen(
  Effect.sync(() => mkdirSync("data", { recursive: true, mode: 0o700 })),
  placeInFolder,
);
const program = Effect.gen(function* () {
  const given = yield* settings;
  if (!given.live) {
    const parts = Layer.provideMerge(backgroundOfSamples, mail({ setup: given.setup })).pipe(
      Layer.provideMerge(storeLayer(given)),
    );
    return yield* Effect.provide(serve(given), parts);
  }
  const { setup, url } = given,
    { origin } = setup;
  const place = { ...given, url: Redacted.value(url) ? url : yield* inFolder };
  const people = peopleOf({ origin, resource: origin + "/mcp", project: "mail", scopes: [] });
  const parts = clock.pipe(
    Layer.provideMerge(backgroundLayer),
    Layer.provideMerge(mail({ setup })),
    Layer.provideMerge(storeLayer(place)),
    Layer.provideMerge(people),
  );
  return yield* Effect.provide(
    Effect.flatMap(People, (known) => serve(given, known)),
    parts,
  );
});
/** A wrong setting says itself what to do. Of a mistake of ours the whole cause helps. */
const why = (cause: Cause.Cause<unknown>) => {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  return error instanceof Error && error.message ? error.message : Cause.pretty(cause);
};
/** Docker kills the process ten seconds after SIGTERM, and other hosts later. */
const longestStop = "9 seconds";
const told = Effect.callback<void>((resume) => {
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.once(signal, () => resume(Effect.void));
});
/** For a database that does not answer. A send noted before it was asked for stays unclear, and is not repeated. */
const giveUp = Effect.gen(function* () {
  yield* told;
  yield* Effect.sleep(longestStop);
  yield* Console.error("Agent Mail did not stop in time, so it ended in the middle.");
  process.exit(1);
});
Effect.runFork(giveUp);
NodeRuntime.runMain(program.pipe(Effect.provideService(References.LogToStderr, true)), {
  disableErrorReporting: true,
  teardown: (exit, end) => {
    if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) return end(0);
    process.stderr.write(why(exit.cause) + "\n");
    return end(1);
  },
});
