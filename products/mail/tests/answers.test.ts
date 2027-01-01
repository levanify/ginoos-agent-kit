// What the server says to every wrong input and to every odd request, word for word. The answers in
// tests/fixtures/answers.json were given by version 0.2.0. `SAVE_ANSWERS=1` writes them again: look at each difference.

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { client, fake, input, origin, setup } from "./helpers.ts";

type Answer = { status: number; body: unknown; headers?: Record<string, string> };
const file = "tests/fixtures/answers.json";
/** Each answer with the requests that get it. */
const kept: { answer: Answer; to: string[] }[] = JSON.parse(readFileSync(file, "utf8"));
const expected = new Map(
  kept.flatMap(({ answer, to }) => to.map((name) => [name, answer] as const)),
);
const saving = !!process.env.SAVE_ANSWERS;
function same(name: string, answer: Answer) {
  if (saving) expected.set(name, answer);
  else assert.deepEqual(answer, expected.get(name), name);
}
function save() {
  if (!saving) return;
  const groups = Map.groupBy(expected, ([, answer]) => JSON.stringify(answer));
  const rows = [...groups].map(([answer, names]) =>
    JSON.stringify({ answer: JSON.parse(answer), to: names.map(([name]) => name) }),
  );
  writeFileSync(file, "[\n" + rows.join(",\n") + "\n]\n");
}

const long = (n: number) => "x".repeat(n);
/** Shown in the name of a case in place of a long text. */
const told = (value: unknown) =>
  value === undefined
    ? "nothing"
    : JSON.stringify(value).replace(/x{40,}/g, (s) => s.length + " x");
const wrong = [
  undefined,
  null,
  0,
  1.5,
  -1,
  "",
  "..",
  "a\nb",
  "a\0b",
  long(999),
  long(1025),
  true,
  [],
  {},
  ["a"],
];
/** The same value with something else in one place, for every place. */
function* variants(value: unknown, path: string[] = []): Generator<[string, unknown]> {
  for (const other of wrong) yield [path.join(".") + " = " + told(other), other];
  if (Array.isArray(value))
    for (const [i, one] of value.entries())
      for (const [name, other] of variants(one, [...path, String(i)]))
        yield [name, value.with(i, other)];
  else if (value && typeof value === "object") {
    for (const [key, one] of Object.entries(value))
      for (const [name, other] of variants(one, [...path, key]))
        yield [name, { ...value, [key]: other }];
    yield [[...path, "surprise"].join(".") + " = 1", { ...value, surprise: 1 }];
  }
}
/** The names of what is in an answer, because its values differ each time. */
const shape = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.slice(0, 1).map(shape)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, one]) => [key, shape(one)]),
        )
      : typeof value;

const inside = { ...input, draftId: "none", revision: "r", parent: "p", html: "<b>Hi</b>" };
const copyOf = { id: "i", thread: "t", references: ["<a@example.com>"] };
const part = {
  name: "a.txt",
  type: "text/plain",
  size: 5,
  data: "SGVsbG8=",
  remoteId: "r",
  cid: "c",
};
const query = {
  folder: "inbox",
  tag: "Team",
  q: "a",
  from: "b",
  to: "c",
  subject: "d",
  after: 1,
  before: 2,
  unread: true,
  files: false,
  limit: 3,
};
/** A right input for each address. `:id` is an account, and nothing is there that a right one could change. */
const right: [path: string, body: unknown][] = [
  ["connect", { provider: "gmail", organization: "none" }],
  ["connect", { provider: "gmail", accountId: "none" }],
  ["find", { term: "retreat", accountId: "none" }],
  ["search", query],
  ["search", { accountId: "none", cursor: "none" }],
  [":id/settings", { name: "Work", signature: "Alex" }],
  [":id/open", { messageId: "none" }],
  [":id/thread", { thread: "none" }],
  [
    ":id/draft",
    { ...inside, copyOf, cc: ["a@example.com"], bcc: ["b@example.com"], files: [part] },
  ],
  [":id/discard", { draftId: "none", revision: "r" }],
  [":id/send", { draftId: "none", revision: "r", key: "k" }],
  [":id/status", { key: "none" }],
  [":id/update", { ids: ["none"], action: { type: "undo", folder: "trash" } }],
  [":id/update", { ids: ["none"], action: { type: "read", value: true } }],
  [":id/update", { ids: ["none"], action: { type: "archive" } }],
  [":id/update", { ids: ["none"], action: { type: "move", id: "Team" } }],
  [":id/update", { ids: ["none"], action: { type: "tag", id: "Team", value: true } }],
];
const headers = { "x-mail-client": "1", "content-type": "application/json" };

test("every wrong input gets the same answer as before", async () => {
  const { app, a, one } = await setup({ gmail: client });
  for (const [i, [path, body]] of right.entries())
    for (const [name, other] of variants(body)) {
      const url = origin + "/api/" + path.replace(":id", a.id);
      const res = await app.request(url, {
        method: "POST",
        headers: { ...headers, cookie: one.cookie + "; mailBrowser=b" },
        body: JSON.stringify(other) ?? "",
      });
      const said: unknown = await res.json();
      const answer = { status: res.status, body: res.status < 400 ? shape(said) : said };
      same([i, "POST", path, name].join(" "), answer);
    }
  save();
});

const addresses = [
  "a@example.com",
  "A.b+c@sub.example.co",
  "o'neil@example.com",
  "a_b-c@example.com",
  "a@b",
  "a@b.c",
  "a@b.co",
  ".a@example.com",
  "a.@example.com",
  "a..b@example.com",
  "a@-example.com",
  "a@example-.com",
  "a@example.com.",
  "a@exa_mple.com",
  "a b@example.com",
  " a@example.com",
  "a@example.com ",
  '"a b"@example.com',
  "a@[127.0.0.1]",
  "a@127.0.0.1",
  "Name <a@example.com>",
  "ä@example.com",
  "a@exämple.com",
  "a@example.c0m",
  "a@example.com\r\nBcc: b@example.com",
  "a!#$%&*/=?^`{|}~@example.com",
  long(980) + "@example.com",
];
test("the same addresses are right and wrong as before", async () => {
  const { app, a, one } = await setup();
  for (const address of addresses) {
    const res = await app.request(origin + "/api/" + a.id + "/draft", {
      method: "POST",
      headers: { ...headers, cookie: one.cookie },
      body: JSON.stringify({ ...inside, to: [address] }),
    });
    same("to " + told(address), { status: res.status, body: await res.json() });
  }
  save();
});

test("every odd request gets the same answer and the same headers as before", async () => {
  const f = await fake("outlook", () => new Response(null, { status: 500 }), {
    google: { topic: "t", subscription: "s", serviceAccount: "a" },
    microsoft: true,
  });
  const cookie = f.one.cookie + "; mailBrowser=b",
    id = f.a.id;
  const requests: [name: string, path: string, init: RequestInit][] = [];
  const ask = (path: string, init: RequestInit = {}, name = "") =>
    requests.push([name, path, init]);
  for (const method of ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])
    for (const path of [
      "/",
      "/app.js",
      "/api/overview",
      "/api/search",
      "/api/:id/open",
      "/hooks/outlook",
      "/oauth/gmail",
      "/none",
      "/mcp",
    ])
      ask(path, { method, headers: { ...headers, cookie } });
  for (const path of [
    "/api",
    "/api/",
    "/api/:id",
    "/api/:id/",
    "/api/:id/none",
    "/api/:id/open/more",
    "/api/:id/op%65n",
    "/api/%2e%2e/open",
    "/api/none/open",
    "/api//open",
    "//api/overview",
    "/API/overview",
    "/api/overview/",
    "/app.css/",
    "/%61pp.css",
    "/oauth/other",
  ]) {
    ask(path, { method: "POST", headers: { ...headers, cookie }, body: '{"messageId":"m"}' });
    ask(path, { headers: { ...headers, cookie } });
  }
  for (const body of [
    "",
    "null",
    "[]",
    "1",
    "not JSON",
    '{"messageId":"m"',
    '\ufeff{"messageId":"m"}',
  ])
    for (const path of ["/api/:id/open", "/api/search", "/hooks/outlook"])
      ask(path, { method: "POST", headers: { ...headers, cookie }, body }, told(body));
  for (const [name, some] of Object.entries({
    "no cookie": { ...headers },
    "nobody known": { ...headers, cookie: "other=1" },
    "no client header": { cookie },
    "another site": { ...headers, cookie, "sec-fetch-site": "cross-site" },
    "another site, nobody": { "sec-fetch-site": "cross-site" },
    "another origin": { ...headers, cookie, origin: "https://evil.example" },
    "the same site": { ...headers, cookie, "sec-fetch-site": "same-site", origin },
    "text instead of JSON": { ...headers, "content-type": "text/plain", cookie },
  }))
    for (const [method, path] of [
      ["GET", "/"],
      ["GET", "/app.js"],
      ["GET", "/none"],
      ["GET", "/api/overview"],
      ["POST", "/api/search"],
      ["GET", "/api/none"],
      ["GET", "/oauth/gmail"],
    ] as const)
      ask(path, { method, headers: some, ...(method === "POST" && { body: "{}" }) }, name);
  for (const [path, size] of [
    ["/api/search", 39000001],
    ["/api/none", 39000001],
    ["/hooks/outlook", 1000001],
    ["/hooks/none", 1000001],
    ["/none", 39000001],
  ] as const) {
    const big = { ...headers, cookie, "content-length": String(size) };
    ask(path, { method: "POST", headers: big, body: "{}" }, size + " bytes");
  }
  ask("/hooks/outlook?validationToken=a%20b", { method: "POST" });
  ask("/hooks/outlook?validationToken=a%20b", {});
  ask("/hooks/gmail", { method: "POST", body: "{}" });
  for (const [name, path, init] of requests) {
    const res = await f.app.request(origin + path.replace(":id", id), init);
    const text = (await res.text()).replaceAll(id, ":id");
    const type = res.headers.get("content-type") ?? "";
    // The page and its script change with every build. Its other tests look at them.
    const body = /html|css|javascript/.test(type) && text.length > 300 ? "long" : text;
    const sent = Object.fromEntries(
      [...res.headers].map(([key, value]) => [
        key,
        value.replace(/mailBrowser=[^;]+/, "mailBrowser=new"),
      ]),
    );
    const about = [init.method ?? "GET", path, name].filter(Boolean).join(" ");
    same(about, { status: res.status, headers: sent, body: body && json(body) });
  }
  save();
});
function json(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && "items" in value ? shape(value) : value;
  } catch {
    return text;
  }
}
