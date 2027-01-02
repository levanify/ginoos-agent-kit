// A message is never sent twice. The provider here counts what it delivers, and every state of a send
// meets every event that can follow it, in every order.

import assert from "node:assert/strict";
import * as fc from "fast-check";
import { test } from "vitest";
import type { Provider, Submission } from "../src/sdk.ts";
import { browserOf, fake, grant, input, must, runs, finished } from "./helpers.ts";
import { mime } from "./promised.ts";
import { Service } from "./promised.ts";
import { appFor } from "./promised.ts";

type State = Submission["state"];
/** How the provider takes the first request to send. `draft` tells if the draft can still be seen afterwards. */
type Outcome = {
  delivers: boolean;
  draft: "gone" | "stays";
  answer: number | "no answer" | "nonsense" | Error;
};
const outcomes: (Outcome & { state: Record<Provider, State> })[] = [];
const outcome = (
  delivers: boolean,
  draft: Outcome["draft"],
  answer: Outcome["answer"],
  gmail: State,
  outlook = gmail,
) => outcomes.push({ delivers, draft, answer, state: { gmail, outlook } });
for (const draft of ["gone", "stays"] as const) {
  outcome(true, draft, 202, "submitted");
  outcome(true, draft, "nonsense", "checking", "submitted");
  outcome(true, draft, "no answer", "checking");
  for (const failure of [500, 502, 503, 504]) outcome(true, draft, failure, "checking");
}
outcome(false, "stays", "no answer", "checking");
/** How `fetch` fails: the reason is in its cause, and there are several when a name has several addresses. */
const failed = (cause: unknown) => new TypeError("fetch failed", { cause });
const cause = (code: string, syscall?: string) => Object.assign(new Error(code), { code, syscall });
const refusedTwice = [cause("ECONNREFUSED", "connect"), cause("EHOSTUNREACH", "connect")];
for (const reason of [
  cause("ECONNREFUSED", "connect"),
  cause("ENOTFOUND", "getaddrinfo"),
  cause("EAI_AGAIN", "getaddrinfo"),
  cause("UND_ERR_CONNECT_TIMEOUT"),
  new AggregateError(refusedTwice),
])
  outcome(false, "stays", failed(reason), "rejected");
// The connection was there, so the request may have arrived.
for (const reason of [
  cause("ECONNRESET", "read"),
  cause("EHOSTUNREACH", "read"),
  cause("UND_ERR_SOCKET"),
  new AggregateError([...refusedTwice, cause("ECONNRESET", "read")]),
  new AggregateError([]),
  undefined,
])
  outcome(true, "stays", failed(reason), "checking");
for (const failure of [408, 500, 503]) outcome(false, "stays", failure, "checking");
for (const refusal of [400, 401, 403, 404, 409, 413, 422, 429])
  outcome(false, "stays", refusal, "rejected");

const kinds = [202, "no answer", 401].map((answer) =>
  must(outcomes.findLast((o) => o.answer === answer && o.delivers === (answer !== 401))),
);

const reconnected = "the mailbox is disconnected and connected again";
/** Where a state may go. What was sent or refused stays that way. */
const next: Record<State, State[]> = {
  checking: ["checking", "sent"],
  submitted: ["submitted", "sent"],
  sent: ["sent"],
  rejected: ["rejected"],
};

const raw = await mime(input);
/** One mailbox with the draft `d`, at a provider that takes the first request to send as `first` says. */
async function mailbox(provider: Provider, first: Outcome) {
  const json = Response.json.bind(Response),
    absent = () => new Response(null, { status: 404 });
  const seen = { requests: 0, deliveries: 0, visible: false };
  let version = 1,
    draft = true;
  const from = { emailAddress: { address: input.from } };
  const row = (sent: boolean) =>
    provider === "gmail"
      ? {
          id: sent ? "sent" : "v" + version,
          threadId: "t",
          labelIds: [sent ? "SENT" : "DRAFT"],
          raw,
          payload: { headers: [{ name: "From", value: input.from }] },
        }
      : {
          id: "d",
          changeKey: "v" + version,
          isDraft: !sent,
          parentFolderId: sent ? "sentitems" : "drafts",
          from,
          toRecipients: [from],
        };
  const send = () => {
    const { delivers, draft: after, answer } = seen.requests++ ? accepted : first;
    if (delivers) seen.deliveries++;
    draft = after === "stays";
    if (answer instanceof Error) throw answer;
    if (answer === "no answer") throw new Error("connection lost");
    if (answer === "nonsense") return new Response("accepted, but not JSON");
    return answer === 202 ? json({ id: "sent" }) : new Response(null, { status: answer });
  };
  const setup = await fake(provider, (path, init) => {
    if (path === "/drafts/send" || path === "/messages/d/send") return send();
    if (path === "/drafts/d" || (path === "/messages/d" && init.method === "PATCH")) {
      if (!draft) return absent();
      version++;
      return json({ id: "d" });
    }
    if (path.startsWith("/drafts/d?")) return draft ? json({ message: row(false) }) : absent();
    if (path.startsWith("/messages/sent?")) return seen.visible ? json(row(true)) : absent();
    if (path.startsWith("/messages/d?"))
      return seen.visible ? json(row(true)) : draft ? json(row(false)) : absent();
    const folder = /^\/mailFolders\/(\w+)\?/.exec(path)?.[1];
    if (folder) return json({ id: folder });
    if (path === "/profile" || path.startsWith("/history")) return json({ historyId: "1" });
    return json({ value: [] });
  });
  const connected = async (a: typeof setup.a) => {
    await setup.db.change(a, { folders: { sentitems: "sent", drafts: "drafts" } });
    return a;
  };
  return {
    ...setup,
    a: await connected(setup.a),
    async reconnect() {
      this.a = await connected(
        await setup.mail.attach(setup.who, provider, { email: input.from, grant }),
      );
    },
    seen,
    revision: () => "v" + version,
    /** The provider shows what it delivered in Sent, and no longer as a draft. */
    appear() {
      if (seen.deliveries) {
        seen.visible = true;
        draft = false;
      }
    },
  };
}
const accepted: Outcome = { delivers: true, draft: "gone", answer: 202 };
type Mailbox = Awaited<ReturnType<typeof mailbox>>;
type Box = Mailbox["box"];

/** What can happen after a first request to send. */
const events = {
  "the same request again": async (_, box) => {
    await box.send("d", "v1", "first");
  },
  "the same request twice at once": async (_, box) => {
    const send = () => box.send("d", "v1", "first").catch((e: Error) => e.message);
    assert.deepEqual(...((await Promise.all([send(), send()])) as [unknown, unknown]));
  },
  "the same draft under another key": async (_, box) => {
    await box.send("d", "v1", "second");
  },
  "the first key for a newer draft": async (m, box) => {
    await box.send("d", m.revision(), "first");
  },
  "an edit, a review and Send now": async (m, box) => {
    const saved = await box.drafts.save({
      ...input,
      draftId: "d",
      revision: m.revision(),
      text: "New",
    });
    await box.send("d", saved.revision, "edited " + saved.revision);
  },
  "a look at the state": async (_, box) => {
    await box.status("first");
  },
  "a sync": async (_, box) => {
    await box.sync();
  },
  "the message appears in Sent": async (m) => m.appear(),
  [reconnected]: async (m, box) => {
    await box.disconnect();
    await m.reconnect();
  },
} satisfies Record<string, (m: Mailbox, box: Box) => Promise<void>>;
type Event = keyof typeof events;
const names = Object.keys(events) as Event[];

async function follow(provider: Provider, first: Outcome, story: Event[], start?: State) {
  const m = await mailbox(provider, first);
  await m.box.send("d", "v1", "first");
  const state = async () => (await m.db.submission(m.a, "first"))?.state;
  const began = await state();
  if (start) assert.equal(began, start);
  let before = began;
  const reason = first.answer instanceof Error ? String(first.answer.cause) : first.answer;
  const told = () => [provider, first.delivers, first.draft, reason, ...story].join(" > ");
  for (const [i, event] of story.entries()) {
    // Each event meets a server that has just started: nothing may depend on what was in memory.
    const box = browserOf(
      await appFor(new Service(m.db, m.mail.auth.config), m.people),
      m.one.cookie,
    ).account(m.a.id);
    await events[event](m, box).catch((e: unknown) => {
      if (!(e instanceof Error) || e instanceof assert.AssertionError) throw e;
    });
    const after = await state();
    // The note goes with the account, and a new try takes the place of one that was refused.
    const forgotten = began === "rejected" || story.slice(0, i + 1).includes(reconnected);
    const right = after ? !before || next[before].includes(after) : forgotten;
    assert.ok(right, told() + ": " + before + " became " + after);
    before = after;
  }
  assert.ok(m.seen.deliveries <= 1, told() + ": delivered " + m.seen.deliveries + " times");
  if (began !== "rejected") assert.equal(m.seen.requests, 1, told() + ": asked the provider again");
  if (before === "sent")
    assert.ok(m.seen.visible, told() + ": says sent, and the provider does not");
  if (began === "rejected")
    assert.ok(!first.delivers, told() + ": says rejected, and it was delivered");
  finished(m.db);
  return { ...m, state: before };
}

for (const provider of ["gmail", "outlook"] as const)
  test(
    provider + " delivers a message at most once, whatever the answer and the next two events",
    async () => {
      const stories: (() => Promise<unknown>)[] = [];
      for (const { state, ...first } of outcomes)
        stories.push(() =>
          follow(provider, first, ["the same draft under another key"], state[provider]),
        );
      // One answer of each kind is enough for the pairs, because the server keeps only the kind.
      for (const { state, ...first } of kinds)
        for (const one of names)
          for (const two of names)
            stories.push(() => follow(provider, first, [one, two], state[provider]));
      // Each story has its own database. A server mostly waits for the disk, so several go on meanwhile.
      const next = stories.values();
      const several = Array.from({ length: process.env.TEST_DATABASE_URL ? 8 : 1 }, async () => {
        for (const story of next) await story();
      });
      await Promise.all(several);
    },
  );

test("a message is delivered at most once in any longer story", async () => {
  const story = fc.record({
    provider: fc.constantFrom("gmail" as const, "outlook" as const),
    first: fc.constantFrom(...outcomes),
    events: fc.array(fc.constantFrom(...names), { minLength: 3, maxLength: 9 }),
  });
  await fc.assert(
    fc.asyncProperty(story, async (s) => {
      await follow(s.provider, s.first, s.events);
    }),
    { numRuns: runs },
  );
});

for (const provider of ["gmail", "outlook"] as const) {
  test(
    provider + ": a refused message can be sent again, corrected or as it was, and only once",
    async () => {
      const answers = [401, 429, failed(cause("ECONNREFUSED", "connect"))];
      for (const again of [
        "an edit, a review and Send now",
        "the same draft under another key",
      ] as const) {
        for (const answer of answers) {
          const refused: Outcome = { delivers: false, draft: "stays", answer };
          const { seen } = await follow(provider, refused, [
            again,
            again,
            "the same request again",
          ]);
          assert.deepEqual([seen.requests, seen.deliveries], [2, 1], again);
        }
      }
    },
  );
  test(provider + ": a send that cannot get a token never reached the provider", async () => {
    const m = await mailbox(provider, accepted);
    const { fetch } = m.mail.auth.config;
    let asked = 0;
    // Each token lasts for one request. The first is for the look at the draft, the next for the request to send.
    const short = { access_token: "mock-short", token_type: "Bearer", expires_in: 1 };
    m.mail.auth.config.fetch = async (url, init) => {
      if (!String(url).endsWith("/token")) return must(fetch)(url, init);
      return ++asked > 1 ? new Response(null, { status: 503 }) : Response.json(short);
    };
    await m.db.change(m.a, { grant: { ...grant, expires: 0 } });
    assert.equal((await m.box.send("d", "v1", "first")).state, "rejected");
    asked = -9;
    assert.notEqual((await m.box.send("d", "v1", "second")).state, "rejected");
    assert.deepEqual([m.seen.requests, m.seen.deliveries], [1, 1]);
  });
  test(
    provider + ": a server that stopped between its note and the request never sends by itself",
    async () => {
      const m = await mailbox(provider, accepted);
      await m.db.reserve(m.a, { id: "first", draftId: "d", revision: "v1", state: "checking" });
      await m.box.sync();
      assert.equal((await m.box.status("first")).state, "checking");
      assert.equal((await m.box.send("d", "v1", "first")).state, "checking");
      await assert.rejects(m.box.send("d", "v1", "second"), /Already submitted/);
      assert.equal(m.seen.requests, 0);
    },
  );
}
