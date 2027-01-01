/** What a project gives as promises. */
import { Effect, Schema } from "effect";
import { type AccessFailure, failureOf } from "./errors.ts";

/** By its name, because a program can have two copies of this package. */
export const isAccessError = (cause: unknown): cause is Error & { readonly code: string } =>
  cause instanceof Error &&
  cause.name === "AccessError" &&
  "code" in cause &&
  typeof cause.code === "string";

class GivenFailed extends Schema.TaggedError<GivenFailed, { readonly brand: unique symbol }>()(
  "GivenFailed",
  { cause: Schema.Defect() },
) {}
export const asked = <A>(ask: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    // Without types some give the value itself.
    try: (signal) => Promise.resolve(ask(signal)),
    catch: (cause) => new GivenFailed({ cause }),
  });
/** Nobody here can know it. Whoever wrote the function gets it back as it was. */
export const asItWas = ({ cause }: GivenFailed) => Effect.die(cause);

/** For a function that is not expected to fail. */
export const trusted = <A>(ask: (signal: AbortSignal) => Promise<A>): Effect.Effect<A> =>
  asked(ask).pipe(Effect.catchTag("GivenFailed", asItWas));
/** Only an `AccessError` is expected. Everything else comes out as it was. */
export const attempt = <A>(
  ask: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, AccessFailure> =>
  asked(ask).pipe(
    Effect.catchTag("GivenFailed", (failure) => {
      const { cause } = failure;
      return isAccessError(cause)
        ? Effect.fail(failureOf(cause.code, cause.message, cause))
        : asItWas(failure);
    }),
  );
