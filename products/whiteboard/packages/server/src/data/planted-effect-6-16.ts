import { Effect } from "effect";
declare const work: Effect.Effect<number, "no">;
export const { orDie } = Effect;
