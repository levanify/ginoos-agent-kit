/** What somebody reads who starts a product and cannot. */
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { Effect, Layer } from "effect";
import { Database, type Options } from "../src/effect/index.ts";
import { atEnd, CARDS } from "./effect-support.ts";

const words = async (options: Omit<Options, "name">) => {
  const opening = Effect.scoped(Layer.build(Database.layer({ name: "boards", ...options })));
  const error = await Effect.runPromise(Effect.flip(opening));
  return `${error._tag}: ${error.message}`;
};

test("What SQLite and the system say reaches whoever starts the product", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "open-"));
  atEnd(t, () => rm(folder, { recursive: true }));
  const file = join(folder, "old.sqlite");
  const old = new DatabaseSync(file);
  old.exec(
    "CREATE TABLE cards (id INTEGER PRIMARY KEY, title TEXT); INSERT INTO cards VALUES (1, NULL)",
  );
  old.close();
  const upgrade = (from: DatabaseSync) =>
    from.exec(
      "CREATE TABLE strict (title TEXT NOT NULL); INSERT INTO strict SELECT title FROM cards",
    );
  const moved = await words({ url: file, migrations: [CARDS], sqlite: { upgrade, tables: [] } });
  assert.match(moved, /^DatabaseNotOpened: NOT NULL constraint failed: strict.title/);
  const place = join(folder, "file");
  await writeFile(place, "");
  const inside = await words({ url: join(place, "data"), migrations: [CARDS] });
  assert.match(inside, /^DatabaseNotOpened: EEXIST: file already exists/);
  for (const each of [moved, inside]) assert.doesNotMatch(each, /Postgres/);
});

test("What Postgres says about the data of a step does not repeat the data", async () => {
  const fill = "CREATE TABLE a (b text UNIQUE); INSERT INTO a VALUES ('secret'), ('secret')";
  const said = await words({ url: "memory:", migrations: [fill] });
  assert.doesNotMatch(said, /secret/);
});
