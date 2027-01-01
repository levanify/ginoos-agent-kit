/** Work that a server does again and again by itself, such as clearing up or looking for news. */
import { Clock, type Duration, Effect, type Scope } from "effect";
import { quietClock } from "./quiet.ts";
import { whyOf } from "./why.ts";

export interface Rounds {
  /** The time from the end of one round to the next, and before the first one. */
  readonly every: Duration.Input;
  /** A round that takes longer is stopped and counts as failed, so that what never answers does not end all rounds. */
  readonly longest: Duration.Input;
}
/**
 * Does `work` every so often until the scope closes. Whatever goes wrong in a round, the next one comes, and the log has
 * `name` with the names and places of the errors, without their words. What only waits for its next round does not keep a
 * program alive. It is for what may be missed once: work that must be done is a job.
 */
export const repeating = <E, R>(
  name: string,
  { every, longest }: Rounds,
  work: Effect.Effect<unknown, E, R>,
): Effect.Effect<void, never, R | Scope.Scope> =>
  Effect.gen(function* () {
    const clock = yield* quietClock;
    const wait = Effect.provideService(Effect.sleep(every), Clock.Clock, clock);
    const round = Effect.timeout(work, longest).pipe(
      // Also work that interrupts itself. When the scope closes, nothing here runs any more.
      Effect.catchCause((cause) => Effect.logError(`${name} failed`, whyOf(cause))),
    );
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(wait, round)));
  });
