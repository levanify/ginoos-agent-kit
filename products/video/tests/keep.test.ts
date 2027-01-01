/** What the pages do when a cut changes below somebody, or an answer gets lost. */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as fc from "fast-check";
import { addOnce, follow } from "../public/studio/keep.ts";
import { NIGHT } from "./support.ts";

test("a selection follows its clip through any change, or goes away", async () => {
  const letter = fc.constantFrom("a", "b", "c", "d");
  const at = fc.nat({ max: 6 });
  const change = fc.record({ op: fc.constantFrom("insert", "remove", "move"), at, to: at, letter });
  let followed = 0;
  await fc.assert(
    fc.property(
      fc.array(letter, { minLength: 1 }),
      fc.array(change),
      at,
      (letters, changes, index) => {
        const before = letters.map((text) => ({ text }));
        const after = [...before];
        for (const { op, at, to, letter } of changes) {
          const taken = op === "insert" ? [{ text: letter }] : after.splice(at, 1);
          if (op !== "remove") after.splice(op === "move" ? to : at, 0, ...taken);
        }
        const clip = before[index];
        const found = follow(before, after, index);
        if (found === null) return;
        followed++;
        // The clip itself is an object that keeps its identity here, which the page does not see.
        assert.ok(clip && after[found]?.text === clip.text);
        const without = (gone: number) =>
          after.filter((_, i) => i !== gone).map(({ text }) => text);
        // Two equal clips can change places. Then the cut is as before, and so is what is selected in it.
        if (JSON.stringify(after) === JSON.stringify(before)) assert.equal(found, index);
        else if (after.includes(clip))
          assert.deepEqual(without(found), without(after.indexOf(clip)));
      },
    ),
    { numRuns: NIGHT ? 20_000 : 1000 },
  );
  assert.ok(followed > 100, `Only ${followed} were followed, so this shows little`);
  assert.equal(
    follow([{ text: "a" }], [{ text: "a" }, { text: "a" }], 0),
    null,
    "Which of the two?",
  );
});

/** A server that adds a note once for a key, and refuses one for an old revision. */
function notes() {
  const added = new Map<unknown, object>();
  const server = { revision: 1, answers: true, reached: true };
  const send = async (input: { operationKey?: string; revision?: number }) => {
    if (!server.reached) throw Error("Lost on the way");
    const known = added.get(input.operationKey);
    if (known && JSON.stringify(known) !== JSON.stringify(input)) throw Error("Another input");
    if (!known && input.revision !== server.revision) throw Error("Changed since");
    added.set(input.operationKey, input);
    if (!server.answers) throw Error("Lost on the way back");
    return input;
  };
  const press = (body: string, revision: number, at = 0) =>
    addOnce("film", { body, at, revision }, send);
  return { added, server, press };
}

test("pressing again adds once, wherever the first try was lost", async () => {
  for (const lost of ["reached", "answers"] as const)
    for (const isEdited of [false, true]) {
      const { added, server, press } = notes();
      const body = `${lost} ${isEdited}`;
      server[lost] = false;
      await assert.rejects(press(body, 1), /Lost/);
      await assert.rejects(press(body, 1), /Lost/);
      server[lost] = true;
      if (isEdited) server.revision = 2;
      await press(body, server.revision);
      assert.equal(added.size, 1, body);
      await press(body, server.revision);
      assert.equal(added.size, 2, "The same words again, after an answer, are another note");
    }
});

test("after a lost answer, the same words at another moment or in another film are another note", async () => {
  const { added, server, press } = notes();
  server.answers = false;
  await assert.rejects(press("Too fast", 1, 0), /Lost/);
  server.answers = true;
  await press("Too fast", 1, 2);
  assert.deepEqual(
    [...added.values()].map((note) => Reflect.get(note, "at")),
    [0, 2],
  );
  server.answers = false;
  await assert.rejects(press("Again", 1), /Lost/);
  server.answers = true;
  await addOnce("other film", { body: "Again", at: 0, revision: 1 }, async (note) => {
    added.set("other", note);
  });
  assert.equal(added.size, 4);
  await press("Again", 1);
  assert.equal(added.size, 4, "The film from before still knows its own");
});

test("a double click adds once, and a refusal can be tried again", async () => {
  const { added, server, press } = notes();
  await Promise.all([press("Twice", 1), press("Twice", 1)]);
  assert.equal(added.size, 1);
  server.revision = 2;
  await assert.rejects(press("Late", 1), /Changed since/);
  await press("Late", 2);
  assert.equal(added.size, 2);
});
