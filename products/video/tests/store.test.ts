/** What the database keeps, for whom, and what happens after a lost answer, a crash or a slow worker. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { ROLES, type Role } from "@agent-access/client";
import { cut } from "../src/engine.ts";
import { type Actor, openStore, type Store } from "../src/store.ts";
import { actor, folder } from "./support.ts";

const HOUR = 3_600_000;
const media = { id: "5f0a3c52-6f0e-4d0c-9a53-0a2b1c3d4e5f", name: "cue.wav", type: "audio/wav" } as const;
const input = cut.parse({ title: "Test", scenes: [{ text: "Demo", seconds: 3 }] });

const alice = actor("Alice");
const bob = actor("Bob");

/** A store in a file, which `restart` closes and opens again. */
function open(t: TestContext) {
  const path = join(folder(t), "video.sqlite");
  let store = openStore(path);
  t.after(() => store.close());
  return {
    store,
    restart() {
      store.close();
      store = openStore(path);
      return store;
    },
  };
}

/**
 * The least role for each method about one project. A new method does not compile until it is here. `renew`
 * and `fail` need the lease that only `begin` gives.
 */
const methods: Record<
  Exclude<keyof Store, "close" | "list" | "create" | "renew" | "fail">,
  [Role, (store: Store, who: Actor, id: string) => unknown]
> = {
  access: ["viewer", (store, who, id) => store.access(who, id)],
  read: ["viewer", (store, who, id) => store.read(who, id)],
  edit: ["editor", (store, who, id) => store.edit(who, id, 1, (now) => ({ ...now, title: "New" }))],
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
  resolve: ["editor", (store, who, id) => store.resolve(who, id, store.notes(alice, id)[0]?.id ?? "", true)],
  assets: ["viewer", (store, who, id) => store.assets(who, id)],
  asset: ["viewer", (store, who, id) => store.asset(who, id, media.id)],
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
    (store, who, id) => store.save({ ...store.begin(alice, id, 1), actor: who }, Uint8Array.of(2)),
  ],
  job: ["viewer", (store, who, id) => store.job(who, id, 1)],
  rendered: ["viewer", (store, who, id) => store.rendered(who, id)],
  video: ["viewer", (store, who, id) => store.video(who, id, 1)],
};
for (const [name, [least, call]] of Object.entries(methods))
  test(`${name} needs ${least}, and a stranger does not learn that the project exists`, () => {
    for (const role of [null, ...ROLES]) {
      const store = openStore(":memory:");
      const { id } = store.create(alice, input);
      store.add(alice, id, { ...media, duration: 1, hasAudio: true, bytes: 1 }, Uint8Array.of(1));
      store.comment(alice, id, 1, 0, "First");
      store.save(store.begin(alice, id, 1), Uint8Array.of(1));
      if (role) store.share(alice, id, { principal: "member:studio:bob", role });
      const attempt = () => call(store, bob, id);
      if (!role) assert.throws(attempt, { status: 404 });
      else if (ROLES.indexOf(role) < ROLES.indexOf(least)) assert.throws(attempt, { status: 403 }, role);
      else assert.doesNotThrow(attempt, role);
      store.close();
    }
  });

test("lists the work of one organization, and personal work only for its person", (t) => {
  const { store } = open(t);
  const titles = (who: Actor) => store.list(who, "").map(({ title }) => title);
  const alone = actor("Alice", null);
  store.create(alice, { ...input, title: "Of Studio" });
  store.create(alone, { ...input, title: "Own" });
  assert.deepEqual(titles(alice), ["Of Studio"]);
  assert.deepEqual(titles(alone), ["Own"]);
  const { agent: _, ...herself } = alice;
  assert.deepEqual(titles(herself), ["Own", "Of Studio"], "In the browser there is no agent");
  assert.deepEqual(titles(bob), []);
  assert.deepEqual(titles(actor("Bob", null)), []);
  assert.deepEqual(store.list(alice, "STUDIO").length, 1);
  assert.deepEqual(store.list(alice, "own"), []);
});

test("a search does not mind capitals, in any alphabet", (t) => {
  const { store } = open(t);
  store.create(alice, { ...input, title: "École d'Été" });
  store.create(alice, { ...input, title: "ЛЕТО 100%" });
  const found = (text: string) => store.list(alice, text).map(({ title }) => title);
  for (const text of ["École", "école", "ÉCOLE D'ÉTÉ", "e\u0301cole", "cole"])
    assert.deepEqual(found(text), ["École d'Été"], text);
  assert.deepEqual(found("лето"), ["ЛЕТО 100%"]);
  assert.deepEqual(found("%"), ["ЛЕТО 100%"]);
  assert.deepEqual(found("ecole"), []);
});

test("a retry with the same key gets the first result, also after a restart", (t) => {
  const { store: before, restart } = open(t);
  const first = before.create(alice, input, "one");
  const note = before.comment(alice, first.id, 1, 0, "Here", "one");
  before.edit(alice, first.id, 1, (now) => ({ ...now, title: "Changed since" }));

  const store = restart();
  assert.deepEqual(store.create(alice, input, "one"), first);
  assert.deepEqual(store.comment(alice, first.id, 1, 0, "Here", "one"), note);
  assert.equal(store.list(alice, "").length, 1);
  assert.equal(store.notes(alice, first.id).length, 1);
});

test("a key is for one input, one person and one connection", (t) => {
  const { store } = open(t);
  const first = store.create(alice, input, "one");
  assert.throws(() => store.create(alice, { ...input, title: "Other" }, "one"), { status: 400 });
  assert.notEqual(store.create(actor("Alice", "studio", "codex"), input, "one").id, first.id);
  assert.notEqual(store.create(bob, input, "one").id, first.id);
  assert.notEqual(store.create(alice, input, "two").id, first.id);
  assert.notEqual(store.create(alice, input).id, store.create(alice, input).id);

  const note = store.comment(alice, first.id, 1, 0, "Here", "one");
  assert.throws(() => store.comment(alice, first.id, 1, 0, "There", "one"), { status: 400 });
  assert.notEqual(store.comment(alice, first.id, 1, 0, "Here", "two").id, note.id);
});

test("a retry gives nothing to somebody who lost access since", (t) => {
  const { store } = open(t);
  const { id } = store.create(alice, input);
  store.share(alice, id, { principal: "member:studio:bob", role: "commenter" });
  store.comment(bob, id, 1, 0, "Here", "one");
  store.unshare(alice, id, "member:studio:bob");
  assert.throws(() => store.comment(bob, id, 1, 0, "Here", "one"), { status: 404 });
});

test("an edit that is refused changes nothing", (t) => {
  const { store } = open(t);
  const v = store.create(alice, input);
  const refused = (revision: number, change: Parameters<Store["edit"]>[3], status: number) =>
    assert.throws(() => store.edit(alice, v.id, revision, change), { status });
  refused(2, (now) => now, 409);
  refused(1, (now) => ({ ...now, title: "" }), 400);
  refused(1, (now) => ({ ...now, scenes: now.scenes.map((s) => ({ ...s, seconds: 181 })) }), 400);
  refused(1, (now) => ({ ...now, scenes: Array(3).fill({ ...now.scenes[0], seconds: 61 }) }), 400);
  assert.deepEqual(store.read(alice, v.id), v);
  assert.equal(store.history(alice, v.id).length, 1);
});

test("one render at a time, and a crashed worker frees the encoder when its lease ends", (t) => {
  const { store: before, restart } = open(t);
  const { id } = before.create(alice, input);
  const now = Date.now();
  const lost = before.begin(alice, id, 1, now);
  assert.throws(() => before.begin(alice, id, 1, now + 1), { status: 503 });
  before.renew(lost, now + 60_000);

  const store = restart();
  assert.throws(() => store.begin(alice, id, 1, now + 5 * 60_000 + 1), { status: 503 }, "It was renewed");
  store.renew(lost, now + HOUR);
  assert.equal(store.job(alice, id, 1, now + HOUR)?.status, "failed", "It is too late to renew it");
  const next = store.begin(alice, id, 1, now + HOUR);
  assert.throws(() => store.save(lost, Uint8Array.of(1)), { status: 409 }, "The late result of the old one");
  store.fail(lost);
  assert.equal(store.job(alice, id, 1)?.status, "rendering", "The old worker cannot end the new job");
  store.save(next, Uint8Array.of(2));
  assert.deepEqual({ ...store.job(alice, id, 1) }, { job: next.job, status: "ready" });
  assert.deepEqual(store.video(alice, id, 1), Uint8Array.of(2));
});

test("a render is kept only for the revision it shows", (t) => {
  const { store } = open(t);
  const { id } = store.create(alice, input);
  const lease = store.begin(alice, id, 1);
  store.edit(alice, id, 1, (now) => ({ ...now, title: "Changed" }));
  assert.throws(() => store.save(lease, Uint8Array.of(1)), { status: 409 });
  store.fail(lease);
  assert.equal(store.rendered(alice, id), false);
  store.save(store.begin(alice, id, 2), Uint8Array.of(2));
  assert.equal(store.rendered(alice, id), true);
  store.edit(alice, id, 2, (now) => ({ ...now, title: "Again" }));
  assert.equal(store.rendered(alice, id), false, "An edit ends the export");
});

test("a project holds at most 256 MiB of media", (t) => {
  const { store } = open(t);
  const { id } = store.create(alice, input);
  const bytes = 256 * 1024 * 1024 - 1;
  store.add(alice, id, { ...media, duration: 1, hasAudio: true, bytes }, Uint8Array.of(1));
  const more = { ...media, id: crypto.randomUUID(), duration: 1, hasAudio: true, bytes: 2 };
  assert.throws(() => store.add(alice, id, more, Uint8Array.of(1, 2)), { status: 400 });
  assert.equal(store.assets(alice, id).length, 1);
});
