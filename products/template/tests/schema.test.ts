/** Databases that people have already filled must open with every later version. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { migrate, openDatabase } from "../src/database.ts";
import { STEPS } from "../src/schema.ts";

const database = (t: { after(work: () => void): void }) => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  return db;
};
const layout = (db: DatabaseSync) => db.prepare("SELECT name, sql FROM sqlite_schema ORDER BY name").all();
const stepsOf = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;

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

test("a step runs once, or not at all if it fails", (t) => {
  const db = database(t);
  migrate(db);
  const before = layout(db);
  const wrong = "CREATE TABLE more(id TEXT) STRICT; UPDATE nowhere SET x=1;";
  assert.throws(() => migrate(db, [...STEPS, wrong]), /nowhere/);
  assert.deepEqual([layout(db), stepsOf(db)], [before, STEPS.length]);
  const right = [...STEPS, "CREATE TABLE more(id TEXT) STRICT;"];
  migrate(db, right);
  migrate(db, right);
  assert.equal(stepsOf(db), STEPS.length + 1);
});

test("a step cannot leave rows that refer to nothing", (t) => {
  const db = database(t);
  migrate(db);
  db.exec("INSERT INTO notes VALUES('o', 'n', 1); INSERT INTO shares VALUES('o', 'n', 'p', 'owner');");
  assert.throws(() => migrate(db, [...STEPS, "DELETE FROM notes;"]), /broken references/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM notes").get()?.n, 1);
  assert.throws(() => db.exec("INSERT INTO shares VALUES('o', 'none', 'p', 'owner')"), /FOREIGN KEY/);
});

test("a database from a newer version is refused, and not damaged", (t) => {
  const db = database(t);
  db.exec(`PRAGMA user_version=${STEPS.length + 1}`);
  assert.throws(() => migrate(db), /newer version/);
  assert.deepEqual(layout(db), []);
});

test("a query that does not say whose rows it means neither compiles nor runs", () => {
  const db = openDatabase(":memory:");
  const organization = db.of("studio");
  // @ts-expect-error -- it would read the notes of every organization.
  assert.throws(() => organization.all("SELECT * FROM notes"), /organization/);
  const note = db.about("studio", "one");
  // @ts-expect-error -- it would read every note of the organization.
  assert.throws(() => note.all("SELECT * FROM notes WHERE organization=:organization"), /note/);
  db.close();
});
