/** Databases that people have already filled must open with every later version. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { atEnd } from "@miso-agent-stack/testing";
import { type TestContext, test } from "vitest";
import { MIGRATIONS } from "../src/schema.ts";
import { migrate, STEPS } from "../src/sqlite.ts";
import { actor, cutOf, database, folder, openStore, sameFile } from "./services.ts";

/**
 * The first 16 letters of the SHA-256 of each released step. Add one for a new step. If an old one differs,
 * undo your change to that step: databases that ran it will not run it again.
 */
const RELEASED = {
  sqlite: ["2213101acc6db0a6"],
  postgres: [
    "b51d0c0416be9206",
    "edfb100eed0e28c3",
    "6b7fdf5cb149626a",
    "2fe914b19b93d8e9",
    "679ce4e5b3172c72",
  ],
};
const fingerprint = (content: string | Uint8Array) =>
  createHash("sha256").update(content).digest("hex");

/** What Agent Video 0.2.0 wrote before steps were counted: a dump of a real database, never to be changed. */
const before = readFileSync(new URL("fixtures/before-steps.sql", import.meta.url), "utf8");
const alice = { ...actor("Alice", "org_studio"), agent: { id: "conn_1", name: "Claude" } };
alice.person.id = "person_alice";
alice.principals = ["member:org_studio:person_alice"];

/** An SQLite file, and `take` for a store that takes it over: beside the file, or into a new database on the server. */
async function old(t: TestContext, fill: (db: DatabaseSync) => void) {
  const file = join(folder(t), "video.sqlite");
  const db = new DatabaseSync(file);
  fill(db);
  db.close();
  const url = await database(t);
  async function take({ staysOpen = true } = {}) {
    const store = await openStore(
      url === "memory:" ? { database: file } : { database: url, sqliteFile: file },
    );
    if (staysOpen) atEnd(t, () => store.close());
    return store;
  }
  return { file, take };
}

test("no released step was changed", () => {
  const found = (steps: readonly string[]) => steps.map((step) => fingerprint(step).slice(0, 16));
  assert.deepEqual({ sqlite: found(STEPS), postgres: found(MIGRATIONS) }, RELEASED);
});

test("a database from before steps keeps its projects, and retries still find their first result", async (t) => {
  const { file, take } = await old(t, (db) => db.exec(before));
  const was = fingerprint(readFileSync(file));
  const store = await take({ staysOpen: false });

  const [project] = await store.list(alice, "");
  assert.ok(project);
  const { id } = project;
  assert.equal((await store.read(alice, id)).title, "Before steps");
  assert.deepEqual(
    (await store.history(alice, id)).map(({ revision, author }) => [revision, author]),
    [
      [2, "Alice via Claude"],
      [1, "Alice via Claude"],
    ],
  );
  const [cue] = await store.assets(alice, id);
  sameFile(await store.asset(alice, id, cue?.id ?? ""), Uint8Array.of(1, 2, 3, 4));
  sameFile(await store.video(alice, id, 2), Uint8Array.of(9, 9));
  assert.equal((await store.job(alice, id, 2))?.status, "ready");
  assert.deepEqual(
    (await store.shares(alice, id)).map(({ principal, role }) => [principal, role]),
    [
      ["member:org_studio:person_alice", "owner"],
      ["member:org_studio:person_bob", "viewer"],
    ],
  );

  const made = cutOf({ title: "Before steps", scenes: [{ text: "Opening", seconds: 3 }] });
  assert.equal((await store.create(alice, made, "create-1")).id, id);
  const [note] = await store.notes(alice, id);
  assert.equal(note?.resolved, 0);
  assert.equal((await store.comment(alice, id, 2, 1, "Hold this shot", "comment-1")).id, note?.id);
  assert.equal((await store.notes(alice, id)).length, 1);
  assert.equal((await store.edit(alice, id, 2, (now) => ({ ...now, title: "After" }))).revision, 3);
  assert.equal(
    await store.rendered(alice, id, 3),
    false,
    "An edit also ends an export that was moved",
  );
  await store.close();

  assert.equal((await (await take()).read(alice, id)).title, "After", "It is moved once");
  assert.equal(fingerprint(readFileSync(file)), was, "The old file stays as it was");
});

test("a database of the very first release opens", async (t) => {
  // It had no receipts, jobs or events.
  const { take } = await old(t, (db) =>
    db.exec(before + "DROP TABLE receipts; DROP TABLE jobs; DROP TABLE events;"),
  );
  const store = await take();
  const [project] = await store.list(alice, "before");
  await store.begin(alice, project?.id ?? "", 2);
});

test("a database of 0.3.0 keeps the order of everything, all letters, and a render that was cut off", async (t) => {
  const ids = Array.from({ length: 3 }, () => crypto.randomUUID());
  const [first = "", second = "", personal = ""] = ids;
  const at = "2026-12-01T00:00:00.000Z";
  const large = crypto.randomUUID();
  const { take } = await old(t, (db) => {
    migrate(db);
    const project = db.prepare(
      "INSERT INTO projects(id,organization,owner,title,revision,updated,data,export) VALUES(?,?,?,?,1,?,?,?)",
    );
    const scenes = [{ text: "Demo", seconds: 3 }];
    for (const [id, organization, title] of [
      [first, "org_studio", "École"],
      [second, "org_studio", "ЛЕТО\0"],
      [personal, null, "Own"],
      [large, "org_studio", "Large"],
    ] as const) {
      const v = { ...cutOf({ title, scenes }), id, revision: 1, updated: at };
      // The database cannot hold this one, which nobody could download either. It can be rendered again.
      const film = id === large ? new Uint8Array(200 * 1024 * 1024 + 1) : null;
      project.run(id, organization, "person_alice", title, at, JSON.stringify(v), film);
      if (organization)
        db.prepare("INSERT INTO shares(project,principal,role) VALUES(?,?,'owner')").run(
          ...[id, "member:org_studio:person_alice"],
        );
    }
    // Letters that would come in another order by themselves.
    for (const name of ["b", "a", "c"]) {
      const meta = {
        id: crypto.randomUUID(),
        name,
        type: "audio/wav",
        duration: 1,
        hasAudio: true,
        bytes: 1,
      };
      db.prepare("INSERT INTO assets(project,id,meta,bytes) VALUES(?,?,?,?)").run(
        ...[
          first,
          meta.id,
          JSON.stringify(meta),
          name.charCodeAt(0) === 98 ? Uint8Array.of(98) : Uint8Array.of(0),
        ],
      );
      db.prepare(
        "INSERT INTO notes(project,id,revision,at,author,body,created,resolved) VALUES(?,?,1,0.1,'Alice',?,?,1)",
      ).run(first, crypto.randomUUID(), name, at);
    }
    db.prepare(
      "INSERT INTO jobs(job,project,revision,status,lease,trace,updated) VALUES('cut-off',?,1,'rendering',?,NULL,?)",
    ).run(first, Date.now() + 60_000, Date.now());
  });
  const store = await take();
  const titles = async (text: string) => (await store.list(alice, text)).map(({ title }) => title);
  assert.deepEqual(
    await titles(""),
    ["Large", "ЛЕТО\uFFFD", "École"],
    "Changed at the same time, made in this order",
  );
  assert.deepEqual(await titles("ÉCOLE"), ["École"]);
  assert.deepEqual(await titles("лето"), ["ЛЕТО\uFFFD"]);
  const media = await store.assets(alice, first);
  assert.deepEqual(
    media.map(({ name }) => name),
    ["b", "a", "c"],
  );
  sameFile(await store.asset(alice, first, media[0]?.id ?? ""), Uint8Array.of(98));
  const notes = await store.notes(alice, first);
  assert.deepEqual(
    notes.map(({ body, at, resolved }) => [body, at, resolved]),
    [
      ["c", 0.1, 1],
      ["a", 0.1, 1],
      ["b", 0.1, 1],
    ],
  );
  await assert.rejects(store.read(alice, personal), { status: 404 });
  await assert.rejects(store.begin(alice, second, 1), { status: 503 });
  assert.equal((await store.job(alice, first, 1, Date.now() + 120_000))?.status, "failed");
  const lease = await store.begin(alice, large, 1);
  assert.equal(await store.rendered(alice, large, 1), false);
  await store.save(lease, Uint8Array.of(1));
});

test("refuses a database from a newer version instead of damaging it", async (t) => {
  const { file, take } = await old(t, (db) => db.exec(`PRAGMA user_version=${STEPS.length + 1}`));
  await assert.rejects(take(), /at step/);
  assert.equal(existsSync(file + ".postgres"), false);
});
