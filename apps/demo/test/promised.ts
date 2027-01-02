import { Effect, Schema } from "effect";
import { Stop, textOf } from "../kit/src/stop.ts";

/** Runs it, and rejects with what somebody would read. */
export const promised = <A, E>(work: Effect.Effect<A, E>): Promise<A> =>
  Effect.runPromise(
    Effect.mapError(work, (error) => (Schema.is(Stop)(error) ? new Error(textOf(error)) : error)),
  );
