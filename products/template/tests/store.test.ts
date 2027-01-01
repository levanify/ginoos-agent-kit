/** Who may do what with what is saved, and what happens after a lost answer. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Principal, ROLES, type Role } from "@agent-access/client";
import { Database } from "@agent-kit/database/effect";
import { testLayer } from "@agent-kit/database/effect/testing";
import { Cause, Effect, Exit, Layer, ManagedRuntime } from "effect";
import * as fc from "fast-check";
import { Actor, type ActorShape } from "../src/actor.ts";
import type { Content, NoteId } from "../src/model.ts";
import { STEPS } from "../src/schema.ts";
import { Store, storeLayer } from "../src/store.ts";
import { actor, must, runs } from "./support.ts";

const alice = actor("Alice");
const bob = actor("Bob");
const carol: Principal = "member:studio:carol";
const plan = { title: "Plan", body: "One" };

type Notes = Store["Service"];
/** An empty store. `as` does something in it as somebody. */
function open(t: TestContext) {
  const database = testLayer({ name: "notes", migrations: STEPS });
  const runtime = ManagedRuntime.make(Layer.provide(storeLayer, database));
  t.after(() => runtime.dispose());
  return <T, E>(who: ActorShape, work: (store: Notes) => Effect.Effect<T, E, Actor>) =>
    runtime.runPromise(Effect.flatMap(Store, work).pipe(Effect.provideService(Actor, who)));
}

/** The least role for everything about one note. A new method does not compile until it is here. */
const methods: Record<
  Exclude<keyof Notes, "list" | "create" | "check">,
  [least: Role, call: (store: Notes, id: NoteId) => Effect.Effect<unknown, unknown, Actor>]
> = {
  read: ["viewer", (store, id) => store.read(id)],
  role: ["viewer", (store, id) => store.role(id)],
  history: ["viewer", (store, id) => store.history(id)],
  shares: ["viewer", (store, id) => store.shares(id)],
  edit: ["editor", (store, id) => store.edit(id, 1, { body: "Two" })],
  add: ["editor", (store, id) => store.add(id, "Two")],
  restore: ["editor", (store, id) => store.restore(id, 1, 1)],
  share: ["owner", (store, id) => store.share(id, { principal: carol, role: "viewer" })],
  unshare: ["owner", (store, id) => store.unshare(id, carol)],
};
for (const [name, [least, call]] of Object.entries(methods))
  test(`${name} needs the role ${least}, and strangers do not learn that there is a note`, async (t) => {
    const as = open(t);
    for (const role of [null, ...ROLES]) {
      const { id } = await as(alice, (store) => store.create(plan));
      if (role)
        await as(alice, (store) => store.share(id, { principal: "member:studio:bob", role }));
      const attempt = as(bob, (store) => call(store, id));
      if (!role) await assert.rejects(attempt, { status: 404 });
      else if (ROLES.indexOf(role) < ROLES.indexOf(least))
        await assert.rejects(attempt, { status: 403 }, role);
      else await assert.doesNotReject(attempt, role);
      // The same id means nothing in another organization, also for its owner, who is in both.
      const elsewhere = as({ ...alice, organization: "other" }, (store) => call(store, id));
      await assert.rejects(elsewhere, { status: 404 });
    }
  });

test("lists what is shared with somebody in one organization, once", async (t) => {
  const as = open(t);
  const { id } = await as(alice, (store) => store.create(plan));
  await as(actor("Alice", "other"), (store) => store.create({ title: "Elsewhere", body: "" }));
  await as(alice, (store) => store.share(id, { principal: "organization:studio", role: "viewer" }));
  const titles = async (who: ActorShape, text = "") =>
    (await as(who, (store) => store.list(text))).notes.map(({ title }) => title);
  const colleague: ActorShape = {
    ...alice,
    principals: [...alice.principals, "organization:studio"],
  };
  assert.deepEqual(await titles(colleague), ["Plan"]);
  assert.deepEqual(await titles(actor("Alice", "other")), ["Elsewhere"]);
  assert.deepEqual(await titles(bob), []);
  assert.deepEqual(await titles(alice, "LAN"), ["Plan"]);
  assert.deepEqual(await titles(alice, "%"), []);
});

test("a note without its text is a mistake of ours, and the log can say where it was found", async (t) => {
  const database = testLayer({ name: "notes", migrations: STEPS });
  const runtime = ManagedRuntime.make(Layer.provideMerge(storeLayer, database));
  t.after(() => runtime.dispose());
  const broken = Effect.gen(function* () {
    const store = yield* Store;
    const { id } = yield* store.create(plan);
    yield* (yield* Database).run("DELETE FROM versions");
    return yield* store.read(id);
  });
  const exit = await runtime.runPromiseExit(Effect.provideService(broken, Actor, alice));
  assert.ok(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
  // A bare text has no place in the code.
  const error = Cause.squash(exit.cause);
  assert.ok(error instanceof Error, typeof error);
  assert.match(error.stack ?? "", /store\.ts:\d+/);
});

test("finds a title whatever its capitals and accents", async (t) => {
  const as = open(t);
  await as(alice, (store) => store.create({ title: "Überblick für Málaga", body: "" }));
  for (const text of ["überblick", "UBERBLICK", "FÜR MALAGA", "Ma\u0301laga"])
    assert.equal((await as(alice, (store) => store.list(text))).notes.length, 1, text);
});

test("lists everything, in parts, also what was changed at the same moment", async (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const as = open(t);
  const all = Effect.fnUntraced(function* (store: Notes) {
    const made = yield* Effect.replicateEffect(store.create(plan), 65);
    const found: string[] = [];
    const parts: number[] = [];
    for (let after: string | null = ""; after !== null;) {
      const { notes, next }: Effect.Success<ReturnType<Notes["list"]>> = yield* store.list(
        "plan",
        after,
      );
      found.push(...notes.map(({ id }) => id));
      parts.push(notes.length);
      after = next;
    }
    return { made, found, parts };
  });
  const { made, found, parts } = await as(alice, all);
  assert.equal(new Set(made.map(({ updated }) => updated)).size, 1);
  assert.deepEqual(parts, [30, 30, 5]);
  assert.deepEqual(found.sort(), made.map(({ id }) => id).sort());
});

test("somebody from outside the organization works in what is shared with them, and adds nothing", async (t) => {
  const as = open(t);
  const invited: Principal = "invite:one";
  const guest: ActorShape = { ...actor("Guest"), principals: [invited] };
  const known = { ...guest, identity: { ...guest.identity, principals: [invited] } };
  const { id } = await as(alice, (store) => store.create(plan));
  await as(alice, (store) => store.share(id, { principal: invited, role: "editor" }));
  assert.equal((await as(known, (store) => store.edit(id, 1, { body: "Two" }))).revision, 2);
  await assert.rejects(
    as(known, (store) => store.create(plan)),
    { status: 403 },
  );
});

test("somebody always owns it", async (t) => {
  const as = open(t);
  const { id } = await as(alice, (store) => store.create(plan));
  const shares = () => as(alice, (store) => store.shares(id));
  const [owner] = await shares();
  const { principal } = must(owner);
  const invalid = { code: "invalid" };
  await assert.rejects(
    as(alice, (store) => store.unshare(id, principal)),
    invalid,
  );
  await assert.rejects(
    as(alice, (store) => store.share(id, { principal, role: "editor" })),
    invalid,
  );
  assert.deepEqual(await shares(), [owner]);
  await as(alice, (store) => store.share(id, { principal: "member:studio:bob", role: "owner" }));
  await as(alice, (store) => store.unshare(id, principal));
  assert.equal(await as(bob, (store) => store.role(id)), "owner");
});

test("two owners who remove each other at once leave one", async (t) => {
  const as = open(t);
  const { id } = await as(alice, (store) => store.create(plan));
  await as(alice, (store) => store.share(id, { principal: "member:studio:bob", role: "owner" }));
  const removals = await Promise.allSettled([
    as(alice, (store) => store.unshare(id, "member:studio:bob")),
    as(bob, (store) => store.unshare(id, "member:studio:alice")),
  ]);
  assert.deepEqual(removals.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
});

test("of two edits of one revision at the same moment, one is refused and none is lost", async (t) => {
  const as = open(t);
  const { id } = await as(alice, (store) => store.create(plan));
  const edits = ["Two", "Three"].map((body) => as(alice, (store) => store.edit(id, 1, { body })));
  const saved = await Promise.allSettled(edits);
  assert.deepEqual(saved.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
  const adds = ["a", "b", "c"].map((text) => as(alice, (store) => store.add(id, text)));
  await Promise.all(adds);
  const { body, revision } = await as(alice, (store) => store.read(id));
  assert.deepEqual([body.split("\n").slice(1).sort(), revision], [["a", "b", "c"], 5]);
});

test("a changeId is for one change of one connection, and gives nothing after access ended", async (t) => {
  const as = open(t);
  const make = (who: ActorShape, content: Content, changeId?: string) =>
    as(who, (store) => store.create(content, changeId));
  const first = await make(alice, plan, "one");
  assert.deepEqual(await make(alice, plan, "one"), first);
  await assert.rejects(make(alice, { ...plan, title: "Other" }, "one"), { code: "invalid" });
  await assert.rejects(
    as(alice, (store) => store.add(first.id, "One", "one")),
    { code: "invalid" },
  );
  assert.notEqual((await make(actor("Alice", "studio", "codex"), plan, "one")).id, first.id);
  assert.notEqual((await make(bob, plan, "one")).id, first.id);
  assert.notEqual((await make(alice, plan)).id, (await make(alice, plan)).id);

  await as(alice, (store) =>
    store.share(first.id, { principal: "member:studio:bob", role: "editor" }),
  );
  await as(bob, (store) => store.add(first.id, "Two", "two"));
  await as(alice, (store) => store.unshare(first.id, "member:studio:bob"));
  await assert.rejects(
    as(bob, (store) => store.add(first.id, "Two", "two")),
    { status: 404 },
  );
});

test("a note that would be too long is refused, and nothing is saved", async (t) => {
  const as = open(t);
  const made = await as(alice, (store) =>
    store.create({ title: "Long", body: "x".repeat(20_000) }),
  );
  await assert.rejects(
    as(alice, (store) => store.add(made.id, "y", "one")),
    { code: "invalid" },
  );
  assert.deepEqual(await as(alice, (store) => store.read(made.id)), made);
});

/** What somebody could do next. `stale` is an edit for a revision that is not the latest. */
const text = fc.string({ maxLength: 20 });
const title = fc.string({ minLength: 1, maxLength: 20 }).filter((text) => text.trim() === text);
const step = fc.oneof(
  fc.record({ does: fc.constant("edit" as const), title, body: text }),
  fc.record({
    does: fc.constant("add" as const),
    text: fc.string({ minLength: 1, maxLength: 20 }),
    again: fc.nat(2),
  }),
  fc.record({ does: fc.constant("undo" as const) }),
  fc.record({ does: fc.constant("restore" as const), from: fc.nat() }),
  fc.record({ does: fc.constant("stale" as const), body: text }),
);
type Step = typeof step extends fc.Arbitrary<infer One> ? One : never;

test("whatever is done in whatever order: nothing is lost, a repeat changes nothing, and undo gives back what was there", async (t) => {
  const as = open(t);
  const inOrder = Effect.fnUntraced(function* (store: Notes, steps: Step[]) {
    const { id } = yield* store.create(plan);
    /** What each revision has to hold. */
    const saved: Content[] = [plan];
    const latest = () => must(saved.at(-1));
    for (const [at, next] of steps.entries()) {
      const revision = saved.length;
      if (next.does === "edit") {
        const { title, body } = next;
        yield* store.edit(id, revision, { title, body });
        const again = yield* Effect.flip(store.edit(id, revision, { title, body }));
        assert.equal(again.code, "changed_since");
        saved.push({ title, body });
      } else if (next.does === "add") {
        const first = yield* store.add(id, next.text, `${id} ${at}`);
        for (let more = 0; more < next.again; more++)
          assert.deepEqual(yield* store.add(id, next.text, `${id} ${at}`), first);
        const { title, body } = latest();
        saved.push({ title, body: body ? `${body}\n${next.text}` : next.text });
      } else if (next.does === "undo") {
        if (revision === 1) continue;
        yield* store.restore(id, revision, revision - 1);
        saved.push(must(saved.at(-2)));
      } else if (next.does === "restore") {
        const from = (next.from % revision) + 1;
        yield* store.restore(id, revision, from);
        saved.push(must(saved[from - 1]));
      } else {
        const refused = yield* Effect.flip(store.edit(id, revision + 1, { body: next.body }));
        assert.equal(refused.code, "changed_since");
      }
      const { title, body, revision: now } = yield* store.read(id);
      assert.deepEqual({ title, body, now }, { ...latest(), now: saved.length });
    }
    const history = (yield* store.history(id)).map(({ revision, title }) => [revision, title]);
    assert.deepEqual(
      history.reverse(),
      saved.map(({ title }, at) => [at + 1, title]),
    );
  });
  await fc.assert(
    fc.asyncProperty(fc.array(step, { maxLength: 25 }), (steps) =>
      as(alice, (store) => inOrder(store, steps)),
    ),
    runs(100),
  );
});
