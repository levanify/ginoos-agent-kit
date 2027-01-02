import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { pretendStorage } from "@miso-agent-stack/testing";
import { Cause, ConfigProvider, Effect, Exit, Layer, Logger, Redacted } from "effect";
import { TestClock } from "effect/testing";
import {
  type Bucket,
  bucketSettings,
  Database,
  databaseSettings,
  FILES_STEP,
  Files,
} from "../src/effect/index.ts";
import { bucketFrom, openFiles } from "../src/index.ts";
import { isServer, newUrl, runtimeOf, until, use } from "./effect-support.ts";
import { whileRemoving } from "./while-removing.ts";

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
    const { env } = await pretendStorage(t);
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
  const { env, refusals, objects } = await pretendStorage(t);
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
  const { env, objects } = await pretendStorage(t);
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
  const { env, objects } = await pretendStorage(t);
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

test("A file that is saved while old ones are removed stays", async (t) => {
  const { env, objects } = await pretendStorage(t);
  const app = await opened(t, bucketFrom(env));
  const upload = (text: string) => app.runPromise(files((all) => all.upload(bytes(text))));
  const old = use((db) => db.run("UPDATE files_unused SET since = since - interval '2 days'"));
  const sweep = files((all) => all.sweep);
  const [first, second] = [await upload("first"), await upload("second")];
  await app.runPromise(old);
  whileRemoving(t, async () => {
    await assert.rejects(app.runPromise(first.save("first")), /within a day/);
    await app.runPromise(second.save("second"));
  });
  assert.equal(await app.runPromise(sweep), 1);
  assert.equal(await app.runPromise(read("second")), "second");
  // And one whose transaction is open until they are gone.
  const late = await upload("late");
  await app.runPromise(old);
  let swept: Promise<number> | undefined;
  const saving = Effect.andThen(
    late.save("late"),
    Effect.promise(async () => {
      swept = app.runPromise(sweep);
      // The built-in database does one transaction after the other.
      if (isServer) await swept;
    }),
  );
  await app.runPromise(use((db) => db.transaction(saving)));
  assert.equal(await swept, 0);
  assert.equal(await app.runPromise(read("late")), "late");
  assert.equal(objects.size, 2);
});

/** Files that were uploaded days ago and never saved, the oldest first. */
async function forgotten(app: Awaited<ReturnType<typeof opened>>, count: number) {
  for (let each = 0; each < count; each++)
    await app.runPromise(files((all) => all.upload(bytes(`never saved ${each}`))));
  await app.runPromise(
    use((db) => db.run("UPDATE files_unused SET since = since - interval '2 days'")),
  );
  const rows = use((db) =>
    db.all<{ object: string }>("SELECT object FROM files_unused ORDER BY since"),
  );
  return (await app.runPromise(rows)).map(({ object }) => object);
}

for (const [what, status] of [
  ["refuses", 403],
  ["fails at", 500],
] as const)
  test(`A file that the bucket ${what} does not keep the others from being removed`, async (t) => {
    const { env, objects, broken } = await pretendStorage(t);
    const app = await opened(t, bucketFrom(env));
    const [first = "", ...others] = await forgotten(app, 3);
    broken.set(first, status);
    const logs: string[] = [];
    const log = Logger.layer([Logger.make(({ message }) => void logs.push(`${message}`))]);
    const sweep = files((all) => all.sweep);
    assert.equal(await app.runPromise(Effect.provide(sweep, log)), others.length);
    assert.equal(objects.size, 1);
    assert.equal(logs.length, 1);
    assert.match(logs[0] ?? "", /tried again in a day: 1,(Error \(403\)|StorageUnavailable)/);
    // It is not forgotten, and waits behind the others, or a thousand such files would end the clearing up.
    const left = use((db) =>
      db.all<{ object: string; isNew: boolean }>(
        `SELECT object, since > now() - interval '1 minute' AS "isNew" FROM files_unused`,
      ),
    );
    assert.deepEqual(await app.runPromise(left), [{ object: first, isNew: true }]);
  });

test("Old code removes the other files too, and then says what was wrong", async (t) => {
  const { env, objects, broken } = await pretendStorage(t);
  const app = await opened(t, bucketFrom(env));
  const [first = ""] = await forgotten(app, 3);
  broken.set(first, 403);
  const db = await app.runPromise(use((db) => Effect.succeed(db.promises)));
  await assert.rejects(openFiles(db, bucketFrom(env)).sweep(), /DELETE with 403/);
  assert.equal(objects.size, 1);
});

test("Old files are removed every hour, also after a round that failed", async (t) => {
  const url = await newUrl(t);
  const { env, objects } = await pretendStorage(t);
  const database = Database.layer({ url, name: "boards", migrations: [FILES_STEP] });
  const logs: string[] = [];
  const log = Logger.layer([Logger.make(({ message }) => void logs.push(JSON.stringify(message)))]);
  const app = await runtimeOf(
    t,
    Files.layer(bucketFrom(env)).pipe(Layer.provideMerge(database), Layer.provideMerge(log)),
  );
  await forgotten(app, 2);
  const hour = TestClock.adjust("1 hour");
  await app.runPromise(
    Effect.gen(function* () {
      yield* Layer.build(Files.sweeping);
      const db = yield* Database;
      yield* db.run("ALTER TABLE files_unused RENAME TO away");
      yield* hour;
      // The clock is that of the test, and the database and the bucket take their own time.
      yield* Effect.promise(() => until(() => logs.length > 0));
      assert.equal(objects.size, 2);
      assert.equal(logs.length, 1);
      assert.match(logs[0] ?? "", /Removing old files failed/);
      yield* db.run("ALTER TABLE away RENAME TO files_unused");
      yield* hour;
      yield* Effect.promise(() => until(() => objects.size === 0));
      assert.equal(logs.length, 1);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("The settings of a product, and those that are empty or half there", async () => {
  const given = <A, E>(config: Effect.Effect<A, E>, env: Record<string, string>) =>
    Effect.runPromise(
      Effect.provide(config, ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    );
  const settings = databaseSettings("data/boards");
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
