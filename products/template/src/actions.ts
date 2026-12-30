import type { KitItem } from "@agent-kit/product";
import { z } from "zod";
import { action } from "./action.ts";
import { body, type Note, noteId, revision, title } from "./model.ts";
import { pageOf } from "./product.ts";
import type { Actor, Store } from "./store.ts";

const id = { note: noteId };
/** An edit names the revision it was made for. After any other edit it is refused, so a repeat changes nothing. */
const target = { ...id, revision };
/** Something that adds takes one, so that a call whose answer got lost can be sent again and happens once. */
const changeId = z
  .string()
  .min(1)
  .max(128)
  .optional()
  .describe("Choose one for each change. Send the same again if the answer got lost.");

/** Everything that people and agents can do. AGENTS.md says what a new action needs besides its entry. */
export function actions(store: Store, origin: string) {
  /** With the page where a person opens it. */
  const linked = (actor: Actor, note: Note) => ({
    ...note,
    url: pageOf(origin, actor.organization, note.id),
  });
  const mayWrite = (actor: Actor, note: string) =>
    actor.scopes.includes("write") && ["editor", "owner"].includes(store.role(actor, note));

  return [
    action({
      name: "list_notes",
      path: "/notes",
      description:
        "Find notes by title, 30 at once. Without a text, the ones changed last. `next` is there if there are more.",
      scope: "read",
      input: z.strictObject({
        text: z.string().trim().max(200).default(""),
        after: z
          .string()
          .max(100)
          .default("")
          .describe("The `next` of the answer before, to get what follows."),
      }),
      kit: { home: { search: "text" } },
      run(actor, { text, after }) {
        const { notes, next } = store.list(actor, text, after);
        const items = notes.map(
          ({ id, title, updated }): KitItem => ({
            ...{ id, title, type: "note", at: updated },
            open: { tool: "read_note", arguments: { note: id } },
          }),
        );
        return { data: { notes, next }, items };
      },
    }),
    action({
      name: "create_note",
      path: "/notes",
      description: "Start a note. Only its owner sees it until they share it on its page.",
      scope: "write",
      input: z.strictObject({ title: title.default("Untitled"), body: body.default(""), changeId }),
      kit: { start: "New note", retry: "key" },
      run: (actor, { changeId, ...content }) => ({
        data: linked(actor, store.create(actor, content, changeId)),
      }),
    }),
    action({
      name: "read_note",
      path: "/notes/:note",
      description: "Read a note and its current revision, and show it beside the chat.",
      scope: "read",
      opensPanel: true,
      input: z.strictObject(id),
      kit: { reference: ["note"] },
      run: (actor, { note }) => ({
        data: linked(actor, store.read(actor, note)),
        writable: mayWrite(actor, note),
      }),
    }),
    action({
      name: "view_note",
      path: "/notes/:note/view",
      description: "What the panel and the page show, and ask for again to notice changes.",
      scope: "read",
      hidden: true,
      input: z.strictObject(id),
      run(actor, { note }) {
        const writable = mayWrite(actor, note);
        const history = store.history(actor, note);
        return { data: { ...linked(actor, store.read(actor, note)), history, writable }, writable };
      },
    }),
    action({
      name: "edit_note",
      path: "/notes/:note/edits",
      description: "Replace the title or the text of the revision that you read. What you leave out stays.",
      scope: "write",
      destructive: true,
      input: z.strictObject({ ...target, title: title.exactOptional(), body: body.exactOptional() }),
      run: (actor, { note, revision, ...edits }) => ({
        data: linked(actor, store.edit(actor, note, revision, edits)),
      }),
    }),
    action({
      name: "add_to_note",
      path: "/notes/:note/additions",
      description: "Add text at the end of a note. Needs no revision, because it replaces nothing.",
      scope: "write",
      input: z.strictObject({ ...id, text: body.min(1), changeId }),
      kit: { retry: "key" },
      run: (actor, { note, text, changeId }) => ({
        data: linked(actor, store.add(actor, note, text, changeId)),
      }),
    }),
    action({
      name: "note_history",
      path: "/notes/:note/history",
      description: "The last 100 revisions: who made them, through which agent, and when.",
      scope: "read",
      input: z.strictObject(id),
      run: (actor, { note }) => ({ data: { history: store.history(actor, note) } }),
    }),
    action({
      name: "restore_note",
      path: "/notes/:note/restore",
      description: "Undo: save an earlier revision as the newest one. The history stays complete.",
      scope: "write",
      destructive: true,
      input: z.strictObject({ ...target, from: revision }),
      run: (actor, { note, revision, from }) => ({
        data: linked(actor, store.restore(actor, note, revision, from)),
      }),
    }),
  ];
}
export type ActionName = ReturnType<typeof actions>[number]["name"];
