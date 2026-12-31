/** Effects for code with promises: what has not moved yet, and public functions that must go on giving promises. */
import { type Effect, type Layer, ManagedRuntime } from "effect";

export interface Bridge<R, E> {
  /** A refusal arrives as the same error object, so `instanceof`, `code` and `status` go on working. */
  readonly run: <A, E2>(
    effect: Effect.Effect<A, E2, R>,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<A>;
  readonly runtime: ManagedRuntime.ManagedRuntime<R, E>;
  /** Closes what the layer opened. */
  readonly close: () => Promise<void>;
}
/**
 * The one place where promises meet effects. `rejects` turns an error into the one that callers know, if that
 * is another class.
 */
export function bridge<R, E>(
  layer: Layer.Layer<R, E>,
  { rejects }: { readonly rejects?: (error: unknown) => unknown } = {},
): Bridge<R, E> {
  const runtime = ManagedRuntime.make(layer);
  return {
    runtime,
    run: (effect, options) => {
      const done = runtime.runPromise(effect, options);
      if (!rejects) return done;
      return done.catch((error: unknown) => Promise.reject(rejects(error)));
    },
    close: () => runtime.dispose(),
  };
}
