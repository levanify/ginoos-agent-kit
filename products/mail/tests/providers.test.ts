import assert from "node:assert/strict";
import { Effect } from "effect";
import { test } from "vitest";
import { isFromGoogle } from "../src/notifications.ts";
import type { MailError } from "../src/sdk.ts";
import { client, origin, grant, input, fake, header, must, store, whoOf } from "./helpers.ts";
import { Authorization, uploadToGraph, watchedBy } from "./promised.ts";
import { mime, readMime } from "./promised.ts";
const json = Response.json.bind(Response);
const status = (n: number) => new Response(null, { status: n });
for (const p of ["gmail", "outlook"] as const) {
  test(
    p + " OAuth binds state, provider, browser, PKCE, recipient identity and rejects replay",
    async () => {
      const auth = new Authorization(await store(), {
        origin,
        clients: { [p]: client },
        fetch: async (_url, init) => {
          if (init?.method === "POST") {
            const params = init.body as URLSearchParams;
            assert.ok(must(params.get("code_verifier")).length >= 43);
            assert.equal(params.get("redirect_uri"), origin + "/oauth/" + p);
            return json({ access_token: "access", refresh_token: "refresh", expires_in: 600 });
          }
          return json({ id: "hello", email: input.from });
        },
      });
      const start = async () => {
        const url = new URL((await auth.begin("one", p, "browser")).url);
        assert.equal(url.searchParams.get("code_challenge_method"), "S256");
        return new URL(origin + "/oauth/" + p + "?code=ok&state=" + url.searchParams.get("state"));
      };
      const url = await start();
      assert.equal((await auth.finish("one", p, "browser", url)).grant.subject, "hello");
      await assert.rejects(auth.finish("one", p, "browser", url));
      await assert.rejects(auth.finish("wrong", p, "browser", await start()));
      await assert.rejects(auth.finish("one", p, "wrong", await start()));
      await assert.rejects(
        auth.finish("one", p === "gmail" ? "outlook" : "gmail", "browser", await start()),
      );
      const denied = await start();
      denied.searchParams.delete("code");
      denied.searchParams.set("error", "access_denied");
      await assert.rejects(auth.finish("one", p, "browser", denied));
    },
  );
}
test("a provider that wants to be left alone says for how long in seconds or with a date", async () => {
  // A date in a header has whole seconds. It is that moment, however long everything before it took.
  const at = Math.ceil(Date.now() / 1000) * 1000 + 3600000;
  for (const [said, wait] of [
    ["30", 30000],
    [new Date(at).toUTCString(), undefined],
    [new Date(at - 7200000).toUTCString(), 60000],
    ["soon", 60000],
  ] as const) {
    const { a, api, db } = await fake("gmail", () =>
      json({}, { status: 429, headers: { "retry-after": said } }),
    );
    const before = Date.now();
    await assert.rejects(api.metadata("id"), /limit/);
    const after = Date.now(),
      until = must((await db.account(whoOf(a), a.id)).backoff);
    if (wait === undefined) assert.ok(Math.abs(until - at) < 2, said + " gave " + until);
    else
      assert.ok(
        until >= before + wait && until <= after + wait,
        said + " gave " + (until - before),
      );
  }
});
test("rotated refresh grant saved, origin checks, authorization failures and quota backoff", async () => {
  const { a, api, db, calls, mail } = await fake("gmail", (path, init) => {
    if (path === "/token")
      return json({ access_token: "new", refresh_token: "rotated", expires_in: 3600 });
    assert.equal(header(init, "Authorization"), "Bearer new");
    return new Response(null, { status: 429, headers: { "retry-after": "30" } });
  });
  a.grant = { ...grant, expires: 0 };
  await assert.rejects(api.request("https://elsewhere.example/messages"), /continuation/);
  assert.equal(calls.length, 0);
  await assert.rejects(api.metadata("id"), /limit/);
  const after = await db.account(whoOf(a), a.id);
  assert.equal(after.grant?.refresh, "rotated");
  assert.ok(must(after.backoff) > Date.now() + 25000);
  await assert.rejects(mail.sync(after), /cooldown/);
  await assert.rejects(
    mail.attach(whoOf(a), "gmail", {
      email: input.from,
      grant: { ...grant, subject: "different" },
      accountId: a.id,
    }),
    /original mailbox/,
  );
  const auth = new Authorization(db, {
    origin,
    clients: { outlook: client },
    fetch: async () => json({ scope: "User.Read Mail.ReadWrite", access_token: "token" }),
  });
  await assert.rejects(auth.exchange("outlook", {}), /Reconnect/);
});
const googleRow = (id: string, labels = ["INBOX", "UNREAD", "custom"]) => ({
  id,
  threadId: "t",
  labelIds: labels,
  internalDate: "12345",
  snippet: "snippet",
  payload: {
    headers: [
      { name: "From", value: "Maya <maya@example.com>" },
      { name: "To", value: input.from },
      { name: "Subject", value: "Subject" },
    ],
  },
});
test("Gmail history page replay, removal, aliases, expired checkpoint and rebuild", async () => {
  let mode = "start";
  const { box, a, db } = await fake("gmail", (path) => {
    if (path === "/labels")
      return json({ labels: [{ id: "custom", name: "Projects", type: "user" }] });
    if (path === "/profile") return json({ historyId: "100" });
    if (path === "/settings/sendAs")
      return json({
        sendAs: [
          { sendAsEmail: "approved@example.com", verificationStatus: "accepted" },
          { sendAsEmail: "pending@example.com", verificationStatus: "pending" },
        ],
      });
    if (path.startsWith("/history")) {
      if (mode === "expired") return status(404);
      if (mode === "change")
        return path.endsWith("more")
          ? json({ historyId: "102", history: [{ messages: [{ id: "2" }] }] })
          : json({
              historyId: "101",
              history: [{ messages: [{ id: "1" }, { id: "1" }] }],
              nextPageToken: "more",
            });
      return json({ historyId: "100" });
    }
    if (path.startsWith("/messages?")) return json({ messages: [{ id: "1" }] });
    if (path.startsWith("/messages/1"))
      return mode === "change" ? status(404) : json(googleRow("1"));
    if (path.startsWith("/messages/2")) return json(googleRow("2"));
    throw Error(path);
  });
  await box.sync();
  assert.equal((await db.list(a))[0]?.from.email, "maya@example.com");
  assert.deepEqual((await db.account(whoOf(a), a.id)).aliases, [
    input.from,
    "approved@example.com",
  ]);
  mode = "change";
  await box.sync();
  assert.equal((await db.account(whoOf(a), a.id)).checkpoints.history, "102");
  assert.deepEqual(
    (await db.list(a)).map((x) => x.id),
    ["2"],
  );
  mode = "expired";
  await box.sync();
  assert.deepEqual(
    (await db.list(a)).map((x) => x.id),
    ["1"],
  );
});
test("Gmail creates native threaded drafts, updates contained message IDs and sends only once", async () => {
  const parentRaw = await mime({ ...input, from: "sender@example.com", to: [input.from] });
  let raw = "",
    version = 0,
    sends = 0;
  const { a, db, box } = await fake("gmail", (path, init) => {
    if (path === "/messages/p?format=raw") return json({ ...googleRow("p"), raw: parentRaw });
    if (path === "/drafts" || init.method === "PUT") {
      const request = JSON.parse(String(init.body));
      assert.equal(request.message.threadId, "t");
      raw = request.message.raw;
      version++;
      return json({ id: "d" });
    }
    if (path === "/drafts/d?format=raw")
      return json({ id: "d", message: { ...googleRow("v" + version, ["DRAFT"]), raw } });
    if (path === "/drafts/send") {
      sends++;
      return json({ id: "sent" });
    }
    if (path === "/messages/sent?format=metadata") return json(googleRow("sent", ["SENT"]));
    throw Error(path);
  });
  const d = await box.drafts.save({ ...input, kind: "reply", parent: "p" });
  assert.equal(d.draftId, "d");
  assert.equal((await readMime(raw)).references[0], (await readMime(parentRaw)).internetId);
  const next = await box.drafts.save({
    ...input,
    draftId: "d",
    revision: d.revision,
    text: "Latest",
  });
  assert.equal(next.id, "v2");
  await assert.rejects(db.get(a, d.id));
  await assert.rejects(box.send("d", "v1", "wrong"), /changed/);
  const send = () => box.send("d", next.revision, "first");
  assert.equal((await send()).state, "sent");
  await send();
  assert.equal(sends, 1);
  assert.equal((await db.get(a, "sent")).folder, "sent");
});
test("Gmail archive is label removal and retains independent tags", async () => {
  const { api } = await fake("gmail", (path, init) => {
    if (path.endsWith("modify")) {
      assert.deepEqual(JSON.parse(String(init.body)), {
        addLabelIds: [],
        removeLabelIds: ["INBOX"],
      });
      return json({});
    }
    return json(googleRow("1", ["custom", "UNREAD"]));
  });
  const row = await api.update(await api.metadata("1"), { type: "archive" });
  assert.equal(row.folder, "archive");
  assert.ok(row.tags.includes("custom"));
  assert.ok(row.unread);
});
const graphRow = (props: Record<string, unknown> = {}) => ({
  id: "fixed",
  changeKey: "rev",
  conversationId: "conv",
  from: { emailAddress: { address: input.from } },
  toRecipients: [{ emailAddress: { address: input.to[0] } }],
  subject: "Hello",
  body: { contentType: "html", content: "<p>Hi</p>" },
  receivedDateTime: new Date().toISOString(),
  isDraft: true,
  parentFolderId: "draft",
  ...props,
});
test("Graph createReplyAll prepares a provider draft, preserves recipients and surfaces conflict on patch", async () => {
  let failed = false;
  const { box, calls } = await fake("outlook", (path, init) => {
    assert.match(header(init, "Prefer") ?? "", /ImmutableId/);
    if (path.startsWith("/messages/parent?"))
      return json(graphRow({ id: "parent", isDraft: false }));
    if (path.endsWith("/createReplyAll")) return json({ id: "fixed" });
    if (init.method === "PATCH") {
      assert.equal(header(init, "If-Match"), 'W/"rev"');
      assert.equal(JSON.parse(String(init.body)).toRecipients[0].emailAddress.address, input.to[0]);
      return failed ? status(412) : json(graphRow());
    }
    if (path.startsWith("/messages/fixed?")) return json(graphRow());
    throw Error(path);
  });
  const d = await box.drafts.save({ ...input, kind: "replyAll", parent: "parent" });
  assert.equal(d.id, "fixed");
  failed = true;
  await assert.rejects(
    box.drafts.save({ ...input, draftId: "fixed", revision: "rev" }),
    /Changed elsewhere/,
  );
  assert.equal(calls.filter((c) => c.init.method === "DELETE").length, 0);
});
for (const outcome of ["accepted", "timeout", "rejected"]) {
  test(
    "Graph " + outcome + " never repeats an ambiguous send and reconciles independently",
    async () => {
      let sends = 0,
        visible = false;
      const { box, a, db } = await fake("outlook", (path) => {
        if (path === "/messages/fixed/send") {
          sends++;
          if (outcome === "timeout") throw Error("socket lost");
          return status(outcome === "rejected" ? 400 : 202);
        }
        if (path.startsWith("/messages/fixed?")) {
          if (!sends) return json(graphRow());
          return visible ? json(graphRow({ isDraft: false, parentFolderId: "s" })) : status(404);
        }
        throw Error(path);
      });
      await db.change(a, { folders: { s: "sent" } });
      const send = () => box.send("fixed", "rev", "a");
      const [x, y] = await Promise.all([send(), send()]);
      assert.equal(
        x.state,
        outcome === "timeout" ? "checking" : outcome === "accepted" ? "submitted" : "rejected",
      );
      assert.deepEqual(x, y);
      visible = true;
      const result = await box.status("a");
      assert.equal(result.state, outcome === "rejected" ? "rejected" : "sent");
      assert.equal(sends, 1);
    },
  );
}
test("Graph delta resumes paging, handles moves in either order and recovers expired folders", async () => {
  let phase = 0;
  const next = (name: string) =>
    "https://graph.microsoft.com/v1.0/me/mailFolders/" +
    name +
    "/messages/delta?$deltatoken=" +
    phase;
  const { a, db, api } = await fake("outlook", (path, init) => {
    const f = must(path.split("/")[2]);
    assert.match(header(init, "Prefer") ?? "", /ImmutableId/);
    if (phase === 3 && f === "a") return status(410);
    const live = phase === 1 ? "b" : "a",
      row =
        f === live
          ? graphRow({ isDraft: false, parentFolderId: f, categories: ["Work"] })
          : { id: "fixed", "@removed": {} };
    return json({ value: [row], "@odata.deltaLink": next(f) });
  });
  a.folders = { a: "inbox", b: "archive" };
  a.checkpoints.settings = String(Date.now());
  for (phase = 0; phase < 3; phase++) {
    await api.sync();
    assert.equal((await db.list(a)).length, 1);
    assert.equal((await db.get(a, "fixed")).folder, phase === 1 ? "archive" : "inbox");
    assert.ok(a.collections.some((c) => c.name === "Work"));
  }
  await api.sync();
  assert.equal(a.checkpoints.a, undefined);
  assert.ok(a.partial);
});
test("Graph upload uses bounded ranges with no access token forwarded to upload URLs", async () => {
  const { mail, a, calls } = await fake("outlook", (path, init) => {
    if (path.includes("createUploadSession"))
      return json({ uploadUrl: "https://outlook.office.com/upload" });
    assert.equal(header(init, "Authorization"), null);
    return status(201);
  });
  const data = Buffer.alloc(3300000);
  await uploadToGraph(mail, a, "/messages/fixed", {
    name: "sample",
    type: "text/plain",
    size: data.length,
    data: data.toString("base64"),
  });
  assert.equal(calls.length, 3);
  assert.equal(header(must(calls[2]).init, "Content-Range"), "bytes 3276800-3299999/3300000");
});
test("search-provider queries remote body text with account-specific syntax", async () => {
  for (const provider of ["gmail", "outlook"] as const) {
    const { sdk, a, calls } = await fake(provider, (path) => {
      if (path.startsWith("/messages?"))
        return provider === "gmail"
          ? json({ messages: [{ id: "found" }], nextPageToken: "more" })
          : json({ value: [graphRow({ id: "found" })] });
      return json(googleRow("found"));
    });
    const page = await sdk.searchProvider("needle & more", a.id);
    assert.equal(page.items[0]?.id, "found");
    assert.equal(page.items[0]?.accountId, a.id);
    assert.match(must(calls[0]).path, /needle%20%26%20more/);
    if (provider === "gmail") assert.deepEqual(page.partial, [a.id]);
  }
});
test("push leases renew, use per-subscription state, and stop on disconnect", async () => {
  assert.equal(
    await Effect.runPromise(isFromGoogle("", "https://example.org", "push@example.org")),
    false,
  );
  for (const p of ["gmail", "outlook"] as const) {
    const expires = Date.now() + 5 * 86400000;
    const { mail, api, a, calls } = await fake(p, (path, init) => {
      if (path.endsWith("stop") || init.method === "DELETE") return status(204);
      return json({
        id: "sub1",
        expiration: String(expires),
        expirationDateTime: new Date(expires).toISOString(),
      });
    });
    mail.auth.config.push = {
      google: { topic: "t", subscription: "s", serviceAccount: "sa" },
      microsoft: true,
    };
    await api.renewWatch();
    await api.renewWatch();
    assert.equal(calls.length, 1);
    assert.ok(a.watch);
    if (p === "outlook") {
      assert.deepEqual(watchedBy([a], { subscriptionId: "sub1", clientState: "bad" }), []);
      assert.deepEqual(
        watchedBy([a], { subscriptionId: "sub1", clientState: must(a.watch.secret) }),
        [a],
      );
    }
    a.watch.renew = 0;
    await api.renewWatch();
    assert.equal(calls[1]?.init.method, p === "gmail" ? "POST" : "PATCH");
    await api.unsubscribe();
    assert.equal(calls[2]?.init.method, p === "gmail" ? "POST" : "DELETE");
  }
});
for (const provider of ["gmail", "outlook"] as const)
  test(
    provider + " that refuses to save a draft says so, and an unclear save stays unclear",
    async () => {
      const raw = await mime(input);
      /** Saves over the draft `d` when the write is answered with `write`, and the look at the result with `look`. */
      const saving = async (
        write: () => Response,
        look: () => Response,
        kind: "new" | "reply" = "new",
      ) => {
        let written = false;
        const { box } = await fake(provider, (path, init) => {
          if (path.endsWith("/createReply")) return json({ id: "d" });
          if (path.startsWith("/messages/p?"))
            return json(
              provider === "gmail"
                ? { ...googleRow("p"), raw }
                : graphRow({ id: "p", isDraft: false }),
            );
          if (init.method !== "GET") {
            written = true;
            return write();
          }
          if (written) return look();
          if (provider === "outlook") return json(graphRow({ id: "d" }));
          return json({ message: { ...googleRow("rev", ["DRAFT"]), raw } });
        });
        const of = kind === "new" ? { draftId: "d", revision: "rev" } : { parent: "p" };
        return box.drafts.save({ ...input, ...of, kind }).then(
          () => "saved",
          (e: MailError) => e.code,
        );
      };
      const good = () => json({ id: "d" }),
        lost = () => {
          throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
        },
        unreached = () => {
          throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
        };
      const refusals = {
        400: "provider",
        401: "auth",
        403: "provider",
        404: "missing",
        412: "conflict",
        429: "throttled",
      };
      for (const [answer, code] of Object.entries(refusals)) {
        assert.equal(await saving(() => status(Number(answer)), good), code, answer);
        assert.equal(
          await saving(good, () => status(Number(answer))),
          "draft_unknown",
          "look " + answer,
        );
      }
      assert.equal(await saving(unreached, good), "failed");
      for (const unclear of [lost, () => status(500), () => status(408)])
        assert.equal(await saving(unclear, good), "draft_unknown");
      // Outlook has made the reply by the time that it refuses the text, so a part of the draft is there.
      const partly = provider === "outlook" ? "draft_unknown" : "throttled";
      assert.equal(await saving(() => status(429), good, "reply"), partly);
    },
  );
test("Outlook mail that is only a remote picture has no text, and never shows its HTML as text", async () => {
  const picture =
    '<html><head><style>p{color:red}</style></head><body><img src="https://t.example/a.png"></body></html>';
  const bodies: [string, string, RegExp][] = [
    ["html", picture, /^\s*$/],
    ["HTML", "<p>Hi &amp; bye</p>", /^Hi & bye\s*$/],
    ["html", "", /^$/],
    ["text", "Is 1 < 2?", /^Is 1 < 2\?$/],
  ];
  for (const [contentType, content, text] of bodies) {
    const { box } = await fake("outlook", () =>
      json(graphRow({ isDraft: false, body: { contentType, content } })),
    );
    const m = await box.open("fixed");
    assert.match(m.text, text);
    assert.doesNotMatch(m.html, /picture|style|t\.example/);
  }
});
