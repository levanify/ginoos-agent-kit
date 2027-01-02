import { Effect } from "effect";
declare const work: Effect.Effect<number, "no">;
export const planted = Effect.catch(work, () => Effect.succeed(1));
