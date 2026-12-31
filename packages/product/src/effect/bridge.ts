/** Effects for code with promises: what has not moved yet, and public functions that must go on giving promises. */
import { Cause, Deferred, type Duration, type Effect, Exit, Layer, ManagedRuntime } from "effect";
import { Stopping } from "./http.ts";
import { hold, LONGEST_STOP, makeAtWork, quietClock, Underway } from "./underway.ts";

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
  const ending = Layer.merge(Layer.succeed(Stopping, stopping), Layer.succeed(Underway, atWork));
  const runtime = ManagedRuntime.make(Layer.provide(Layer.provideMerge(layer, ending), quietClock));
  let end: Promise<void> | undefined;
  return {
    runtime,
    run: async (effect, options) => {
      const exit = await atWork.start(() => runtime.runPromiseExit(effect, options));
      if (!exit) throw rejects(new Error("This is closed already."));
      if (Exit.isSuccess(exit)) return exit.value;
      const wasCut = Cause.hasInterruptsOnly(exit.cause) && !options?.signal?.aborted;
      if (wasCut && atWork.isEnding())
        throw rejects(new Error("This was closed before it was done."));
      throw rejects(Cause.squash(exit.cause));
    },
    close: () => {
      if (!end) {
        // Answers without an end hear of it, and end.
        Deferred.doneUnsafe(stopping, Exit.void);
        const letGo = hold();
        end = atWork
          .end(longestClose)
          .then(() => runtime.dispose())
          .finally(letGo);
      }
      return end;
    },
  };
}
