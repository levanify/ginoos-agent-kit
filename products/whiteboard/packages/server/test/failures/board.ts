/** What the actions are tried with: a small board for each, and how to look at what became of it. */
import type { Input, Thing, World } from "@miso-agent-stack/testing/failures";
import { expect } from "vitest";
import { add, photo } from "../../src/examples.testing.ts";

/** A board with two frames, and a comment on the first. */
export async function board({ call }: World): Promise<Thing> {
  const { board } = await call("create_board", { title: "Plan" });
  const { change, revision } = await call("edit_board", {
    ...{ board, revision: 0, says: "Set up" },
    edits: [
      ...[add("b_1", "Start"), add("b_2", "End", 400)],
      { edit: "addComment", at: "b_1/0.25/0.5", text: "Too early?" },
    ],
  });
  return { board, change, revision };
}
/** The board, and something more that `next` does there. */
export const after =
  (next: (world: World, thing: Thing) => Promise<Input>) =>
  async (world: World): Promise<Thing> => {
    const made = await board(world);
    return { ...made, ...(await next(world, made)) };
  };
/** With a picture of which only a part is shown. */
export const withPicture = after(async ({ call }, { board, revision }) => {
  const { upload } = await call("upload_picture", { data: photo });
  return await call("edit_board", {
    ...{ board, revision, says: "A picture" },
    edits: [
      {
        ...{ edit: "insertPicture", id: "b_p", upload, x: 0, y: 300, width: 200 },
        ...{ label: "Photo", alt: "Two halves" },
      },
      { edit: "setPicture", id: "b_p", crop: { x: 20, y: 0, width: 20, height: 20 } },
    ],
  });
});
export const changedOnce = after(({ call }, { board, revision }) =>
  call("edit_board", { board, revision, says: "More", edits: [add("b_3", "Third", 800)] }),
);
export const ofBoard = ({ board }: Thing) => ({ board });

/** How many frames have this label. */
export async function labelled({ call }: World, { board }: Thing, label: string): Promise<number> {
  const { frames } = await call("read_board", { board });
  return frames.filter((frame: Thing) => frame.label === label).length;
}
/** How many boards that this person can open have this name. */
export async function titled({ call }: World, title: string): Promise<number> {
  const { boards } = await call("list_boards", {});
  return boards.filter((one: Thing) => one.title === title).length;
}
/** What a page sends, as whoever owns the board. */
export async function atPage(
  { origin, more: { owner = "" } }: World,
  method: string,
  path: string,
  body: Input,
) {
  const answer = await fetch(origin + path, {
    method,
    headers: { cookie: owner, origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(answer.status, `${method} ${path}\n${await answer.text()}`).toBe(200);
}
