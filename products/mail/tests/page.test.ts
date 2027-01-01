// The page without a browser: events go in, and the next state and what has to happen come out.

import assert from "node:assert/strict";
import * as fc from "fast-check";
import { test } from "vitest";
import type { Account, Detail, Overview, Page } from "../src/types.ts";
import {
  compose,
  type Composing,
  type ComposingCommand,
  type ComposingMessage,
  opened,
} from "../web/composing.ts";
import { begin, type Command, type Event, key, type Model, update } from "../web/state.ts";
import { must, runs } from "./helpers.ts";

const account: Account = {
  ...{
    id: "a",
    provider: "gmail",
    email: "alex@studiowest.example",
    name: "Studio",
    signature: "Alex",
  },
  ...{ demo: false, collections: [], aliases: ["alex@studiowest.example"], synced: 1 },
};
const other: Account = { ...account, id: "b", email: "alex@outlook.example", signature: "A." };
const letter = (id: string, more: Partial<Detail> = {}): Detail => ({
  ...{
    accountId: "a",
    id,
    thread: "t" + id,
    revision: "v1",
    date: 1,
    subject: id,
    preview: "",
    folder: "inbox",
  },
  ...{
    from: { email: "maya@example.org" },
    to: [{ email: account.email }],
    cc: [],
    bcc: [],
    replyTo: [],
  },
  ...{
    unread: true,
    starred: false,
    tags: [],
    hasFiles: false,
    text: "Hello",
    html: "",
    files: [],
  },
  ...more,
});
const info: Overview = {
  accounts: [account, other],
  providers: ["gmail"],
  demo: false,
  counts: {},
};
const pageOf = (...items: Detail[]): Page => ({
  items,
  total: items.length,
  unavailable: [],
  partial: [],
});
/** Lets the events happen one after the other. Gives the state after them and what they asked for. */
function after(model: Model, ...events: Event[]) {
  const asked: Command[] = [];
  let now = model;
  for (const event of events) {
    const [next, ...commands] = update(now, event);
    now = next;
    asked.push(...commands);
  }
  return { now, asked, did: asked.map((c) => (c.do === "composing" ? c.command.do : c.do)) };
}
const started = after(begin(""), { is: "started" }).now;
const loaded = (...items: Detail[]) =>
  after(started, { is: "loaded", turn: 1, info, page: pageOf(...items) }).now;
const mails = [letter("1"), letter("2"), letter("3", { folder: "archive" })] as const;

test("a list opens its first message, and an answer to an older question changes nothing", () => {
  const { now, asked } = after(started, { is: "loaded", turn: 1, info, page: pageOf(...mails) });
  assert.equal(now.selected, "a:1");
  assert.deepEqual(
    asked.map((c) => [c.do, "message" in c && c.message.id]),
    [
      ["open", "1"],
      ["openThread", "1"],
    ],
  );
  const next = after(now, { is: "picked", message: mails[1] });
  assert.deepEqual(next.did, ["show", "open", "openThread"]);
  const late = after(next.now, { is: "opened", turn: 1, detail: mails[0] });
  assert.equal(late.now.detail, undefined);
  assert.equal(after(next.now, { is: "opened", turn: 2, detail: mails[1] }).now.detail?.id, "2");
  const moved = after(now, { is: "navigated", q: { folder: "sent" } });
  assert.deepEqual(moved.did, ["load"]);
  assert.equal(
    after(moved.now, { is: "loaded", turn: 1, info, page: pageOf(...mails) }).now.page,
    undefined,
  );
  assert.equal(after(moved.now, { is: "loadFailed", turn: 1, text: "Late" }).now.problem, "");
});
test("a refresh keeps what is open, and opens it again only when it changed", () => {
  const now = after(loaded(...mails), { is: "opened", turn: 1, detail: mails[0] }).now;
  const again = after(
    now,
    { is: "ticked" },
    { is: "loaded", turn: 2, info, page: pageOf(...mails) },
  );
  assert.deepEqual([again.did, again.now.detail], [["load"], mails[0]]);
  const changed = pageOf(letter("1", { revision: "v2" }));
  const newer = after(now, { is: "ticked" }, { is: "loaded", turn: 2, info, page: changed });
  assert.deepEqual([newer.did, newer.now.detail], [["load", "open", "openThread"], undefined]);
  assert.deepEqual(after({ ...now, remote: true }, { is: "ticked" }).did, []);
});
test("archiving offers to undo it once, and what failed stays checked", () => {
  const [one, two] = mails,
    items = [one, two];
  const now = after(loaded(...mails), { is: "checked", keys: items.map(key) }).now;
  const asked = after(now, { is: "pressed", key: "e" }).asked;
  assert.deepEqual(asked, [{ do: "change", action: { type: "archive" }, items }]);
  const results = [{ id: "1" }, { id: "2" }];
  const done = after(now, { is: "changed", action: { type: "archive" }, items, results });
  assert.equal(done.now.notice, "Archived 2 messages");
  assert.deepEqual([done.did, done.now.checked], [["load", "endNotice"], []]);
  const undone = after(done.now, { is: "undoWanted" }, { is: "undoWanted" });
  assert.deepEqual(undone.asked, [
    { do: "change", action: { type: "undo", folder: "archive" }, items },
  ]);
  const half = [{ id: "1" }, { id: "2", error: "Changed elsewhere." }];
  const part = after(now, { is: "changed", action: { type: "archive" }, items, results: half }).now;
  assert.deepEqual(
    [part.problem, part.checked, part.notice],
    ["1 failed. Changed elsewhere.", ["a:2"], ""],
  );
});
test("what was checked while a change was under way stays checked", () => {
  const [one, two] = mails;
  const archived = (result: { id: string; error?: string }): Event => ({
    ...{ is: "changed", action: { type: "archive" }, items: [one], results: [result] },
  });
  const now = after(loaded(...mails), { is: "checked", keys: [one, two].map(key) }).now;
  const done = after(now, archived({ id: "1" })).now;
  assert.deepEqual(done.checked, [key(two)]);
  const failed = after(now, archived({ id: "1", error: "Busy." })).now;
  assert.deepEqual([...failed.checked].sort(), [one, two].map(key));
});
test("a notice ends after its own time, and not after that of the one before", () => {
  const first = after(started, { is: "synced", isComplete: true });
  const second = after(first.now, { is: "statusKnown", state: "sent" });
  assert.equal(after(second.now, { is: "noticeEnded", turn: 1 }).now.notice, "Sent copy found");
  assert.equal(after(second.now, { is: "noticeEnded", turn: 2 }).now.notice, "");
  const connected = after(begin("?connected=1"), { is: "started" });
  assert.deepEqual(connected.did, ["load", "endNotice"]);
  assert.match(connected.now.notice, /^Connected/);
  assert.match(begin("?connection=failed").notice, /^Could not connect/);
});
test("a mailbox is connected for an organization only when there are several", () => {
  const organizations = [
    { id: "one", name: "One" },
    { id: "two", name: "Two" },
  ];
  const asked = (list: typeof organizations, ...events: Event[]) =>
    after({ ...started, info: { ...info, organizations: list } }, ...events).asked.map(
      (c) => "organization" in c && c.organization,
    );
  const connect = { is: "connectWanted", provider: "gmail" } as const;
  assert.deepEqual(asked(organizations.slice(1), connect), [undefined]);
  assert.deepEqual(asked(organizations, connect), ["one"]);
  assert.deepEqual(
    asked(organizations, { is: "organizationChosen", organization: "two" }, connect),
    ["two"],
  );
  assert.deepEqual(asked(organizations, { ...connect, accountId: "a" }), [undefined]);
});
test("what comes for a composer that is closed does not reach the next one", () => {
  const now = after(loaded(...mails), { is: "composeWanted", kind: "new" }).now;
  const tell = (composer: number, message: ComposingMessage): Event => ({
    is: "composing",
    composer,
    message,
  });
  const closed = after(now, tell(1, { is: "closed" }));
  assert.deepEqual([closed.now.composing, closed.did], [undefined, ["load"]]);
  const second = after(closed.now, { is: "composeWanted", kind: "new" }).now;
  assert.equal(after(second, tell(1, { is: "written" })).now, second);
  assert.equal(after(second, tell(2, { is: "written" })).now.composing?.status, "Unsaved");
});

const fresh = opened({ kind: "new", account });
function told(c: Composing, ...messages: ComposingMessage[]) {
  const asked: ComposingCommand[] = [];
  let now = c;
  for (const message of messages) {
    const [next, ...commands] = compose(now, message);
    now = next;
    asked.push(...commands);
  }
  return { now, asked, did: asked.map((a) => a.do) };
}
const saved = (version: number, revision = "r" + version): ComposingMessage => ({
  ...{ is: "saved", version, detail: letter("d", { draftId: "d", revision, folder: "drafts" }) },
});
const typed = { is: "typed", field: "to", value: "person@example.com" } as const;
test("a draft is saved after a pause, and a long text in between", () => {
  const first = told(fresh, { is: "written" });
  assert.deepEqual(first.asked, [{ do: "saveLater", timer: 1, wait: 1500 }]);
  assert.deepEqual(told(first.now, { is: "written" }, { is: "written" }).did, []);
  assert.deepEqual(told(first.now, typed, { is: "due", timer: 1 }).did, ["saveLater"]);
  const save = told(first.now, { is: "due", timer: 1 });
  assert.deepEqual([save.did, save.now.status], [["save"], "Saving…"]);
  const more = told(save.now, { is: "written" }, saved(1));
  assert.deepEqual([more.now.status, more.did], ["Unsaved", ["saveLater"]]);
  assert.equal(told(save.now, saved(1)).now.status, "Saved to Studio");
  const failure = { code: "throttled", text: "Retry later." };
  const failed = told(save.now, { is: "saveFailed", failure });
  assert.deepEqual(failed.asked, [{ do: "saveLater", timer: 2, wait: 30000 }]);
  const lost = told(save.now, { is: "saveFailed", failure: { ...failure, code: undefined } });
  assert.deepEqual([lost.did, lost.now.blocked], [[], "Retry later."]);
});
test("review and close wait for a save that already runs", () => {
  const saving = told(fresh, typed, { is: "due", timer: 1 }).now;
  const review = told(saving, { is: "reviewAsked" });
  assert.deepEqual(review.did, []);
  const shown = told(review.now, saved(1), { is: "keyMade", key: "one" });
  assert.deepEqual([shown.did, shown.now.reviewed?.revision], [["makeKey"], "r1"]);
  assert.deepEqual(told(saving, { is: "closed" }, saved(1)).asked, [
    { do: "finish", message: "Draft saved" },
  ]);
  assert.equal(told(fresh, { is: "reviewAsked" }).now.error, "Add a recipient.");
  const stuck = told(
    saving,
    { is: "discarded" },
    { is: "saveFailed", failure: { code: undefined, text: "" } },
  );
  assert.deepEqual(stuck.asked, [{ do: "finish", message: "Draft discarded" }]);
});
test("a refused message gets a new key, and an unclear one can only go on as a copy", () => {
  const ready = told(fresh, typed, { is: "due", timer: 1 }, saved(1), { is: "reviewAsked" }).now;
  const sending = told(
    ready,
    { is: "keyMade", key: "one" },
    { is: "sendAsked" },
    { is: "sendAsked" },
  );
  const send = { do: "send", accountId: "a", draftId: "d", revision: "r1" };
  assert.deepEqual(sending.asked, [{ ...send, key: "one" }]);
  const again = told(
    sending.now,
    { is: "answered", state: "rejected", key: "two" },
    { is: "sendAsked" },
  );
  assert.deepEqual(again.asked, [{ ...send, key: "two" }]);
  const lost = told(sending.now, { is: "failed", text: "Failed to fetch" }, { is: "sendAsked" });
  assert.deepEqual(lost.asked, [{ ...send, key: "one" }]);
  for (const state of ["checking", "duplicate"] as const) {
    const unclear = told(sending.now, { is: "answered", state, key: "two" }, { is: "sendAsked" });
    assert.deepEqual([unclear.did, unclear.now.reviewed], [[], undefined]);
    assert.match(unclear.now.blocked, /Look in Sent first/);
    const copy = told(unclear.now, { is: "copyWanted" }, { is: "due", timer: 2 });
    assert.equal(copy.asked.find((c) => c.do === "save")?.draft.draftId, undefined);
  }
});

/** Anything that a person or the server can do, in any order. */
const messages: fc.Arbitrary<ComposingMessage | "server"> = fc.oneof(
  { weight: 6, arbitrary: fc.constant("server" as const) },
  {
    weight: 6,
    arbitrary: fc.constantFrom<ComposingMessage>(typed, { is: "reviewAsked" }, { is: "sendAsked" }),
  },
  fc.constantFrom<ComposingMessage>(
    typed,
    ...([{ is: "written" }, { is: "reviewAsked" }, { is: "edited" }, { is: "sendAsked" }] as const),
    ...([{ is: "copyWanted" }, { is: "ccToggled" }, { is: "closed" }] as const),
    { is: "senderChosen", account: other, from: other.email },
  ),
);
test("whatever happens, one save runs at a time, and only what was reviewed is sent, each with its own key", async () => {
  const replies = fc.nat(4);
  let sends = 0;
  await fc.assert(
    fc.property(
      fc.array(fc.tuple(messages, replies), { minLength: 20, maxLength: 60 }),
      (story) => {
        let c = fresh,
          n = 0;
        const waiting: ComposingCommand[] = [];
        const refused = new Set<string>(),
          keys = new Map<string, string>();
        const tell = (message: ComposingMessage) => {
          const before = c;
          const [next, ...commands] = compose(c, message);
          c = next;
          for (const command of commands) {
            if (command.do === "finish") {
              // The next composer is a new one, and hears nothing of what was asked for the last.
              c = fresh;
              waiting.length = 0;
              break;
            }
            if (command.do === "send") {
              assert.equal(message.is, "sendAsked");
              assert.deepEqual(
                [command.draftId, command.revision],
                [before.reviewed?.draftId, before.reviewed?.revision],
              );
              assert.ok(command.key && !refused.has(command.key));
              assert.equal(keys.get(command.key) ?? command.revision, command.revision);
              keys.set(command.key, command.revision);
              sends++;
            }
            waiting.push(command);
          }
          for (const kind of ["save", "send"])
            assert.ok(waiting.filter((w) => w.do === kind).length < 2, kind);
        };
        /** Answers the oldest question. */
        const answer = (how: number) => {
          const command = waiting.shift();
          n++;
          if (command?.do === "saveLater") return tell({ is: "due", timer: command.timer });
          if (command?.do === "makeKey") return tell({ is: "keyMade", key: "k" + n });
          if (command?.do === "save") {
            const code = [undefined, "throttled", "conflict"][how];
            if (how < 3) return tell({ is: "saveFailed", failure: { code, text: "No." } });
            return tell(saved(command.version, "r" + n));
          }
          if (command?.do !== "send") return;
          if (how === 0) return tell({ is: "failed", text: "No." });
          const state = must((["rejected", "checking", "sent", "duplicate"] as const)[how - 1]);
          if (state === "rejected") refused.add(command.key);
          tell({ is: "answered", state, key: "k" + n });
        };
        for (const [message, how] of story)
          if (message === "server") answer(how);
          else tell(message);
      },
    ),
    { numRuns: runs * 5 },
  );
  assert.ok(sends > runs / 5, "The stories hardly ever come to a send: " + sends);
});
