/** Excel files for programs with Effect. Our own code runs in browsers too, and takes the promises of `excel.ts`. */
import { Effect, Schema } from "effect";
import { readExcel, writeBaseExcel, writeExcel } from "./excel.ts";

class Broke extends Schema.TaggedError<Broke, { readonly brand: unique symbol }>()("Broke", {
  cause: Schema.Defect(),
}) {}
const from = <A>(work: () => Promise<A>): Effect.Effect<A> =>
  Effect.tryPromise({ try: work, catch: (cause) => new Broke({ cause }) }).pipe(
    // oxlint-disable-next-line kit/no-or-die -- what is wrong with a file is in the answer, so this is a bug of ours
    Effect.catchTag("Broke", ({ cause }) => Effect.die(cause)),
  );

/** `readExcel` as an Effect. */
export const excelIn = (...given: Parameters<typeof readExcel>) => from(() => readExcel(...given));
/** `writeExcel` as an Effect. */
export const excelOf = (...given: Parameters<typeof writeExcel>) =>
  from(() => writeExcel(...given));
/** `writeBaseExcel` as an Effect. */
export const excelOfBase = (...given: Parameters<typeof writeBaseExcel>) =>
  from(() => writeBaseExcel(...given));
