/** Databases for tests: `memory:`, or a new one on the server in TEST_DATABASE_URL, gone afterwards. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer } from "effect";
import type { SqlClient } from "effect/sql";
import { testDatabase } from "../testing.ts";
import { Database, type Options } from "./database.ts";

const made = Effect.map(
  Effect.acquireRelease(
    Effect.promise(() => testDatabase()),
    ({ remove }) => Effect.promise(() => remove()),
  ),
  ({ url }) => url,
);

const folder = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "agent-kit-test-"))),
  (path) => Effect.promise(() => rm(path, { recursive: true, force: true })),
);
/**
 * The address of a new database for a test that opens it more than once, or in another process: on the server in
 * TEST_DATABASE_URL, or else a folder. Close it before you open a folder again.
 */
export const testUrl = Effect.flatMap(made, (url) =>
  url === "memory:" ? Effect.map(folder, (path) => join(path, "data")) : Effect.succeed(url),
);

/**
 * A fresh database for each time that the layer is built:
 *
 *   test("…", () => Effect.runPromise(program.pipe(Effect.provide(testLayer({ name: "kanban", migrations: MIGRATIONS })))));
 */
export const testLayer = (
  options: Omit<Options, "url">,
): Layer.Layer<Database | SqlClient.SqlClient> =>
  Layer.unwrap(Effect.map(made, (url) => Database.layer({ ...options, url }))).pipe(Layer.orDie);
