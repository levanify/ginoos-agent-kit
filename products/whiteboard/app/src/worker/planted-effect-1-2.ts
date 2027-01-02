import { Effect } from "effect";
export const planted = Effect.gen(function* () {
  yield* Effect.fail("no" as const);
});
