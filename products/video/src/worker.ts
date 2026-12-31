/** Makes the films that are waiting, one at a time. */
import { Jobs } from "@agent-kit/database/effect";
import { Effect, Fiber, Schedule } from "effect";
import { Renderer } from "./film.ts";
import { Render, Renders, type Task } from "./renders.ts";
import { Store } from "./store.ts";

const STOPPED = "Check HyperFrames, Chromium, FFmpeg and server storage.";

const makeFilm = Effect.fn("makeFilm")(function* (task: Task) {
  const renders = yield* Renders;
  const store = yield* Store;
  const renderer = yield* Renderer;
  const { video, revision, who } = task;
  const cut = yield* store.past(who, video, revision);
  const media = yield* store.assets(who, video);
  const bytes = yield* renderer.render(cut, media, (id) => store.asset(who, video, id));
  yield* renders.finish(task, bytes);
});

/** Whoever waits hears how it ended, so to the queue it is always done. */
export const handle = Effect.fnUntraced(function* (task: Task) {
  const renders = yield* Renders;
  // One that was stopped comes again after the next start. It has failed already, and its person may have begun another.
  if (!(yield* renders.keep(task))) return;
  // The database can be busy or away for a while. A later one keeps the encoder, or `finish` refuses the film.
  const keep = Effect.ignore(renders.keep(task), { log: "Warn" });
  yield* Effect.forkScoped(Effect.repeat(Effect.delay(keep, "15 seconds"), Schedule.forever));
  const failed = ({ message }: { readonly message: string }) => renders.fail(task, message);
  const work = makeFilm(task).pipe(
    Effect.catchTags({
      ...{ NotFound: failed, NotAllowed: failed, RevisionChanged: failed, RenderFailed: failed },
      ...{ StorageUnavailable: failed },
    }),
  );
  const making = yield* Effect.forkScoped(work);
  // Noted before the programs have ended, which can take longer than a server has.
  yield* Fiber.join(making).pipe(
    Effect.onInterrupt(() => Effect.ignore(renders.fail(task, STOPPED), { log: "Warn" })),
  );
}, Effect.scoped);

/** `onDead`: a mistake of ours, or a server that was gone in the middle. */
export const Encoder = Jobs.worker(Render, handle, {
  onDead: (task) => Effect.flatMap(Renders, (renders) => renders.fail(task, null)),
});
