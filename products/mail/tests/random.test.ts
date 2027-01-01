// Rules about input that nobody can list. Each holds for whatever fast-check invents, and a failure
// prints the smallest input that breaks it. The nightly run tries many more.

import assert from "node:assert/strict";
import { test } from "node:test";
import * as fc from "fast-check";
import { escapeText, plain, safe } from "../src/content.ts";
import type { Message } from "../src/sdk.ts";
import { fake, input, must, runs, setup, finished } from "./helpers.ts";
import { mime, readMime } from "./promised.ts";

const many = { numRuns: runs };
/** Text with the characters that HTML, headers and addresses treat in their own way. */
const text = fc
  .array(
    fc.oneof(
      fc.constantFrom("<", ">", "&", "&lt;", "&amp;", '"', "'", "\n", " ", "é", "会", "😀"),
      fc.string(),
    ),
  )
  .map((parts) => parts.join(""));
// biome-ignore lint/suspicious/noControlCharactersInRegex: These are the characters that mail cannot carry.
const writable = text.map((s) => s.replace(/[\u0000-\u0009\u000b-\u001f\u007f\ufeff]/g, ""));

test("text that becomes HTML and text again is the same text", async () => {
  await fc.assert(
    fc.property(writable, (s) => assert.equal(plain(escapeText(s)), s)),
    many,
  );
});

const pieces = [
  "<script>",
  "</script>",
  "<img src=",
  "x onerror=alert(1)>",
  '"cid:a">',
  "<a href=",
  '"javascript:alert(1)"',
  '"https://t.example"',
  ">",
  "<",
  "/>",
  "<!--",
  "-->",
  "<svg onload=alert(1)>",
  "<style>",
  "</style>",
  '<p title="',
  '"',
  "'",
  "`",
  "<iframe srcdoc=",
  "<math>",
  "<template>",
  "&#106;avascript:",
  "&lt;",
  'style="x:url(//t.example)"',
  "<noscript>",
  "</noscript>",
  "<textarea>",
  "</textarea>",
  "<b>",
  "</b>",
  "\u0000",
  "\n",
  " ",
  "<![CDATA[",
  "]]>",
];
test("whatever a message is made of, only plain formatting is left, and cleaning again changes nothing", async () => {
  const tag =
    /^<(\/?[a-z][a-z0-9]*( \/)?|a( (href="[^"<>]*"|target="_blank"|rel="noopener noreferrer nofollow"))*|img( (alt="[^"<>]*"|src="cid:[\w.@+-]+"))+ \/)>$/;
  const dangerous =
    /<\/?(script|style|iframe|svg|math|form|base|link|meta|object|embed|template|textarea|noscript)/i;
  await fc.assert(
    fc.property(
      fc.array(fc.oneof(fc.constantFrom(...pieces), text), { maxLength: 25 }),
      (parts) => {
        const clean = safe(parts.join(""));
        for (const found of clean.match(/<[^>]*>?/g) ?? []) assert.match(found, tag);
        assert.doesNotMatch(clean, dangerous);
        for (const [, href] of clean.matchAll(/ href="([^"]*)"/g)) {
          const url = URL.parse(must(href).replaceAll("&amp;", "&"), "https://mail.example");
          if (url) assert.match(url.protocol, /^(https?|mailto):$/);
        }
        assert.equal(safe(clean), clean);
      },
    ),
    many,
  );
});

const address = fc
  .tuple(fc.stringMatching(/^[a-z0-9]{1,12}$/), fc.stringMatching(/^[a-z0-9]{1,12}$/))
  .map(([name, host]) => name + "@" + host + ".example");
const people = fc.uniqueArray(address, { maxLength: 5 });
const file = fc.record({
  // A header line may be folded at a space, so several in a row are not kept.
  name: fc.stringMatching(/^([\wé会-]{1,9} ){0,3}\w\.txt$/),
  type: fc.constantFrom("text/plain", "application/pdf", "application/octet-stream"),
  data: fc.uint8Array({ maxLength: 200 }).map((b) => Buffer.from(b)),
});
test("a message that is written as MIME is read as the same message", async () => {
  const words = writable.map((s) => s.replace(/\s+/g, " ").trim());
  const draft = fc.record({
    to: people,
    cc: people,
    bcc: people,
    subject: words,
    text: writable,
    files: fc.array(file, { maxLength: 3 }),
  });
  await fc.assert(
    fc.asyncProperty(draft, async (d) => {
      const files = d.files.map((f) => ({
        ...f,
        size: f.data.length,
        data: f.data.toString("base64"),
      }));
      const read = await readMime(await mime({ ...input, ...d, files }));
      const emails = (list: { email: string }[]) => list.map((a) => a.email);
      assert.deepEqual([emails(read.to), emails(read.cc), emails(read.bcc)], [d.to, d.cc, d.bcc]);
      assert.equal(read.subject, d.subject);
      assert.equal(read.text.trimEnd(), d.text.trimEnd());
      assert.deepEqual(
        read.files.map(({ name, size, data }) => ({ name, size, data })),
        files.map(({ name, size, data }) => ({ name, size, data })),
      );
    }),
    many,
  );
});

test("the pages of a search hold every match once, the newest first, however they are cut", async () => {
  const { db, a, b, who, m } = await (async () => {
    const s = await setup();
    return { ...s, m: must((await s.db.list(s.a))[0]) };
  })();
  const mail = fc.uniqueArray(
    fc.record({
      id: fc.string({ minLength: 1, maxLength: 4 }),
      date: fc.nat(3),
      unread: fc.boolean(),
      second: fc.boolean(),
    }),
    { selector: (x) => x.id, maxLength: 30 },
  );
  await fc.assert(
    fc.asyncProperty(
      mail,
      fc.integer({ min: 1, max: 7 }),
      fc.boolean(),
      async (list, limit, unread) => {
        for (const account of [a, b])
          for (const old of await db.list(account)) await db.drop(account, old.id);
        for (const { second, ...x } of list) {
          const account = second ? b : a;
          await db.put(account, { ...m, ...x, accountId: account.id });
        }
        const found: Message[] = [];
        let cursor: string | undefined;
        do {
          const page = await db.search(who, { unread, limit, cursor });
          assert.ok(page.items.length <= limit);
          found.push(...page.items);
          assert.ok(found.length <= list.length, "The pages do not end.");
          cursor = page.next;
        } while (cursor);
        const wanted = list.filter((x) => !unread || x.unread);
        assert.deepEqual(found.map((x) => x.id).sort(), wanted.map((x) => x.id).sort());
        const dates = found.map((x) => x.date);
        assert.deepEqual(
          dates,
          dates.toSorted((x, y) => y - x),
        );
      },
    ),
    many,
  );
});

test("no id leads a request out of the mailbox, and none is asked for that the person did not name", async () => {
  const name = fc.oneof(
    fc.string({ minLength: 1, maxLength: 30 }),
    fc.constantFrom(
      ".",
      "..",
      "../..",
      "%2e%2e",
      "../../other/messages/1",
      "?a=b",
      "#a",
      "https://evil.example/x",
      "//evil.example",
    ),
  );
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom("gmail" as const, "outlook" as const),
      name,
      async (provider, id) => {
        const seen: string[] = [];
        const { mail, a, who, db } = await fake(
          provider,
          () => new Response(null, { status: 404 }),
        );
        mail.auth.config.fetch = async (url) => {
          seen.push(String(url));
          return new Response(null, { status: 404 });
        };
        for (const [op, body] of [
          ["open", { messageId: id }],
          ["thread", { thread: id }],
          ["discard", { draftId: id, revision: "r" }],
        ] as const)
          await assert.rejects(mail.run(who, a.id, op, body));
        for (const url of seen) {
          const { origin, pathname, hash } = new URL(url);
          const base =
            provider === "gmail"
              ? "https://gmail.googleapis.com/gmail/v1/users/me/"
              : "https://graph.microsoft.com/v1.0/me/";
          assert.ok((origin + pathname).startsWith(base) && !hash, url);
          const [kind, last, ...more] = pathname.slice(new URL(base).pathname.length).split("/");
          assert.ok(["messages", "threads", "drafts"].includes(must(kind)) && !more.length, url);
          if (last) assert.equal(decodeURIComponent(last), id);
        }
        finished(db);
      },
    ),
    many,
  );
});
