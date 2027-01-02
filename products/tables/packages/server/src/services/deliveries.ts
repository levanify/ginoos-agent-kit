import { Cause, Effect, Exit, Result } from "effect";
import type { Fails } from "../data/refusals.ts";
import type { Answer } from "../rules/sending.ts";

interface Delivery {
  /** What the log calls it. */
  readonly what: string;
  /** Another one for each try. */
  readonly key: string;
  /** Gives nothing if it has to wait as it is, because the server stops. */
  readonly reach: Effect.Effect<Answer | undefined, Fails>;
  readonly note: (answer: Answer) => Effect.Effect<void, Fails>;
  /** Takes back the mark that it is on its way, however this ends. */
  readonly over: () => void;
  /** Follows once it is noted. */
  readonly settled: Effect.Effect<void>;
}
const isOfTheDatabase = ({ _tag }: Fails): boolean =>
  _tag === "DatabaseUnavailable" || _tag === "LockTimeout" || _tag === "SerializationFailure";

/**
 * Sends something and notes how that went. An answer that could not be noted is kept, so that the next look at what is
 * due notes it and does not send a second time.
 */
export function makeDeliveries(): (delivery: Delivery) => Effect.Effect<void> {
  const answers = new Map<string, Answer>();
  return ({ what, key, reach, note, over, settled }) => {
    // Whatever goes wrong before something is sent counts as a try, or it would be tried for ever. Only the database is
    // waited for, because without it nothing can be noted either.
    const asked = Effect.gen(function* () {
      const exit = yield* Effect.exit(reach);
      if (Exit.isSuccess(exit)) return exit.value;
      const failure = Result.getOrUndefined(Cause.findError(exit.cause));
      if (Cause.hasInterrupts(exit.cause) || (failure !== undefined && isOfTheDatabase(failure)))
        return yield* exit;
      yield* Effect.logError(`${what} went wrong:`, exit.cause);
      return { problem: "Something went wrong on the server", tryAgain: true } satisfies Answer;
    });
    // Nothing comes between the answer and its note.
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const answer = answers.get(key) ?? (yield* restore(asked));
        if (answer === undefined) return false;
        answers.set(key, answer);
        yield* note(answer);
        answers.delete(key);
        return true;
      }),
    ).pipe(
      Effect.ensuring(Effect.sync(over)),
      // After a failure the next look comes by itself, and not at once.
      Effect.flatMap((isNoted) => (isNoted ? settled : Effect.void)),
      Effect.ignoreCause({ log: "Error", message: `${what} could not be noted:` }),
    );
  };
}
