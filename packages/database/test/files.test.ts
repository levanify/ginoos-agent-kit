import assert from "node:assert/strict";
import { mock, type TestContext, test } from "node:test";
import { pretendStorage } from "@miso-agent-stack/testing";
import {
  bucketFrom,
  FILES_STEP,
  type Files,
  openDatabase,
  openFiles,
  type Sql,
} from "../src/index.ts";
import { testDatabase } from "../src/testing.ts";
import { isServer } from "./effect-support.ts";
import { whileRemoving } from "./while-removing.ts";

async function database(t: TestContext) {
  const { url, remove } = await testDatabase();
  t.after(remove);
  const db = await openDatabase({ url, name: "boards", migrations: [FILES_STEP] });
  t.after(() => db.close());
  return db;
}
const bytes = (text: string) => new TextEncoder().encode(text);
const text = async (files: Files, sql: Sql, key: string) => {
  const found = await files.read(sql, key);
  return found && new TextDecoder().decode(found);
};

for (const place of ["the database", "a bucket"])
  test(`Files in ${place} change together with what refers to them`, async (t) => {
    const db = await database(t);
    const { env } = await pretendStorage(t);
    const files = openFiles(db, place === "a bucket" ? bucketFrom(env) : undefined);
    for (const key of ["org/1", "org/1/a", "org/1/b", "org/10"])
      await (await files.upload(bytes(key))).save(db, key);
    const second = await files.upload(bytes("second"));
    await assert.rejects(
      db.transaction(async (sql) => {
        await second.save(sql, "org/1/a");
        await files.remove(sql, "org/10");
        throw new Error("stop");
      }),
      /stop/,
    );
    assert.equal(await text(files, db, "org/1/a"), "org/1/a");
    assert.equal(await text(files, db, "org/10"), "org/10");
    await db.transaction((sql) => second.save(sql, "org/1/a"));
    assert.equal(await text(files, db, "org/1/a"), "second");
    await files.remove(db, "org/1");
    assert.deepEqual(await db.all("SELECT key, size FROM files"), [{ key: "org/10", size: 6 }]);
    assert.equal(await text(files, db, "org/1/a"), undefined);
  });

test("A bucket keeps an object as long as something may need it, and no longer", async (t) => {
  const db = await database(t);
  const { objects, env } = await pretendStorage(t);
  const files = openFiles(db, bucketFrom(env));
  const later = () => db.run("UPDATE files_unused SET since = now() - interval '2 days'");
  await (await files.upload(bytes("kept"))).save(db, "kept");
  await (await files.upload(bytes("old"))).save(db, "changed");
  await (await files.upload(bytes("new"))).save(db, "changed");
  const forgotten = await files.upload(bytes("never saved"));
  assert.equal(objects.size, 4);
  assert.equal(await files.sweep(), 0);
  await later();
  assert.equal(await files.sweep(), 2);
  assert.equal(objects.size, 2);
  assert.equal(await text(files, db, "kept"), "kept");
  assert.equal(await text(files, db, "changed"), "new");
  await assert.rejects(forgotten.save(db, "late"), /within a day/);
  await assert.rejects(openFiles(db).read(db, "kept"), /Set S3_BUCKET/);
  objects.clear();
  await assert.rejects(files.read(db, "kept"), /404 NoSuchKey/);
});

test("A file that is saved while old ones are removed stays", async (t) => {
  const db = await database(t);
  const { objects, env } = await pretendStorage(t);
  const files = openFiles(db, bucketFrom(env));
  const [first, second, third] = [
    await files.upload(bytes("first")),
    await files.upload(bytes("second")),
    await files.upload(bytes("third")),
  ];
  const old = () => db.run("UPDATE files_unused SET since = since - interval '2 days'");
  await old();
  const meanwhile = mock.fn(async () => {
    await assert.rejects(first.save(db, "first"), /within a day/);
    await second.save(db, "second");
  });
  whileRemoving(t, meanwhile);
  await files.sweep();
  assert.equal(meanwhile.mock.callCount(), 1);
  assert.equal(await text(files, db, "second"), "second");
  // And one whose transaction is open until they are gone.
  const late = await files.upload(bytes("late"));
  await old();
  const isSaved = Promise.withResolvers<void>();
  const swept = isSaved.promise.then(() => files.sweep());
  await db.transaction(async (sql) => {
    await late.save(sql, "late");
    isSaved.resolve();
    // The built-in database does one transaction after the other.
    if (isServer) await swept;
  });
  await swept;
  assert.equal(await text(files, db, "late"), "late");
  assert.equal(objects.size, 2);
  await assert.rejects(third.save(db, "third"), /within a day/);
});

test("An object that could not be removed cannot be saved any more", async (t) => {
  const db = await database(t);
  const { env } = await pretendStorage(t);
  const files = openFiles(db, bucketFrom(env));
  const upload = await files.upload(bytes("old"));
  await db.run("UPDATE files_unused SET since = since - interval '2 days'");
  // The bucket may have done it, and only its answer was lost.
  whileRemoving(t, () => Promise.reject(new Error("lost")));
  await assert.rejects(files.sweep());
  await assert.rejects(upload.save(db, "old"), /within a day/);
  assert.equal(await db.one("SELECT 1 AS one FROM files_unused").then((row) => row?.one), 1);
});

test("Half the settings of a bucket are a mistake, and none keep files in the database", () => {
  assert.equal(bucketFrom({}), undefined);
  assert.throws(() => bucketFrom({ S3_BUCKET: "files" }), /S3_ENDPOINT/);
});

test("Every byte comes back, also of a part of a larger buffer", async (t) => {
  const db = await database(t);
  const files = openFiles(db);
  const large = new Uint8Array(3_000_000).map((_, i) => (i * 7) % 256);
  const part = large.subarray(5, 2_999_990);
  await (await files.upload(part)).save(db, "part");
  await (await files.upload(new Uint8Array())).save(db, "empty");
  assert.equal(Buffer.compare((await files.read(db, "part")) ?? large, part), 0);
  assert.equal((await files.read(db, "empty"))?.length, 0);
});

test("A file that could be saved and never read again is refused", async (t) => {
  const files = openFiles(await database(t));
  await assert.rejects(files.upload(new Uint8Array(200 * 1024 * 1024 + 1)), /Set S3_BUCKET/);
});

test("Files under a key are found without reading all others", async (t) => {
  const db = await database(t);
  await db.run(
    "INSERT INTO files (key, size, object) SELECT 'org/' || n, 1, 'o' || n FROM generate_series(1, 20000) n",
  );
  await db.run("ANALYZE files");
  const plan = await db.all<{ "QUERY PLAN": string }>(
    "EXPLAIN SELECT 1 FROM files WHERE key = 'org/7' OR starts_with(key, 'org/7' || '/')",
  );
  const text = plan.map((line) => line["QUERY PLAN"]).join("\n");
  assert.match(text, /files_pkey/);
  assert.doesNotMatch(text, /Seq Scan/);
});
