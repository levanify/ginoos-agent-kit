import { Effect } from "effect";
export const planted = Effect.forever(Effect.sleep("1 second"));
