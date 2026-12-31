/** A whole program, for the test that starts and stops one. */
import { Config, Console, Effect, Layer } from "effect";
import { httpApp, route, settings } from "../src/effect/index.ts";
import { runProduct, serve } from "../src/effect/node.ts";

const read = settings({
  port: Config.Port("PORT").pipe(Config.orElse(() => Config.Literal(0, "PORT"))),
});
const app = httpApp({ routes: [route("GET", "/", () => Effect.succeed(new Response("yes")))] });
const { SLOW, BREAKS, SECRET, LOGS } = process.env;
const breaks = Effect.sync(() => {
  throw new Error(SECRET);
});
runProduct(
  Effect.gen(function* () {
    if (BREAKS === "start") return yield* breaks;
    const { port } = yield* serve(app, { port: (yield* read()).port, host: "127.0.0.1" });
    yield* Console.log(`http://127.0.0.1:${port}/`);
    if (BREAKS === "main") return yield* breaks;
    if (BREAKS === "callback")
      setTimeout(() => {
        throw new Error(SECRET);
      });
    return yield* Effect.never;
  }),
  // With SLOW, something in it never closes.
  Layer.effectDiscard(Effect.addFinalizer(() => (SLOW ? Effect.never : Effect.void))),
  { longestStop: SLOW ? "300 millis" : "8 seconds", logs: LOGS === "whole" ? "whole" : "places" },
);
