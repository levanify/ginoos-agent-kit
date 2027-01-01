/** Who may do what with what is saved, and what happens after a lost answer. */
import assert from "node:assert/strict";
import { type Principal, ROLES, type Role } from "@agent-access/client";
import { Database } from "@agent-kit/database/effect";
import { testLayer } from "@agent-kit/database/effect/testing";
import { it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer } from "effect";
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
/** An empty store. Each test that provides it has one of its own. */
const empty = Layer.provideMerge(storeLayer, testLayer({ name: "notes", migrations: STEPS }));
/** Does something in the store as somebody. */
const as = <T, E>(who: ActorShape, work: (store: Notes) => Effect.Effect<T, E, Actor>) =>
  Effect.flatMap(Store, work).pipe(Effect.provideService(Actor, who));
/** It has to be refused, and with this. */
const refuses = <T, E extends { readonly _tag: string }>(
  who: ActorShape,
  work: (store: Notes) => Effect.Effect<T, E, Actor>,
  why: E["_tag"],
) => Effect.map(Effect.flip(as(who, work)), ({ _tag }) => assert.equal(_tag, why));

/** The least role for everything about one note. A new method does not compile until it is here. */
const methods: Record<
  Exclude<keyof Notes, "list" | "create" | "check">,
  [
    least: Role,
    call: (store: Notes, id: NoteId) => Effect.Effect<unknown, { readonly _tag: string }, Actor>,
  ]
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
  it.live(`${name} needs the role ${least}, and strangers do not learn that there is a note`, () =>
    Effect.gen(function* () {
      for (const role of [null, ...ROLES]) {
        const { id } = yield* as(alice, (store) => store.create(plan));
        if (role)
          yield* as(alice, (store) => store.share(id, { principal: "member:studio:bob", role }));
        if (!role) yield* refuses(bob, (store) => call(store, id), "NoteNotFound");
        else if (ROLES.indexOf(role) < ROLES.indexOf(least))
          yield* refuses(bob, (store) => call(store, id), "NotAllowed");
        else yield* as(bob, (store) => call(store, id));
        // The same id means nothing in another organization, also for its owner, who is in both.
        const elsewhere = { ...alice, organization: "other" };
        yield* refuses(elsewhere, (store) => call(store, id), "NoteNotFound");
      }
    }).pipe(Effect.provide(empty)),
  );

it.live("lists what is shared with somebody in one organization, once", () =>
  Effect.gen(function* () {
    const { id } = yield* as(alice, (store) => store.create(plan));
    yield* as(actor("Alice", "other"), (store) => store.create({ title: "Elsewhere", body: "" }));
    yield* as(alice, (store) =>
      store.share(id, { principal: "organization:studio", role: "viewer" }),
    );
    const titles = (who: ActorShape, text = "") =>
      Effect.map(
        as(who, (store) => store.list(text)),
        ({ notes }) => notes.map(({ title }) => title),
      );
    const colleague: ActorShape = {
      ...alice,
      principals: [...alice.principals, "organization:studio"],
    };
    assert.deepEqual(yield* titles(colleague), ["Plan"]);
    assert.deepEqual(yield* titles(actor("Alice", "other")), ["Elsewhere"]);
    assert.deepEqual(yield* titles(bob), []);
    assert.deepEqual(yield* titles(alice, "LAN"), ["Plan"]);
    assert.deepEqual(yield* titles(alice, "%"), []);
  }).pipe(Effect.provide(empty)),
);

it.live(
  "a note without its text is a mistake of ours, and the log can say where it was found",
  () =>
    Effect.gen(function* () {
      const { id } = yield* as(alice, (store) => store.create(plan));
      yield* (yield* Database).run("DELETE FROM versions");
      const exit = yield* Effect.exit(as(alice, (store) => store.read(id)));
      assert.ok(Exit.isFailure(exit) && Cause.hasDies(exit.cause));
      // A bare text has no place in the code.
      const error = Cause.squash(exit.cause);
      assert.ok(error instanceof Error, typeof error);
      assert.match(error.stack ?? "", /store\.ts:\d+/);
    }).pipe(Effect.provide(empty)),
);

it.live("finds a title whatever its capitals and accents", () =>
  Effect.gen(function* () {
    yield* as(alice, (store) => store.create({ title: "Überblick für Málaga", body: "" }));
    for (const text of ["überblick", "UBERBLICK", "FÜR MALAGA", "Ma\u0301laga"]) {
      const { notes } = yield* as(alice, (store) => store.list(text));
      assert.equal(notes.length, 1, text);
    }
  }).pipe(Effect.provide(empty)),
);

// `it.effect` has the clock of the test, which stands still. So all of them have the same time.
it.effect("lists everything, in parts, also what was changed at the same moment", () =>
  Effect.gen(function* () {
    const made = yield* Effect.replicateEffect(
      as(alice, (store) => store.create(plan)),
      65,
    );
    const found: string[] = [];
    const parts: number[] = [];
    for (let after: string | null = ""; after !== null;) {
      const from: string = after;
      const { notes, next } = yield* as(alice, (store) => store.list("plan", from));
      found.push(...notes.map(({ id }) => id));
      parts.push(notes.length);
      after = next;
    }
    assert.equal(new Set(made.map(({ updated }) => updated)).size, 1);
    assert.deepEqual(parts, [30, 30, 5]);
    assert.deepEqual(found.sort(), made.map(({ id }) => id).sort());
  }).pipe(Effect.provide(empty)),
);

it.live(
  "somebody from outside the organization works in what is shared with them, and adds nothing",
  () =>
    Effect.gen(function* () {
      const invited: Principal = "invite:one";
      const guest: ActorShape = { ...actor("Guest"), principals: [invited] };
      const known = { ...guest, identity: { ...guest.identity, principals: [invited] } };
      const { id } = yield* as(alice, (store) => store.create(plan));
      yield* as(alice, (store) => store.share(id, { principal: invited, role: "editor" }));
      const edited = yield* as(known, (store) => store.edit(id, 1, { body: "Two" }));
      assert.equal(edited.revision, 2);
      yield* refuses(known, (store) => store.create(plan), "NotAllowed");
    }).pipe(Effect.provide(empty)),
);

it.live("somebody always owns it", () =>
  Effect.gen(function* () {
    const { id } = yield* as(alice, (store) => store.create(plan));
    const shares = as(alice, (store) => store.shares(id));
    const [owner] = yield* shares;
    const { principal } = must(owner);
    yield* refuses(alice, (store) => store.unshare(id, principal), "Invalid");
    yield* refuses(alice, (store) => store.share(id, { principal, role: "editor" }), "Invalid");
    assert.deepEqual(yield* shares, [owner]);
    yield* as(alice, (store) => store.share(id, { principal: "member:studio:bob", role: "owner" }));
    yield* as(alice, (store) => store.unshare(id, principal));
    assert.equal(yield* as(bob, (store) => store.role(id)), "owner");
  }).pipe(Effect.provide(empty)),
);

/** What came of several things at the same moment. */
const atOnce = <T, E, R>(all: readonly Effect.Effect<T, E, R>[]) =>
  Effect.map(Effect.forEach(all, Effect.exit, { concurrency: "unbounded" }), (exits) =>
    exits.map(({ _tag }) => _tag).sort(),
  );
it.live("two owners who remove each other at once leave one", () =>
  Effect.gen(function* () {
    const { id } = yield* as(alice, (store) => store.create(plan));
    yield* as(alice, (store) => store.share(id, { principal: "member:studio:bob", role: "owner" }));
    const removals = yield* atOnce([
      as(alice, (store) => store.unshare(id, "member:studio:bob")),
      as(bob, (store) => store.unshare(id, "member:studio:alice")),
    ]);
    assert.deepEqual(removals, ["Failure", "Success"]);
  }).pipe(Effect.provide(empty)),
);

it.live("of two edits of one revision at the same moment, one is refused and none is lost", () =>
  Effect.gen(function* () {
    const { id } = yield* as(alice, (store) => store.create(plan));
    const edits = ["Two", "Three"].map((body) => as(alice, (store) => store.edit(id, 1, { body })));
    assert.deepEqual(yield* atOnce(edits), ["Failure", "Success"]);
    const add = (text: string) => as(alice, (store) => store.add(id, text));
    yield* Effect.forEach(["a", "b", "c"], add, { concurrency: "unbounded" });
    const { body, revision } = yield* as(alice, (store) => store.read(id));
    assert.deepEqual([body.split("\n").slice(1).sort(), revision], [["a", "b", "c"], 5]);
  }).pipe(Effect.provide(empty)),
);

it.live(
  "a changeId is for one change of one connection, and gives nothing after access ended",
  () =>
    Effect.gen(function* () {
      const make = (who: ActorShape, content: Content, changeId?: string) =>
        as(who, (store) => store.create(content, changeId));
      const first = yield* make(alice, plan, "one");
      assert.deepEqual(yield* make(alice, plan, "one"), first);
      const renamed = { ...plan, title: "Other" };
      yield* refuses(alice, (store) => store.create(renamed, "one"), "Invalid");
      yield* refuses(alice, (store) => store.add(first.id, "One", "one"), "Invalid");
      const others = [
        yield* make(actor("Alice", "studio", "codex"), plan, "one"),
        yield* make(bob, plan, "one"),
        yield* make(alice, plan),
        yield* make(alice, plan),
      ];
      assert.equal(new Set([first, ...others].map(({ id }) => id)).size, 5);

      yield* as(alice, (store) =>
        store.share(first.id, { principal: "member:studio:bob", role: "editor" }),
      );
      yield* as(bob, (store) => store.add(first.id, "Two", "two"));
      yield* as(alice, (store) => store.unshare(first.id, "member:studio:bob"));
      yield* refuses(bob, (store) => store.add(first.id, "Two", "two"), "NoteNotFound");
    }).pipe(Effect.provide(empty)),
);

it.live("a note that would be too long is refused, and nothing is saved", () =>
  Effect.gen(function* () {
    const long = { title: "Long", body: "x".repeat(20_000) };
    const made = yield* as(alice, (store) => store.create(long));
    yield* refuses(alice, (store) => store.add(made.id, "y", "one"), "Invalid");
    assert.deepEqual(yield* as(alice, (store) => store.read(made.id)), made);
  }).pipe(Effect.provide(empty)),
);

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

it.live(
  "whatever is done in whatever order: nothing is lost, a repeat changes nothing, and undo gives back what was there",
  () =>
    Effect.gen(function* () {
      const run = Effect.runPromiseWith(yield* Effect.context<Store>());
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
      yield* Effect.promise(() =>
        fc.assert(
          fc.asyncProperty(fc.array(step, { maxLength: 25 }), (steps) =>
            run(as(alice, (store) => inOrder(store, steps))),
          ),
          runs(100),
        ),
      );
    }).pipe(Effect.provide(empty)),
);
