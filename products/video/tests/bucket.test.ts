/** Media and films in a bucket instead of the database. */
import assert from "node:assert/strict";
import { atEnd, listening } from "@miso-agent-stack/testing";
import { test } from "vitest";
import { actor, cutOf, database, openStore, sameFile } from "./services.ts";

test("films and media can be in a bucket, and an edit or a refused file leaves nothing there for long", async (t) => {
  const objects = new Map<string, Uint8Array>();
  const origin = await listening(t, async (request) => {
    const { pathname } = new URL(request.url);
    const found = objects.get(pathname);
    if (request.method === "PUT") objects.set(pathname, await request.bytes());
    if (request.method === "DELETE") objects.delete(pathname);
    if (request.method !== "GET") return new Response(null);
    return found ? new Response(new Uint8Array(found)) : new Response(null, { status: 404 });
  });
  const store = await openStore({
    database: await database(t),
    bucket: {
      url: `${origin}/films`,
      ...{ region: "auto", accessKeyId: "id", secretAccessKey: "secret" },
    },
  });
  atEnd(t, () => store.close());

  const alice = actor("Alice");
  const { id } = await store.create(
    alice,
    cutOf({ title: "Test", scenes: [{ text: "A", seconds: 3 }] }),
  );
  const sound = {
    name: "cue.wav",
    type: "audio/wav" as const,
    duration: 1,
    hasAudio: true,
    bytes: 2,
  };
  const add = (bytes: Uint8Array, key: string) =>
    store.add(alice, id, { ...sound, id: crypto.randomUUID() }, bytes, key);
  const kept = await add(Uint8Array.of(1, 2), "one");
  await store.save(await store.begin(alice, id, 1), Uint8Array.of(3));
  assert.deepEqual([...objects.values()].map(String).sort(), ["1,2", "3"]);
  sameFile(await store.asset(alice, id, kept.id), Uint8Array.of(1, 2));
  sameFile(await store.video(alice, id, 1), Uint8Array.of(3));

  await store.edit(alice, id, 1, (now) => now);
  await assert.rejects(add(Uint8Array.of(9), "one"), { status: 400 });
  await assert.rejects(store.video(alice, id, 1), { status: 404 });
  assert.equal(objects.size, 3);
  assert.equal(await store.sweep(), 0, "Not before a day is over");
  assert.equal(objects.size, 3);
  sameFile(await store.asset(alice, id, kept.id), Uint8Array.of(1, 2));
  await assert.rejects(
    store.add(actor("Bob"), id, { ...sound, id: crypto.randomUUID() }, Uint8Array.of(8)),
    {
      status: 404,
    },
  );
  assert.equal(objects.size, 3, "A stranger sends nothing there");
});
