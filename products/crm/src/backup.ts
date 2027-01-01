/** Copies the built-in database into a new file. */
import { writeFile } from "node:fs/promises";
import { Database } from "@agent-kit/database/effect";
import { runProduct } from "@agent-kit/product/effect/node";
import { Console, Effect, Layer } from "effect";
import { CannotRun } from "./errors.ts";
import { databaseAt, databaseHere } from "./live.ts";

process.umask(0o077);
const target = process.argv[2];
const start = Effect.gen(function* () {
  if (!target)
    return yield* new CannotRun({
      message: "Pass a new file path as backup destination",
    });
  const work = Effect.gen(function* () {
    const copy = yield* (yield* Database).copy;
    yield* Effect.tryPromise({
      try: (signal) =>
        writeFile(target, copy.stream(), { flag: "wx", mode: 0o600, signal }),
      catch: (cause) =>
        new CannotRun({
          message: cause instanceof Error ? cause.message : String(cause),
        }),
    });
    // A copy that does not open is none.
    yield* Effect.scoped(
      Layer.build(databaseAt({ url: "memory:", start: copy })),
    );
  });
  yield* Effect.provide(work, databaseHere({ create: false }));
  yield* Console.log("Verified backup:", target);
});
runProduct(start, Layer.empty, { ends: true });
