/** Everything that a running Video consists of, except who its people are. */
import { Files } from "@miso-agent-stack/database/effect";
import { Logs } from "@miso-agent-stack/product/effect";
import { Layer } from "effect";
import { Address } from "./address.ts";
import { Renderer, rendererLayer } from "./film.ts";
import { findChromium } from "./settings.ts";
import { type StoreOptions, storage } from "./storage.ts";
import { Encoder } from "./worker.ts";

export interface LiveOptions extends StoreOptions {
  readonly origin: string;
}

export const ownRenderer = Layer.provide(rendererLayer, Layer.effectDiscard(findChromium));
/** `renderer` makes the films. */
export const live = <E>({ origin, ...options }: LiveOptions, renderer: Layer.Layer<Renderer, E>) =>
  // `sweeping` removes what an upload that nobody saved, or an edit, left behind in a bucket.
  Layer.mergeAll(Encoder, Files.sweeping).pipe(
    Layer.provideMerge(storage(options)),
    Layer.provideMerge(renderer),
    Layer.provideMerge(Layer.succeed(Address, { origin })),
    // As before: without the words of FFmpeg and HyperFrames nobody finds out why a film failed.
    Layer.provideMerge(Layer.succeed(Logs, "whole")),
  );
