// One story for a mailbox at Gmail, one at Outlook and one with sample mail. Whoever uses it sees no difference but the
// ones that are written here. Both providers are stand-ins that keep what they are told.

import assert from "node:assert/strict";
import { test } from "vitest";
import type { Action, Message } from "../src/sdk.ts";
import { fake, input, must, setup } from "./helpers.ts";
import { mime, readMime } from "./promised.ts";

const json = Response.json.bind(Response),
  done = () => new Response(null, { status: 204 }),
  absent = () => new Response(null, { status: 404 });
const letter = { ...input, subject: "A few ideas", text: "A place on the coast" };
const itinerary = { name: "Plan.txt", type: "text/plain", size: 2, data: "SGk=" };

/** Gmail with one letter in the inbox. A draft has an ID of its own, and a new message with every save. */
async function google() {
  type Mail = { id: string; raw: string; labels: string[]; draft?: string };
  const raw = await mime({ ...letter, files: [itinerary] });
  const mails: Mail[] = [{ id: "letter", raw, labels: ["INBOX", "UNREAD"] }];
  let count = 0;
  const row = async ({ id, raw, labels }: Mail) => {
    const { from, to, subject } = await readMime(raw);
    const headers = [
      { name: "From", value: from.email },
      { name: "To", value: to.map((x) => x.email).join() },
      { name: "Subject", value: subject },
    ];
    return {
      ...{ id, raw, threadId: "t" + id, labelIds: labels, internalDate: "1" },
      payload: { headers },
    };
  };
  const rows = (some: Mail[]) => Promise.all(some.map(row));
  const remove = (mail: Mail) => void mails.splice(mails.indexOf(mail), 1);
  return fake("gmail", async (path, { method = "GET", body }) => {
    const [, kind = "", name = "", what] = must(path.split("?")[0]).split("/");
    const sent = typeof body === "string" && body ? JSON.parse(body) : {};
    if (kind === "drafts" && name === "send") {
      const draft = must(mails.find((m) => m.draft === sent.id));
      remove(draft);
      mails.push({ id: "sent", raw: draft.raw, labels: ["SENT"] });
      return json({ id: "sent" });
    }
    if (kind === "drafts") {
      const known = mails.find((m) => m.draft === name);
      if (method === "GET") return known ? json({ message: await row(known) }) : absent();
      if (known) remove(known);
      if (method === "DELETE") return done();
      const draft = name || "draft" + ++count;
      mails.push({ id: "version" + ++count, raw: sent.message.raw, labels: ["DRAFT"], draft });
      return json({ id: draft });
    }
    if (kind === "messages" && name) {
      const mail = mails.find((m) => m.id === name);
      if (!mail) return absent();
      const { addLabelIds = [], removeLabelIds = [] } = sent;
      mail.labels = [...mail.labels.filter((l) => !removeLabelIds.includes(l)), ...addLabelIds];
      assert.ok(!what || what === "modify");
      return json(await row(mail));
    }
    if (kind === "messages") return json({ messages: path.includes("q=") ? [mails[0]] : mails });
    if (kind === "threads")
      return json({ messages: await rows(mails.filter((m) => "t" + m.id === name)) });
    if (kind === "labels") return json({ labels: [{ id: "Team", name: "Team", type: "user" }] });
    return json({ historyId: "1" });
  });
}
/** Outlook with the same letter. A draft stays the same message when it is sent. */
async function microsoft() {
  type Mail = { id: string; place: string; version: number; about: Record<string, unknown> };
  const person = (email: string) => ({ emailAddress: { address: email } });
  const about = {
    ...{ subject: letter.subject, isRead: false, hasAttachments: true },
    body: { contentType: "text", content: letter.text },
    toRecipients: letter.to.map(person),
  };
  const mails: Mail[] = [{ id: "letter", place: "inbox", version: 1, about }];
  const row = ({ id, place, version, about }: Mail) => ({
    ...{ id, conversationId: "t" + id, parentFolderId: place, changeKey: "v" + version },
    ...{ from: person(letter.from), isDraft: place === "drafts", ...about },
  });
  return fake("outlook", (path, { method = "GET", body }) => {
    const [, kind = "", name = "", what] = must(path.split("?")[0]).split("/"),
      asked = new URLSearchParams(path.split("?")[1]);
    const told = typeof body === "string" && body ? JSON.parse(body) : {};
    if (kind === "messages" && method === "POST" && !name) {
      const mail = { id: "draft" + mails.length, place: "drafts", version: 1, about: told };
      mails.push(mail);
      return json(row(mail));
    }
    if (kind === "messages" && name) {
      const mail = mails.find((m) => m.id === name);
      if (!mail) return absent();
      if (what === "attachments")
        return json({
          value: [
            {
              "@odata.type": "#microsoft.graph.fileAttachment",
              ...{ id: "f", name: itinerary.name, contentBytes: itinerary.data },
            },
          ],
        });
      if (method === "DELETE") mails.splice(mails.indexOf(mail), 1);
      else if (method !== "GET") mail.version++;
      if (method === "PATCH") Object.assign(mail.about, told);
      if (what === "send") mail.place = "sentitems";
      if (what === "move") mail.place = told.destinationId;
      return json(row(mail));
    }
    if (kind === "messages") {
      const thread = /'(.+)'/.exec(asked.get("$filter") ?? "")?.[1];
      const some = mails.filter((m) => !thread || "t" + m.id === thread);
      return json({ value: (asked.has("$search") ? mails.slice(0, 1) : some).map(row) });
    }
    if (name && what) {
      const value = mails.filter((m) => m.place === name).map(row);
      return json({
        value,
        "@odata.deltaLink":
          "https://graph.microsoft.com/v1.0/me/mailFolders/" +
          name +
          "/messages/delta?$deltatoken=1",
      });
    }
    return json(name ? { id: name } : { value: [] });
  });
}
async function sample() {
  const made = await setup();
  return { ...made, calls: [] };
}

/** What only one of them does on purpose. */
const kinds = {
  gmail: { open: google, tag: "Team", pushError: false, isAsked: true },
  outlook: { open: microsoft, tag: "cat:Team", pushError: false, isAsked: true },
  sample: { open: sample, tag: "Team", pushError: undefined, isAsked: false },
};
for (const [name, { open, tag, pushError, isAsked }] of Object.entries(kinds))
  test("a mailbox with mail of " + name + " is read, changed, answered and left", async () => {
    const { box, sdk, db, a, who, calls } = await open();
    const listed = async () => db.list(a),
      kept = async (id: string) => (await listed()).find((m) => m.id === id);

    const synced = await box.sync();
    assert.deepEqual([synced.error, synced.pushError], [undefined, pushError]);
    assert.ok(synced.synced > 0);
    if (name !== "sample")
      await db.change(a, { collections: [{ id: tag, name: "Team", kind: "label" }] });

    const found = await sdk.searchProvider("place on the coast", a.id);
    const letter = must(found.items[0]);
    assert.deepEqual([found.items.length, found.partial, found.unavailable], [1, [], []]);
    assert.match(letter.subject, /^A few ideas/);
    // A list never has what is in a message.
    const isBare = (m: object) => !("text" in m) && !("html" in m) && !("files" in m);
    assert.ok(isBare(letter));
    const whole = await box.open(letter.id);
    assert.match(whole.text, /place on the coast/i);
    assert.equal(whole.files.length, 1);
    const thread = await box.thread(letter.thread);
    assert.ok(thread.every(isBare) && thread.some((m) => m.id === letter.id));
    assert.deepEqual(
      thread.map((m) => m.date),
      thread.map((m) => m.date).toSorted((x, y) => x - y),
    );

    const change = (action: Action) => box.update([letter.id], action);
    const now = async (): Promise<Message> => must(await kept(letter.id));
    assert.deepEqual(await change({ type: "star", value: true }), [{ id: letter.id }]);
    assert.deepEqual(await change({ type: "read", value: true }), [{ id: letter.id }]);
    assert.deepEqual(await change({ type: "tag", id: tag, value: true }), [{ id: letter.id }]);
    const changed = await now();
    assert.deepEqual(
      [changed.starred, changed.unread, changed.tags.includes(tag)],
      [true, false, true],
    );
    assert.match(
      must((await change({ type: "tag", id: "nobody made it", value: true }))[0]?.error),
      /unavailable/,
    );
    await change({ type: "archive" });
    assert.equal((await now()).folder, "archive");
    assert.match(must((await change({ type: "undo", folder: "trash" }))[0]?.error), /moved/);
    await change({ type: "undo", folder: "archive" });
    assert.equal((await now()).folder, "inbox");
    assert.match((await box.open(letter.id)).text, /place on the coast/i);

    const draft = { ...input, from: a.email };
    const first = await box.drafts.save(draft);
    assert.deepEqual(
      [first.folder, first.text.trim(), first.subject],
      ["drafts", draft.text, draft.subject],
    );
    const draftId = must(first.draftId);
    const second = await box.drafts.save({
      ...draft,
      draftId,
      revision: first.revision,
      subject: "Dinner",
    });
    assert.equal(second.draftId, draftId);
    await assert.rejects(
      box.drafts.save({ ...draft, draftId, revision: first.revision }),
      /changed elsewhere/,
    );
    await assert.rejects(box.drafts.discard(draftId, first.revision), /changed elsewhere/);
    await assert.rejects(box.send(draftId, first.revision, "old"), /changed elsewhere/);
    assert.match(must((await box.update([second.id], { type: "trash" }))[0]?.error), /draft/i);
    assert.equal((await listed()).filter((m) => m.folder === "drafts").length, 1);

    const sent = await box.send(draftId, second.revision, "key");
    assert.deepEqual([sent.state, sent.subject, sent.draftId], ["sent", "Dinner", draftId]);
    assert.deepEqual(await box.send(draftId, second.revision, "key"), sent);
    assert.deepEqual(await box.status("key"), sent);
    await assert.rejects(box.send(draftId, second.revision, "another"));
    const mine = (await listed()).filter((m) => m.subject === "Dinner");
    assert.deepEqual(
      mine.map((m) => [m.id, m.folder, m.draftId]),
      [[sent.messageId, "sent", undefined]],
    );
    assert.equal((await box.open(must(sent.messageId))).text.trim(), draft.text);

    const other = await box.drafts.save({ ...draft, subject: "Never mind" });
    await box.drafts.discard(must(other.draftId), other.revision);
    await assert.rejects(box.drafts.discard(must(other.draftId), other.revision));
    assert.ok((await listed()).every((m) => m.subject !== "Never mind"));

    assert.equal(calls.length > 0, isAsked);
    await box.disconnect();
    assert.ok((await db.accounts(who)).every((x) => x.id !== a.id));
    assert.deepEqual(await listed(), []);
  });
