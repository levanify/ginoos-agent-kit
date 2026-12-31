/** Databases for tests: `memory:`, or a new one on the server in TEST_DATABASE_URL, gone afterwards. */
import { Effect, Layer } from "effect";
import type { SqlClient } from "effect/sql";
import { testDatabase } from "../testing.ts";
import { Database, type Options } from "./database.ts";

/** An address for tests that open the database more than once, or in another process. */
export const testUrl = Effect.map(
  Effect.acquireRelease(
    Effect.promise(() => testDatabase()),
    ({ remove }) => Effect.promise(() => remove()),
  ),
  ({ url }) => url,
);

/**
 * A fresh database for each time that the layer is built:
 *
 *   test("…", () => Effect.runPromise(program.pipe(Effect.provide(testLayer({ name: "kanban", migrations: MIGRATIONS })))));
 */
export const testLayer = (
  options: Omit<Options, "url">,
): Layer.Layer<Database | SqlClient.SqlClient> =>
  Layer.unwrap(Effect.map(testUrl, (url) => Database.layer({ ...options, url }))).pipe(Layer.orDie);
