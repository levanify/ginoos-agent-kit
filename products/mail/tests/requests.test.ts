// What Gmail and Outlook are asked for each operation and each action, word for word. Real mail moves
// with these requests, and a wrong one would answer just as politely.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Action, Collection, Folder, Provider } from "../src/sdk.ts";
import { fake, grant, input, inputs, origin, post } from "./helpers.ts";
import { mime } from "./promised.ts";
import { operation } from "./promised.ts";

type Asked = Record<Provider, string[]>;
const raw = await mime(input);
const google = (id: string, labels: string[]) => ({
  id,
  threadId: "t",
  labelIds: labels,
  raw,
  payload: { headers: [{ name: "From", value: input.from }] },
});
const from = { emailAddress: { address: input.from } };
const microsoft = (props: object) => ({
  id: "m",
  changeKey: "r",
  from,
  toRecipients: [from],
  ...props,
});
const places = {
  inbox: ["INBOX"],
  archive: [],
  trash: ["TRASH"],
  junk: ["SPAM"],
  drafts: ["DRAFT"],
};
type Place = keyof typeof places;
/** An account with the message or draft `m`, and a log of what the provider was asked. */
async function account(provider: Provider, folder: Place, tags: string[] = []) {
  const f = await fake(provider, (path) => {
    if (path === "/revoke") return new Response(null, { status: 200 });
    if (path.startsWith("/drafts/m?")) return Response.json({ message: google("r", ["DRAFT"]) });
    if (path.startsWith("/drafts") || path === "/messages/m/createReply")
      return Response.json({ id: "m" });
    if (path.startsWith("/threads/")) return Response.json({ messages: [google("m", ["INBOX"])] });
    const name = /^\/mailFolders\/(\w+)\?/.exec(path)?.[1];
    if (name) return Response.json({ id: name });
    if (path.startsWith("/messages/m")) {
      const row = google("m", places[folder]);
      return Response.json(
        provider === "gmail"
          ? row
          : microsoft({ isDraft: folder === "drafts", parentFolderId: folder }),
      );
    }
    return Response.json({ historyId: "7", value: [] });
  });
  const { db, a, calls } = f;
  const folders: Record<string, Folder> = {
    inbox: "inbox",
    archive: "archive",
    trash: "trash",
    junk: "junk",
    drafts: "drafts",
  };
  const collections: Collection[] = [
    { id: "Work", name: "Work", kind: "label" },
    { id: "cat:Work", name: "Work", kind: "category" },
    { id: "Later", name: "Later", kind: "folder" },
  ];
  await db.change(a, { folders, collections });
  const row = {
    accountId: a.id,
    id: "m",
    thread: "t",
    revision: "r",
    date: 1,
    preview: "",
    subject: "",
    tags,
  };
  const people = { from: { email: "" }, to: [], cc: [], bcc: [], replyTo: [] };
  await db.put(a, { ...row, ...people, folder, unread: true, starred: false, hasFiles: false });
  await db.reserve(a, {
    id: "k",
    draftId: "other",
    revision: "r",
    state: "submitted",
    messageId: "m",
  });
  const asked = () =>
    calls.map(({ path, init }) => {
      const fields = new URLSearchParams(path.split("?")[1]);
      fields.delete("$select");
      const query = decodeURIComponent(fields.toString());
      const body =
        init.body && !path.startsWith("/drafts") && init.method !== "PATCH" ? " " + init.body : "";
      return [init.method, path.split("?")[0] + (query && "?" + query) + body].join(" ");
    });
  const run = async (op: string, body: unknown) => {
    const res = await f.app.request(
      origin + "/api/" + a.id + "/" + op,
      post(body, { cookie: f.one.cookie }),
    );
    return { status: res.status, body: await res.json() };
  };
  return { ...f, asked, run };
}

const folders = ["inbox", "sentitems", "drafts", "archive", "deleteditems", "junkemail"];
const operations: Record<(typeof operation.options)[number], Asked> = {
  sync: {
    gmail: [
      "GET /labels",
      "GET /settings/sendAs",
      "GET /profile",
      "GET /messages?includeSpamTrash=true&maxResults=100",
      "GET /messages/m?format=metadata",
    ],
    outlook: [
      ...folders.map((f) => "GET /mailFolders/" + f),
      "GET /mailFolders?$top=100",
      ...folders.map((f) => "GET /mailFolders/" + f + "/messages/delta"),
      "GET /messages/m",
    ],
  },
  settings: { gmail: [], outlook: [] },
  disconnect: { gmail: ["POST /revoke token=" + grant.refresh], outlook: [] },
  open: { gmail: ["GET /messages/m?format=raw"], outlook: ["GET /messages/m"] },
  thread: {
    gmail: ["GET /threads/t?format=metadata"],
    outlook: ["GET /messages?$filter=conversationId+eq+'t'"],
  },
  draft: {
    gmail: ["GET /drafts/m?format=raw", "PUT /drafts/m", "GET /drafts/m?format=raw"],
    outlook: ["GET /messages/m", "PATCH /messages/m", "GET /messages/m"],
  },
  discard: {
    gmail: ["GET /drafts/m?format=raw", "DELETE /drafts/m"],
    outlook: ["GET /messages/m", "DELETE /messages/m"],
  },
  send: {
    gmail: ["GET /drafts/m?format=raw", "POST /drafts/send", "GET /messages/m?format=metadata"],
    outlook: ["GET /messages/m", "POST /messages/m/send", "GET /messages/m"],
  },
  status: { gmail: ["GET /messages/m?format=metadata"], outlook: ["GET /messages/m"] },
  update: {
    gmail: ["POST /messages/m/trash", "GET /messages/m?format=metadata"],
    outlook: ['POST /messages/m/move {"destinationId":"deleteditems"}'],
  },
};
const provider = ["gmail", "outlook"] as const;
for (const p of provider)
  for (const op of operation.options)
    test(p + " is asked exactly what " + op + " needs", async () => {
      const { run, asked } = await account(
        p,
        ["draft", "discard", "send"].includes(op) ? "drafts" : "inbox",
      );
      const { [op]: valid } = inputs("m", "r", "t");
      const body = op === "send" ? { ...valid, key: "new" } : valid;
      const { status, body: answer } = await run(op, body);
      assert.equal(status, 200, JSON.stringify(answer));
      assert.deepEqual(asked(), operations[op][p]);
    });

type Change = { action: Action; from?: Place; tags?: string[] } & Asked & { patch?: object };
const modify = (addLabelIds: string[], removeLabelIds: string[]) => [
  "POST /messages/m/modify " + JSON.stringify({ addLabelIds, removeLabelIds }),
  "GET /messages/m?format=metadata",
];
const move = (destinationId: string) => [
  "POST /messages/m/move " + JSON.stringify({ destinationId }),
];
const patched = ["PATCH /messages/m"];
/** Every action with every value that changes the request. */
const changes: Record<Action["type"], Change[]> = {
  read: [
    {
      action: { type: "read", value: true },
      gmail: modify([], ["UNREAD"]),
      outlook: patched,
      patch: { isRead: true },
    },
    {
      action: { type: "read", value: false },
      gmail: modify(["UNREAD"], []),
      outlook: patched,
      patch: { isRead: false },
    },
  ],
  star: [
    {
      action: { type: "star", value: true },
      gmail: modify(["STARRED"], []),
      outlook: patched,
      patch: { flag: { flagStatus: "flagged" } },
    },
    {
      action: { type: "star", value: false },
      gmail: modify([], ["STARRED"]),
      outlook: patched,
      patch: { flag: { flagStatus: "notFlagged" } },
    },
  ],
  tag: [
    {
      action: { type: "tag", id: "cat:Work", value: true },
      tags: ["inbox", "cat:Old"],
      gmail: modify(["cat:Work"], []),
      outlook: patched,
      patch: { categories: ["Old", "Work"] },
    },
    {
      action: { type: "tag", id: "cat:Work", value: false },
      tags: ["inbox", "cat:Old", "cat:Work"],
      gmail: modify([], ["cat:Work"]),
      outlook: patched,
      patch: { categories: ["Old"] },
    },
  ],
  archive: [
    { action: { type: "archive" }, gmail: modify([], ["INBOX"]), outlook: move("archive") },
  ],
  trash: [
    {
      action: { type: "trash" },
      gmail: ["POST /messages/m/trash", "GET /messages/m?format=metadata"],
      outlook: move("deleteditems"),
    },
  ],
  restore: [
    {
      action: { type: "restore" },
      from: "archive",
      gmail: modify(["INBOX"], []),
      outlook: move("inbox"),
    },
    {
      action: { type: "restore" },
      from: "junk",
      gmail: modify(["INBOX"], ["SPAM"]),
      outlook: move("inbox"),
    },
    {
      action: { type: "restore" },
      from: "trash",
      gmail: ["POST /messages/m/untrash", ...modify(["INBOX"], [])],
      outlook: move("inbox"),
    },
  ],
  // The provider is asked first where the message is now. Nothing moves when that is elsewhere.
  undo: [
    {
      action: { type: "undo", folder: "archive" },
      from: "archive",
      gmail: ["GET /messages/m?format=metadata", ...modify(["INBOX"], [])],
      outlook: ["GET /messages/m", ...move("inbox")],
    },
    {
      action: { type: "undo", folder: "trash" },
      from: "trash",
      gmail: [
        "GET /messages/m?format=metadata",
        "POST /messages/m/untrash",
        ...modify(["INBOX"], []),
      ],
      outlook: ["GET /messages/m", ...move("inbox")],
    },
    {
      action: { type: "undo", folder: "trash" },
      from: "archive",
      gmail: ["GET /messages/m?format=metadata"],
      outlook: ["GET /messages/m"],
    },
  ],
  // Gmail has no folders.
  move: [{ action: { type: "move", id: "Later" }, gmail: [], outlook: move("Later") }],
};
for (const p of provider)
  for (const [type, list] of Object.entries(changes))
    test(p + " is asked exactly what the action " + type + " means", async () => {
      for (const { action, from = "inbox", tags = [], patch, ...expected } of list) {
        const { run, asked, calls } = await account(p, from, tags);
        const { status } = await run("update", { ids: ["m", "m"], action });
        assert.equal(status, 200);
        assert.deepEqual(asked(), expected[p], JSON.stringify(action));
        const sent = calls.find((c) => c.init.method === "PATCH")?.init;
        if (p === "outlook") assert.deepEqual(sent && JSON.parse(String(sent.body)), patch);
        if (sent) assert.equal(new Headers(sent.headers).get("if-match"), 'W/"r"');
      }
    });
