/** Says what is closing just now, so that an end that takes too long can name it. */
import { Context, Effect } from "effect";

export interface Part {
  readonly name: string;
}
/** That of `@miso-agent-stack/product`, which this package does not use, by its name. Without that package nobody looks. */
export const Closing = Context.Reference<Set<Part>>("@miso-agent-stack/Closing", {
  defaultValue: () => new Set(),
});
/** Gives an end a name for the log. */
export const closing = <A, E, R>(
  name: string,
  end: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.flatMap(Closing, (all) => {
    const part = { name };
    return Effect.ensuring(
      Effect.andThen(
        Effect.sync(() => all.add(part)),
        end,
      ),
      Effect.sync(() => all.delete(part)),
    );
  });
