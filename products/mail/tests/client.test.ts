// When both SDKs ask, and with what. A program may empty its form right after a call.

import assert from "node:assert/strict";
import { Effect } from "effect";
import { test, vi } from "vitest";
import { createMail as effectMail } from "../src/client.ts";
import { type Action, createMail, type Draft, type Query } from "../src/sdk.ts";
import { input, must, origin } from "./helpers.ts";

type Mail = ReturnType<typeof createMail>;
type Box = ReturnType<Mail["account"]>;
type Name =
  | Exclude<keyof Mail, "account">
  | `account.${Exclude<keyof Box, "drafts"> | `drafts.${keyof Box["drafts"]}`}`;
type Filled = { draft: Draft; query: Query; ids: string[]; action: Action };
const filled = (): Filled => ({
  draft: {
    ...input,
    to: [...input.to],
    files: [{ name: "a", type: "b/c", size: 1, data: "AA==" }],
  },
  query: { q: "one", folder: "inbox", unread: true },
  ids: ["m1", "m2"],
  action: { type: "move", id: "f" },
});
/** As a form that is empty again. */
function empty(some: object) {
  for (const inner of Object.values(some)) if (inner && typeof inner === "object") empty(inner);
  if (Array.isArray(some)) some.length = 0;
  else for (const name of Object.keys(some)) Reflect.deleteProperty(some, name);
}
/** Notes what `fetch` is given. */
function noted() {
  const asked: { url: string; body: unknown }[] = [];
  const fetch = (url: string | URL | Request, init?: RequestInit) => {
    asked.push({ url: String(url), body: init?.body });
    return Promise.resolve(Response.json({}));
  };
  return { asked, options: { baseUrl: origin, fetch } };
}
/** One call of each method. The compiler asks for each that is new. */
const calls: Record<Name, (mail: Mail, given: Filled) => Promise<unknown>> = {
  overview: (mail) => mail.overview(),
  connect: (mail) => mail.connect("gmail", "a", "o"),
  search: (mail, { query }) => mail.search(query),
  searchProvider: (mail) => mail.searchProvider("one", "a"),
  "account.settings": (mail) => mail.account("a").settings("Name", "Bye"),
  "account.disconnect": (mail) => mail.account("a").disconnect(),
  "account.sync": (mail) => mail.account("a").sync(),
  "account.open": (mail) => mail.account("a").open("m"),
  "account.thread": (mail) => mail.account("a").thread("t"),
  "account.update": (mail, { ids, action }) => mail.account("a").update(ids, action),
  "account.drafts.save": (mail, { draft }) => mail.account("a").drafts.save(draft),
  "account.drafts.discard": (mail) => mail.account("a").drafts.discard("d", "r"),
  "account.send": (mail) => mail.account("a").send("d", "r", "k"),
  "account.status": (mail) => mail.account("a").status("k"),
};
const each = Object.entries(calls);

test("each call has asked with what it was given before it returns, whatever becomes of that later", async () => {
  for (const [name, call] of each) {
    const { asked, options } = noted(),
      later = noted();
    const given = filled();
    const answer = call(createMail(options), given);
    assert.equal(asked.length, 1, name);
    empty(given);
    await answer;
    await call(createMail(later.options), filled());
    assert.deepEqual(asked, later.asked, name);
  }
  const { asked, options } = noted(),
    given = filled();
  const saving = createMail(options).account("a").drafts.save(given.draft);
  empty(given);
  await saving;
  assert.deepEqual(JSON.parse(String(must(asked[0]).body)), filled().draft);
});

test("whatever goes wrong before there is a request rejects, and throws nothing at the caller", async () => {
  const broken = createMail({
    fetch: () => {
      throw new RangeError("No network here.");
    },
  });
  for (const [name, call] of each) {
    const answer = call(broken, filled());
    await assert.rejects(answer, { name: "RangeError", message: "No network here." }, name);
  }
  const { asked, options } = noted(),
    mail = createMail(options);
  const { query, draft } = filled();
  Object.assign(query, { self: query });
  Object.assign(draft, { self: draft });
  const answers = [mail.search(query), mail.account("a").drafts.save(draft)];
  for (const answer of answers) await assert.rejects(answer, /circular/);
  assert.equal(asked.length, 0);
  vi.stubGlobal("fetch", undefined);
  const without = createMail().overview();
  await assert.rejects(without, TypeError);
});

test("an effect asks when it runs, with what its input is then, and again each time", async () => {
  const { asked, options } = noted();
  const { draft } = filled();
  const save = effectMail(options).account("a").drafts.save(draft);
  assert.equal(asked.length, 0);
  draft.subject = "Later";
  await Effect.runPromise(save);
  draft.subject = "Last";
  await Effect.runPromise(save);
  assert.deepEqual(
    asked.map(({ body }) => JSON.parse(String(body)).subject),
    ["Later", "Last"],
  );
});

test("an answer that is not from Agent Mail says so, and has no code", async () => {
  const proxy = [
    null,
    "Bad gateway",
    { error: "Bad gateway" },
    { code: 502, message: "Bad gateway" },
  ];
  for (const answer of proxy) {
    const fetch = async () => Response.json(answer, { status: 502 });
    await assert.rejects(createMail({ baseUrl: origin, fetch }).overview(), {
      name: "Error",
      message: "The answer is not from Agent Mail.",
      code: "",
      status: 502,
    });
  }
  const fetch = async () =>
    Response.json({ code: "missing", message: "Not found." }, { status: 404 });
  await assert.rejects(createMail({ baseUrl: origin, fetch }).overview(), {
    message: "Not found.",
    code: "missing",
    status: 404,
  });
});
