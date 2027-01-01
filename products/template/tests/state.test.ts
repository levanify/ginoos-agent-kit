/** What the page decides, without a browser. `tests/browser/page.test.ts` tries the rest of it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Schema } from "effect";
import * as fc from "fast-check";
import {
  empty,
  isNewer,
  type Me,
  type Message,
  type Model,
  shown,
  update,
  type View,
  type Wanted,
} from "../public/state.ts";
import { type Content, NoteId } from "../src/model.ts";
import { must, runs } from "./support.ts";

const [plan, other] = [1, 2].map((n) =>
  Schema.decodeUnknownSync(NoteId)(`00000000-0000-4000-8000-00000000000${n}`),
) as [NoteId, NoteId];
const me: Me = {
  organizations: [
    {
      id: "studio",
      name: "Studio",
      role: "member",
      rules: { shareOutside: false, sharePublicly: false },
    },
  ],
  connecting: { address: "", key: null, page: null },
};
const updated = "2026-01-01T00:00:00.000Z";

/** A page and a server that answers when the test says so. */
function open() {
  const notes = new Map<string, Content[]>(
    [plan, other].map((id) => [id, [{ title: "Title", body: "First" }]]),
  );
  const view = (id: NoteId): View => {
    const revision = must(notes.get(id)).length;
    return { id, revision, ...must(notes.get(id)?.at(-1)), updated, history: [], writable: true };
  };
  /** What the page asked for and has no answer to. */
  const waiting: Wanted[] = [];
  let model: Model = empty("");
  function tell(message: Message) {
    const [next, allWanted] = update(model, message);
    model = next;
    waiting.push(...allWanted.filter((wanted) => !["address", "select title"].includes(wanted.do)));
    return allWanted;
  }
  function answerTo(wanted: Wanted): Message {
    const problem = { message: "The note was changed since.", code: "changed_since" };
    switch (wanted.do) {
      case "view":
        return { is: "viewed", view: view(wanted.id === plan ? plan : other), isNew: false };
      case "write": {
        const id = wanted.id === plan ? plan : other;
        const { revision, from, ...content } = wanted.input;
        const all = must(notes.get(id));
        if (revision !== all.length) return { is: "failed", wanted, problem };
        all.push(from === undefined ? { ...must(all.at(-1)), ...content } : must(all[from - 1]));
        return { is: "written", wanted, saved: view(id) };
      }
      default:
        return { is: "listed", wanted, found: { notes: [], next: null } };
    }
  }
  /** Answers one of the requests that wait. */
  function answer(at = 0) {
    const [wanted] = waiting.splice(at % (waiting.length || 1), 1);
    if (wanted) tell(answerTo(wanted));
  }
  function settle() {
    while (waiting.length) answer();
  }
  tell({ is: "started", me, id: plan });
  settle();
  return { tell, answer, settle, waiting, notes, model: () => model };
}
const mine = { title: "Title", body: "Mine" };

test("a second click on Save asks once, and a new note that did not work is tried again as the same one", () => {
  const { tell, waiting } = open();
  tell({ is: "typed", ...mine });
  tell({ is: "save" });
  tell({ is: "save" });
  assert.equal(waiting.filter((wanted) => wanted.do === "write").length, 1);
  const [wanted] = tell({ is: "create", changeId: "one" });
  tell({ is: "failed", wanted: must(wanted), problem: { message: "Away" } });
  assert.deepEqual(tell({ is: "create", changeId: "two" }), [wanted]);
  tell({ is: "created", id: other });
  assert.deepEqual(tell({ is: "create", changeId: "three" }), [
    { do: "create", changeId: "three" },
  ]);
});

test("an answer that comes too late changes nothing", () => {
  const { tell, answer, model } = open();
  tell({ is: "chosen", id: other });
  tell({ is: "chosen", id: plan });
  const before = model();
  answer(0);
  assert.equal(model().open, before.open);
  const [old] = tell({ is: "searched", text: "a" });
  tell({ is: "searched", text: "ab" });
  tell({ is: "listed", wanted: must(old), found: { notes: [], next: "old" } });
  assert.equal(model().found.next, null);
});

test("a note that cannot be opened leaves the one before", () => {
  const { tell, model, waiting } = open();
  tell({ is: "chosen", id: other });
  const wanted = must(waiting.pop());
  tell({ is: "failed", wanted, problem: { message: "Away" } });
  assert.deepEqual(
    [model().chosen, model().open?.id, model().status],
    [plan, plan, { message: "Away" }],
  );
});

const step = fc.oneof(
  fc.record({ is: fc.constant("typed" as const), body: fc.string({ maxLength: 5 }) }),
  fc.record({ is: fc.constant("answer" as const), at: fc.nat(5) }),
  fc.record({ is: fc.constant("theirs" as const), body: fc.string({ maxLength: 5 }) }),
  fc.record({ is: fc.constant("chosen" as const), id: fc.constantFrom(plan, other) }),
  fc.record({ is: fc.constant("restore" as const), from: fc.constant(1) }),
  fc.record({ is: fc.constantFrom("save" as const, "discarded" as const) }),
);
test("whatever is clicked, whoever else saves and in whatever order answers come: no typed text is lost", () =>
  fc.assert(
    fc.property(fc.array(step, { maxLength: 30 }), (steps) => {
      const { tell, answer, settle, notes, model } = open();
      /** What was typed last into each note, and not thrown away. */
      const typed = new Map<string, string>();
      const isKept = () => {
        for (const [id, body] of typed) {
          const isSaved = must(notes.get(id)).some((each) => each.body === body);
          assert.ok(model().drafts.get(id)?.body === body || isSaved, `${body} is lost`);
        }
      };
      for (const step of steps) {
        const { open } = model();
        const id = must(open).id;
        if (step.is === "answer") answer(step.at);
        else if (step.is === "theirs") notes.get(plan)?.push({ title: "Title", body: step.body });
        else if (step.is === "typed") {
          tell({ is: "typed", title: "Title", body: step.body });
          typed.set(id, step.body);
          assert.equal(shown(model())?.body, step.body);
        } else {
          if (step.is === "discarded") typed.delete(id);
          tell(step);
        }
        isKept();
      }
      settle();
      isKept();
      // Nothing waits any more: the page shows what was typed, or what is saved now.
      const { open: last, drafts, saving } = model();
      const { id, body, revision } = must(last);
      assert.equal(saving, false);
      assert.equal(shown(model())?.body, drafts.get(id)?.body ?? body);
      if (!isNewer(model()) && drafts.has(id)) assert.equal(drafts.get(id)?.revision, revision);
    }),
    runs(1_000),
  ));
