import { Clock, Effect, Schema } from "effect";
import parser from "nodemailer/lib/addressparser";
import { missing, useLabels } from "./failures.ts";
import { type Action, DraftId, MessageId } from "./inputs.ts";
import { mime, readMime } from "./mime.ts";
import { keepWatching } from "./notifications.ts";
import { numeric } from "./outside.ts";
import { type Mailbox, type Remote, takeWith } from "./remote.ts";
import type { Local, Summary } from "./stored.ts";
import type { Folder } from "./types.ts";

const enc = encodeURIComponent;
const none = Effect.succeed([]);
/** Gmail leaves a list out when it is empty. */
const listOf = <S extends Schema.Constraint>(of: S) =>
  Schema.mutable(Schema.Array(of)).pipe(Schema.withDecodingDefaultType(none));
const maybe = Schema.optional(Schema.String);
type Part = {
  readonly filename?: string | undefined;
  readonly parts?: readonly Part[] | undefined;
};
const Part: Schema.Codec<Part> = Schema.Struct({
  filename: maybe,
  parts: Schema.optional(Schema.Array(Schema.suspend((): Schema.Codec<Part> => Part))),
});
const Raw = Schema.Struct({
  id: MessageId,
  threadId: Schema.String,
  labelIds: listOf(Schema.String),
  internalDate: numeric.pipe(Schema.withDecodingDefaultType(Effect.succeed(0))),
  snippet: Schema.String.pipe(Schema.withDecodingDefaultType(Effect.succeed(""))),
  payload: Schema.optional(
    Schema.Struct({
      filename: maybe,
      parts: Schema.optional(Schema.Array(Part)),
      headers: listOf(Schema.Struct({ name: Schema.String, value: Schema.String })),
    }),
  ),
});
const Full = Schema.Struct({ ...Raw.fields, raw: Schema.String });
const OfDraft = Schema.Struct({ message: Full });
const Created = Schema.Struct({ id: DraftId });
const Named = Schema.Struct({ id: MessageId });
const Drafts = Schema.Struct({
  drafts: listOf(Schema.Struct({ id: DraftId, message: Named })),
  nextPageToken: maybe,
});
const Labels = Schema.Struct({
  labels: listOf(Schema.Struct({ id: Schema.String, name: Schema.String, type: maybe })),
});
const Senders = Schema.Struct({
  sendAs: listOf(
    Schema.Struct({
      sendAsEmail: Schema.String,
      isPrimary: Schema.optional(Schema.Boolean),
      verificationStatus: maybe,
    }),
  ),
});
const Changes = Schema.Struct({
  history: listOf(Schema.Struct({ messages: listOf(Named) })),
  historyId: Schema.String,
  nextPageToken: maybe,
});
const Page = Schema.Struct({ messages: listOf(Named), nextPageToken: maybe });
const Profile = Schema.Struct({ historyId: Schema.String });
const OfThread = Schema.Struct({ messages: listOf(Raw) });

const attached = (p: Part | undefined): boolean => !!(p?.filename || p?.parts?.some(attached));
const folders = [
  ["TRASH", "trash"],
  ["SPAM", "junk"],
  ["DRAFT", "drafts"],
  ["INBOX", "inbox"],
  ["SENT", "sent"],
] as const;
const folder = (tags: readonly string[]): Folder =>
  folders.find(([label]) => tags.includes(label))?.[1] ?? "archive";
function summary(a: Local, raw: typeof Raw.Type, draftId?: DraftId): Summary {
  const head = (n: string) =>
    raw.payload?.headers.find((h) => h.name.toLowerCase() === n)?.value ?? "";
  const addrs = (n: string) =>
    parser(head(n), { flatten: true }).map((x) => ({ email: x.address, name: x.name }));
  const tags = raw.labelIds;
  return {
    accountId: a.id,
    id: raw.id,
    revision: raw.id,
    thread: raw.threadId,
    date: raw.internalDate,
    preview: raw.snippet,
    tags,
    folder: folder(tags),
    unread: tags.includes("UNREAD"),
    starred: tags.includes("STARRED"),
    from: addrs("from")[0] ?? { email: "" },
    to: addrs("to"),
    cc: addrs("cc"),
    bcc: addrs("bcc"),
    replyTo: addrs("reply-to"),
    subject: head("subject"),
    internetId: head("message-id"),
    hasFiles:
      attached(raw.payload) || head("content-type").toLowerCase().includes("multipart/mixed"),
    draftId,
  };
}
/** The labels that an action adds and takes away. */
function labelsFor(x: Action, m: Summary) {
  const change = (add: boolean, label: string) =>
    add
      ? { addLabelIds: [label], removeLabelIds: [] }
      : { addLabelIds: [], removeLabelIds: [label] };
  switch (x.type) {
    case "archive":
      return change(false, "INBOX");
    case "read":
      return change(!x.value, "UNREAD");
    case "star":
      return change(x.value, "STARRED");
    case "tag":
      return change(x.value, x.id);
    case "restore":
    case "undo":
      return { addLabelIds: ["INBOX"], removeLabelIds: m.folder === "junk" ? ["SPAM"] : [] };
    case "trash":
    case "move":
      return { addLabelIds: [], removeLabelIds: [] };
  }
}

export function gmail(remote: Remote): Mailbox {
  const { a, store, read, request, keep } = remote;
  const metadata: Mailbox["metadata"] = Effect.fn("Gmail.metadata")(function* (id) {
    const row = yield* read(Raw, "/messages/" + enc(id) + "?format=metadata");
    return summary(a, row);
  });
  const take = takeWith(remote, metadata);
  /** Gmail names the draft of a message only in the list of all drafts. */
  const draftOf = Effect.fn("Gmail.draftOf")(function* (id: MessageId) {
    let page: string | undefined;
    do {
      const data: typeof Drafts.Type = yield* read(
        Drafts,
        "/drafts?maxResults=500" + (page ? "&pageToken=" + enc(page) : ""),
      );
      const found = data.drafts.find((d) => d.message.id === id);
      if (found) return found.id;
      page = data.nextPageToken;
    } while (page);
    return yield* missing();
  });
  const open: Mailbox["open"] = Effect.fn("Gmail.open")(function* (id) {
    const raw = yield* read(Full, "/messages/" + enc(id) + "?format=raw");
    const isDraft = folder(raw.labelIds) === "drafts";
    const main = summary(a, raw, isDraft ? yield* draftOf(id) : undefined),
      detail = yield* readMime(raw.raw);
    return { ...main, ...detail, hasFiles: detail.files.length > 0 };
  });
  const draft: Mailbox["draft"] = Effect.fn("Gmail.draft")(function* (id) {
    const raw = (yield* read(OfDraft, "/drafts/" + enc(id) + "?format=raw")).message;
    const detail = yield* readMime(raw.raw);
    return { ...summary(a, raw, id), ...detail, hasFiles: detail.files.length > 0 };
  });
  const save: Mailbox["save"] = Effect.fn("Gmail.save")(function* (d, parent, prior) {
    const raw = yield* mime(d, parent, prior);
    const kept = d.copyOf?.references?.length ? d.copyOf : undefined;
    const threadId = (prior ?? kept ?? (d.kind.startsWith("reply") ? parent : undefined))?.thread;
    const saved = yield* read(Created, "/drafts" + (d.draftId ? "/" + enc(d.draftId) : ""), {
      method: d.draftId ? "PUT" : "POST",
      body: { message: { raw, threadId } },
    });
    return yield* draft(saved.id);
  });
  const update: Mailbox["update"] = Effect.fn("Gmail.update")(function* (m, x) {
    const path = "/messages/" + enc(m.id);
    if (x.type === "trash") yield* request(path + "/trash", { method: "POST" });
    else {
      if (x.type === "restore" && m.folder === "trash")
        yield* request(path + "/untrash", { method: "POST" });
      if (x.type === "move") return yield* useLabels();
      yield* request(path + "/modify", { method: "POST", body: labelsFor(x, m) });
    }
    return yield* metadata(m.id);
  });
  /** The ids of what changed since that point, or nothing when it is too long ago for Gmail. */
  const changes = Effect.fn("Gmail.changes")(
    function* (start: string) {
      const ids = new Set<MessageId>();
      let history = start,
        more: string | undefined;
      do {
        const info: typeof Changes.Type = yield* read(
          Changes,
          "/history?startHistoryId=" + enc(start) + (more ? "&pageToken=" + enc(more) : ""),
        );
        for (const change of info.history) for (const m of change.messages) ids.add(m.id);
        more = info.nextPageToken;
        history = info.historyId;
      } while (more);
      return { ids, history };
    },
    Effect.catchTag("Missing", (e) => (e.status === 404 ? Effect.undefined : Effect.fail(e))),
  );
  const settings = Effect.gen(function* () {
    const { labels } = yield* read(Labels, "/labels");
    a.collections = labels
      .filter((l) => l.type === "user")
      .map((l) => ({ id: l.id, name: l.name, kind: "label" }));
    const { sendAs } = yield* read(Senders, "/settings/sendAs");
    const verified = sendAs.filter((s) => s.isPrimary || s.verificationStatus === "accepted");
    a.aliases = Array.from(new Set([a.email, ...verified.map((s) => s.sendAsEmail)]));
  });
  const sync: Mailbox["sync"] = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    let c = a.checkpoints;
    if (!c.history || Number(c.settings || 0) < now - 3600000) {
      yield* settings;
      const ended = yield* Clock.currentTimeMillis;
      c.settings = String(ended);
    }
    const news = c.history ? yield* changes(c.history) : undefined;
    if (news) {
      yield* take(news.ids);
      c.history = news.history;
    } else {
      // The first sync, or Gmail no longer knows what changed since the last one.
      const { historyId } = yield* read(Profile, "/profile");
      const known = yield* store.list(a);
      yield* store.doubt(a, known);
      a.checkpoints = c = { settings: c.settings ?? "", history: historyId };
    }
    const older: MessageId[] = [];
    let next: string | undefined;
    if (!c.complete) {
      const path = "/messages?includeSpamTrash=true&maxResults=100";
      const page = yield* read(Page, path + (c.page ? "&pageToken=" + enc(c.page) : ""));
      older.push(...page.messages.map((m) => m.id));
      next = page.nextPageToken;
    }
    yield* take([...older, ...(a.missed ?? [])]);
    if (next) c.page = next;
    else {
      c.complete = "1";
      for (const m of yield* store.doubted(a)) yield* store.drop(a, m.id);
    }
    a.partial = !c.complete;
  }).pipe(Effect.withSpan("Gmail.sync"));
  return {
    ...{ remote, metadata, open, draft, save, update, sync },
    watch: keepWatching(remote),
    discard: (id) => Effect.asVoid(request("/drafts/" + enc(id), { method: "DELETE" })),
    send: (id) =>
      Effect.map(read(Named, "/drafts/send", { method: "POST", body: { id } }), (sent) => sent.id),
    find: Effect.fn("Gmail.find")(function* (term) {
      const data = yield* read(Page, "/messages?maxResults=35&q=" + enc(term));
      const items = yield* Effect.forEach(data.messages, ({ id }) => metadata(id), {
        concurrency: 1,
      });
      yield* keep(items);
      return { items, partial: !!data.nextPageToken };
    }),
    thread: Effect.fn("Gmail.thread")(function* (thread) {
      const { messages } = yield* read(OfThread, "/threads/" + enc(thread) + "?format=metadata");
      const all = messages.map((m) => summary(a, m));
      yield* keep(all);
      return all;
    }),
  };
}
