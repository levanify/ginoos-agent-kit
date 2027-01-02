import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { test, vi } from "vitest";
import { safe } from "../src/content.ts";
import type { Action } from "../src/sdk.ts";
import { fake, input, key, setup, grant, must, person } from "./helpers.ts";
import { Store, newAccount } from "./promised.ts";
import { mime, readMime } from "./promised.ts";
test("database reopens, seals sensitive data and fails closed with wrong key", async () => {
  const root = mkdtempSync(resolve(".test-db-")),
    path = root + "/test.sqlite";
  try {
    const db = await Store.open({ url: path, key }),
      a = newAccount("one", "gmail", input.from, grant);
    await db.insert(a);
    await db.close();
    for (const sensitive of [input.from, grant.refresh, grant.access])
      for (const file of readdirSync(path, { recursive: true, withFileTypes: true }))
        if (file.isFile())
          assert.equal(
            readFileSync(resolve(file.parentPath, file.name)).includes(sensitive),
            false,
          );
    await assert.rejects(Store.open({ url: path, key: Buffer.alloc(32, 1) }));
    const reopened = await Store.open({ url: path, key });
    assert.deepEqual(await reopened.account(person("one"), a.id), a);
    await reopened.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("mail and cursors cannot cross accounts or users", async () => {
  const { a, b, db, who, two, away, box } = await setup(),
    them = person(two.id, away);
  await assert.rejects(box.open(must((await db.list(b))[0]).id), /unavailable/);
  const q = { limit: 3, folder: "inbox" as const };
  const first = await db.search(who, q);
  assert.equal(first.items.length, 3);
  await assert.rejects(db.search(them, { ...q, cursor: first.next }), /search changed/);
  await assert.rejects(
    db.search(who, { ...q, cursor: first.next, q: "changed" }),
    /search changed/,
  );
  // A list stays open for hours, and the page asks for it again every half minute.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 86400000 });
  assert.equal((await db.search(who, { ...q, cursor: first.next })).items.length, 3);
  vi.useRealTimers();
  const ids = new Set(first.items.map((m) => m.id));
  let cursor = first.next;
  while (cursor) {
    const page = await db.search(who, { ...q, cursor });
    for (const m of page.items) ids.add(m.id);
    cursor = page.next;
  }
  assert.equal(ids.size, first.total);
  assert.equal(
    (await db.search(who, { accountId: a.id, from: "MAYA", files: true })).items.length,
    1,
  );
  assert.equal((await db.search(who, { after: Date.now() + 5000 })).items.length, 0);
});
test("thread, star, read, archive, trash, restore and bulk partial results preserve account and labels", async () => {
  const { a, box, db, who } = await setup();
  const m = must((await db.search(who, { accountId: a.id, folder: "inbox" })).items[0]);
  assert.equal((await box.thread(m.thread)).length, 2);
  const update = (action: Action) => box.update([m.id, "absent"], action);
  const result = await update({ type: "read", value: false });
  assert.equal(result.length, 2);
  assert.ok(result[1]?.error);
  await update({ type: "star", value: false });
  await update({ type: "tag", id: "Finance", value: true });
  await update({ type: "archive" });
  const row = await db.get(a, m.id);
  assert.equal(row.folder, "archive");
  assert.ok(row.unread);
  assert.ok(!row.starred);
  assert.deepEqual(row.tags, ["Team", "Finance"]);
  assert.ok(row.files?.[0]?.data);
  await update({ type: "trash" });
  await update({ type: "restore" });
  assert.equal((await db.get(a, m.id)).folder, "inbox");
});
test("draft conflict, idempotent concurrent submission, and access revocation", async () => {
  const { a, b, db, who, box } = await setup();
  const first = await box.drafts.save(input),
    draftId = must(first.draftId);
  const next = await box.drafts.save({
    ...input,
    draftId,
    revision: first.revision,
    text: "Latest",
  });
  await assert.rejects(
    box.drafts.save({ ...input, draftId, revision: first.revision }),
    /changed elsewhere/,
  );
  await assert.rejects(box.drafts.discard(draftId, first.revision), /changed elsewhere/);
  const key = randomUUID();
  const send = () => box.send(draftId, next.revision, key);
  const [sent, again] = await Promise.all([send(), send()]);
  assert.deepEqual(sent, again);
  assert.equal(sent.state, "sent");
  const messageId = must(sent.messageId);
  assert.equal((await db.get(a, messageId)).text, "Latest");
  await assert.rejects(box.send(draftId, next.revision, "another"));
  await assert.rejects(box.send(draftId, first.revision, key), /key was already used/);
  assert.equal((await db.search(who, { subject: "Lunch" })).total, 1);
  assert.deepEqual(await box.status(key), sent);
  await box.disconnect();
  assert.deepEqual(await db.list(a), []);
  assert.equal(await db.submission(a, key), undefined);
  await assert.rejects(box.open(messageId), /unavailable/);
  assert.ok((await db.list(b)).length);
});
test("draft input rejects mailbox switch, header injection, invalid attachment and empty send", async () => {
  const { box, b } = await setup(),
    { save, discard } = box.drafts;
  await assert.rejects(save({ ...input, from: b.email }), /verified sender/);
  await assert.rejects(save({ ...input, subject: "Header\r\nBcc: a@example.org" }));
  await assert.rejects(
    save({ ...input, files: [{ type: "text/plain", name: "ff", size: 4, data: "QQ==" }] }),
    /Invalid attachment/,
  );
  const d = await save({ ...input, to: [] });
  await assert.rejects(box.send(must(d.draftId), d.revision, "test"), /recipient/);
  await discard(must(d.draftId), d.revision);
  await assert.rejects(box.open(d.id), /unavailable/);
});
test("HTML allowlist removes external requests, scripts, forms, styles and active URLs", () => {
  const html = safe(
    '<form><input></form><style>body{display:none}</style><script>ignored</script><img src="https://example.org/t" onerror="bad()"><a href="javascript:alert(1)">Test</a><img src="cid:photo"><a href="https://example.org">safe</a><b style="color:red">Ok</b>',
  );
  assert.doesNotMatch(html, /javascript:|onerror|ignored|form|style|\/t"/);
  assert.match(html, /cid:photo/);
  assert.match(html, /noopener/);
  assert.match(html, /<b>Ok<\/b>/);
});
test("MIME round-trip preserves hidden recipients, Unicode, reply references and duplicate file names", async () => {
  const { a, db } = await setup(),
    parent = must((await db.list(a))[0]);
  const f = { name: "agenda.txt", type: "text/plain", size: 1, data: "QQ==" };
  const raw = await mime(
    {
      ...input,
      kind: "reply",
      subject: "Café — 会議",
      files: [f, { ...f, data: "Qg==" }],
      bcc: ["blind@example.org"],
      html: "<b>Hi</b>",
    },
    { ...parent, internetId: "<parent@example.org>", references: ["<root@example.org>"] },
  );
  const result = await readMime(raw);
  assert.equal(result.subject, "Café — 会議");
  assert.equal(result.bcc[0]?.email, "blind@example.org");
  assert.deepEqual(result.references, ["<root@example.org>", "<parent@example.org>"]);
  assert.deepEqual(
    result.files.map((x) => x.data),
    ["QQ==", "Qg=="],
  );
  assert.match(result.html, /<b>Hi/);
});
test("undo skips an item that moved in another client", async () => {
  const { box, a, db } = await setup();
  const m = must((await db.list(a)).find((m) => m.folder === "inbox"));
  const mutate = (action: Action) => box.update([m.id], action);
  await mutate({ type: "archive" });
  await mutate({ type: "trash" });
  const outcome = await mutate({ type: "undo", folder: "archive" });
  assert.match(outcome[0]?.error ?? "", /moved elsewhere/);
  assert.equal((await db.get(a, m.id)).folder, "trash");
});
test("account operation queue keeps edits serialized and other accounts responsive", async () => {
  const { a, b, mail } = await setup();
  const log: string[] = [];
  const { promise: gate, resolve: release } = Promise.withResolvers<void>();
  const { promise: started, resolve: start } = Promise.withResolvers<void>();
  const one = mail.serial(a, async () => {
    log.push("first");
    start();
    await gate;
    log.push("released");
  });
  const two = mail.serial(a, async () => {
    log.push("second");
  });
  // No queue orders two accounts, so the other one asks when the first already works.
  await started;
  await mail.serial(b, async () => {
    log.push("other");
  });
  release();
  await Promise.all([one, two]);
  assert.deepEqual(log, ["first", "other", "released", "second"]);
  assert.equal(await mail.isBusy(a.id), false);
});
for (const provider of ["gmail", "outlook"] as const)
  test(
    provider + ": a mailbox that got a new address sends from it, in capitals or not",
    async () => {
      const raw = await mime({ ...input, from: "New.Name@Example.com" });
      const google = { id: "v", threadId: "t", labelIds: ["DRAFT"], raw };
      const row = {
        id: "d",
        changeKey: "v",
        isDraft: true,
        from: { emailAddress: { address: "New.Name@Example.com" } },
      };
      const recipients = [{ emailAddress: { address: "person@example.com" } }];
      const { mail, db, a, who, box, calls } = await fake(provider, (path, init) => {
        if (path === "/drafts/send" || path.endsWith("/send")) return Response.json({ id: "sent" });
        if (path === "/settings/sendAs")
          return Response.json({
            sendAs: [{ sendAsEmail: "team@example.com", verificationStatus: "accepted" }],
          });
        if (path === "/drafts" || (path === "/messages" && init.method === "POST"))
          return Response.json({ id: "d" });
        if (path.startsWith("/drafts/d"))
          return Response.json({
            message: {
              ...google,
              payload: { headers: [{ name: "From", value: "New.Name@Example.com" }] },
            },
          });
        if (path.startsWith("/messages/d"))
          return Response.json({ ...row, toRecipients: recipients });
        return Response.json({ value: [], historyId: "1", id: path });
      });
      await box.sync();
      const others = provider === "gmail" ? ["team@example.com"] : [];
      await mail.attach(who, provider, { email: "new.name@example.com", grant });
      assert.deepEqual((await db.account(who, a.id)).aliases, ["new.name@example.com", ...others]);
      // The provider is asked again at once, and not an hour after it was last asked.
      const before = calls.length;
      await box.sync();
      assert.ok(calls.slice(before).some((c) => /sendAs|^\/mailFolders\/inbox\?/.test(c.path)));
      const save = (from: string) => box.drafts.save({ ...input, from });
      await assert.rejects(save(input.from), /verified sender/);
      await save("new.name@example.com");
      const saved = await save("New.Name@Example.com");
      assert.equal((await box.send("d", saved.revision, "k")).state, "submitted");
      if (provider === "gmail") {
        await mail.attach(who, provider, { email: "team@example.com", grant });
        assert.deepEqual((await db.account(who, a.id)).aliases, ["team@example.com"]);
        await mail.attach(who, provider, { email: "new.name@example.com", grant });
      }
      // An account from before this was repaired has the address, and not the sender.
      await db.change(await db.account(who, a.id), { aliases: [input.from], checkpoints: {} });
      await box.sync();
      assert.deepEqual((await db.account(who, a.id)).aliases, ["new.name@example.com", ...others]);
    },
  );
const reply = { id: "old", thread: "T", references: ["<first@example.org>", "<orig@example.org>"] };
test("Gmail: a copy of a draft stays in its conversation", async () => {
  for (const copyOf of [reply, { ...reply, references: [] }]) {
    const { box, calls } = await fake("gmail", (_path, init) => {
      if (init.method === "POST") return Response.json({ id: "copy" });
      const { raw } = JSON.parse(
        String(must(calls.find((c) => c.path === "/drafts")).init.body),
      ).message;
      return Response.json({ message: { id: "v", threadId: "T", labelIds: ["DRAFT"], raw } });
    });
    const saved = await box.drafts.save({ ...input, copyOf });
    const sent = JSON.parse(String(must(calls[0]).init.body)).message;
    // Only a message that answers another one belongs to a conversation.
    assert.equal(sent.threadId, copyOf.references.length ? "T" : undefined);
    assert.deepEqual(saved.references, copyOf.references);
    assert.match(
      Buffer.from(sent.raw, "base64url").toString(),
      copyOf.references.length ? /^In-Reply-To: <orig@example.org>/m : /^Subject: Lunch/m,
    );
  }
});
test("Outlook: a copy of a draft answers the last message of its conversation", async () => {
  const row = (id: string, day: number, more = {}) => ({
    id,
    conversationId: "T",
    changeKey: "k",
    isDraft: false,
    parentFolderId: "i",
    receivedDateTime: "2026-12-0" + day + "T10:00:00Z",
    ...more,
  });
  const draft = row("old", 9, { isDraft: true });
  const conversations = {
    "answers/last": [draft, row("last", 3), row("first", 1)],
    // The draft may have become this message, when its send was unclear.
    "answers/first": [row("first", 1), row("old", 9)],
    "": [draft],
  };
  for (const [answers, value] of Object.entries(conversations)) {
    const { box, calls } = await fake("outlook", (path, init) => {
      if (path.startsWith("/messages?")) return Response.json({ value });
      if (init.method === "POST") return Response.json({ id: "copy" });
      return Response.json(row("copy", 9, { isDraft: true }));
    });
    await box.drafts.save({ ...input, copyOf: reply });
    const made = calls.filter((c) => c.init.method === "POST").map((c) => c.path);
    assert.deepEqual(made, [
      answers ? "/messages/" + answers.slice(8) + "/createReply" : "/messages",
    ]);
  }
});
test("after a restart a refused draft can be sent again, and one that may have been sent cannot", async () => {
  const root = mkdtempSync(resolve(".test-db-")),
    path = root + "/test.sqlite";
  try {
    const db = await Store.open({ url: path, key }),
      a = newAccount("one", "gmail", input.from, grant),
      b = newAccount("two", "gmail", input.from, grant),
      c = newAccount("one", "gmail", input.from, { ...grant, subject: "other" });
    for (const x of [a, b, c]) await db.insert(x);
    const send = (draftId: string, id = draftId) => ({
      id,
      draftId,
      revision: "v",
      state: "checking" as const,
    });
    for (const id of ["refused", "unclear"]) await db.reserve(a, send(id));
    await db.record(a, { ...send("refused"), state: "rejected" });
    await db.close();
    const again = await Store.open({ url: path, key });
    await again.reserve(a, send("refused", "k"));
    await assert.rejects(again.reserve(a, send("unclear", "k2")), { code: "duplicate" });
    // The same mailbox of somebody else holds the same draft. Another mailbox may have one with the same id.
    await assert.rejects(again.reserve(b, send("unclear")), { code: "duplicate" });
    await again.reserve(c, send("unclear"));
    await again.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("servers that start on a new database at the same moment all open it, and share what is in it", async (t) => {
  const { url, remove } = await testDatabase();
  if (url === "memory:") return t.skip("Only a server has a database that several share.");
  const stores = await Promise.all(
    Array.from({ length: 5 }, () => Store.open({ url, key, pool: 1 })),
  );
  const [first, ...others] = stores;
  const a = newAccount("one", "gmail", input.from, grant);
  await must(first).insert(a);
  for (const other of others) assert.deepEqual(await other.account(person("one"), a.id), a);
  await assert.rejects(Store.open({ url, key: Buffer.alloc(32, 1) }));
  for (const each of stores) await each.close();
  await remove();
});
