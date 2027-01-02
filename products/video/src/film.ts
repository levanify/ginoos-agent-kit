/** A cut as files that play anywhere, and as an MP4. */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { openComposition } from "@hyperframes/sdk";
import { Context, type Duration, Effect, Layer } from "effect";
import { strToU8 } from "fflate";
import { mediaPath, pageOf, sourceOf } from "./composition.ts";
import type { Media, Video } from "./cut.ts";
import { RenderFailed, ToolFailed } from "./errors.ts";
import { folder, read, using, write } from "./programs.ts";
import { serializeCaptions } from "./subtitles.ts";

export const threeFile = new URL("./three.core.js", import.meta.resolve("three"));
export const shapeFile = new URL("../public/shape.js", import.meta.url);

/** Gives the bytes of a media file. */
export type Asset<E> = (id: string) => Effect.Effect<Uint8Array, E>;

export const compose = Effect.fn("compose")(function* (
  v: Video,
  media: readonly Media[],
  base: string = "",
) {
  const { html, timing } = pageOf(v, media, base);
  const opened = Effect.acquireRelease(
    using("HyperFrames", () => openComposition(html)),
    (composition) => Effect.sync(() => composition.dispose()),
  );
  const written = Effect.flatMap(opened, (composition) =>
    Effect.try({
      try: () => {
        composition.batch(() => {
          for (const [i, t] of timing.entries()) composition.setTiming("hf-clip-" + i, t);
        });
        return composition.serialize();
      },
      catch: (cause) => new ToolFailed({ tool: "HyperFrames", cause }),
    }),
  );
  return yield* Effect.scoped(written);
});

/** Everything that the film needs, by name. */
export const projectFiles = Effect.fn("projectFiles")(function* <E>(
  v: Video,
  media: readonly Media[],
  asset: Asset<E>,
) {
  const page = yield* compose(v, media);
  const files: Record<string, Uint8Array> = {
    "index.html": strToU8(page),
    "timeline.json": strToU8(JSON.stringify(v, null, 2)),
  };
  if (v.subtitles.length) files["captions.srt"] = strToU8(serializeCaptions(v.subtitles));
  for (const clip of [...v.scenes, ...v.audio, ...v.overlays])
    if ("asset" in clip) {
      const file = mediaPath(sourceOf(media, clip.asset));
      files[file] ??= yield* asset(clip.asset);
    }
  if (v.scenes.some((s) => "shape" in s)) {
    files["three.core.js"] = yield* read(threeFile);
    files["three.LICENSE"] = yield* read(new URL("../LICENSE", threeFile));
    files["shape.js"] = yield* read(shapeFile);
  }
  return files;
});

/** For Chromium and FFmpeg to end. Without it, one that hangs would keep every later film waiting. */
const longestEnd = "1 minute";
/**
 * A film that does not go on for as long has failed, because every other film waits for the encoder. HyperFrames says
 * that it goes on with each step and each frame, at most four times a second.
 */
export const LongestSilence = Context.Reference<Duration.Input>(
  "@agent-video/sdk/film/LongestSilence",
  { defaultValue: () => "10 minutes" },
);
/**
 * HyperFrames with Chromium and FFmpeg. It films a folder, hears when nobody wants the film any more, says each time that
 * it goes on, and gives what went wrong, or null.
 */
export const HyperFrames = Context.Reference<
  (project: string, out: string, stop: AbortSignal, goesOn: () => void) => Promise<string | null>
>("@agent-video/sdk/film/HyperFrames", {
  defaultValue: () => (project, out, stop, goesOn) =>
    // Loaded only when somebody wants a film.
    import("@hyperframes/producer").then(
      ({ createConsoleLogger, createRenderJob, executeRenderJob }) => {
        const job = createRenderJob({
          ...{ fps: 24, quality: "standard", format: "mp4", workers: 1 },
          logger: createConsoleLogger("warn"),
        });
        return executeRenderJob(job, project, out, goesOn, stop).then(() =>
          job.status === "complete" ? null : (job.error ?? "Incomplete render"),
        );
      },
    ),
});
/**
 * Films a folder. Who does not want it any more waits until Chromium and FFmpeg are gone, because the renderer still
 * uses the folder until then.
 */
const produce = Effect.fnUntraced(function* (project: string, out: string) {
  const film = yield* HyperFrames;
  const longestSilence = yield* LongestSilence;
  const failed = (cause: unknown) => Effect.fail(new ToolFailed({ tool: "HyperFrames", cause }));
  let went = false;
  const filming = Effect.callback<void, ToolFailed>((resume) => {
    const stop = new AbortController();
    const goesOn = () => {
      went = true;
    };
    const ended = film(project, out, stop.signal, goesOn).then(
      (wrong) => resume(wrong === null ? Effect.void : failed(wrong)),
      (cause: unknown) => resume(failed(cause)),
    );
    const gone = Effect.callback<void>((resume) => {
      stop.abort();
      void ended.then(() => resume(Effect.void));
    });
    return Effect.timeoutOrElse(Effect.interruptible(gone), {
      duration: longestEnd,
      orElse: () =>
        Effect.logWarning("HyperFrames goes on, although nobody wants the film any more"),
    });
  });
  const silent = Effect.gen(function* () {
    do {
      went = false;
      yield* Effect.sleep(longestSilence);
    } while (went);
    return yield* failed("It did not go on any more");
  });
  yield* Effect.raceFirst(filming, silent);
});

export const renderVideo = Effect.fn("renderVideo")(function* <E>(
  v: Video,
  media: readonly Media[],
  asset: Asset<E>,
) {
  const files = projectFiles(v, media, asset);
  const film = Effect.gen(function* () {
    const cwd = yield* folder("agent-video-");
    const project = join(cwd, "project"),
      out = join(cwd, "output.mp4");
    yield* using("disk", () => mkdir(project));
    const all = yield* files;
    for (const [file, bytes] of Object.entries(all)) yield* write(join(project, file), bytes);
    yield* produce(project, out);
    const made = yield* read(out);
    return new Uint8Array(made);
  });
  return yield* Effect.scoped(film).pipe(
    Effect.catchTag("ToolFailed", (error) =>
      Effect.andThen(
        Effect.logError("Video export failed", error),
        new RenderFailed({ message: "Check HyperFrames, Chromium, FFmpeg and server storage." }),
      ),
    ),
  );
});

/** Makes the MP4 of a cut. A program can bring its own. */
export class Renderer extends Context.Service<
  Renderer,
  {
    readonly render: <E>(
      video: Video,
      media: readonly Media[],
      asset: Asset<E>,
    ) => Effect.Effect<Uint8Array, E | RenderFailed>;
  }
>()("@agent-video/sdk/film/Renderer") {}
export const rendererLayer = Layer.succeed(Renderer, Renderer.of({ render: renderVideo }));
