// Sample mail for a look around, and what a provider would do with it. Nothing here leaves the server.
import { randomUUID } from "node:crypto";
import { Clock, Effect } from "effect";
import { newAccount, summary } from "./accounts.ts";
import { plain, safe } from "./content.ts";
import { AccountId, type Action, type Draft, DraftId, MessageId } from "./inputs.ts";
import type { Mailbox, Remote } from "./remote.ts";
import { mentions } from "./search.ts";
import type { Store } from "./store.ts";
import type { Detail, Local, Summary } from "./stored.ts";
import type { Address } from "./types.ts";

const fresh = Effect.sync(randomUUID);
const attachment = (name: string, content: string) => ({
  type: "text/plain",
  name,
  size: Buffer.byteLength(content),
  data: Buffer.from(content).toString("base64"),
});
const rows: [name: string, subject: string, text: string, tag: string][] = [
  [
    "Maya Chen",
    "A few ideas for the studio retreat",
    "Hi Alex,\n\nI found a place on the coast for our September retreat. The main house has enough room for all twelve of us, plus a sunny workshop space overlooking the water.\n\nI put together a first pass at the schedule. Could you take a look before I share it with the rest of the team?\n\nI’d love to leave Friday afternoon open for a walk down to the beach.\n\nThanks,\nMaya",
    "Team",
  ],
  [
    "Jon Bell",
    "Revised brand guidelines",
    "The new typography is in place. I’ve included a few options for the wordmark and a tighter color palette. Which one feels right to you?",
    "Projects",
  ],
  [
    "Northline Rail",
    "Your tickets to Portland",
    "Your booking is confirmed. Your train leaves Seattle on Saturday at 8:30 AM. Please arrive fifteen minutes before departure.",
    "",
  ],
  [
    "Ana Patel",
    "Website launch checklist",
    "We’re almost there! The copy is signed off and the staging site is ready for your final review. Can you check the mobile layout today?",
    "Projects",
  ],
  [
    "Elliot Park",
    "Invoice for July",
    "Hi Alex,\n\nHere is the final breakdown for July. Let me know if you need any changes before I close the books.\n\nElliot",
    "Finance",
  ],
  [
    "Sam Rivera",
    "Dinner on Thursday?",
    "The little place around the corner finally reopened. Shall I book a table for seven?",
    "cat:Family",
  ],
  [
    "Drew Harris",
    "New photos from the shoot",
    "I just finished the selects from Tuesday. I think the wide shots will work beautifully for the home page.",
    "Projects",
  ],
  [
    "Mira Woods",
    "Weekly design notes",
    "This week we’re looking at small details in everyday objects and what they teach us about designing tools.",
    "",
  ],
  [
    "Noah Brooks",
    "Quick question about the brief",
    "Do we want to include print production in the initial scope? Happy to put together an estimate.",
    "",
  ],
  [
    "Rae Silva",
    "Workspace membership renewal",
    "Your annual plan renews next month. All of your account details will stay the same.",
    "Finance",
  ],
  [
    "Kira Ross",
    "Notes from our call",
    "Thanks for making time yesterday. I’ll have a proposal ready by Monday morning.",
    "",
  ],
  [
    "Ada Smith",
    "Book club next month",
    "I have a few ideas for our next pick. Let’s catch up over the weekend.",
    "",
  ],
  ["Sam Rivera", "Our weekend itinerary", "Leaving this here so we can find it later.", "Travel"],
  ["Studio West", "Welcome to the studio", "Here is a quick introduction to the new team.", "Team"],
  ["Leo Adams", "Old version", "Keeping the updated version instead.", ""],
  ["Flyer Club", "Special offer", "Seasonal discounts this weekend.", ""],
];
const minutes = [4, 17, 34, 61, 93, 159, 220, 344, 1280, 1560, 2050, 2900, 3000, 3110, 3200, 3310];
const folders = { 12: "other", 13: "archive", 14: "trash", 15: "junk" } as const;
const folderOf = (i: number) =>
  i === 12 || i === 13 || i === 14 || i === 15 ? folders[i] : "inbox";
const itinerary =
  "Thursday · Arrive at 4 PM\nFriday · Workshop at 10 AM, beach walk at 3 PM\nSaturday · Brunch and departures";
const filesOf = (i: number) => {
  if (i === 0) return [attachment("Retreat itinerary.txt", itinerary)];
  return i === 4
    ? [attachment("July invoice.txt", "Studio West — July\nDesign services: $2,500")]
    : [];
};
/** Gives somebody two sample mailboxes. */
export const seed = Effect.fn("Demo.seed")(function* (
  store: Store["Service"],
  owner: string,
  organization: string | null = null,
) {
  const now = yield* Clock.currentTimeMillis;
  const about = { owner, organization };
  const workId = yield* fresh,
    homeId = yield* fresh;
  const work: Local = {
    ...newAccount({
      ...{ ...about, id: AccountId.make(workId), provider: "gmail" },
      email: "alex@studiowest.example",
    }),
    ...{ name: "Studio West", partial: false, synced: now },
    collections: ["Projects", "Finance", "Team"].map((name) => ({ name, id: name, kind: "label" })),
  };
  const home: Local = {
    ...newAccount({
      ...{ ...about, id: AccountId.make(homeId), provider: "outlook" },
      email: "alex@outlook.example",
    }),
    ...{ name: "Personal", partial: false, synced: now },
    collections: [
      { id: "Travel", name: "Travel", kind: "folder" },
      { id: "cat:Family", name: "Family", kind: "category" },
    ],
  };
  yield* store.insert(work);
  yield* store.insert(home);
  for (const [i, [name, subject, text, tag]] of rows.entries()) {
    const a = [2, 5, 7, 11, 12, 15].includes(i) ? home : work,
      files = filesOf(i),
      id = yield* fresh;
    const m: Detail = {
      accountId: a.id,
      id: MessageId.make(id),
      thread: yield* fresh,
      from: { name, email: name.toLowerCase().replace(" ", ".") + "@example.org" },
      to: [{ email: a.email }],
      cc: [],
      bcc: [],
      replyTo: [],
      text,
      subject,
      preview: text.replace(/\n/g, " "),
      folder: folderOf(i),
      tags: tag ? [tag] : [],
      unread: [1, 2, 4, 6, 9].includes(i),
      starred: [0, 4, 8].includes(i),
      date: now - (minutes[i] ?? 0) * 60000,
      files,
      hasFiles: !!files.length,
      html: "",
      revision: yield* fresh,
    };
    yield* store.put(a, m);
    if (i !== 0) continue;
    const asked = "Can we find a quiet place for the whole team this September?";
    const askedId = yield* fresh;
    yield* store.put(a, {
      ...m,
      id: MessageId.make(askedId),
      date: m.date - 86400000,
      from: { email: work.email, name: "Alex Morgan" },
      to: [m.from],
      ...{
        folder: "sent",
        starred: false,
        text: asked,
        preview: asked,
        files: [],
        hasFiles: false,
      },
    });
  }
});
const address = (email: string): Address => ({ email });
/** What a provider would keep of a draft. */
const written = Effect.fn("Demo.written")(function* (
  a: Local,
  d: Draft,
  parent?: Detail,
  prior?: Detail,
): Effect.fn.Return<Detail> {
  const id = d.draftId ?? (yield* Effect.map(fresh, (text) => DraftId.make(text)));
  return {
    accountId: a.id,
    id: MessageId.make(id),
    thread: (prior ?? d.copyOf ?? (d.kind.startsWith("reply") ? parent : undefined))?.thread ?? id,
    revision: yield* fresh,
    date: yield* Clock.currentTimeMillis,
    from: address(d.from),
    to: d.to.map(address),
    cc: d.cc.map(address),
    bcc: d.bcc.map(address),
    subject: d.subject,
    replyTo: [],
    preview: d.text.slice(0, 250),
    folder: "drafts",
    starred: false,
    unread: false,
    tags: [],
    hasFiles: !!d.files.length,
    draftId: id,
    files: d.files,
    html: safe(d.html ?? ""),
    text: d.text || plain(d.html ?? ""),
  };
});
function changed<M extends Summary>(m: M, x: Action): M {
  switch (x.type) {
    case "read":
      return { ...m, unread: !x.value };
    case "star":
      return { ...m, starred: x.value };
    case "archive":
    case "trash":
      return { ...m, folder: x.type };
    case "restore":
      return { ...m, folder: "inbox" };
    case "tag":
      return {
        ...m,
        tags: x.value ? [...new Set([...m.tags, x.id])] : m.tags.filter((t) => t !== x.id),
      };
    case "move":
      return { ...m, folder: "other", tags: [...m.tags.filter((t) => t.startsWith("cat:")), x.id] };
    case "undo":
      return m;
  }
}
/**
 * A mailbox with sample mail. Our own database is all that there is of it, so a sync and a watch have nothing to do, and
 * what is sent goes nowhere but to Sent. It asks nobody, so the `remote` is only for the account and the database.
 */
export const demo = (remote: Remote): Mailbox => {
  const { a, store } = remote;
  const draft: Mailbox["draft"] = (id) => store.whole(a, MessageId.make(id));
  return {
    ...{ remote, draft, sync: Effect.void, watch: Effect.void, discard: () => Effect.void },
    metadata: (id) => store.get(a, id),
    open: (id) => store.whole(a, id),
    save: (d, parent, prior) => written(a, d, parent, prior),
    send: Effect.fn("Demo.send")(function* (draftId) {
      const current = yield* draft(draftId),
        id = yield* Effect.map(fresh, (text) => MessageId.make(text)),
        date = yield* Clock.currentTimeMillis;
      const sent: Detail = { ...current, id, date, draftId: undefined, folder: "sent" };
      yield* store.transaction(Effect.andThen(store.drop(a, current.id), store.put(a, sent)));
      return id;
    }),
    update: (m, x) => Effect.map(store.get(a, m.id), (kept) => changed(kept, x)),
    find: (term) =>
      Effect.map(store.all(a), (all) => ({
        items: all.filter((m) => mentions(m, term)).map(summary),
        partial: false,
      })),
    thread: (id) => Effect.map(store.list(a), (all) => all.filter((m) => m.thread === id)),
  };
};
