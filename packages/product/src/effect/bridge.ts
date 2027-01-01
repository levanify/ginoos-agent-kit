/** Effects for code with promises: what has not moved yet, and public functions that must go on giving promises. */
import { Cause, Context, Deferred, Duration, Effect, Exit, Layer, ManagedRuntime } from "effect";
import { Closing, type Part, sayClosing } from "./closing.ts";
import { Stopping } from "./http.ts";
import { hold, LONGEST_STOP, makeAtWork, quietClock, Underway, within } from "./underway.ts";

/** In milliseconds, also when the work before it took all the time. */
const LEAST_FOR_LAYER = 2_000;

export interface Bridge<R, E> {
  /**
   * A refusal arrives as the same error object, so `instanceof`, `code` and `status` go on working. After `close` was
   * called it rejects, and starts nothing.
   */
  readonly run: <A, E2>(
    effect: Effect.Effect<A, E2, R>,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<A>;
  readonly runtime: ManagedRuntime.ManagedRuntime<R, E>;
  /**
   * Takes nothing new, waits for every `run` and every request of a `webHandler` that began, and then closes what the
   * layer opened. What the runtime was given directly does not hold it up. Every call gives the same end. A program
   * that never calls it still ends when it is done: loops of the layer do not keep it alive, and work under way does.
   */
  readonly close: () => Promise<void>;
}
/**
 * The one place where promises meet effects. `rejects` turns an error into the one that callers know, if that
 * is another class. What takes longer than `longestClose` when it closes is stopped: eight seconds.
 */
export function bridge<R, E>(
  layer: Layer.Layer<R, E>,
  {
    rejects = (error) => error,
    longestClose = LONGEST_STOP,
  }: {
    readonly rejects?: (error: unknown) => unknown;
    readonly longestClose?: Duration.Input;
  } = {},
): Bridge<R, E> {
  const atWork = makeAtWork();
  const stopping = Deferred.makeUnsafe<void>();
  const parts = new Set<Part>();
  const ending = Layer.mergeAll(
    Layer.succeed(Stopping, stopping),
    Layer.succeed(Underway, atWork),
    Layer.succeed(Closing, parts),
  );
  const runtime = ManagedRuntime.make(Layer.provide(Layer.provideMerge(layer, ending), quietClock));
  let end: Promise<void> | undefined;
  const closeAll = async () => {
    const letGo = hold();
    const began = performance.now();
    // With its own log. Afterwards it is gone.
    const context = runtime.cachedContext ?? Context.empty();
    try {
      await atWork.end(longestClose);
      const left = Duration.toMillis(longestClose) - (performance.now() - began);
      // The runtime does not know the requests of a web handler, and they wait for an answer.
      const all = Promise.all([runtime.dispose(), atWork.isEmpty]);
      const isClosed = await within(all, Math.max(left, LEAST_FOR_LAYER));
      if (isClosed) return;
      const count = atWork.leaveBehind();
      // What a layer began, or is slow to close, is known to nobody here.
      const what = count
        ? `something cannot be stopped and goes on. Work left behind: ${count}.`
        : "what it works with has not ended, such as a database or a loop.";
      const names = parts.size ? ` ${sayClosing(parts)}` : "";
      Effect.runForkWith(atWork.told ?? context)(
        Effect.logWarning(`It is closed, but ${what}${names}`),
      );
    } finally {
      // Nobody waits for an answer for ever, also when the layer fails to close.
      atWork.leaveBehind();
      letGo();
    }
  };
  return {
    runtime,
    run: async <A, E2>(effect: Effect.Effect<A, E2, R>, options?: Effect.RunOptions) => {
      const { promise, resolve } = Promise.withResolvers<Exit.Exit<A, E | E2> | undefined>();
      const entry = atWork.enter(() => resolve(undefined));
      if (!entry) throw rejects(new Error("This is closed already."));
      void runtime.runPromiseExit(effect, options).then(resolve);
      const exit = await promise;
      entry.leave();
      if (exit && Exit.isSuccess(exit)) return exit.value;
      const wasCut = !exit || (Cause.hasInterruptsOnly(exit.cause) && !options?.signal?.aborted);
      if (!exit || (wasCut && atWork.isEnding()))
        throw rejects(new Error("This was closed before it was done."));
      throw rejects(Cause.squash(exit.cause));
    },
    close: () => {
      if (!end) {
        // Answers without an end hear of it, and end.
        Deferred.doneUnsafe(stopping, Exit.void);
        end = closeAll();
      }
      return end;
    },
  };
}
