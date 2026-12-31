/** Media and films in a bucket instead of the database. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { serve } from "@hono/node-server";
import { cut } from "../src/engine.ts";
import { openStore } from "../src/store.ts";
import { actor, atEnd, database, must, sameFile } from "./support.ts";

test("films and media can be in a bucket, and an edit or a refused file leaves nothing there for long", async (t) => {
  const objects = new Map<string, Uint8Array>();
  const server = serve({
    ...{ hostname: "127.0.0.1", port: 0 },
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const found = objects.get(pathname);
      if (request.method === "PUT") objects.set(pathname, await request.bytes());
      if (request.method === "DELETE") objects.delete(pathname);
      if (request.method !== "GET") return new Response(null);
      return found ? new Response(new Uint8Array(found)) : new Response(null, { status: 404 });
    },
  });
  await once(server, "listening");
  atEnd(t, () => server.close());
  const address = must(server.address());
  if (typeof address === "string") throw Error("No port");
  const store = await openStore({
    database: await database(t),
    bucket: {
      url: `http://127.0.0.1:${address.port}/films`,
      ...{ region: "auto", accessKeyId: "id", secretAccessKey: "secret" },
    },
  });
  atEnd(t, () => store.close());

  const alice = actor("Alice");
  const { id } = await store.create(alice, cut.parse({ title: "Test", scenes: [{ text: "A", seconds: 3 }] }));
  const sound = { name: "cue.wav", type: "audio/wav" as const, duration: 1, hasAudio: true, bytes: 2 };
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
  await assert.rejects(store.add(actor("Bob"), id, { ...sound, id: crypto.randomUUID() }, Uint8Array.of(8)), {
    status: 404,
  });
  assert.equal(objects.size, 3, "A stranger sends nothing there");
});
