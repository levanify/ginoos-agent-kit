/**
 * What must hold when many ask at the same moment. On a server these really run side by side, over two stores as two
 * copies of Video have them. A built-in database takes one after the other, but between the queries of one others come.
 */
import assert from "node:assert/strict";
import { atEnd, must } from "@miso-agent-stack/testing";
import { type TestContext, test } from "vitest";
import { actor, cutOf, database, openStore, type Store } from "./services.ts";

const alice = actor("Alice");
const input = cutOf({ title: "Test", scenes: [{ text: "Demo", seconds: 3 }] });
const sound = (bytes = 1) => ({
  ...{ id: crypto.randomUUID(), name: "cue.wav", type: "audio/wav" as const },
  ...{ duration: 1, hasAudio: true, bytes },
});

/** Asks 12 times at once, of two servers in turn. Gives the answers and the statuses of the refusals. */
async function open(t: TestContext) {
  const url = await database(t);
  const one = await openStore({ database: url });
  const other = url === "memory:" ? one : await openStore({ database: url });
  atEnd(t, () => one.close());
  if (other !== one) atEnd(t, () => other.close());
  async function together<T>(ask: (store: Store, i: number) => Promise<T>) {
    const ended = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) => ask(i % 2 ? other : one, i)),
    );
    return {
      done: ended.flatMap((each) => (each.status === "fulfilled" ? [each.value] : [])),
      refused: ended.flatMap((each) =>
        each.status === "rejected" ? [Number(Reflect.get(Object(each.reason), "status"))] : [],
      ),
    };
  }
  return { store: one, together };
}
const only = <T>(values: T[]) => must(values[0], "one");

test("of many edits of one revision one is saved, and the others hear that it changed", async (t) => {
  const { store, together } = await open(t);
  const { id } = await store.create(alice, input);
  const { done, refused } = await together((store, i) =>
    store.edit(alice, id, 1, (now) => ({ ...now, title: "Edit " + i })),
  );
  assert.equal(done.length, 1);
  assert.deepEqual(refused, Array(11).fill(409));
  assert.deepEqual(await store.read(alice, id), only(done));
  assert.deepEqual(
    (await store.history(alice, id)).map(({ revision }) => revision),
    [2, 1],
  );
});

test("a key that is sent many times at once makes one project, one note and one file", async (t) => {
  const { store, together } = await open(t);
  const projects = await together((store) => store.create(alice, input, "key"));
  assert.deepEqual(projects.refused, []);
  for (const project of projects.done) assert.deepEqual(project, only(projects.done));
  assert.equal((await store.list(alice, "")).length, 1);
  const { id } = only(projects.done);

  const notes = await together((store) => store.comment(alice, id, 1, 0, "Here", "key"));
  assert.deepEqual(notes.refused, []);
  assert.deepEqual(new Set(notes.done.map((note) => note.id)).size, 1);
  assert.equal((await store.notes(alice, id)).length, 1);

  const files = await together((store) => store.add(alice, id, sound(), Uint8Array.of(1), "key"));
  assert.deepEqual(files.refused, []);
  assert.deepEqual(new Set(files.done.map((file) => file.id)).size, 1);
  assert.equal((await store.assets(alice, id)).length, 1);
});

test("a key that is sent for many projects at once is used for one", async (t) => {
  const { store, together } = await open(t);
  const { done: projects } = await together((store) => store.create(alice, input));
  const { done, refused } = await together((store, i) =>
    store.comment(alice, must(projects[i]).id, 1, 0, "Here", "key"),
  );
  assert.equal(done.length, 1);
  assert.deepEqual(refused, Array(11).fill(400));
  const notes = await Promise.all(projects.map(({ id }) => store.notes(alice, id)));
  assert.equal(notes.flat().length, 1);
});

test("of many renders one begins, for whichever project", async (t) => {
  const { together } = await open(t);
  const { done: projects } = await together((store) => store.create(alice, input));
  for (const now of [Date.now(), Date.now() + 3_600_000]) {
    // The second time all of them find a lease that is over.
    const { done, refused } = await together((store, i) =>
      store.begin(alice, must(projects[i]).id, 1, now),
    );
    assert.equal(done.length, 1);
    assert.deepEqual(refused, Array(11).fill(503));
  }
  const { done } = await together((store, i) => store.job(alice, must(projects[i]).id, 1));
  assert.equal(done.filter((job) => job?.status === "rendering").length, 1);
});

test("many files at once do not pass the limit of a project", async (t) => {
  const { store, together } = await open(t);
  const { id } = await store.create(alice, input);
  const { done, refused } = await together((store) =>
    store.add(alice, id, sound(50 * 1024 * 1024), Uint8Array.of(1)),
  );
  assert.deepEqual([done.length, refused], [6, Array(6).fill(400)]);
  assert.equal((await store.assets(alice, id)).length, 6);
});

test("a film is only there for the revision that it shows, when an edit comes as it is saved", async (t) => {
  const { store, together } = await open(t);
  const { id } = await store.create(alice, input);
  for (let revision = 1; revision <= 6; revision++) {
    const lease = await store.begin(alice, id, revision);
    await together<unknown>((store, i) =>
      i === 5
        ? store.edit(alice, id, revision, (now) => now)
        : store.save(lease, Uint8Array.of(revision)),
    );
    await store.fail(lease);
    assert.equal((await store.read(alice, id)).revision, revision + 1);
    for (const each of [revision, revision + 1])
      assert.equal(await store.rendered(alice, id, each), false);
  }
});

test("somebody whose access ends is refused at once, also in the middle of many edits", async (t) => {
  const { store, together } = await open(t);
  const bob = actor("Bob");
  const { id } = await store.create(alice, input);
  await store.share(alice, id, { principal: "member:studio:bob", role: "editor" });
  const { refused } = await together(async (store, i) => {
    if (i === 3) await store.unshare(alice, id, "member:studio:bob");
    else await store.edit(bob, id, i + 1, (now) => now);
  });
  assert.ok(refused.every((status) => [404, 409].includes(status)));
  await assert.rejects(
    store.edit(bob, id, 1, (now) => now),
    { status: 404 },
  );
});
