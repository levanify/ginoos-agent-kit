/** What the demo is made of. Whatever starts last here ends first. */
import { join } from "node:path";
import { Layer } from "effect";
import { demoLayer, ParserLive, StoreLive } from "./demo.ts";
import { chatLayer, projectOf } from "./harness.ts";
import { KitLive } from "./kit.ts";
import { pagesLayer } from "./pages.ts";
import { PeopleLive, registeredLayer } from "./people.ts";
import { root } from "./places.ts";
import { startedLayer } from "./started.ts";

/** What answers requests. It needs people, and what was started. */
export const answering = (pages: string) =>
  Layer.mergeAll(KitLive, chatLayer, ParserLive, pagesLayer(pages)).pipe(
    Layer.provideMerge(PeopleLive),
  );
export const live = answering(join(root, "dist")).pipe(
  Layer.provideMerge(registeredLayer(projectOf)),
  Layer.provideMerge(startedLayer),
  Layer.provideMerge(StoreLive),
  Layer.provideMerge(demoLayer),
);
