import assert from "node:assert/strict";
import { test } from "node:test";
import { CrmClient } from "../src/client.ts";
import { LOCAL } from "../src/session.ts";
import { type Organization, Stored } from "../src/stored.ts";
import { Effect } from "effect";
import { restrict, review } from "../src/restriction.ts";
import { first, local } from "./crew.ts";

test("offline privacy recovery protects history and retires cached write responses", async (t) => {
  const { api, b, url, db, a } = await local(t);
  const inside = <A, E>(work: (rows: Organization) => Effect.Effect<A, E>) =>
    db.run(Effect.flatMap(Stored, (stored) => work(stored.of(LOCAL))));
  const found = () => inside((rows) => rows.read(review));
  const peer = new CrmClient(url, b.token);
  const parent = await api.create(
    "interactions",
    {
      name: "Meet Noor",
      occurredAt: "2026-05-01T09:00:00Z",
      channel: "Meeting",
      followUp: { name: "Send deck", due: "2026-05-03" },
    },
    "parent",
  );
  const task = await peer.update(
    "tasks",
    parent.followUpId ?? "",
    1,
    { name: "Confidential memo", ownerId: b.id },
    "edit",
  );
  assert.equal((await found())[0]?.id, task.id);
  const makePrivate = (version: number) =>
    inside((rows) => rows.write((all) => restrict(all, task.id, version)));
  await assert.rejects(makePrivate(1), /Version changed/);
  assert.equal((await peer.get("tasks", task.id)).name, task.name);
  await makePrivate(2);
  assert.equal((await found()).length, 0);
  await assert.rejects(
    peer.update(
      "tasks",
      task.id,
      1,
      { name: "Confidential memo", ownerId: b.id },
      "edit",
    ),
    { status: 409 },
  );
  await assert.rejects(peer.history("tasks", task.id), { status: 404 });
  assert.deepEqual((await peer.context("interactions", parent.id)).tasks, []);
  assert.equal((await api.get("tasks", task.id)).ownerId, a.id);
  const revisions = await api.history("tasks", task.id);
  assert.equal(revisions.length, 3);
  assert.equal(first(revisions).via, "privacy");
  assert.equal(first(revisions).record.version, 3);
});
