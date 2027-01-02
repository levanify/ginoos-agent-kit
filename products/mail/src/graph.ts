import { Clock, DateTime, Effect, Option, Schema } from "effect";
import { escapeText, nameOf, plain, safe, typeOf } from "./content.ts";
import {
  draftChanged,
  editInOutlook,
  forwardInOutlook,
  uploadCut,
  wrongUpload,
} from "./failures.ts";
import { type Action, type Draft, DraftId, MessageId } from "./inputs.ts";
import { keepWatching } from "./notifications.ts";
import { type Mailbox, type Remote, takeWith } from "./remote.ts";
import type { Local, Summary } from "./stored.ts";
import type { Address, FilePart } from "./types.ts";

const fields =
  "id,conversationId,receivedDateTime,lastModifiedDateTime,subject,bodyPreview,from,toRecipients,ccRecipients,bccRecipients,replyTo,isRead,flag,categories,parentFolderId,hasAttachments,isDraft,changeKey,internetMessageId";
const enc = encodeURIComponent;
const folders = [
  ["inbox", "inbox"],
  ["sentitems", "sent"],
  ["drafts", "drafts"],
  ["archive", "archive"],
  ["deleteditems", "trash"],
  ["junkemail", "junk"],
] as const;
/** Outlook says null as often as it leaves something out. */
const maybe = <S extends Schema.Constraint>(of: S) => Schema.optional(Schema.NullOr(of));
const text = maybe(Schema.String),
  flag = maybe(Schema.Boolean);
const Person = Schema.Struct({ emailAddress: maybe(Schema.Struct({ address: text, name: text })) });
type Person = typeof Person.Type;
const people = maybe(Schema.Array(Schema.NullOr(Person)));
const Raw = Schema.Struct({
  id: MessageId,
  conversationId: text,
  receivedDateTime: text,
  lastModifiedDateTime: text,
  subject: text,
  bodyPreview: text,
  from: maybe(Person),
  toRecipients: people,
  ccRecipients: people,
  bccRecipients: people,
  replyTo: people,
  isRead: flag,
  flag: maybe(Schema.Struct({ flagStatus: text })),
  categories: maybe(Schema.Array(Schema.String)),
  parentFolderId: text,
  hasAttachments: flag,
  isDraft: flag,
  changeKey: text,
  internetMessageId: text,
});
type Raw = typeof Raw.Type;
const Full = Schema.Struct({
  ...Raw.fields,
  body: maybe(Schema.Struct({ contentType: text, content: text })),
});
const Attachment = Schema.Struct({
  "@odata.type": text,
  id: Schema.String,
  name: text,
  contentType: text,
  contentBytes: text,
  isInline: flag,
  contentId: text,
});
const MailFolder = Schema.Struct({
  id: Schema.String,
  displayName: text,
  childFolderCount: maybe(Schema.Finite),
});
const Created = Schema.Struct({ id: DraftId });
const Named = Schema.Struct({ id: Schema.String });
const Session = Schema.Struct({ uploadUrl: Schema.String });
const Removed = Schema.Struct({ id: MessageId, "@removed": Schema.Unknown });
const Changed = Schema.Struct({ ...Raw.fields, "@odata.etag": text });
const pageOf = <S extends Schema.Constraint>(row: S) =>
  Schema.Struct({
    value: Schema.Array(row),
    "@odata.nextLink": Schema.optional(Schema.String),
    "@odata.deltaLink": Schema.optional(Schema.String),
  });
const Changes = pageOf(Schema.Union([Removed, Changed])),
  Messages = pageOf(Raw);

const address = (p: Person | null): Address => ({
  email: p?.emailAddress?.address ?? "",
  name: p?.emailAddress?.name ?? undefined,
});
const list = (all: Raw["toRecipients"]) => (all ?? []).map(address);
const personOf = ({ email, name }: Address) => ({ emailAddress: { address: email, name } });
/** A stored message as Outlook would say it, so that what a change does not name can come from here. */
function stored(m: Summary): Required<Raw> {
  const date = DateTime.make(m.date).pipe(
    Option.match({ onNone: () => null, onSome: DateTime.formatIso }),
  );
  return {
    id: m.id,
    conversationId: m.thread,
    receivedDateTime: date,
    lastModifiedDateTime: date,
    subject: m.subject,
    bodyPreview: m.preview,
    from: personOf(m.from),
    toRecipients: m.to.map(personOf),
    ccRecipients: m.cc.map(personOf),
    bccRecipients: m.bcc.map(personOf),
    replyTo: m.replyTo.map(personOf),
    isRead: !m.unread,
    flag: { flagStatus: m.starred ? "flagged" : "notFlagged" },
    categories: m.tags.filter((t) => t.startsWith("cat:")).map((t) => t.slice(4)),
    parentFolderId: m.tags.find((t) => !t.startsWith("cat:")),
    hasAttachments: m.hasFiles,
    isDraft: !!m.draftId,
    changeKey: m.revision,
    internetMessageId: m.internetId,
  };
}
/** Outlook names these for every message. A change without one of them names only what changed. */
const whole = (m: Raw) =>
  ![m.conversationId, m.receivedDateTime, m.parentFolderId, m.isDraft].includes(undefined);
const recipients = (values: readonly string[]) =>
  values.map((value) => ({ emailAddress: { address: value } }));
function summary(a: Local, m: Raw): Summary {
  const folder = m.parentFolderId ? a.folders[m.parentFolderId] : undefined;
  return {
    accountId: a.id,
    id: m.id,
    thread: m.conversationId ?? m.id,
    date: Date.parse((m.isDraft ? m.lastModifiedDateTime : m.receivedDateTime) ?? "") || 0,
    revision: m.changeKey ?? "",
    folder: folder ?? (m.isDraft ? "drafts" : "other"),
    unread: !m.isRead,
    starred: m.flag?.flagStatus === "flagged",
    tags: [
      ...(m.parentFolderId ? [m.parentFolderId] : []),
      ...(m.categories ?? []).map((c) => "cat:" + c),
    ],
    subject: m.subject ?? "",
    preview: m.bodyPreview ?? "",
    from: m.from ? address(m.from) : { email: a.email },
    to: list(m.toRecipients),
    cc: list(m.ccRecipients),
    bcc: list(m.bccRecipients),
    replyTo: list(m.replyTo),
    draftId: m.isDraft ? DraftId.make(m.id) : undefined,
    internetId: m.internetMessageId ?? undefined,
    hasFiles: !!m.hasAttachments,
  };
}
const ifMatch = (revision: string) => ({ "If-Match": 'W/"' + revision + '"' });
/** Where Outlook takes the parts of a big file. The address has a key in it, so it goes nowhere else. */
function uploadTo(address: string) {
  const url = URL.parse(address);
  const theirs =
    /(^|\.)(outlook\.office\.com|outlook\.office365\.com|outlook\.live\.com|graph\.microsoft\.com)$/;
  return url?.protocol === "https:" && theirs.test(url.hostname) ? url : undefined;
}
const CHUNK = 3276800;
/** What an action changes in a message that stays where it is. */
function patchFor(x: Action, m: Summary) {
  if (x.type === "read") return { isRead: x.value };
  if (x.type !== "tag")
    return { flag: { flagStatus: "value" in x && x.value ? "flagged" : "notFlagged" } };
  const categories = m.tags.filter((t) => t.startsWith("cat:"));
  const wanted = x.value
    ? [...new Set([...categories, x.id])]
    : categories.filter((t) => t !== x.id);
  return { categories: wanted.map((t) => t.slice(4)) };
}
/** Where an action moves a message to, if it does. */
function destinationOf(x: Action) {
  switch (x.type) {
    case "move":
      return x.id;
    case "archive":
      return "archive";
    case "trash":
      return "deleteditems";
    case "restore":
      return "inbox";
    default:
      return undefined;
  }
}

export function graph(remote: Remote) {
  const { a, store, read, request, keep, ask } = remote;
  const pages = Effect.fn("Graph.pages")(function* <A>(
    row: Schema.ConstraintDecoder<A>,
    path: string,
  ) {
    const rows: A[] = [],
      page = pageOf(row);
    for (let next: string | undefined = path; next;) {
      const found: typeof page.Type = yield* read(page, next);
      rows.push(...found.value);
      next = found["@odata.nextLink"];
    }
    return rows;
  });
  const metadata: Mailbox["metadata"] = Effect.fn("Graph.metadata")(function* (id) {
    const row = yield* read(Raw, "/messages/" + enc(id) + "?$select=" + fields);
    return summary(a, row);
  });
  const take = takeWith(remote, metadata);
  const open: Mailbox["open"] = Effect.fn("Graph.open")(function* (id) {
    const path = "/messages/" + enc(id);
    const m = yield* read(Full, path + "?$select=" + fields + ",body");
    const body = m.body?.content ?? "",
      isHtml = m.body?.contentType?.toLowerCase() === "html",
      html = isHtml ? safe(body) : "";
    const files: FilePart[] = [],
      omitted: string[] = [];
    const attachments =
      m.hasAttachments || /cid:/i.test(html) ? yield* pages(Attachment, path + "/attachments") : [];
    for (const f of attachments) {
      if (
        f["@odata.type"] !== "#microsoft.graph.fileAttachment" ||
        typeof f.contentBytes !== "string"
      ) {
        if (m.isDraft) return yield* editInOutlook();
        omitted.push(nameOf(f.name));
        continue;
      }
      files.push({
        remoteId: f.id,
        data: f.contentBytes,
        size: Buffer.from(f.contentBytes, "base64").length,
        name: nameOf(f.name),
        type: typeOf(f.contentType),
        cid: (f.isInline && f.contentId) || undefined,
      });
    }
    const words = isHtml ? plain(html) : body;
    return {
      ...summary(a, m),
      files,
      html,
      text: words,
      omitted: omitted.length ? omitted : undefined,
    };
  });
  const draft: Mailbox["draft"] = Effect.fn("Graph.draft")(function* (id) {
    const m = yield* open(MessageId.make(id));
    return m.draftId ? m : yield* draftChanged();
  });
  const upload = Effect.fn("Graph.upload")(function* (path: string, file: Draft["files"][number]) {
    const { name, type: contentType, size, cid: contentId } = file;
    const isInline = !!contentId;
    if (size < 3000000) {
      const kind = { "@odata.type": "#microsoft.graph.fileAttachment" };
      const body = { ...kind, name, contentType, contentBytes: file.data, isInline, contentId };
      yield* request(path + "/attachments", { method: "POST", body });
      return;
    }
    const AttachmentItem = { attachmentType: "file", name, size, contentType, isInline, contentId };
    const session = yield* read(Session, path + "/attachments/createUploadSession", {
      method: "POST",
      body: { AttachmentItem },
    });
    const url = uploadTo(session.uploadUrl);
    if (!url) return yield* wrongUpload();
    const data = Buffer.from(file.data, "base64");
    for (let offset = 0; offset < data.length; offset += CHUNK) {
      const body = data.subarray(offset, offset + CHUNK);
      const headers = {
        "Content-Type": "application/octet-stream",
        "Content-Range": "bytes " + offset + "-" + (offset + body.length - 1) + "/" + data.length,
      };
      const res = yield* ask(url, { method: "PUT", headers, body, seconds: 30 });
      if (!res.ok) return yield* uploadCut();
    }
  });
  const inThread = Effect.fn("Graph.inThread")(function* (id: string) {
    const filter = enc("conversationId eq '" + id.replaceAll("'", "''") + "'");
    const all = yield* pages(Raw, "/messages?$select=" + fields + "&$filter=" + filter);
    return all.map((m) => summary(a, m));
  });
  /** The message that a copy of a draft answers, because Outlook takes a conversation only from a message. */
  const lastOf = Effect.fn("Graph.lastOf")(function* (copied: NonNullable<Draft["copyOf"]>) {
    const others = (yield* inThread(copied.thread)).filter((m) => !m.draftId && m.id !== copied.id);
    return others.sort((x, y) => x.date - y.date).at(-1)?.id;
  });
  const save: Mailbox["save"] = Effect.fn("Graph.save")(function* (d, parent, prior) {
    const body = {
      subject: d.subject,
      body: { contentType: "HTML", content: d.html ? safe(d.html) : escapeText(d.text) },
      toRecipients: recipients(d.to),
      ccRecipients: recipients(d.cc),
      bccRecipients: recipients(d.bcc),
    };
    let id = d.draftId,
      existing = prior;
    if (!id && d.kind === "forward" && parent?.omitted) return yield* forwardInOutlook();
    const from = id ? undefined : (parent?.id ?? (d.copyOf && (yield* lastOf(d.copyOf))));
    if (from) {
      const op =
        d.kind === "replyAll"
          ? "createReplyAll"
          : d.kind === "forward"
            ? "createForward"
            : "createReply";
      id = (yield* read(Created, "/messages/" + enc(from) + "/" + op, { method: "POST", body: {} }))
        .id;
      existing = yield* draft(id);
    }
    if (id)
      yield* request("/messages/" + enc(id), {
        method: "PATCH",
        body,
        headers: existing ? ifMatch(existing.revision) : {},
      });
    else id = (yield* read(Created, "/messages", { method: "POST", body })).id;
    const path = "/messages/" + enc(id),
      before = existing?.files ?? [];
    for (const f of d.files)
      if (!f.remoteId || !before.some((o) => o.remoteId === f.remoteId)) yield* upload(path, f);
    for (const { remoteId } of before)
      if (remoteId && !d.files.some((o) => o.remoteId === remoteId))
        yield* request(path + "/attachments/" + enc(remoteId), { method: "DELETE" });
    return yield* draft(id);
  });
  const update: Mailbox["update"] = Effect.fn("Graph.update")(function* (m, x) {
    const path = "/messages/" + enc(m.id),
      destinationId = destinationOf(x);
    const changed = destinationId
      ? yield* read(Raw, path + "/move", { method: "POST", body: { destinationId } })
      : yield* read(Raw, path, {
          method: "PATCH",
          body: patchFor(x, m),
          headers: ifMatch(m.revision),
        });
    return summary(a, changed);
  });
  /** The folders and what they are for. What was in one that is gone leaves the list. */
  const settings = Effect.fn("Graph.settings")(function* () {
    const lookup: Local["folders"] = {},
      c = a.checkpoints;
    for (const [name, folder] of folders) {
      const found = yield* read(Named, "/mailFolders/" + name + "?$select=id").pipe(
        Effect.catchTag("Missing", (e) => (e.status === 404 ? Effect.undefined : Effect.fail(e))),
      );
      if (found) lookup[found.id] = folder;
    }
    const select = "$top=100&$select=id,displayName,childFolderCount";
    const all = yield* pages(MailFolder, "/mailFolders?" + select);
    for (const f of all)
      if (f.childFolderCount)
        all.push(
          ...(yield* pages(MailFolder, "/mailFolders/" + enc(f.id) + "/childFolders?" + select)),
        );
    a.collections = all
      .filter((f) => !lookup[f.id])
      .map((f) => ({ id: f.id, name: f.displayName ?? "", kind: "folder" }));
    for (const f of all) lookup[f.id] ??= "other";
    for (const id of Object.keys(a.folders))
      if (!lookup[id]) {
        delete c[id];
        for (const m of yield* store.list(a)) if (m.tags.includes(id)) yield* store.drop(a, m.id);
      }
    a.folders = lookup;
    a.aliases = [a.email];
    const now = yield* Clock.currentTimeMillis;
    c.settings = String(now);
  });
  /** One page of what changed in a folder. Adds the categories that it saw to `cats`. */
  const syncFolder = Effect.fn("Graph.syncFolder")(function* (folder: string, cats: Set<string>) {
    const c = a.checkpoints;
    const path = c[folder] || "/mailFolders/" + enc(folder) + "/messages/delta?$select=" + fields;
    const headers = { Prefer: 'IdType="ImmutableId", odata.maxpagesize=50' };
    const page = yield* Effect.catchTag(
      read(Changes, path, { headers }),
      "Missing",
      () => Effect.undefined,
    );
    if (!page) {
      // Outlook no longer knows what changed since the last sync.
      delete c[folder];
      delete c.settings;
      const inside = (yield* store.list(a)).filter((m) => m.tags.includes(folder));
      yield* store.doubt(a, inside);
      return;
    }
    const unknown: MessageId[] = [];
    for (const row of page.value) {
      const known = yield* store.find(a, row.id);
      if ("@removed" in row) {
        if (known?.tags.includes(folder)) yield* store.drop(a, row.id);
        continue;
      }
      for (const cat of row.categories ?? []) cats.add(cat);
      // Without the new version every later change of the message would be refused.
      const changeKey = row.changeKey ?? /^(?:W\/)?"(.+)"$/.exec(row["@odata.etag"] ?? "")?.[1];
      if (changeKey && known)
        yield* store.put(a, summary(a, { ...stored(known), ...row, changeKey }));
      else if (changeKey && whole(row)) yield* store.put(a, summary(a, { ...row, changeKey }));
      else unknown.push(row.id);
    }
    yield* take(unknown);
    if (page["@odata.deltaLink"])
      for (const m of yield* store.doubted(a))
        if (m.tags.includes(folder)) yield* store.drop(a, m.id);
    const next = page["@odata.nextLink"] || page["@odata.deltaLink"];
    if (next) c[folder] = next;
    else delete c[folder];
  });
  const sync: Mailbox["sync"] = Effect.gen(function* () {
    const c = a.checkpoints,
      now = yield* Clock.currentTimeMillis;
    if (!c.settings || Number(c.settings) < now - 3600000) yield* settings();
    const cats = new Set<string>();
    for (const folder of Object.keys(a.folders)) yield* syncFolder(folder, cats);
    yield* take(a.missed ?? []);
    for (const m of yield* store.list(a))
      for (const t of m.tags) if (t.startsWith("cat:")) cats.add(t.slice(4));
    for (const name of cats)
      if (!a.collections.some((x) => x.id === "cat:" + name))
        a.collections.push({ kind: "category", name, id: "cat:" + name });
    a.partial = Object.keys(a.folders).some((id) => !/deltatoken/i.test(c[id] ?? ""));
  }).pipe(Effect.withSpan("Graph.sync"));
  return {
    ...{ remote, metadata, open, draft, save, update, sync, upload },
    watch: keepWatching(remote),
    thread: (id) => Effect.tap(inThread(id), keep),
    discard: (id) => Effect.asVoid(request("/messages/" + enc(id), { method: "DELETE" })),
    send: (id) =>
      Effect.as(request("/messages/" + enc(id) + "/send", { method: "POST" }), MessageId.make(id)),
    find: Effect.fn("Graph.find")(function* (term) {
      const search = "&$search=" + enc(JSON.stringify(term));
      const page = yield* read(Messages, "/messages?$top=35&$select=" + fields + search);
      const items = page.value.map((m) => summary(a, m));
      yield* keep(items);
      return { items, partial: !!page["@odata.nextLink"] || page.value.length >= 35 };
    }),
  } satisfies Mailbox;
}
