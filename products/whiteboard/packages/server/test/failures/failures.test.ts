/** What goes wrong with every server one day, tried with each action. See packages/testing/README.md. */
import { testDatabase } from "@miso-agent-stack/database/testing";
import {
  type Example,
  failureTests,
  type Reads,
  type Thing,
  type Tried,
  type World,
} from "@miso-agent-stack/testing/failures";
import { describe, test } from "vitest";
import type { ActionName } from "../../src/actions/index.ts";
import { openStore } from "../../src/store.ts";
import {
  after,
  atPage,
  board,
  changedOnce,
  labelled,
  ofBoard,
  titled,
  withPicture,
} from "./board.ts";

type Examples = Partial<Record<ActionName, Example>>;
/** Nobody can take away what somebody has of their own. */
const own = {
  keeps: "It is about what whoever asks has themselves.",
  apart: "It finds only what is theirs.",
};
const opened = { remembers: "A board stays in memory while somebody works with it." };
const ofOne: Reads = { ...opened, on: board, input: ofBoard };
/** One process draws for everybody, one job after the other. It starts with the first. */
const drawn = { starts: "It draws in a process of its own, which then stays for the next ones." };
const frames = ["b_1", "b_2"];

const reading: Examples = {
  rename_board: {
    on: board,
    input: ({ board }, title) => ({ board, title }),
    happened: async ({ call }, { board }) =>
      (await call("read_board", { board })).title === "Plan" ? 0 : 1,
  },
  list_boards: { ...own, input: () => ({}) },
  list_edits: { ...own, input: () => ({}) },
  list_trash: { ...own, input: () => ({}) },
  list_templates: { ...own, input: () => ({}) },
  read_board: ofOne,
  list_comments: ofOne,
  board_history: ofOne,
  list_people: ofOne,
  list_versions: ofOne,
  read_meeting: ofOne,
  read_object: { ...ofOne, input: ({ board }) => ({ board, object: "b_1" }) },
  compare_versions: { ...ofOne, input: ({ board }) => ({ board, from: 0 }) },
};
const drawing: Examples = {
  rename_board: reading.rename_board ?? "",
  look_at_board: { ...ofOne, ...drawn, input: ({ board }) => ({ board, ids: ["b_1"], size: 200 }) },
  check_board: { ...ofOne, ...drawn },
  plan_layout: {
    ...{ ...ofOne, ...drawn },
    input: ({ board }) => ({ board, ids: frames, layout: "grid" }),
  },
  export_file: { ...ofOne, ...drawn, input: ({ board }) => ({ board, format: "board" }) },
  read_picture: {
    ...{ ...opened, on: withPicture },
    input: ({ board }) => ({ board, frame: "b_p" }),
  },
  remove_hidden_part: {
    on: withPicture,
    input: ({ board, revision }) => ({ board, revision, frame: "b_p", changeId: "once" }),
    happened: async ({ call }, { board }) =>
      (await call("read_picture", { board, frame: "b_p" })).across === 20 ? 1 : 0,
  },
  import_file: {
    on: board,
    input: ({ board }, label) => ({
      ...{ board, kind: "table", source: "Name,Age\nAnn,41", label },
      changeId: label,
    }),
    happened: labelled,
  },
};
const changing: Examples = {
  read_board: ofOne,
  edit_board: {
    on: board,
    input: ({ board, revision }, label) => ({
      ...{ board, revision, says: "Add one", changeId: label },
      edits: [{ edit: "addFrame", x: 0, y: 600, width: 200, height: 100, label }],
    }),
    happened: labelled,
  },
  undo_change: {
    on: changedOnce,
    input: ({ board, change }) => ({ board, change, changeId: "once" }),
    happened: async (world, thing) => 1 - (await labelled(world, thing, "Third")),
    keeps: "Only whoever made a change can take it back.",
  },
  restore_version: {
    on: changedOnce,
    input: ({ board, revision }) => ({ board, version: 1, revision, changeId: "once" }),
    happened: async (world, thing) => 1 - (await labelled(world, thing, "Third")),
  },
  name_version: {
    on: board,
    input: ({ board }, name) => ({ board, name, version: 1 }),
    happened: async ({ call }, { board }) =>
      (await call("list_versions", { board })).versions.length,
  },
  insert_template: {
    on: after(({ call }, { board }) =>
      call("save_template", { board, frames: ["b_2"], title: "Kept" }),
    ),
    input: ({ board, revision, template }, text) => ({
      ...{ board, revision, template, changeId: text },
      at: { x: Number.parseInt(text, 36) % 100_000, y: 600 },
    }),
    happened: async ({ call }, { board }, text) => {
      const { frames } = await call("read_board", { board }),
        x = Number.parseInt(text, 36) % 100_000;
      return frames.filter((frame: Thing) => frame.x === x && frame.y === 600).length;
    },
    apart: "It looks for a template only among their own.",
    keeps: "It takes a template of whoever asks, and somebody else has none of these.",
  },
  save_template: {
    on: board,
    input: ({ board }, title) => ({ board, frames: ["b_1"], title, changeId: title }),
    happened: ({ call }, _, title) => templates(call, title),
  },
  delete_template: {
    ...own,
    on: after(({ call }, { board }) =>
      call("save_template", { board, frames: ["b_2"], title: board }),
    ),
    input: ({ template }) => ({ template }),
    happened: async ({ call }, { board }) => 1 - (await templates(call, board)),
    again: ["not_there"],
  },
};
async function templates(call: World["call"], title: string): Promise<number> {
  const { kept } = await call("list_templates", {});
  return kept.filter((one: Thing) => one.title === title).length;
}

const boards: Examples = {
  read_board: ofOne,
  create_board: {
    ...own,
    input: (_, title) => ({ title, changeId: title }),
    happened: (world, _, title) => titled(world, title),
  },
  duplicate_board: {
    on: board,
    input: ({ board }, title) => ({ board, title, changeId: title }),
    happened: (world, _, title) => titled(world, title),
  },
  open_board_file: {
    ...own,
    input: (_, title) => ({ file, title, changeId: title }),
    happened: (world, _, title) => titled(world, title),
  },
  file_board: {
    on: board,
    input: ({ board }) => ({ board, starred: true }),
    happened: async ({ call }, { board }) => {
      const { boards } = await call("list_boards", { starred: true });
      return boards.filter((one: Thing) => one.id === board).length;
    },
  },
  change_folder: {
    ...own,
    input: (_, name) => ({ do: "add", name, changeId: name }),
    happened: async ({ call }, _, name) => {
      const { folders } = await call("list_boards", {});
      return folders.filter((one: Thing) => one.name === name).length;
    },
  },
  trash_board: {
    on: board,
    input: ofBoard,
    happened: async (world, thing) => await inTrash(world, thing),
    again: ["not_there"],
  },
  bring_back_board: {
    on: after(async ({ call }, { board }) => await call("trash_board", { board })),
    input: ofBoard,
    happened: async (world, thing) => 1 - (await inTrash(world, thing)),
    again: ["not_there"],
    keeps: "Nobody can change who has a board while it is in the trash.",
  },
};
const file = JSON.stringify({
  ...{ format: "agent-whiteboard", version: 1 },
  board: { version: 1, title: "From a file", frames: [] },
});
async function inTrash({ call }: World, { board }: Thing): Promise<number> {
  const { boards } = await call("list_trash", {});
  return boards.filter((one: Thing) => one.id === board).length;
}

const withVote = after(async ({ call }, { board }) => {
  const { vote } = await call("start_vote", { board, frames, each: 2 });
  return { vote: vote.id };
});
const withNotes = after(({ call }, { board }) => call("start_private_notes", { board }));
/** Ours, because two boards cannot have a note with the same ID. */
const noteOf = (board: string) => `b_${board.slice(2)}`;
const withNote = after(async ({ call }, { board }) => {
  await call("start_private_notes", { board });
  return await call("write_private_note", {
    ...{ board, id: noteOf(board), words: "Mine", x: 0, y: 600 },
  });
});
const meeting = async ({ call }: World, { board }: Thing) => await call("read_meeting", { board });
const meetings: Examples = {
  read_meeting: ofOne,
  set_timer: {
    on: board,
    input: ({ board }) => ({ board, do: "start", seconds: 3600 }),
    happened: async (world, thing) => ((await meeting(world, thing)).timer === null ? 0 : 1),
  },
  start_vote: {
    on: board,
    input: ({ board }) => ({ board, frames, each: 2 }),
    happened: async (world, thing) => ((await meeting(world, thing)).vote === null ? 0 : 1),
    // "A vote is open already" says it.
    again: ["changed_since"],
  },
  close_vote: {
    on: withVote,
    input: ({ board, vote }) => ({ board, vote }),
    happened: async (world, thing) =>
      (await meeting(world, thing)).vote.state === "closed" ? 1 : 0,
  },
  clear_vote: {
    on: withVote,
    input: ({ board, vote }) => ({ board, vote }),
    happened: async (world, thing) => ((await meeting(world, thing)).vote === null ? 1 : 0),
    again: ["deleted"],
  },
  start_private_notes: {
    on: board,
    input: ofBoard,
    happened: async (world, thing) => ((await meeting(world, thing)).privateNotes === null ? 0 : 1),
  },
  write_private_note: {
    on: withNotes,
    input: ({ board }, text) => ({ board, id: `b_${text}`, words: text, x: 0, y: 600 }),
    happened: async (world, thing, text) => await notes(world, thing, `b_${text}`),
  },
  delete_private_note: {
    on: withNote,
    input: ({ board, id }) => ({ board, note: id }),
    happened: async (world, thing) => 1 - (await notes(world, thing, thing["id"])),
    keeps: "Only whoever wrote a note can delete it.",
  },
  reveal_private_notes: {
    on: withNote,
    input: ofBoard,
    happened: async (world, thing) => await labelled(world, thing, "Mine"),
    // "Private notes are not on" says it.
    again: ["deleted", "changed_since"],
  },
};
async function notes(world: World, thing: Thing, id: string): Promise<number> {
  const { privateNotes } = await meeting(world, thing);
  return privateNotes.notes.filter((note: Thing) => note.id === id).length;
}

const about: Omit<Tried, "actions"> = {
  program: new URL("program.ts", import.meta.url),
  database: testDatabase,
  losing: {
    give: async (world, { board }) => {
      if (board)
        await atPage(world, "POST", `/api/boards/${board}/sharing`, {
          ...{ principal: world.more["ben"], role: "owner" },
        });
    },
    take: (world, { board }) =>
      atPage(world, "DELETE", `/api/boards/${board}/sharing`, { principal: world.more["ben"] }),
  },
  programs:
    "It starts one that draws, which has no others and is ended at once. stopped.test.ts looks at that.",
  queue: "Agent Whiteboard does everything while somebody waits for it.",
  released: async (url) => (await openStore({ database: url })).close(),
};
const never: Examples = {
  upload_picture: "It stays in memory for a few minutes, until an edit puts it on a board.",
  show_reaction: "It is shown to who looks at the board, and nothing of it is kept.",
  show_place: "It is shown to who looks at the board, and nothing of it is kept.",
};
const lists = [
  ["what agents read", reading],
  ["pictures and files", drawing],
  ["changes of a board", changing],
  ["boards", boards],
  ["meetings", meetings],
] as const;
describe.for(lists.map(([name, actions], at) => ({ name, actions, at })))(
  "$name",
  { concurrent: true },
  ({ actions, at }) => {
    const others = { ...reading, ...drawing, ...changing, ...boards, ...meetings },
      elsewhere = Object.keys(others).map((name) => [name, "It is in another list here."]),
      tried: Tried["actions"] = { ...Object.fromEntries(elsewhere), ...actions, ...never };
    for (const { name, options, run } of failureTests({ ...about, actions: tried }, at))
      test(name, options, run);
  },
);
