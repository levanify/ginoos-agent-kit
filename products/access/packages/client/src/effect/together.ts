/** Work that one request begins and others wait for. */
import { Effect, type Exit, type Fiber } from "effect";

/** Tells the host about work that has to end, although the request that began it is over. */
export type WaitUntil = (promise: Promise<unknown>) => void;

/**
 * How it ended, as a promise. On Cloudflare Workers a request can wait for another one only in this way.
 * With `Fiber.await`, a `Deferred` or a `Cache` it would be stopped, or would go on as the other request.
 */
export const endOf = <A, E>(
  fiber: Fiber.Fiber<A, E>,
  waitUntil: WaitUntil | undefined,
): Promise<Exit.Exit<A, E>> => {
  const { promise, resolve } = Promise.withResolvers<Exit.Exit<A, E>>();
  fiber.addObserver(resolve);
  // A host refuses it outside of a request, at once or later. The work goes on all the same.
  try {
    Promise.resolve(waitUntil?.(promise)).catch(() => {});
  } catch {
    // Nobody has to hear of it.
  }
  return promise;
};

/** Waits for a promise that `endOf` or `Promise.withResolvers` made, so that nothing rejects it. */
export const awaited = <A>(promise: Promise<A>): Effect.Effect<A> =>
  // oxlint-disable-next-line kit/no-effect-promise -- only our own code settles it, and never with an error
  Effect.promise(() => promise);
