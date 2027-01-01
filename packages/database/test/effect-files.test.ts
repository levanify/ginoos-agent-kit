import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { Cause, ConfigProvider, Effect, Exit, Layer, Redacted } from "effect";
import {
  type Bucket,
  bucketSettings,
  Database,
  databaseSettings,
  FILES_STEP,
  Files,
} from "../src/effect/index.ts";
import { bucketFrom, openFiles } from "../src/index.ts";
import { newUrl, runtimeOf, use } from "./effect-support.ts";
import { storage } from "./storage.ts";

async function opened(t: TestContext, bucket?: Bucket) {
  const url = await newUrl(t);
  const base = Database.layer({ url, name: "boards", migrations: [FILES_STEP] });
  return runtimeOf(t, Files.layer(bucket).pipe(Layer.provideMerge(base)));
}
const files = <A, E, R>(work: (files: Files["Service"]) => Effect.Effect<A, E, R>) =>
  Effect.flatMap(Files, work);
const bytes = (text: string) => new TextEncoder().encode(text);
const read = (key: string) =>
  files((all) => Effect.map(all.read(key), (found) => found && new TextDecoder().decode(found)));
const save = (key: string, text: string) =>
  files((all) => Effect.flatMap(all.upload(bytes(text)), (upload) => upload.save(key)));

for (const place of ["the database", "a bucket"])
  test(`Files in ${place} change together with the transaction, and old code reads them`, async (t) => {
    const { env } = await storage(t);
    const bucket = place === "a bucket" ? bucketFrom(env) : undefined;
    const app = await opened(t, bucket);
    for (const key of ["org/1", "org/1/a", "org/10"]) await app.runPromise(save(key, key));
    const lost = use((db) =>
      db.transaction(
        Effect.all([
          save("org/1/a", "lost"),
          files((all) => all.remove("org/10")),
          Effect.fail("no"),
        ]),
      ),
    );
    await app.runPromiseExit(lost);
    assert.equal(await app.runPromise(read("org/1/a")), "org/1/a");
    assert.equal(await app.runPromise(read("org/10")), "org/10");
    await app.runPromise(save("org/1/a", "second"));
    const db = await app.runPromise(use((db) => Effect.succeed(db.promises)));
    const old = await openFiles(db, bucket).read(db, "org/1/a");
    assert.equal(new TextDecoder().decode(old), "second");
    await app.runPromise(files((all) => all.remove("org/1")));
    assert.equal(await app.runPromise(read("org/1/a")), undefined);
    assert.equal(await app.runPromise(read("org/10")), "org/10");
  });

test("Storage that is busy is asked again, and one that stays so ends in an error with a type", async (t) => {
  const { env, refusals, objects } = await storage(t);
  const app = await opened(t, bucketFrom(env));
  refusals.push(503, 429);
  await app.runPromise(save("a", "a"));
  assert.equal(await app.runPromise(read("a")), "a");
  refusals.push(...Array.from({ length: 5 }, () => 503));
  const busy = await app.runPromise(Effect.flip(read("a")));
  assert.equal(busy._tag, "StorageUnavailable");
  // An object that is gone will not come back.
  objects.clear();
  const gone = await app.runPromiseExit(read("a"));
  assert(Exit.isFailure(gone) && gone.cause.reasons.every(Cause.isDieReason));
  assert.match(String(Cause.squash(gone.cause)), /404 NoSuchKey/);
});

test("An upload in a transaction is refused, because nothing would know of it after a rollback", async (t) => {
  const { env, objects } = await storage(t);
  const app = await opened(t, bucketFrom(env));
  const inside = use((db) => db.transaction(files((all) => all.upload(bytes("lost")))));
  await assert.rejects(app.runPromise(inside), /Upload before the transaction/);
  assert.equal(objects.size, 0);
});

test("Without a bucket, a file that is too large is refused with what to do", async (t) => {
  const app = await opened(t);
  const large = files((all) => all.upload(new Uint8Array(200 * 1024 * 1024 + 1)));
  const refused = await app.runPromise(Effect.flip(large));
  assert.equal(refused._tag, "FileTooLarge");
  assert.match(refused.message, /Set S3_BUCKET/);
});

test("What nothing refers to for a day is removed from the bucket", async (t) => {
  const { env, objects } = await storage(t);
  const app = await opened(t, bucketFrom(env));
  await app.runPromise(save("kept", "kept"));
  const upload = await app.runPromise(files((all) => all.upload(bytes("never saved"))));
  const sweep = files((all) => all.sweep);
  assert.equal(await app.runPromise(sweep), 0);
  await app.runPromise(
    use((db) => db.run("UPDATE files_unused SET since = now() - interval '2 days'")),
  );
  assert.equal(await app.runPromise(sweep), 1);
  assert.equal(objects.size, 1);
  await assert.rejects(app.runPromise(upload.save("late")), /within a day/);
});

test("The settings of a product, and those that are empty or half there", async () => {
  const given = <A, E>(config: Effect.Effect<A, E>, env: Record<string, string>) =>
    Effect.runPromise(
      Effect.provide(config, ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    );
  const settings = Effect.gen(function* () {
    return yield* databaseSettings("data/boards");
  });
  assert.deepEqual(await given(settings, { DATABASE_URL: "" }), {
    url: "data/boards",
    pool: undefined,
    file: undefined,
  });
  const server = await given(settings, {
    DATABASE_URL: "postgres://u:secret@h/d",
    DATABASE_POOL: "7",
  });
  assert(Redacted.isRedacted(server.url));
  assert.equal(Redacted.value(server.url), "postgres://u:secret@h/d");
  assert.equal(server.pool, 7);
  assert.doesNotMatch(JSON.stringify(server), /secret/);
  // With none, every request would wait for a connection that never comes.
  for (const pool of ["many", "0", "-3", "2.5"])
    await assert.rejects(given(settings, { DATABASE_POOL: pool }), /DATABASE_POOL/, pool);
  assert.equal(await given(bucketSettings, {}), undefined);
  await assert.rejects(given(bucketSettings, { S3_BUCKET: "files" }), /S3_ENDPOINT/);
});
