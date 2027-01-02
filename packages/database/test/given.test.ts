/** What a caller gives is read during the call. It may change it afterwards, also before the answer comes. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { pretendStorage } from "@miso-agent-stack/testing";
import { Effect, Fiber, Layer } from "effect";
import { Database, Files as EffectFiles, FILES_STEP as STEP } from "../src/effect/index.ts";
import { bucketFrom, openDatabase, openFiles } from "../src/index.ts";
import { atEnd, newUrl, opened, runtimeOf, use } from "./effect-support.ts";

const TABLE =
  "CREATE TABLE given (id text, bytes bytea, at timestamptz, words text[], numbers int[])";
const ADD = "INSERT INTO given VALUES ($1, $2, $3, $4, $5)";
const about = async (t: TestContext) => ({
  url: await newUrl(t),
  name: "given",
  migrations: [TABLE, STEP],
});
/** Bytes that say 0102 until `change`, in each form that is allowed. */
const forms: (() => [bytes: Uint8Array, change: () => void])[] = [
  () => {
    const bytes = new Uint8Array([1, 2]);
    return [bytes, () => bytes.fill(0)];
  },
  () => {
    const bytes = Buffer.from([1, 2]);
    return [bytes, () => bytes.fill(0)];
  },
  () => {
    const all = new Uint8Array([9, 1, 2, 9]);
    return [all.subarray(1, 3), () => all.fill(0)];
  },
];
const hex = (bytes: Uint8Array | undefined) => bytes && Buffer.from(bytes).toString("hex");

test("Values of a statement are read at once, inside and outside of a transaction", async (t) => {
  const db = await openDatabase(await about(t));
  atEnd(t, () => db.close());
  /** Two statements, because the second one has to wait for the first. */
  const send = (run: typeof db.run, form: (typeof forms)[number]) => {
    const [bytes, change] = form();
    const at = new Date(0);
    const words = ["one"];
    const numbers = [1];
    const values = ["sent", bytes, at, words, numbers];
    const both = [run(ADD, values), run(ADD, values)];
    change();
    at.setFullYear(1999);
    words[0] = "changed";
    numbers[0] = 0;
    values[0] = "changed";
    return Promise.all(both);
  };
  for (const form of forms) {
    await send(db.run, form);
    await db.transaction((sql) => send(sql.run, form));
  }
  const rows = await db.all(
    "SELECT DISTINCT id, encode(bytes, 'hex') AS hex, at = 'epoch' AS at, words[1] AS word, numbers[1] AS number FROM given",
  );
  assert.deepEqual(rows, [{ id: "sent", hex: "0102", at: true, word: "one", number: 1 }]);
  assert.deepEqual(await db.one("SELECT count(*) AS n FROM given"), { n: 12 });
});

test("A statement that waits beside an open part of its transaction was read at once, too", async (t) => {
  const app = await opened(t, await about(t));
  const now = { startImmediately: true };
  for (const form of forms) {
    const [bytes, change] = form();
    const work = use((db) =>
      db.transaction(
        Effect.gen(function* () {
          const part = Effect.andThen(db.run("SELECT 1"), Effect.sleep("300 millis"));
          const open = yield* Effect.forkChild(db.transaction(part), now);
          yield* Effect.sleep("100 millis");
          const values = ["sent", bytes, null, ["one"], null];
          const beside = yield* Effect.forkChild(db.run(ADD, values), now);
          change();
          values[0] = "changed";
          yield* Fiber.join(beside);
          yield* Fiber.join(open);
        }),
      ),
    );
    await app.runPromise(work);
  }
  const all = use((db) => db.all("SELECT id, encode(bytes, 'hex') AS hex, words FROM given"));
  const kept = { id: "sent", hex: "0102", words: ["one"] };
  assert.deepEqual(await app.runPromise(all), [kept, kept, kept]);
});

test("A file is read at once, in the database and in a bucket", async (t) => {
  const { env } = await pretendStorage(t);
  const options = await about(t);
  const db = await openDatabase(options);
  atEnd(t, () => db.close());
  for (const bucket of [undefined, bucketFrom(env)]) {
    const files = openFiles(db, bucket);
    const app = await runtimeOf(
      t,
      EffectFiles.layer(bucket).pipe(Layer.provideMerge(Database.layerFrom(db))),
    );
    for (const form of forms) {
      const [bytes, change] = form();
      const uploading = files.upload(bytes);
      change();
      const upload = await uploading;
      await db.transaction((sql) => upload.save(sql, "old"));
      assert.equal(hex(await files.read(db, "old")), "0102");

      const [others, changeOthers] = form();
      const running = app.runPromise(Effect.flatMap(EffectFiles, (all) => all.upload(others)));
      changeOthers();
      const saved = await running;
      await app.runPromise(saved.save("new"));
      assert.equal(hex(await files.read(db, "new")), "0102");
    }
  }
});
