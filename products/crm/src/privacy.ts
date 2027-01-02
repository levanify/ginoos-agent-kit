/** Finds linked tasks that too many people could see, and restricts them. For whoever has the database. */
import { parseArgs } from "node:util";
import { runProduct } from "@miso-agent-stack/product/effect/node";
import { Console, Effect, Layer } from "effect";
import { CannotRun } from "./errors.ts";
import { databaseHere } from "./live.ts";
import { restrict, review } from "./restriction.ts";
import { LOCAL, OrganizationId } from "./session.ts";
import { Stored, storedLayer } from "./stored.ts";

const usage = new CannotRun({
  message: `Expected one of
  review
  restrict TASK_ID VERSION
With --organization ID for an organization of Agent Access.`,
});

process.umask(0o077);
const {
  values: { organization = LOCAL },
  positionals: [action, id, version],
} = parseArgs({
  allowPositionals: true,
  options: { organization: { type: "string" } },
});
const start = Effect.gen(function* () {
  if (action !== "review" && !(action === "restrict" && id)) return yield* usage;
  const work = Effect.gen(function* () {
    const rows = (yield* Stored).of(OrganizationId.make(organization));
    if (action !== "restrict" || !id) {
      const shown = yield* rows.read(review);
      return yield* Console.table(shown);
    }
    yield* rows.write((all) => restrict(all, id, Number(version)));
    yield* Console.log("Restricted linked task to its creator:", id);
  });
  const database = databaseHere({ create: false });
  yield* Effect.provide(work, storedLayer.pipe(Layer.provide(database)));
});
runProduct(start, Layer.empty, { ends: true });
