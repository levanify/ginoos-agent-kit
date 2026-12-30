/** Databases that people have already filled must open with every later version. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type TestContext, test } from "node:test";
import { cut } from "../src/engine.ts";
import { migrate, STEPS } from "../src/schema.ts";
import { openStore } from "../src/store.ts";
import { actor, folder } from "./support.ts";

/**
 * The first 16 letters of the SHA-256 of each released step. Add one for a new step. If an old one differs,
 * undo your change to that step: databases that ran it will not run it again.
 */
const RELEASED = ["2213101acc6db0a6"];

/** What Agent Video 0.2.0 wrote before steps were counted: a dump of a real database, never to be changed. */
const before = readFileSync(new URL("fixtures/before-steps.sql", import.meta.url), "utf8");
const alice = { ...actor("Alice", "org_studio"), agent: { id: "conn_1", name: "Claude" } };
alice.person.id = "person_alice";
alice.principals = ["member:org_studio:person_alice"];

const layout = (db: DatabaseSync) =>
  db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name").all();
const version = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;
function database(t: TestContext, sql: string) {
  const path = join(folder(t), "video.sqlite");
  const db = new DatabaseSync(path);
  db.exec(sql);
  t.after(() => db.isOpen && db.close());
  return { path, db };
}

test("no released step was changed", () => {
  const found = STEPS.map((step) => createHash("sha256").update(step).digest("hex").slice(0, 16));
  assert.deepEqual(found, RELEASED);
});

test("a database from before steps keeps its projects, and retries still find their first result", (t) => {
  const { path, db } = database(t, before);
  db.close();
  const store = openStore(path);
  t.after(() => store.close());

  const [project] = store.list(alice, "");
  assert.ok(project);
  const { id } = project;
  assert.equal(store.read(alice, id).title, "Before steps");
  assert.deepEqual(
    store.history(alice, id).map(({ revision, author }) => [revision, author]),
    [
      [2, "Alice via Claude"],
      [1, "Alice via Claude"],
    ],
  );
  const [cue] = store.assets(alice, id);
  assert.deepEqual(store.asset(alice, id, cue?.id ?? ""), Uint8Array.of(1, 2, 3, 4));
  assert.deepEqual(store.video(alice, id, 2), Uint8Array.of(9, 9));
  assert.equal(store.job(alice, id, 2)?.status, "ready");
  assert.deepEqual(
    store.shares(alice, id).map(({ principal, role }) => [principal, role]),
    [
      ["member:org_studio:person_alice", "owner"],
      ["member:org_studio:person_bob", "viewer"],
    ],
  );

  const made = cut.parse({ title: "Before steps", scenes: [{ text: "Opening", seconds: 3 }] });
  assert.equal(store.create(alice, made, "create-1").id, id);
  const [note] = store.notes(alice, id);
  assert.equal(store.comment(alice, id, 2, 1, "Hold this shot", "comment-1").id, note?.id);
  assert.equal(store.notes(alice, id).length, 1);
  assert.equal(store.edit(alice, id, 2, (now) => ({ ...now, title: "After" })).revision, 3);
});

test("old and new databases end with the same tables, which only steps can make", (t) => {
  const fresh = new DatabaseSync(":memory:");
  migrate(fresh);
  const { path, db } = database(t, before);
  // The very first release had no receipts, jobs or events.
  const { path: first, db: older } = database(
    t,
    before + "DROP TABLE receipts; DROP TABLE jobs; DROP TABLE events;",
  );
  for (const file of [path, first, join(folder(t), "new.sqlite")]) openStore(file).close();
  const made = new DatabaseSync(":memory:");
  migrate(made);
  for (const each of [db, older]) {
    assert.deepEqual(layout(each), layout(fresh));
    assert.equal(version(each), STEPS.length);
  }
});

test("a step that fails leaves the database as it was, and can run once it is right", (t) => {
  const { db } = database(t, before);
  const wrong = "ALTER TABLE projects ADD COLUMN color TEXT; UPDATE nowhere SET x=1;";
  migrate(db);
  const was = layout(db);
  assert.throws(() => migrate(db, [...STEPS, wrong]), /nowhere/);
  assert.deepEqual(layout(db), was);
  assert.equal(version(db), STEPS.length);

  migrate(db, [...STEPS, "ALTER TABLE projects ADD COLUMN color TEXT;"]);
  migrate(db, [...STEPS, "ALTER TABLE projects ADD COLUMN color TEXT;"]);
  assert.equal(version(db), STEPS.length + 1);
  assert.deepEqual(
    { ...db.prepare("SELECT title,color FROM projects").get() },
    { title: "Before steps", color: null },
  );
});

test("a step can rebuild a table that others refer to, and may not break what they refer to", (t) => {
  const { db } = database(t, before);
  const rebuild = (where: string) =>
    `CREATE TABLE next(id TEXT PRIMARY KEY, title TEXT NOT NULL) STRICT;
     INSERT INTO next SELECT id,title FROM projects ${where}; DROP TABLE projects; ALTER TABLE next RENAME TO projects;`;
  assert.throws(() => migrate(db, [...STEPS, rebuild("WHERE false")]), /broken references/);
  assert.equal(version(db), STEPS.length);
  migrate(db, [...STEPS, rebuild("")]);
  assert.equal(
    db.prepare("SELECT count(*) AS n FROM shares JOIN projects ON project=projects.id").get()?.n,
    2,
  );
  assert.throws(() => db.exec("INSERT INTO shares VALUES('nothing','x','viewer')"), /FOREIGN KEY/);
});

test("refuses a database from a newer version instead of damaging it", (t) => {
  const { path, db } = database(t, `PRAGMA user_version=${STEPS.length + 1}`);
  assert.throws(() => openStore(path), /at step/);
  assert.deepEqual(layout(db), []);
});
