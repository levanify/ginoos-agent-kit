/** What goes wrong with every server one day. `tried` says how this one is tried, and what is left out and why. */
import assert from "node:assert/strict";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { failureTests, type Thing, type World } from "@miso-agent-stack/testing/failures";
import { describe, test } from "vitest";

interface Version {
  title: string;
}
const newNote = async ({ call }: World): Promise<Thing> => {
  const { id, revision } = await call("create_note", { title: "A note", body: "One" });
  return { note: id, revision };
};
const editedNote = async (world: World): Promise<Thing> => {
  const { note, revision } = await newNote(world);
  await world.call("edit_note", { note, revision, title: "Another title" });
  return { note, revision: 2 };
};
const history = async ({ call }: World, { note }: Thing): Promise<Version[]> =>
  (await call("note_history", { note })).history;
const aNote = { on: newNote, input: ({ note }: Thing) => ({ note }) };
/** What the owner does on the page. */
const share = async (
  { origin, more: { studio, owner = "", bob } }: World,
  { note }: Thing,
  role?: string,
) => {
  const answer = await fetch(`${origin}/api/${studio}/notes/${note}/sharing`, {
    method: role ? "POST" : "DELETE",
    headers: { cookie: owner, origin, "content-type": "application/json" },
    body: JSON.stringify({ principal: bob, role }),
  });
  assert.equal(answer.status, 200, await answer.text());
};

const tests = failureTests({
  program: new URL("program.ts", import.meta.url),
  database: testDatabase,
  actions: {
    list_notes: { input: () => ({}), keeps: "It leaves out what is not shared any more." },
    read_note: aNote,
    view_note: aNote,
    note_history: aNote,
    create_note: {
      input: (_, text) => ({ title: text, changeId: text }),
      happened: async ({ call }, _, text) => (await call("list_notes", { text })).notes.length,
      keeps: "Everybody in the organization may start a note.",
    },
    edit_note: {
      on: newNote,
      input: ({ note, revision }, text) => ({ note, revision, title: text }),
      happened: async (world, thing, text) =>
        (await history(world, thing)).filter(({ title }) => title === text).length,
      again: ["changed_since"],
    },
    add_to_note: {
      on: newNote,
      input: ({ note }, text) => ({ note, text, changeId: text }),
      happened: async ({ call }, { note }, text) =>
        (await call("read_note", { note })).body.split(text).length - 1,
    },
    restore_note: {
      on: editedNote,
      input: ({ note, revision }) => ({ note, revision, from: 1 }),
      happened: async (world, thing) => (await history(world, thing)).length - 2,
      again: ["changed_since"],
    },
  },
  losing: {
    give: (world, thing) => share(world, thing, "editor"),
    take: (world, thing) => share(world, thing),
  },
  programs: "Notes starts no other programs.",
  queue: "Notes does everything while somebody waits for it.",
  released: "Notes was never released.",
});
// Each has a server and a database of its own, and mostly waits.
describe("what goes wrong one day", { concurrent: true }, () => {
  for (const { name, options, run } of tests) test(name, options, run);
});
