/** A whole program, for the test that starts and stops one. */
import { Config, Console, Effect, Layer } from "effect";
import { httpApp, route, settings } from "../src/effect/index.ts";
import { runProduct, serve } from "../src/effect/node.ts";

const read = settings({
  port: Config.Port("PORT").pipe(Config.orElse(() => Config.Literal(0, "PORT"))),
});
const app = httpApp({ routes: [route("GET", "/", () => Effect.succeed(new Response("yes")))] });
runProduct(
  Effect.gen(function* () {
    const { port } = yield* serve(app, { port: (yield* read()).port, host: "127.0.0.1" });
    yield* Console.log(`http://127.0.0.1:${port}/`);
    return yield* Effect.never;
  }),
  // With SLOW, something in it never closes.
  Layer.effectDiscard(Effect.addFinalizer(() => (process.env.SLOW ? Effect.never : Effect.void))),
  { longestStop: process.env.SLOW ? "300 millis" : "8 seconds" },
);
