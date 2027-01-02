import { Effect } from "effect";
declare const work: Effect.Effect<number, "no">;
class Lost extends Error {}
export const planted = work.pipe(Effect.mapError(() => new Lost()));
