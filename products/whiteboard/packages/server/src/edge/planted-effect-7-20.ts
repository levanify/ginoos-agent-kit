import { Effect } from "effect";
declare const read: Effect.Effect<number, { readonly _tag: "DatabaseBusy" }>;
export const planted = read.pipe(Effect.catchTag("DatabaseBusy", Effect.die));
