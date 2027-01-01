// What Agent Mail promises to the person whose mail it holds. Each test covers every operation or
// every kind of failure, so that a new one is covered too.

import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test, type TestContext } from "node:test";
import { parse } from "yaml";
import { safe } from "../src/content.ts";
import type { Detail, Message, Overview, Submission } from "../src/sdk.ts";
import {
  client,
  fake,
  grant,
  input,
  inputs,
  key,
  must,
  origin,
  post,
  setup,
  person,
} from "./helpers.ts";
import { backgroundSync } from "./promised.ts";
import { operation, Service } from "./promised.ts";
import { Store } from "./promised.ts";

test("nothing answers without a signed-in person, and an outage of Agent Access lets nobody in", async () => {
  const { app, a, people, one } = await setup();
  const paths = ["connect", "find", "search", ...operation.options.map((op) => a.id + "/" + op)];
  const agent = "Bearer " + people.allow(one.id);
  const status = async (path: string, headers: Record<string, string>) =>
    (await app.request(origin + "/api/" + path, post({}, headers))).status;
  for (const path of paths) {
    assert.equal(await status(path, {}), 401, path);
    // Mail has no tools for AI. A token that Agent Access gave to an agent opens nothing.
    assert.equal(await status(path, { authorization: agent }), 401, path);
  }
  people.away = true;
  for (const path of paths) assert.equal(await status(path, { cookie: one.cookie }), 500, path);
  people.away = false;
  assert.equal(await status("search", { cookie: one.cookie }), 200);
});

test("nothing takes the parts of Effect that talk to models", () => {
  const files = ["src", "web", "evals", "scripts"].flatMap((folder) =>
    readdirSync(folder, { recursive: true }).map((name) => join(folder, String(name))),
  );
  const code = files.filter((name) => /\.(ts|tsx|mjs)$/.test(name));
  assert.ok(code.length > 30);
  const talks = /['"](effect\/ai|@effect\/ai|effect\/unstable\/ai)[/'"-]/;
  assert.deepEqual(
    code.filter((name) => talks.test(readFileSync(name, "utf8"))),
    [],
    "Mail has no tools for AI, because of Google's rules on AI access to mail. See AGENTS.md.",
  );
});
type Needs = Record<string, string>;
type Kind = "dependencies" | "devDependencies" | "optionalDependencies";
interface Lock {
  importers: Record<string, { [kind in Kind]?: Record<string, { version: string }> }>;
  snapshots: Record<string, { dependencies?: Needs; optionalDependencies?: Needs }>;
}
/** What a package of this repository wants from whoever installs it. The lockfile does not say that. */
const peersOf = (folder: string): string[] =>
  Object.keys(
    JSON.parse(readFileSync(join("../..", folder, "package.json"), "utf8")).peerDependencies ?? {},
  );
/**
 * What a folder gets from the lockfile, which the whole repository shares: packages by name, and other folders. Of
 * another folder it gets what a user would: not what only the development of that one needs.
 */
function given(lock: Lock, start: string, peers = peersOf) {
  const names = new Set<string>();
  const folders = new Set<string>();
  const seen = new Set<string>();
  const takes = (name: string, version: string, from: string) => {
    names.add(name);
    if (version.startsWith("link:")) return enters(join(from, version.slice("link:".length)));
    const key = lock.snapshots[version] ? version : name + "@" + version;
    if (seen.has(key)) return;
    seen.add(key);
    // A package can be installed under another name.
    names.add(key.slice(0, key.indexOf("@", 1)));
    const { dependencies, optionalDependencies } = must(lock.snapshots[key]);
    for (const [next, wanted] of Object.entries({ ...dependencies, ...optionalDependencies }))
      takes(next, wanted, from);
  };
  const enters = (folder: string) => {
    if (folders.has(folder)) return;
    folders.add(folder);
    const {
      dependencies,
      devDependencies = {},
      optionalDependencies,
    } = must(lock.importers[folder]);
    const wanted = folder === start ? [] : peers(folder);
    for (const name of wanted) names.add(name);
    const ours = Object.entries(devDependencies).filter(
      ([name]) => folder === start || wanted.includes(name),
    );
    for (const kind of [dependencies, Object.fromEntries(ours), optionalDependencies])
      for (const [name, { version }] of Object.entries(kind ?? {})) takes(name, version, folder);
  };
  enters(start);
  return { names: [...names], folders: [...folders] };
}
const forbidden =
  /mcp|modelcontextprotocol|^@agent-kit\/|^agent-kit|^openai$|^@openai\/|^@anthropic-ai\/|^@google\/genai$|^ai$|^@ai-sdk\/|^@effect\/ai|langchain/;
const lockfile = (): Lock => parse(readFileSync("../../pnpm-lock.yaml", "utf8"));
test("there is no MCP address, and no package for MCP or for models", async () => {
  const { app, one } = await setup();
  assert.equal((await app.request(origin + "/mcp", post({}, { cookie: one.cookie }))).status, 404);
  const { names, folders } = given(lockfile(), "products/mail");
  assert.ok(names.includes("effect") && names.includes("mailparser") && names.includes("pg"));
  assert.deepEqual(folders.sort(), [
    "packages/database",
    "products/access/packages/client",
    "products/mail",
  ]);
  assert.deepEqual(
    names.filter((name) => forbidden.test(name)),
    // It stores what Mail keeps, and has nothing for MCP or models.
    ["@agent-kit/database"],
    "Mail stays outside Agent Kit, because of Google's rules on AI access to mail. See AGENTS.md.",
  );
});

test("a package for MCP is found on every way on which Mail would get it", () => {
  const sdk = "@modelcontextprotocol/sdk";
  const { version } = must(lockfile().importers["packages/product"]?.devDependencies?.[sdk]);
  const wrong: [name: string, version: (folder: string) => string][] = [
    [sdk, () => version],
    ["@agent-kit/product", (folder) => "link:" + relative(folder, "packages/product")],
  ];
  const ways: [folder: string, kind: Kind][] = [
    ["products/mail", "dependencies"],
    ["products/mail", "devDependencies"],
    ["products/mail", "optionalDependencies"],
    ["packages/database", "dependencies"],
    ["packages/database", "optionalDependencies"],
    ["products/access/packages/client", "dependencies"],
  ];
  for (const [name, at] of wrong) {
    for (const [folder, kind] of ways) {
      const lock = lockfile();
      const importer = must(lock.importers[folder]);
      importer[kind] = { ...importer[kind], [name]: { version: at(folder) } };
      assert.ok(
        given(lock, "products/mail").names.includes(name),
        name + " in " + kind + " of " + folder,
      );
    }
    assert.match(name, forbidden);
    const asPeer = given(lockfile(), "products/mail", (folder) => [...peersOf(folder), name]);
    assert.ok(asPeer.names.includes(name), name + " as a peer");
  }
  // Another package can bring it along.
  const lock = lockfile();
  const [pg] = Object.keys(lock.snapshots).filter((key) => key.startsWith("pg@"));
  const brings = must(lock.snapshots[must(pg)]);
  brings.dependencies = { ...brings.dependencies, [sdk]: version };
  assert.ok(given(lock, "products/mail").names.includes(sdk));
});

/** Everything that the process prints while the test runs. */
function printed(t: TestContext) {
  const lines: string[] = [];
  for (const name of ["log", "info", "warn", "error", "debug"] as const)
    t.mock.method(
      console,
      name,
      (...args: unknown[]) => void lines.push(args.map(String).join(" ")),
    );
  return lines;
}
// The first is short and comes first, because an error of JSON.parse quotes only a few characters.
const secrets = [
  "Body4711",
  "stranger@private.example",
  grant.access,
  grant.refresh,
  client.secret,
];
const leaked = secrets.join(" ");
const failures: Record<string, () => Response> = {
  "an error page": () => new Response(leaked, { status: 400 }),
  "an outage": () => Response.json({ error: { message: leaked } }, { status: 503 }),
  "a quota error": () => new Response("rateLimit " + leaked, { status: 403 }),
  "text that is not JSON": () => new Response(leaked),
  "JSON of another shape": () =>
    Response.json({ [leaked]: leaked, value: [{ id: { leaked } }], messages: leaked }),
  "a broken connection": () => {
    throw new Error("connect failed: " + leaked);
  },
};
for (const provider of ["gmail", "outlook"] as const)
  for (const [name, answer] of Object.entries(failures))
    test(
      provider +
        " fails with " +
        name +
        ": no error, log or account repeats mail, addresses or tokens",
      async (t) => {
        const lines = printed(t);
        let status = 0;
        for (const [op, body] of Object.entries(inputs("m", "r", "t"))) {
          const { app, db, a, one, who } = await fake(provider, answer);
          const row = {
            ...input,
            accountId: a.id,
            id: "m",
            thread: "t",
            revision: "r",
            date: 1,
            preview: "",
          };
          const empty = { from: { email: "" }, to: [], cc: [], bcc: [], replyTo: [], tags: [] };
          await db.put(a, {
            ...row,
            ...empty,
            folder: "inbox",
            unread: true,
            starred: false,
            hasFiles: false,
          });
          const res = await app.request(
            origin + "/api/" + a.id + "/" + op,
            post(body, { cookie: one.cookie }),
          );
          const text = await res.text();
          status = Math.max(status, res.status);
          const error = (await db.accounts(who))[0]?.error ?? "";
          for (const secret of secrets)
            for (const place of [text, error, ...lines])
              assert.ok(!place.includes(secret), op + " repeats " + secret);
        }
        assert.ok(status >= 400, "The provider failed, and no operation said so.");
      },
    );

test("the owner does get the mail, but no secret of the account", async () => {
  const { sdk, box } = await fake("outlook", () =>
    Response.json({ id: "m", subject: "Hi", body: { contentType: "text", content: secrets[0] } }),
  );
  assert.equal((await box.open("m")).text, secrets[0]);
  const overview: Overview = await sdk.overview();
  const allowed = "aliases collections demo email id name partial provider signature synced";
  assert.equal(Object.keys(must(overview.accounts[0])).sort().join(" "), allowed);
});

test("an unreadable answer to a send stays uncertain and is not sent again", async () => {
  let sends = 0;
  const { box, db, a } = await fake("gmail", (path) => {
    if (path === "/drafts/send") {
      sends++;
      return new Response("accepted, but not JSON");
    }
    if (path.startsWith("/drafts/d?"))
      return Response.json({
        message: {
          id: "v1",
          threadId: "t",
          labelIds: ["DRAFT"],
          raw: rawDraft,
          payload: { headers: from },
        },
      });
    return new Response(null, { status: 404 });
  });
  const from = [{ name: "From", value: input.from }];
  const rawDraft = Buffer.from(
    "From: " + input.from + "\r\nTo: person@example.com\r\n\r\nHi",
  ).toString("base64url");
  assert.equal((await box.send("d", "v1", "key")).state, "checking");
  assert.equal((await box.send("d", "v1", "key")).state, "checking");
  await assert.rejects(box.send("d", "v1", "another key"), /Already submitted/);
  assert.equal(sends, 1);
  assert.equal((await db.pending(a)).length, 1);
});

test("an expired token is renewed for a read, and never repeats a write", async () => {
  const seen: string[] = [];
  const { box } = await fake("gmail", (path, init) => {
    if (path === "/token") return Response.json({ access_token: "fresh", expires_in: 3600 });
    seen.push((init.method ?? "GET") + " " + path.split("?")[0]);
    return new Response(null, { status: 401 });
  });
  await assert.rejects(box.open("m"), /Reconnect/);
  assert.deepEqual(seen, ["GET /messages/m", "GET /messages/m"]);
  seen.length = 0;
  await assert.rejects(box.drafts.save(input));
  assert.deepEqual(seen, ["POST /drafts"]);
});

test("a link in an answer never takes the token out of the mailbox of its owner", async () => {
  const mailbox = {
    gmail: "https://gmail.googleapis.com/gmail/v1/users/me/",
    outlook: "https://graph.microsoft.com/v1.0/me/",
  };
  for (const provider of ["gmail", "outlook"] as const) {
    const { api, calls } = await fake(provider, () => new Response(""));
    const { host, pathname } = new URL(mailbox[provider]);
    for (const link of [
      "https://evil.example" + pathname + "messages",
      "https://" + host + ".evil.example" + pathname + "messages",
      "https://" + host + "@evil.example" + pathname + "messages",
      "https://user:word@" + host + pathname + "messages",
      "https://" + host + ":8443" + pathname + "messages",
      "https://" + host + pathname + "../other/messages",
      "https://" + host + pathname + "%2e%2e/other/messages",
      "https://" + host + "/v1.0/subscriptions/../users/other/messages",
      "/../other/messages",
    ])
      await assert.rejects(api.request(link), /Invalid provider continuation/, link);
    assert.equal(calls.length, 0);
    await api.request(mailbox[provider] + "messages?page=2");
    assert.equal(calls.length, 1);
  }
});

test("every poll looks for mail, however long the sync before it took", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let syncs = 0;
  const { mail, people } = await fake("gmail", (path) => {
    if (path.startsWith("/messages?")) t.mock.timers.setTime(Date.now() + 20000);
    if (path === "/labels") syncs++;
    return Response.json({ historyId: "1" });
  });
  const { poll } = await backgroundSync(mail, people);
  const began = Date.now();
  for (let minute = 0; minute < 5; minute++) {
    t.mock.timers.setTime(began + minute * 60000);
    for (const a of await mail.db.accounts()) await mail.db.change(a, { checkpoints: {} });
    await poll();
  }
  assert.equal(syncs, 5);
});

test("a background sync asks first whether the owner of the account still exists", async () => {
  const { mail, people, one, calls } = await fake(
    "gmail",
    () => new Response(null, { status: 500 }),
  );
  const { poll } = await backgroundSync(mail, people);
  people.away = true;
  await poll();
  assert.equal(calls.length, 0);
  people.away = false;
  await poll();
  assert.equal(calls.length, 1);
  people.remove(one.id);
  await poll();
  assert.equal(calls.length, 1);
});

const allowedTag =
  /^<(\/?(p|div|br|b|i|strong|em|ul|ol|li|blockquote|span|hr|table|tbody|thead|tr|td|th|h[1-4]|code|pre|u|s)( \/)?|\/a|a( (href="(https?:|mailto:)[^"]*"|target="_blank"|rel="noopener noreferrer nofollow"))*|img( (alt="[^"]*"|src="cid:[\w.@+-]+"))+ \/)>$/;
test("hostile HTML comes out as plain formatting, whatever it tries", () => {
  for (const html of [
    "<svg onload=alert(1)><script>alert(1)</script></svg>",
    '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
    '<iframe src="https://tracker.example" srcdoc="<script>alert(1)</script>"></iframe>',
    '<object data="x.swf"></object><embed src="x"><video src="https://tracker.example"></video>',
    '<base href="https://evil.example"><meta http-equiv="refresh" content="0;url=https://evil.example">',
    '<link rel="stylesheet" href="https://tracker.example/x.css"><style>@import "https://tracker.example"</style>',
    '<img src="https://tracker.example/pixel" srcset="https://tracker.example/2x 2x" alt="x">',
    '<img src="cid:ok" onerror="alert(1)" srcset="https://tracker.example/2x 2x">',
    '<a href="JaVaScRiPt:alert(1)">x</a><a href="java&#10;script:alert(1)">x</a><a href="data:text/html,x">x</a>',
    '<a href="https://ok.example" target="_self" onclick="alert(1)" ping="https://tracker.example">x</a>',
    '<a href="//tracker.example">x</a><form action="https://evil.example"><button>Sign in</button></form>',
    '<div style="background:url(https://tracker.example)" class="snack" id="root" background="https://t.example">x</div>',
    '<scr<script>ipt>alert(1)</scr</script>ipt><p title="</p><script>alert(1)</script>">x</p>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript><template><img src=x></template>',
  ])
    for (const tag of safe(html).match(/<[^>]*>/g) ?? []) assert.match(tag, allowedTag, html);
  assert.equal(
    safe('<p><b>Hi</b> <a href="https://ok.example">x</a><img src="cid:a" alt="b"></p>'),
    '<p><b>Hi</b> <a href="https://ok.example" target="_blank" rel="noopener noreferrer nofollow">x</a><img src="cid:a" alt="b" /></p>',
  );
});

test("the page may run only its own script and load nothing from elsewhere", async () => {
  const { app, one } = await setup();
  const res = await app.request(origin + "/", { headers: { cookie: one.cookie } });
  const policy = must(res.headers.get("content-security-policy")).split("; ");
  assert.ok(policy.includes("default-src 'self'"));
  assert.ok(policy.includes("img-src data: blob:"));
  assert.ok(policy.includes("frame-ancestors 'none'"));
  assert.ok(!policy.some((p) => p.startsWith("script-src")));
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("a database of the first release still opens, and every operation works on what it holds", async () => {
  const folder = mkdtempSync(join(tmpdir(), "agent-mail-")),
    path = join(folder, "mail.sqlite");
  copyFileSync("tests/fixtures/first-database.db", path);
  try {
    const db = await Store.open({ url: path, key }),
      live = await db.account(person("me"), "live");
    assert.equal(live.grant?.refresh, "mock-refresh");
    assert.deepEqual(live.checkpoints, { history: "100", complete: "1" });
    assert.equal((await db.list(live))[0]?.subject, "Kept summary");
    assert.equal((await db.pending(live))[0]?.messageId, "s9");
    const mail = new Service(db, { origin, clients: {} });
    const { id, revision, thread } = await db.get(await db.account(person("me"), "demo"), "d1");
    const old = inputs(id, revision, thread);
    const run = (op: keyof typeof old, body: unknown = old[op]) =>
      mail.run(person("me"), "demo", op, body);
    await run("sync");
    await run("settings");
    assert.equal(((await run("open")) as Detail).text, "Body");
    assert.equal(((await run("thread")) as Message[]).length, 1);
    const draft = {
      ...input,
      from: must((await db.account(person("me"), "demo")).aliases[0]),
      draftId: id,
      revision,
    };
    const saved = (await run("draft", draft)) as Detail;
    const sent = (await run("send", { ...old.send, revision: saved.revision })) as Submission;
    assert.equal(sent.state, "sent");
    assert.deepEqual(await run("status"), sent);
    assert.deepEqual(await run("update", { ...old.update, ids: [sent.messageId] }), [
      { id: sent.messageId },
    ]);
    const next = (await run("draft", {
      ...draft,
      draftId: undefined,
      revision: undefined,
    })) as Detail;
    await run("discard", { draftId: next.id, revision: next.revision });
    await run("disconnect");
    assert.deepEqual(
      (await db.accounts(person("me"))).map((a) => a.id),
      ["live"],
    );
    await db.remove(live);
    const again = await mail.attach(person("me"), "gmail", {
      email: live.email,
      grant: must(live.grant),
    });
    await assert.rejects(
      db.reserve(again, { ...old.send, draftId: "d9", id: "k2", state: "checking" }),
      {
        code: "duplicate",
      },
    );
    await db.close();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test("reconnecting a mailbox keeps its new access while a sync with the old one still runs", async () => {
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  const { mail, box, db, a, app, one, who } = await fake("gmail", async (path) => {
    if (path === "/token")
      return Response.json({
        access_token: "new-access",
        refresh_token: "new-refresh",
        expires_in: 3600,
      });
    if (path === "/oauth2/v2/userinfo")
      return Response.json({ id: grant.subject, email: input.from });
    await held;
    return new Response(null, { status: 500 });
  });
  const running = box.sync().catch(() => {});
  const root = await app.request(origin + "/", { headers: { cookie: one.cookie } });
  const cookie = one.cookie + "; " + must(root.headers.get("set-cookie")).split(";")[0];
  const connect = await app.request(
    origin + "/api/connect",
    post({ provider: "gmail" }, { cookie }),
  );
  const state = new URL(((await connect.json()) as { url: string }).url).searchParams.get("state");
  const callback = app.request(origin + "/oauth/gmail?code=ok&state=" + state, {
    headers: { cookie },
  });
  setTimeout(release, 50);
  assert.match(must((await callback).headers.get("location")), /connected=1/);
  await running;
  await mail.idle();
  assert.equal((await db.account(who, a.id)).grant?.refresh, "new-refresh");
  assert.equal((await db.accounts(who)).length, 1);
});
