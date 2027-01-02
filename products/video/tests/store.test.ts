/** What the database keeps, for whom, and what happens after a lost answer, a crash or a slow worker. */
import assert from "node:assert/strict";
import { ROLES, type Role } from "@agent-access/client";
import { atEnd } from "@miso-agent-stack/testing";
import { afterAll, type TestContext, test } from "vitest";
import { actor, cutOf, database, lasting, openStore, type Store, sameFile } from "./services.ts";

type Actor = Parameters<Store["read"]>[0];

const HOUR = 3_600_000;
const media = {
  id: "5f0a3c52-6f0e-4d0c-9a53-0a2b1c3d4e5f",
  name: "cue.wav",
  type: "audio/wav",
} as const;
const input = cutOf({ title: "Test", scenes: [{ text: "Demo", seconds: 3 }] });

const alice = actor("Alice");
const bob = actor("Bob");

/** A store, which `restart` closes and opens again if its database lasts. */
async function open(t: TestContext, url?: string) {
  url ??= await database(t);
  let store = await openStore({ database: url });
  atEnd(t, () => store.close());
  return {
    store,
    async restart() {
      await store.close();
      store = await openStore({ database: url });
      return store;
    },
  };
}

/** One store for the many tests that ask about a project of their own. */
const closing: (() => unknown)[] = [];
let one: Promise<Store> | undefined;
const shared = () =>
  (one ??= (async () => {
    const url = await database({ after: (remove) => closing.push(remove) });
    const store = await openStore({ database: url });
    closing.push(() => store.close());
    return store;
  })());
afterAll(async () => {
  for (const close of closing.reverse()) await close();
});

/**
 * The least role for each method about one project. A new method does not compile until it is here. `keep` and `fail`
 * need the task that only `begin` gives.
 */
const methods: Record<
  Exclude<keyof Store, "ready" | "close" | "sweep" | "list" | "create" | "keep" | "fail">,
  [Role, (store: Store, who: Actor, id: string) => Promise<unknown>]
> = {
  access: ["viewer", (store, who, id) => store.access(who, id)],
  read: ["viewer", (store, who, id) => store.read(who, id)],
  edit: ["editor", (store, who, id) => store.edit(who, id, 1, (now) => ({ ...now, title: "New" }))],
  restore: ["editor", (store, who, id) => store.restore(who, id, 1, 1)],
  history: ["viewer", (store, who, id) => store.history(who, id)],
  past: ["viewer", (store, who, id) => store.past(who, id, 1)],
  shares: ["viewer", (store, who, id) => store.shares(who, id)],
  share: [
    "owner",
    (store, who, id) => store.share(who, id, { principal: "member:studio:carol", role: "viewer" }),
  ],
  unshare: ["owner", (store, who, id) => store.unshare(who, id, "member:studio:carol")],
  notes: ["viewer", (store, who, id) => store.notes(who, id)],
  comment: ["commenter", (store, who, id) => store.comment(who, id, 1, 0, "Here")],
  resolve: [
    "editor",
    async (store, who, id) =>
      store.resolve(who, id, (await store.notes(alice, id))[0]?.id ?? "", true),
  ],
  assets: ["viewer", (store, who, id) => store.assets(who, id)],
  asset: [
    "viewer",
    async (store, who, id) => store.asset(who, id, (await store.assets(alice, id))[0]?.id ?? ""),
  ],
  add: [
    "editor",
    (store, who, id) =>
      store.add(
        who,
        id,
        { ...media, id: crypto.randomUUID(), duration: 1, hasAudio: true, bytes: 1 },
        Uint8Array.of(1),
      ),
  ],
  begin: ["editor", (store, who, id) => store.begin(who, id, 1)],
  save: [
    "editor",
    async (store, who, id) =>
      store.save({ ...(await store.begin(alice, id, 1)), who }, Uint8Array.of(2)),
  ],
  job: ["viewer", (store, who, id) => store.job(who, id, 1)],
  rendered: ["viewer", (store, who, id) => store.rendered(who, id, 1)],
  video: ["viewer", (store, who, id) => store.video(who, id, 1)],
};
test.each(Object.entries(methods))(
  "%s needs its role, and a stranger does not learn that the project exists",
  async (_, [least, call]) => {
    const store = await shared();
    for (const role of [null, ...ROLES]) {
      const { id } = await store.create(alice, input);
      const own = { ...media, id: crypto.randomUUID(), duration: 1, hasAudio: true, bytes: 1 };
      await store.add(alice, id, own, Uint8Array.of(1));
      await store.comment(alice, id, 1, 0, "First");
      await store.save(await store.begin(alice, id, 1), Uint8Array.of(1));
      if (role) await store.share(alice, id, { principal: "member:studio:bob", role });
      const attempt = call(store, bob, id);
      if (!role) await assert.rejects(attempt, { status: 404 });
      else if (ROLES.indexOf(role) < ROLES.indexOf(least))
        await assert.rejects(attempt, { status: 403 }, role);
      else await attempt;
      // The encoder is free for the next role when the lease of this one is over.
      await store.job(alice, id, 1, Date.now() + HOUR);
    }
  },
);

test("lists the work of one organization, and personal work only for its person", async (t) => {
  const { store } = await open(t);
  const titles = async (who: Actor) => (await store.list(who, "")).map(({ title }) => title);
  const alone = actor("Alice", null);
  await store.create(alice, { ...input, title: "Of Studio" });
  await store.create(alone, { ...input, title: "Own" });
  assert.deepEqual(await titles(alice), ["Of Studio"]);
  assert.deepEqual(await titles(alone), ["Own"]);
  const herself = { ...alice, agent: null };
  assert.deepEqual(await titles(herself), ["Own", "Of Studio"], "In the browser there is no agent");
  assert.deepEqual(await titles(bob), []);
  assert.deepEqual(await titles(actor("Bob", null)), []);
  assert.deepEqual((await store.list(alice, "STUDIO")).length, 1);
  assert.deepEqual(await store.list(alice, "own"), []);
});

test("a search does not mind capitals, in any alphabet", async (t) => {
  const { store } = await open(t);
  await store.create(alice, { ...input, title: "École d'Été" });
  await store.create(alice, { ...input, title: "ЛЕТО 100%" });
  const found = async (text: string) => (await store.list(alice, text)).map(({ title }) => title);
  for (const text of ["École", "école", "ÉCOLE D'ÉTÉ", "e\u0301cole", "cole"])
    assert.deepEqual(await found(text), ["École d'Été"], text);
  assert.deepEqual(await found("лето"), ["ЛЕТО 100%"]);
  assert.deepEqual(await found("%"), ["ЛЕТО 100%"]);
  assert.deepEqual(await found("ecole"), []);
});

test("a retry with the same key gets the first result, also after a restart", async (t) => {
  const { store: before, restart } = await open(t, await lasting(t));
  const first = await before.create(alice, input, "one");
  const note = await before.comment(alice, first.id, 1, 0, "Here", "one");
  await before.edit(alice, first.id, 1, (now) => ({ ...now, title: "Changed since" }));

  const store = await restart();
  assert.deepEqual(await store.create(alice, input, "one"), first);
  assert.deepEqual(await store.comment(alice, first.id, 1, 0, "Here", "one"), note);
  assert.equal((await store.list(alice, "")).length, 1);
  assert.equal((await store.notes(alice, first.id)).length, 1);
});

test("a key is for one input, one person and one connection", async (t) => {
  const { store } = await open(t);
  const first = await store.create(alice, input, "one");
  await assert.rejects(store.create(alice, { ...input, title: "Other" }, "one"), { status: 400 });
  assert.notEqual(
    (await store.create(actor("Alice", "studio", "codex"), input, "one")).id,
    first.id,
  );
  assert.notEqual((await store.create(bob, input, "one")).id, first.id);
  assert.notEqual((await store.create(alice, input, "two")).id, first.id);
  assert.notEqual((await store.create(alice, input)).id, (await store.create(alice, input)).id);

  const note = await store.comment(alice, first.id, 1, 0, "Here", "one");
  await assert.rejects(store.comment(alice, first.id, 1, 0, "There", "one"), { status: 400 });
  assert.notEqual((await store.comment(alice, first.id, 1, 0, "Here", "two")).id, note.id);
});

test("a retry gives nothing to somebody who lost access since", async (t) => {
  const { store } = await open(t);
  const { id } = await store.create(alice, input);
  await store.share(alice, id, { principal: "member:studio:bob", role: "commenter" });
  await store.comment(bob, id, 1, 0, "Here", "one");
  await store.unshare(alice, id, "member:studio:bob");
  await assert.rejects(store.comment(bob, id, 1, 0, "Here", "one"), { status: 404 });
});

test("an edit that is refused changes nothing", async (t) => {
  const { store } = await open(t);
  const v = await store.create(alice, input);
  const refused = (revision: number, change: Parameters<Store["edit"]>[3], status: number) =>
    assert.rejects(store.edit(alice, v.id, revision, change), { status });
  await refused(2, (now) => now, 409);
  await refused(1, (now) => ({ ...now, title: "" }), 400);
  await refused(
    1,
    (now) => ({ ...now, scenes: now.scenes.map((s) => ({ ...s, seconds: 181 })) }),
    400,
  );
  await refused(
    1,
    (now) => ({ ...now, scenes: Array(3).fill({ ...now.scenes[0], seconds: 61 }) }),
    400,
  );
  assert.deepEqual(await store.read(alice, v.id), v);
  assert.equal((await store.history(alice, v.id)).length, 1);
});

test("one render at a time, and a crashed worker frees the encoder when its lease ends", async (t) => {
  const { store: before, restart } = await open(t, await lasting(t));
  const { id } = await before.create(alice, input);
  const now = Date.now();
  const lost = await before.begin(alice, id, 1, now);
  await assert.rejects(before.begin(alice, id, 1, now + 1), { status: 503 });
  assert.equal(await before.keep(lost, now + 60_000), true);

  const store = await restart();
  await assert.rejects(
    store.begin(alice, id, 1, now + 5 * 60_000 + 1),
    { status: 503 },
    "It was renewed",
  );
  assert.equal(await store.keep(lost, now + HOUR), false, "It is too late to renew it");
  assert.equal((await store.job(alice, id, 1, now + HOUR))?.status, "failed");
  const next = await store.begin(alice, id, 1, now + HOUR);
  await assert.rejects(
    store.save(lost, Uint8Array.of(1)),
    { status: 409 },
    "The late result of the old one",
  );
  await store.fail(lost);
  assert.equal(
    (await store.job(alice, id, 1))?.status,
    "rendering",
    "The old worker cannot end the new job",
  );
  await store.save(next, Uint8Array.of(2));
  assert.deepEqual({ ...(await store.job(alice, id, 1)) }, { job: next.job, status: "ready" });
  sameFile(await store.video(alice, id, 1), Uint8Array.of(2));
});

test("a render is kept only for the revision it shows", async (t) => {
  const { store } = await open(t);
  const { id } = await store.create(alice, input);
  const lease = await store.begin(alice, id, 1);
  await store.edit(alice, id, 1, (now) => ({ ...now, title: "Changed" }));
  await assert.rejects(store.save(lease, Uint8Array.of(1)), { status: 409 });
  await store.fail(lease);
  assert.equal(await store.rendered(alice, id, 2), false);
  await store.save(await store.begin(alice, id, 2), Uint8Array.of(2));
  assert.equal(await store.rendered(alice, id, 2), true);
  await store.edit(alice, id, 2, (now) => ({ ...now, title: "Again" }));
  for (const revision of [2, 3])
    assert.equal(await store.rendered(alice, id, revision), false, "An edit ends the export");
});

test("a project holds at most 256 MiB of media", async (t) => {
  const { store } = await open(t);
  const { id } = await store.create(alice, input);
  const bytes = 256 * 1024 * 1024 - 1;
  await store.add(alice, id, { ...media, duration: 1, hasAudio: true, bytes }, Uint8Array.of(1));
  const more = { ...media, id: crypto.randomUUID(), duration: 1, hasAudio: true, bytes: 2 };
  await assert.rejects(store.add(alice, id, more, Uint8Array.of(1, 2)), { status: 400 });
  assert.equal((await store.assets(alice, id)).length, 1);
});
