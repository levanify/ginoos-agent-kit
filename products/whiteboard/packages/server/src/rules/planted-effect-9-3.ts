import { Effect } from "effect";
export const planted = Effect.gen(function* () {
  try {
    return yield* Effect.succeed(1);
  } catch {
    return 0;
  }
});
