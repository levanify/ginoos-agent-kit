/** What the server does by itself every minute goes on, whatever happens in one round. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { expect, test, vi } from "vitest";
import { startServer } from "../src/server.ts";
import { readSettings } from "../src/settings.ts";
import { faulty, moveUntil } from "./faults.ts";

test("old trash is removed in the end, after faults of the storage and of the database", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const folder = await mkdtemp(join(tmpdir(), "agent-sites-rounds-"));
  const storage = await faulty((_, response) => response.writeHead(204).end());
  const settings = readSettings({
    ...{ DATA_DIR: folder, OWNER_KEY: "an-owner-key-for-this-test-only", PORT: "18787" },
    ...{ BLOBS: "s3", S3_BUCKET: "files", S3_REGION: "us-east-1", S3_ENDPOINT: storage.url },
    ...{ AWS_ACCESS_KEY_ID: "key", AWS_SECRET_ACCESS_KEY: "secret" },
  });
  const work = Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2027-01-15T08:00:00.000Z"));
    yield* startServer(yield* settings);
    const db = new DatabaseSync(join(folder, "agent-sites.db"));
    yield* Effect.addFinalizer(() => Effect.sync(() => db.close()));
    const old = "2026-01-01T00:00:00.000Z";
    db.exec(`
      INSERT INTO sites (id, slug, name, draft_version, created_at, updated_at, trashed_at)
      VALUES ('s1', 's1', 'Old', 1, '${old}', '${old}', '${old}');
      INSERT INTO unsaved_files (site_id, id, hashes) VALUES ('s1', 'u1', 'abc')`);
    const left = () => db.prepare("SELECT id FROM sites").all().length;

    // An error that nobody expects, in both kinds of work at once.
    storage.faults.push("refused");
    yield* moveUntil(() => storage.asked.length === 1);
    expect(left()).toBe(1);

    db.exec("ALTER TABLE sites RENAME TO elsewhere");
    const before = logged.mock.calls.length;
    yield* moveUntil(() => logged.mock.calls.length >= before + 2);
    db.exec("ALTER TABLE elsewhere RENAME TO sites");

    storage.faults.push("silent");
    const asked = storage.asked.length;
    yield* moveUntil(() => storage.asked.length === asked + 1);
    expect(left()).toBe(1);
    yield* moveUntil(() => left() === 0);
  });
  const done = await Effect.runPromiseExit(
    work.pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
  storage.close();
  await rm(folder, { recursive: true });
  logged.mockRestore();
  expect(done).toMatchObject({ _tag: "Success" });
}, 30_000);
