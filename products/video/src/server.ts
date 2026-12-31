/** `@agent-video/sdk/server`: Video for a program that brings its own people and calls it with requests. */
import type { People as PeopleOfPromises } from "@agent-access/client";
import { layerFrom } from "@agent-access/client/effect";
import { bridge, webHandler } from "@agent-kit/product/effect";
import { Effect, Layer } from "effect";
import { projectOf } from "./address.ts";
import { videoApp } from "./app.ts";
import type * as cuts from "./cut.ts";
import { RenderFailed } from "./errors.ts";
import { type Asset, Renderer } from "./film.ts";
import { live } from "./live.ts";
import { using } from "./programs.ts";
import { type Media, plain, Refusal, type Video } from "./promises.ts";

export const peopleOf = projectOf;
/** Makes the MP4 of a cut. `asset` gives the bytes of its media, and `signal` says that nobody wants the film any more. */
export type Render = (
  video: Video,
  media: Media[],
  asset: (id: string) => Promise<Uint8Array>,
  signal: AbortSignal,
) => Promise<Uint8Array>;
/** An S3 bucket such as Cloudflare R2. Written out here, because the types of the database need those of PGlite. */
export interface Bucket {
  /** With the bucket: `https://<account>.r2.cloudflarestorage.com/<bucket>`. */
  url: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}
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
          const run = Effect.runPromiseWith(yield* Effect.context<never>());
          // Of a media file that could not be read, the first reason goes on as it is.
          const reasons: E[] = [];
          const noted = (id: string) =>
            Effect.tapError(asset(id), (reason) => Effect.sync(() => void reasons.push(reason)));
          return yield* using("render", (signal) =>
            render(plain(video), plain(media), (id) => run(noted(id), { signal }), signal),
          ).pipe(
            Effect.catchTag("ToolFailed", ({ cause }): Effect.Effect<never, E | RenderFailed> => {
              const [reason] = reasons;
              if (reason !== undefined) return Effect.fail(reason);
              if (cause instanceof Refusal) return Effect.fail(new RenderFailed({ message: cause.message }));
              return Effect.die(cause);
            }),
          );
        }),
    }),
  );

/** Give `app.fetch` the requests, and call `close` at the end. A film that is being made then has failed. */
export function createVideo({ origin: address, people, render, ...options }: VideoOptions) {
  const opened = Effect.gen(function* () {
    const { origin, scopes } = projectOf(address);
    const definition = videoApp(origin);
    const { run, close } = bridge(
      live({ origin, ...options }, render && rendererOf(render)).pipe(
        Layer.provideMerge(layerFrom(people, scopes)),
      ),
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
