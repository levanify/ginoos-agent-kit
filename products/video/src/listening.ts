/** Video as `pnpm start` runs it, with settings from the environment. */
import type { layer as peopleLayer } from "@agent-access/client/effect";
import { serve } from "@miso-agent-stack/product/effect/node";
import { Console, Effect, Layer } from "effect";
import { projectOf } from "./address.ts";
import { videoApp } from "./app.ts";
import { live, ownRenderer } from "./live.ts";
import { readSettings } from "./settings.ts";

/** Listens until the scope closes. `people` says who its people are. */
export const listening = Effect.fnUntraced(function* (people: typeof peopleLayer) {
  const { port, host, address, ...storage } = yield* readSettings;
  const project = projectOf(address);
  const { origin } = project;
  const everything = live({ origin, ...storage }, ownRenderer).pipe(
    Layer.provideMerge(people(project)),
  );
  // The server is closed before what it works with.
  const services = yield* Layer.build(everything);
  yield* serve(videoApp(origin), { port, host, lastAnswers: "3 seconds" }).pipe(
    Effect.provideContext(services),
  );
  yield* Console.log(`Agent Video listening at ${origin}`);
});
