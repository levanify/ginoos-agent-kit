/** `pnpm start`: Video with settings from the environment, until it is asked to stop. */
import { layer as peopleLayer } from "@agent-access/client/effect";
import { runProduct, serve } from "@agent-kit/product/effect/node";
import { Console, Effect, Layer } from "effect";
import { projectOf } from "./address.ts";
import { videoApp } from "./app.ts";
import { live, ownRenderer } from "./live.ts";
import { readSettings } from "./settings.ts";

const main = Effect.gen(function* () {
  const { port, host, address, ...storage } = yield* readSettings;
  const project = projectOf(address);
  const { origin } = project;
  const everything = live({ origin, ...storage }, ownRenderer).pipe(
    Layer.provideMerge(peopleLayer(project)),
  );
  // The server is closed before what it works with.
  const services = yield* Layer.build(everything);
  yield* serve(videoApp(origin), { port, host, lastAnswers: "3 seconds" }).pipe(
    Effect.provideContext(services),
  );
  yield* Console.log(`Agent Video listening at ${origin}`);
});
runProduct(main, Layer.empty);
