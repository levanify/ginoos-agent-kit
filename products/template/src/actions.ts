/** Everything that people and agents can do. AGENTS.md says what a new action needs besides its entry. */
import type { KitItem } from "@miso-agent-stack/product";
import * as Kit from "@miso-agent-stack/product/effect";
import { Effect, Schema } from "effect";
import { Actor, Site } from "./actor.ts";
import {
  Body,
  ChangedSince,
  Note,
  NoteId,
  NoteNotFound,
  Revision,
  Summary,
  Title,
  Version,
} from "./model.ts";
import { pageOf } from "./product.ts";
import { Store } from "./store.ts";

const id = { note: NoteId };
/** An edit names the revision it was made for. After any other edit it is refused, so a repeat changes nothing. */
const target = { ...id, revision: Revision };
/** Something that adds takes one, so that a call whose answer got lost can be sent again and happens once. */
const changeId = Schema.optional(
  Schema.String.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(128)),
).annotate({
  description: "Choose one for each change. Send the same again if the answer got lost.",
});
/** What everything about one note can refuse. */
const aboutNote = [NoteNotFound, Kit.NotAllowed] as const;

/** A note with the page where a person opens it. */
const Linked = Schema.Struct({ ...Note.fields, url: Schema.String });
const linked = Effect.fnUntraced(function* (note: Note) {
  const { origin } = yield* Site;
  const { organization } = yield* Actor;
  return { ...note, url: pageOf(origin, organization, note.id) };
});
const mayWrite = Effect.fnUntraced(function* (note: NoteId) {
  const { scopes } = yield* Actor;
  const role = yield* (yield* Store).role(note);
  return scopes.includes("write") && ["editor", "owner"].includes(role);
});

export const actions = [
  Kit.action({
    name: "list_notes",
    path: "/notes",
    description:
      "Find notes by title, 30 at once. Without a text, the ones changed last. `next` is there if there are more.",
    scope: "read",
    input: {
      text: Kit.trimmed.check(Schema.isMaxCodePoints(200)).pipe(Kit.withDefault("")),
      after: Schema.String.check(Schema.isMaxCodePoints(100))
        .pipe(Kit.withDefault(""))
        .annotate({ description: "The `next` of the answer before, to get what follows." }),
    },
    kit: { home: { search: "text" } },
    answer: Schema.Struct({ notes: Schema.Array(Summary), next: Schema.NullOr(Schema.String) }),
    errors: [],
    run: Effect.fnUntraced(function* ({ text, after }) {
      const found = yield* (yield* Store).list(text, after);
      const items = found.notes.map(({ id, title, updated }): KitItem => ({
        ...{ id, title, type: "note", at: updated },
        open: { tool: "read_note", arguments: { note: id } },
      }));
      return Kit.reply(found, { items });
    }),
  }),
  Kit.action({
    name: "create_note",
    path: "/notes",
    description: "Start a note. Only its owner sees it until they share it on its page.",
    scope: "write",
    input: {
      title: Title.pipe(Kit.withDefault("Untitled")),
      body: Body.pipe(Kit.withDefault("")),
      changeId,
    },
    kit: { start: "New note", retry: "key" },
    answer: Linked,
    errors: [...aboutNote, Kit.Invalid],
    run: Effect.fnUntraced(function* ({ changeId, ...content }) {
      const store = yield* Store;
      const made = yield* store.create(content, changeId);
      return yield* linked(made);
    }),
  }),
  Kit.action({
    name: "read_note",
    path: "/notes/:note",
    description: "Read a note and its current revision, and show it beside the chat.",
    scope: "read",
    opensPanel: true,
    input: id,
    kit: { reference: ["note"] },
    answer: Linked,
    errors: aboutNote,
    run: Effect.fnUntraced(function* ({ note }) {
      const store = yield* Store;
      const found = yield* store.read(note);
      const answer = yield* linked(found);
      return Kit.reply(answer, { writable: yield* mayWrite(note) });
    }),
  }),
  Kit.action({
    name: "view_note",
    path: "/notes/:note/view",
    description: "What the panel and the page show, and ask for again to notice changes.",
    scope: "read",
    hidden: true,
    input: id,
    answer: Schema.Struct({
      ...Linked.fields,
      history: Schema.Array(Version),
      writable: Schema.Boolean,
    }),
    errors: aboutNote,
    run: Effect.fnUntraced(function* ({ note }) {
      const store = yield* Store;
      const writable = yield* mayWrite(note);
      const history = yield* store.history(note);
      const found = yield* store.read(note);
      const answer = yield* linked(found);
      return Kit.reply({ ...answer, history, writable }, { writable });
    }),
  }),
  Kit.action({
    name: "edit_note",
    path: "/notes/:note/edits",
    description:
      "Replace the title or the text of the revision that you read. What you leave out stays.",
    scope: "write",
    destructive: true,
    input: { ...target, title: Schema.optionalKey(Title), body: Schema.optionalKey(Body) },
    answer: Linked,
    errors: [...aboutNote, ChangedSince],
    run: Effect.fnUntraced(function* ({ note, revision, ...edits }) {
      const store = yield* Store;
      const saved = yield* store.edit(note, revision, edits);
      return yield* linked(saved);
    }),
  }),
  Kit.action({
    name: "add_to_note",
    path: "/notes/:note/additions",
    description: "Add text at the end of a note. Needs no revision, because it replaces nothing.",
    scope: "write",
    input: { ...id, text: Body.check(Schema.isMinCodePoints(1)), changeId },
    kit: { retry: "key" },
    answer: Linked,
    errors: [...aboutNote, Kit.Invalid],
    run: Effect.fnUntraced(function* ({ note, text, changeId }) {
      const store = yield* Store;
      const saved = yield* store.add(note, text, changeId);
      return yield* linked(saved);
    }),
  }),
  Kit.action({
    name: "note_history",
    path: "/notes/:note/history",
    description: "The last 100 revisions: who made them, through which agent, and when.",
    scope: "read",
    input: id,
    answer: Schema.Struct({ history: Schema.Array(Version) }),
    errors: aboutNote,
    run: Effect.fnUntraced(function* ({ note }) {
      return { history: yield* (yield* Store).history(note) };
    }),
  }),
  Kit.action({
    name: "restore_note",
    path: "/notes/:note/restore",
    description: "Undo: save an earlier revision as the newest one. The history stays complete.",
    scope: "write",
    destructive: true,
    input: { ...target, from: Revision },
    answer: Linked,
    errors: [...aboutNote, ChangedSince, Kit.Invalid],
    run: Effect.fnUntraced(function* ({ note, revision, from }) {
      const store = yield* Store;
      const saved = yield* store.restore(note, revision, from);
      return yield* linked(saved);
    }),
  }),
] as const;
export type ActionName = (typeof actions)[number]["name"];
