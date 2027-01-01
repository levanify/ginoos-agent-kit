/** Databases for tests: `memory:`, or a new one on the server in TEST_DATABASE_URL, gone afterwards. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duration, Effect, Layer } from "effect";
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

/**
 * Waits until every job is done or dead, also those that wait for their next try. So a test need not guess how long the
 * work in the background takes: `yield* offer; yield* jobsDone();`. Time has to go by, so not with a `TestClock`.
 */
export const jobsDone = Effect.fnUntraced(function* (longest: Duration.Input = "20 seconds") {
  const db = yield* Database;
  const left = db.all<{ job: string; id: string }>(
    "SELECT queue_name AS job, id FROM agent_jobs WHERE state NOT IN ('completed', 'failed') ORDER BY sequence",
  );
  const end = performance.now() + Duration.toMillis(longest);
  for (;;) {
    const open = yield* left;
    if (open.length === 0) return;
    if (performance.now() > end) {
      const names = open.map(({ job, id }) => `${job} ${id}`).join(", ");
      return yield* Effect.die(new Error(`These jobs did not end: ${names}`));
    }
    yield* Effect.sleep("10 millis");
  }
});
