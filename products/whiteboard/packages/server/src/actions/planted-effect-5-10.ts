import { Effect } from "effect";
export const planted = Effect.forEach([1, 2], (n) => Effect.succeed(n));
