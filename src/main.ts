/** The program. Someone who stops it lets every call end first: a write cut off leaves its author unsure. */
import { runProduct, serve } from "@miso-agent-stack/product/effect/node";
import { Effect, Layer } from "effect";
import { live, standardOutput } from "./live.ts";
import { appOf } from "./server.ts";
import { readSettings } from "./settings.ts";

const start = Effect.gen(function* () {
  const settings = yield* readSettings();
  const { port, host } = settings;
  const services = Layer.merge(live(settings), standardOutput);
  const answers = Effect.andThen(
    serve(appOf(settings), { port, host, lastAnswers: "30 seconds" }),
    Effect.never,
  );
  // The server ends inside, so the last calls still have the services, and their reports are sent.
  return yield* Effect.provide(Effect.scoped(answers), services);
});
runProduct(start, Layer.empty, { longestStop: "55 seconds" });
