/** Who may do what with what is saved, and what happens after a lost answer. */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { type Principal, ROLES, type Role } from "@agent-access/client";
import * as fc from "fast-check";
import type { Content } from "../src/model.ts";
import { type Actor, openStore, type Store } from "../src/store.ts";
import { actor, must, runs } from "./support.ts";

const alice = actor("Alice");
const bob = actor("Bob");
const carol: Principal = "member:studio:carol";
const plan = { title: "Plan", body: "One" };

function open(t: TestContext) {
  const store = openStore(":memory:");
  t.after(store.close);
  return store;
}

/** The least role for everything about one note. A new method does not compile until it is here. */
const methods: Record<
  Exclude<keyof Store, "list" | "create" | "check" | "close">,
  [least: Role, call: (store: Store, who: Actor, id: string) => unknown]
> = {
  read: ["viewer", (store, who, id) => store.read(who, id)],
  role: ["viewer", (store, who, id) => store.role(who, id)],
  history: ["viewer", (store, who, id) => store.history(who, id)],
  shares: ["viewer", (store, who, id) => store.shares(who, id)],
  edit: ["editor", (store, who, id) => store.edit(who, id, 1, { body: "Two" })],
  add: ["editor", (store, who, id) => store.add(who, id, "Two")],
  restore: ["editor", (store, who, id) => store.restore(who, id, 1, 1)],
  share: ["owner", (store, who, id) => store.share(who, id, { principal: carol, role: "viewer" })],
  unshare: ["owner", (store, who, id) => store.unshare(who, id, carol)],
};
for (const [name, [least, call]] of Object.entries(methods))
  test(`${name} needs the role ${least}, and strangers do not learn that there is a note`, (t) => {
    for (const role of [null, ...ROLES]) {
      const store = open(t);
      const { id } = store.create(alice, plan);
      if (role) store.share(alice, id, { principal: "member:studio:bob", role });
      const attempt = () => call(store, bob, id);
      if (!role) assert.throws(attempt, { status: 404 });
      else if (ROLES.indexOf(role) < ROLES.indexOf(least)) assert.throws(attempt, { status: 403 }, role);
      else assert.doesNotThrow(attempt, role);
      // The same id means nothing in another organization, also for its owner, who is in both.
      assert.throws(() => call(store, { ...alice, organization: "other" }, id), { status: 404 });
    }
  });

test("lists what is shared with somebody in one organization, once", (t) => {
  const store = open(t);
  const { id } = store.create(alice, plan);
  store.create(actor("Alice", "other"), { title: "Elsewhere", body: "" });
  store.share(alice, id, { principal: "organization:studio", role: "viewer" });
  const titles = (who: Actor, text = "") => store.list(who, text).notes.map(({ title }) => title);
  const colleague: Actor = { ...alice, principals: [...alice.principals, "organization:studio"] };
  assert.deepEqual(titles(colleague), ["Plan"]);
  assert.deepEqual(titles(actor("Alice", "other")), ["Elsewhere"]);
  assert.deepEqual(titles(bob), []);
  assert.deepEqual(titles(alice, "LAN"), ["Plan"]);
  assert.deepEqual(titles(alice, "%"), []);
});

test("finds a title whatever its capitals and accents", (t) => {
  const store = open(t);
  store.create(alice, { title: "Überblick für Málaga", body: "" });
  for (const text of ["überblick", "UBERBLICK", "FÜR MALAGA", "Ma\u0301laga"])
    assert.equal(store.list(alice, text).notes.length, 1, text);
});

test("lists everything, in parts, also what was changed at the same moment", (t) => {
  t.mock.timers.enable({ apis: ["Date"] });
  const store = open(t);
  const made = Array.from({ length: 65 }, () => store.create(alice, plan).id);
  const found: string[] = [];
  const parts: number[] = [];
  for (let after: string | null = ""; after !== null; ) {
    const { notes, next } = store.list(alice, "plan", after);
    found.push(...notes.map(({ id }) => id));
    parts.push(notes.length);
    after = next;
  }
  assert.deepEqual(parts, [30, 30, 5]);
  assert.deepEqual(found.sort(), made.sort());
});

test("somebody from outside the organization works in what is shared with them, and adds nothing", (t) => {
  const store = open(t);
  const guest: Actor = { ...actor("Guest"), principals: ["invite:one"] };
  const { id } = store.create(alice, plan);
  store.share(alice, id, { principal: "invite:one", role: "editor" });
  assert.equal(store.edit(guest, id, 1, { body: "Two" }).revision, 2);
  assert.throws(() => store.create(guest, plan), { status: 403 });
});

test("somebody always owns it", (t) => {
  const store = open(t);
  const { id } = store.create(alice, plan);
  const [owner] = store.shares(alice, id);
  const { principal } = must(owner);
  assert.throws(() => store.unshare(alice, id, principal), { code: "invalid" });
  assert.throws(() => store.share(alice, id, { principal, role: "editor" }), { code: "invalid" });
  assert.deepEqual(store.shares(alice, id), [owner]);
  store.share(alice, id, { principal: "member:studio:bob", role: "owner" });
  store.unshare(alice, id, principal);
  assert.equal(store.role(bob, id), "owner");
});

test("a changeId is for one change of one connection, and gives nothing after access ended", (t) => {
  const store = open(t);
  const first = store.create(alice, plan, "one");
  assert.deepEqual(store.create(alice, plan, "one"), first);
  assert.throws(() => store.create(alice, { ...plan, title: "Other" }, "one"), { code: "invalid" });
  assert.throws(() => store.add(alice, first.id, "One", "one"), { code: "invalid" });
  assert.notEqual(store.create(actor("Alice", "studio", "codex"), plan, "one").id, first.id);
  assert.notEqual(store.create(bob, plan, "one").id, first.id);
  assert.notEqual(store.create(alice, plan).id, store.create(alice, plan).id);

  store.share(alice, first.id, { principal: "member:studio:bob", role: "editor" });
  store.add(bob, first.id, "Two", "two");
  store.unshare(alice, first.id, "member:studio:bob");
  assert.throws(() => store.add(bob, first.id, "Two", "two"), { status: 404 });
});

test("a note that would be too long is refused, and nothing is saved", (t) => {
  const store = open(t);
  const made = store.create(alice, { title: "Long", body: "x".repeat(20_000) });
  assert.throws(() => store.add(alice, made.id, "y", "one"), { code: "invalid" });
  assert.deepEqual(store.read(alice, made.id), made);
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

test("whatever is done in whatever order: nothing is lost, a repeat changes nothing, and undo gives back what was there", (t) => {
  const store = open(t);
  return fc.assert(
    fc.property(fc.array(step, { maxLength: 25 }), (steps) => {
      const { id } = store.create(alice, plan);
      /** What each revision has to hold. */
      const saved: Content[] = [plan];
      const latest = () => must(saved.at(-1));
      for (const [at, next] of steps.entries()) {
        const revision = saved.length;
        if (next.does === "edit") {
          const { title, body } = next;
          store.edit(alice, id, revision, { title, body });
          assert.throws(() => store.edit(alice, id, revision, { title, body }), { code: "changed_since" });
          saved.push({ title, body });
        } else if (next.does === "add") {
          const first = store.add(alice, id, next.text, `${id} ${at}`);
          for (let more = 0; more < next.again; more++)
            assert.deepEqual(store.add(alice, id, next.text, `${id} ${at}`), first);
          const { title, body } = latest();
          saved.push({ title, body: body ? `${body}\n${next.text}` : next.text });
        } else if (next.does === "undo") {
          if (revision === 1) continue;
          store.restore(alice, id, revision, revision - 1);
          saved.push(must(saved.at(-2)));
        } else if (next.does === "restore") {
          const from = (next.from % revision) + 1;
          store.restore(alice, id, revision, from);
          saved.push(must(saved[from - 1]));
        } else
          assert.throws(() => store.edit(alice, id, revision + 1, { body: next.body }), {
            code: "changed_since",
          });
        const { title, body, revision: now } = store.read(alice, id);
        assert.deepEqual({ title, body, now }, { ...latest(), now: saved.length });
      }
      const history = store.history(alice, id).map(({ revision, title }) => [revision, title]);
      assert.deepEqual(
        history.reverse(),
        saved.map(({ title }, at) => [at + 1, title]),
      );
    }),
    runs(100),
  );
});
