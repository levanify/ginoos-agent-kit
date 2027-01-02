/** New IDs. A test gives its own, so it knows them before. */
import { Context, Effect } from "effect";

/** Where `newId` takes them from. In a test: `Effect.provideService(Ids, Effect.succeed("…"))`. */
export const Ids = Context.Reference<Effect.Effect<string>>("@miso-agent-stack/product/Ids", {
  defaultValue: () => Effect.sync(() => crypto.randomUUID()),
});
/** A new UUID that nobody can guess. */
export const newId: Effect.Effect<string> = Effect.flatten(Ids);
