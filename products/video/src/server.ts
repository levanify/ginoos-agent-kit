/** `@agent-video/sdk/server`: Video for a program that brings its own people and calls it with requests. */
import type { People as PeopleOfPromises } from "@agent-access/client";
import { layerFrom } from "@agent-access/client/effect";
import type { Bucket } from "@miso-agent-stack/database/effect";
import { bridge, Stopping, webHandler } from "@miso-agent-stack/product/effect";
import { Deferred, Effect, Layer, Result } from "effect";
import { projectOf } from "./address.ts";
import { videoApp } from "./app.ts";
import type * as cuts from "./cut.ts";
import { RenderFailed } from "./errors.ts";
import { type Asset, Renderer } from "./film.ts";
import { live, ownRenderer } from "./live.ts";
import { using } from "./programs.ts";
import { type Media, plain, Refusal, refusalOf, type Video } from "./promises.ts";

export const peopleOf = projectOf;
/** Makes the MP4 of a cut. `asset` gives the bytes of its media, and `signal` says that nobody wants the film any more. */
export type Render = (
  video: Video,
  media: Media[],
  asset: (id: string) => Promise<Uint8Array>,
  signal: AbortSignal,
) => Promise<Uint8Array>;
export interface VideoOptions {
  origin: string;
  people: PeopleOfPromises;
  render?: Render;
  /** `postgres://...`, a folder, `memory:`, or the SQLite file of a version up to 0.3.0. */
  database: string;
  /** Most connections to a server at once. */
  pool?: number | undefined;
  /** An old SQLite file that fills a new, empty database on a server. */
  sqliteFile?: string | undefined;
  /** Where media and exports are kept. Without it, in the database. */
  bucket?: Bucket | undefined;
}

/** A renderer that a program brought. What it throws is a mistake, which is logged, unless it is a `Refusal`. */
const rendererOf = (render: Render) =>
  Layer.succeed(
    Renderer,
    Renderer.of({
      render: <E>(video: cuts.Video, media: readonly cuts.Media[], asset: Asset<E>) =>
        Effect.gen(function* () {
          const context = yield* Effect.context<never>();
          const run = Effect.runPromiseWith(context);
          const read = (id: string, signal: AbortSignal) =>
            run(Effect.result(asset(id)), { signal }).then(Result.getOrThrowWith(refusalOf));
          return yield* using("render", (signal) =>
            render(plain(video), plain(media), (id) => read(id, signal), signal),
          ).pipe(
            Effect.catchTag("ToolFailed", ({ cause }) => {
              if (!(cause instanceof Refusal)) return Effect.die(cause);
              const { status, refused: code, message } = cause;
              return Effect.fail(new RenderFailed({ status, code, message }));
            }),
          );
        }),
    }),
  );

/** Without this, a caller who waits for a film would hold up `close`, and the film would be lost all the same. */
const untilClosed = Layer.effect(
  Renderer,
  Effect.map(Renderer, ({ render }) =>
    Renderer.of({
      render: (...input) => {
        const closed = Effect.andThen(
          Effect.flatMap(Stopping, Deferred.await),
          new RenderFailed({
            message: "Video was closed before the film was done. Start it again.",
          }),
        );
        return Effect.raceFirst(render(...input), closed);
      },
    }),
  ),
);

/** Give `app.fetch` the requests, and call `close` at the end. A film that is being made then has failed. */
export function createVideo({ origin: address, people, render, ...options }: VideoOptions) {
  const opened = Effect.gen(function* () {
    const { origin, scopes } = projectOf(address);
    const definition = videoApp(origin);
    const { run, close } = bridge(
      live(
        { origin, ...options },
        Layer.provide(untilClosed, render ? rendererOf(render) : ownRenderer),
      ).pipe(Layer.provideMerge(layerFrom(people, scopes))),
    );
    const answer = yield* Effect.promise(() => run(webHandler(definition)));
    const fetch = (request: Request): Promise<Response> => answer(request);
    return {
      app: {
        fetch,
        /** The same for a path and what `fetch` takes. */
        request: (path: string | URL | Request, init?: RequestInit) =>
          fetch(new Request(path instanceof Request ? path : new URL(path, origin), init)),
        routes: [...(definition.open ?? []), ...definition.routes].flatMap(({ methods, path }) =>
          methods.map((method) => ({ method, path })),
        ),
      },
      close,
    };
  });
  return Effect.runPromise(opened);
}
