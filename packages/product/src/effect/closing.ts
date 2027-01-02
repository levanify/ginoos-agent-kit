/** What is closing just now, so that an end that takes too long can say what it waited for. */
import { Context, Effect } from "effect";

export interface Part {
  readonly name: string;
}
/** `@miso-agent-stack/database` knows it by the same name, without using this package. */
export const Closing = Context.Reference<Set<Part>>("@miso-agent-stack/Closing", {
  defaultValue: () => new Set(),
});
/**
 * Gives the end of a service a name: `Effect.addFinalizer(() => closing("the browser", stopBrowser))`. If the program has
 * to be cut off while this runs, the log names it. Never put into the name what a person wrote.
 */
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
/** For the log, after what was wrong. */
export const sayClosing = (all: ReadonlySet<Part>): string => {
  const names = [...new Set([...all].map(({ name }) => name))];
  return `Still closing: ${names.join(", ") || "something without a name. `closing` gives it one"}.`;
};
