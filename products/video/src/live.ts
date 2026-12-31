/** Everything that a running Video consists of, except who its people are. */
import { Files } from "@agent-kit/database/effect";
import { Logs } from "@agent-kit/product/effect";
import { Effect, Layer, Schedule } from "effect";
import { Address } from "./address.ts";
import { Renderer } from "./film.ts";
import { findChromium } from "./settings.ts";
import { type StoreOptions, storage } from "./storage.ts";
import { Encoder } from "./worker.ts";

export interface LiveOptions extends StoreOptions {
  readonly origin: string;
}
export const projectOf = (address: string) => {
  const origin = new URL(address).origin;
  return { project: "video", origin, resource: `${origin}/mcp`, scopes: ["read", "write"] } as const;
};

/** What an upload that nobody saved, or an edit, left behind in a bucket. */
const Sweeper = Layer.effectDiscard(
  Effect.gen(function* () {
    const files = yield* Files;
    const sweep = Effect.ignore(files.sweep, { log: "Warn", message: "Old files stay for now" });
    yield* Effect.forkScoped(Effect.repeat(Effect.delay(sweep, "1 hour"), Schedule.forever));
  }),
);

/** `renderer` makes the films. */
export const live = <E = never>(
  { origin, ...options }: LiveOptions,
  renderer: Layer.Layer<Renderer, E> = Layer.provide(Renderer.layer, Layer.effectDiscard(findChromium)),
) =>
  Layer.mergeAll(Encoder, Sweeper).pipe(
    Layer.provideMerge(storage(options)),
    Layer.provideMerge(renderer),
    Layer.provideMerge(Layer.succeed(Address, { origin })),
    // As before: without the words of FFmpeg and HyperFrames nobody finds out why a film failed.
    Layer.provideMerge(Layer.succeed(Logs, "whole")),
  );
