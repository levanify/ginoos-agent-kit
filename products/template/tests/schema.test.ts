/** Databases that people have already filled must open with every later version. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { Database } from "@agent-kit/database/effect";
import { testLayer, testUrl } from "@agent-kit/database/effect/testing";
import { Effect, Exit, Schema, type Scope } from "effect";
import { rowsIn } from "../src/database.ts";
import { STEPS } from "../src/schema.ts";

/** Does something in the database at an address, once it has gone through these steps. */
const after = <T, E>(
  url: string,
  migrations: readonly string[],
  work: Effect.Effect<T, E, Database>,
) => Effect.provide(work, Database.layer({ url, name: "notes", migrations }));
const all = (sql: string) => Effect.flatMap(Database, (db) => db.all(sql));
const layout = all(
  "SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_schema='public' ORDER BY 1, 2",
);
const run = <T, E>(work: Effect.Effect<T, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(work));

test("no released step was changed", () => {
  const file = new URL("released/steps.json", import.meta.url);
  const released: string[] = JSON.parse(readFileSync(file, "utf8"));
  const now = STEPS.map((step) => createHash("sha256").update(step).digest("hex").slice(0, 16));
  assert.deepEqual(
    now.slice(0, released.length),
    released,
    "Databases that ran this step do not run it again. Undo the change, and add a step at the end. " +
      "Only if it was never released, take it out of tests/released/steps.json.",
  );
  if (process.env.UPDATE_CONTRACT === "1") writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
  else assert.deepEqual(released, now, "There is a new step. Run `pnpm test:update`.");
});

test("a step runs once, or not at all if it fails", () =>
  run(
    Effect.gen(function* () {
      const url = yield* testUrl;
      const before = yield* after(url, STEPS, layout);
      const wrong = "CREATE TABLE more(id text); UPDATE nowhere SET x=1;";
      const error = yield* Effect.flip(after(url, [...STEPS, wrong], layout));
      assert.match(String(error), /nowhere/);
      assert.deepEqual(yield* after(url, STEPS, layout), before);
      const right = [...STEPS, "CREATE TABLE more(id text);"];
      const more = yield* after(url, right, layout);
      assert.equal(more.length, before.length + 1);
      assert.deepEqual(yield* after(url, right, layout), more);
    }),
  ));

test("a step cannot leave rows that refer to nothing", () =>
  run(
    Effect.gen(function* () {
      const url = yield* testUrl;
      const fill =
        "INSERT INTO notes VALUES('o', 'n', 1); INSERT INTO shares VALUES('o', 'n', 'p', 'owner');";
      const filled = [...STEPS, fill];
      const count = all("SELECT count(*)::int AS n FROM notes");
      assert.deepEqual(yield* after(url, filled, count), [{ n: 1 }]);
      const error = yield* Effect.flip(after(url, [...filled, "DELETE FROM notes;"], count));
      assert.match(String(error), /shares_organization_note_fkey/);
      const alone = all("INSERT INTO shares VALUES('o', 'none', 'p', 'owner')");
      const refused = yield* Effect.flip(after(url, filled, alone));
      assert.equal(refused._tag, "ConstraintViolation");
      assert.deepEqual(yield* after(url, filled, count), [{ n: 1 }]);
    }),
  ));

test("a database from a newer version is refused, and not damaged", () =>
  run(
    Effect.gen(function* () {
      const url = yield* testUrl;
      const newer = [...STEPS, "CREATE TABLE more(id text);"];
      const before = yield* after(url, newer, layout);
      assert.match(String(yield* Effect.flip(after(url, STEPS, layout))), /newer version/);
      assert.deepEqual(yield* after(url, newer, layout), before);
    }),
  ));

test("a query that does not say whose rows it means neither compiles nor runs", () => {
  const Row = Schema.Struct({ note: Schema.String });
  const queries = Effect.gen(function* () {
    const rows = rowsIn(yield* Database);
    // @ts-expect-error -- it would read the notes of every organization.
    const everywhere = rows.of("studio").all(Row, "SELECT note FROM notes");
    const every = "SELECT note FROM notes WHERE organization=$1";
    // @ts-expect-error -- it would read every note of the organization.
    const whole = rows.about("studio", "one").all(Row, every);
    for (const query of [everywhere, whole]) assert.ok(Exit.isFailure(yield* Effect.exit(query)));
  });
  return run(Effect.provide(queries, testLayer({ name: "notes", migrations: STEPS })));
});
