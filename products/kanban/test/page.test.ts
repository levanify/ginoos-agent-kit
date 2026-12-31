/** What the page does next, without a browser. */
import assert from "node:assert/strict";
import test from "node:test";
import { type Change, defaults, type Project } from "../dist/index.js";
import {
  type Command,
  type Draft,
  type Failure,
  initial,
  type Message,
  type Model,
} from "../web/model.ts";
import { valuesOf } from "../web/drafts.ts";
import { update } from "../web/update.ts";

const at = "2026-01-01T00:00:00.000Z";
const person = { id: "ana", name: "Ana" };
const task = (n: number, title: string): Project["tasks"][number] => ({
  ...{ id: "BETA-" + n, column: "todo", archived: false, title },
  ...{ description: "", kind: "task", priority: "none", assignee: null },
  ...{ labels: [], parent: null, blockedBy: [], due: null, start: null },
  ...{ estimate: null, cycle: null, links: [], checklist: [] },
  ...{ reporter: person.id, comments: [], created: at, updated: at },
  ...{ started: null, completed: null },
});
const project: Project = {
  ...{ key: "BETA", name: "Beta", description: "", owner: "ana", revision: 3 },
  ...{ archived: false, columns: defaults, cycles: [], views: [] },
  ...{ tasks: [task(1, "One"), task(2, "Two")] },
};
const about = { id: "BETA-1", column: "" };
const now = (p = project) => valuesOf.task(p, about);
const draft = (title: string): Draft => ({
  ...{ form: "task", about, before: now() },
  mine: { ...now(), title },
});
const theirs = (title: string, revision = 4): Project => ({
  ...{ ...project, revision },
  tasks: [task(1, title), task(2, "Two")],
});
const dialog = (id: number) => ({
  ...{ id, title: "BETA-" + id, saves: true, project },
});
const shown: Model = {
  ...initial,
  ...{ stage: "open", organization: "org", project, current: "BETA" },
  me: { ...initial.me, person },
};

/** What the messages one after the other lead to, with all that was asked for on the way. */
function after(model: Model, ...messages: Message[]) {
  const asked: Command[] = [];
  let last = model;
  for (const message of messages) {
    const [next, commands] = update(last, message);
    last = next;
    asked.push(...commands);
  }
  const sent = asked.filter((c) => c.type === "send").map((c) => c.change);
  const texts = asked.filter((c) => c.type === "warn").map((c) => c.text);
  return { model: last, asked, sent, texts, types: asked.map((c) => c.type) };
}
const filling = after(shown, { type: "opened", dialog: dialog(1) }).model;
const submit = (requestId: string, title = "Mine"): Message => ({
  ...{ type: "submit", draft: draft(title), requestId },
});
const refused = (code?: string, message = "No"): Message => {
  const error: Failure = { message, ...(code ? { code } : {}) };
  return { type: "refused", job: 1, error };
};
const changed = (p: Project, requestId = "again"): Message => ({
  ...{ type: "changed", job: 1, project: p, people: [], now: now(p) },
  requestId,
});
const mine: Change = {
  ...{ project: "BETA", expectedRevision: 3, requestId: "a" },
  edits: [{ type: "update", task: "BETA-1", fields: { title: "Mine" } }],
};

test("a second click on Save sends nothing", () => {
  const { model, sent } = after(filling, submit("a"), submit("b"));
  assert.deepEqual(sent, [mine]);
  assert.deepEqual(model.jobs.length, 1);
  const done = after(model, { type: "saved", job: 1 }, submit("c"));
  assert.deepEqual(done.types, ["close", "load"]);
  assert.deepEqual([done.model.jobs, done.model.dialog], [[], undefined]);
});

test("a second click on a button or on Create sends nothing", () => {
  const edit = { type: "archive", task: "BETA-2", archived: true } as const;
  const click = (id: number, requestId: string): Message => ({
    ...{ type: "click", id, edit, requestId },
  });
  assert.equal(after(shown, click(1, "a"), click(2, "b")).sent.length, 1);
  const again = after(
    ...([shown, click(1, "a"), { type: "lost", job: 1 } as const] as const),
    click(2, "b"),
  );
  assert.deepEqual(
    again.sent.map(({ requestId }) => requestId),
    ["a", "a"],
  );
  const create = (requestId: string): Message => ({
    type: "create",
    change: { ...mine, project: "NEW", expectedRevision: 0, requestId },
  });
  const made = after(filling, create("a"), create("b"));
  assert.equal(made.sent.length, 1);
  const { asked } = after(made.model, { type: "saved", job: 1 });
  assert.deepEqual(asked, [
    { type: "close", dialog: 1 },
    { type: "load", run: 1, key: "NEW", organization: "org", task: undefined },
  ]);
});

test("after a lost answer the same change is sent again, until somebody knows", () => {
  const lost: Message = { type: "lost", job: 1 };
  const once = after(filling, submit("a"), lost);
  assert.match(once.texts[0] ?? "", /No answer came/);
  assert.equal(once.model.dialog?.id, 1, "What was typed stays");
  // The session has ended, so nobody has looked whether it was done.
  const twice = after(once.model, submit("b"), refused("signedOut"));
  assert.deepEqual(twice.sent, [mine]);
  assert.deepEqual(twice.asked.at(-1), { type: "signIn", name: "Ana" });
  const third = after(twice.model, submit("c"), refused("conflict"));
  assert.deepEqual(third.sent, [mine]);
  // It was not done, and Ben was first with something else.
  const ben = { ...project, revision: 4 };
  const fourth = after(third.model, changed(ben, "d"));
  assert.deepEqual(fourth.sent, [
    { ...mine, expectedRevision: 4, requestId: "d" },
  ]);
});

test("a refusal gives the form back", () => {
  const { model, texts, types } = after(filling, submit("a"), refused("full"));
  assert.deepEqual([model.jobs, model.dialog?.id, texts], [[], 1, ["No"]]);
  assert.deepEqual(types, ["hush", "send", "warn"]);
  assert.equal(after(model, submit("b")).sent[0]?.requestId, "b");
  // A conflict without a new revision is something else that is in the way.
  const full = after(filling, submit("a"), refused("conflict", "Full"));
  assert.equal(full.types.at(-1), "look");
  const same = after(full.model, changed(project));
  assert.deepEqual([same.texts, same.model.jobs], [["Full"], []]);
});

test("who changed the same is asked, and otherwise both are kept", () => {
  const first = after(filling, submit("a"), refused("conflict")).model;
  const clash = after(first, changed(theirs("Theirs")));
  const [ask] = clash.asked;
  assert(ask?.type === "ask");
  assert.deepEqual(ask.clashes, ["title"]);
  assert.equal(clash.model.dialog?.project?.revision, 4);
  assert.deepEqual(clash.model.jobs, []);
  // Theirs is what I wanted, so nothing is left to do.
  const equal = after(first, changed(theirs("Mine")));
  assert.deepEqual(equal.types, ["close", "load"]);
});

test("a form that was closed meanwhile is named, and another one stays", () => {
  const next = after(
    ...([filling, submit("a"), { type: "closed", id: 1 }] as const),
    { type: "opened", dialog: dialog(2) },
  ).model;
  for (const [message, text] of [
    [refused("full"), /^BETA-1: No$/],
    [{ type: "lost", job: 1 }, /^BETA-1: No answer came/],
  ] as const) {
    const { model, texts, types } = after(next, message);
    assert.match(texts[0] ?? "", text);
    assert.deepEqual([types, model.jobs], [["warn"], []]);
    assert.equal(model.dialog?.id, 2);
  }
  const saved = after(next, { type: "saved", job: 1 });
  assert.deepEqual([saved.types, saved.model.dialog?.id], [["load"], 2]);
});

test("a list that comes late does not take the place of anything", () => {
  const space = { ...initial.space, organization: "org" };
  const loaded = (run: number, key: string): Message => ({
    ...{ type: "loaded", run, key, space, people: [person] },
    ...{ project: { ...project, key }, task: undefined },
  });
  const asked = after(shown, { type: "load" }, { type: "load" }).model;
  assert.equal(after(asked, loaded(1, "BETA")).model, asked);
  assert.equal(after(asked, loaded(2, "BETA")).model.people.get("ana"), "Ana");
  const form = after(asked, { type: "opened", dialog: dialog(1) }).model;
  assert.equal(after(form, loaded(2, "SHOP")).model, form);
  assert.equal(after(form, loaded(2, "BETA")).model.space, space);
  const looked: Message = { type: "looked", run: 2, space };
  assert.deepEqual(after(form, looked).types, []);
  assert.deepEqual(after(asked, looked).types, ["load"]);
});

test("the end of a session hides the workspace, and a form stays", () => {
  const out: Message = {
    type: "failed",
    error: { message: "Over", code: "signedOut" },
  };
  assert.deepEqual(after(shown, out).types, ["reload"]);
  const kept = after(filling, out);
  assert.deepEqual([kept.types, kept.model.ended], [["signIn"], true]);
  const closed = after(kept.model, { type: "closed", id: 1 });
  assert.deepEqual(closed.types, ["reload"]);
});
