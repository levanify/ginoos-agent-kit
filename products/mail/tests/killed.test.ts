// The real program, ended at every moment around a send, as by a crash or a full disk, and started again on the same
// data. A message goes out at most once, nothing sends by itself, and a send whose end nobody saw is shown as unknown.

import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as listener, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { afterAll, beforeAll, describe, test } from "vitest";
import { createMail, MailError, type Provider, type Submission } from "../src/sdk.ts";
import { closed, input, key, must, unclaimed } from "./helpers.ts";
import { mime } from "./promised.ts";

const settings = {
  OWNER_KEY: "owner-key-of-a-test",
  MAIL_KEY: key.toString("base64"),
  GOOGLE_CLIENT_ID: "id",
  GOOGLE_CLIENT_SECRET: "secret",
  MICROSOFT_CLIENT_ID: "id",
  MICROSOFT_CLIENT_SECRET: "secret",
};
/** Where the server ends: by its own hand, or when the stand-in has got a request. */
type Moment =
  | "while it looks at the draft"
  | "before the request"
  | "when the request is there and nothing is done yet"
  | "when the message is on its way"
  | "with the answer"
  | "while it looks in Sent"
  | "after it answered";
/** What the person sees afterwards, and whether the message went out. Without a state nothing was noted. */
const moments: Record<Moment, { state?: Submission["state"]; delivered: boolean }> = {
  "while it looks at the draft": { delivered: false },
  "before the request": { state: "checking", delivered: false },
  "when the request is there and nothing is done yet": { state: "checking", delivered: false },
  "when the message is on its way": { state: "checking", delivered: true },
  "with the answer": { state: "checking", delivered: true },
  "while it looks in Sent": { state: "submitted", delivered: true },
  "after it answered": { state: "submitted", delivered: true },
};

const folder = mkdtempSync(join(tmpdir(), "agent-mail-killed-"));
const running = new Set<ChildProcess>(),
  servers: Server[] = [];
afterAll(() => {
  for (const child of running) child.kill("SIGKILL");
  for (const server of servers) server.close();
  rmSync(folder, { recursive: true, force: true });
});
const raw = await mime(input);

const refuse = Symbol(),
  silent = Symbol();
/**
 * Gmail or Outlook with the draft `d`, over HTTP. `arrives` hears of every request before it is answered, and can
 * `refuse` it or keep `silent` about it.
 */
async function standIn(provider: Provider) {
  const box = {
    sends: 0,
    deliveries: 0,
    visible: false,
    arrives: undefined as ((what: "draft" | "send" | "sent" | "other") => unknown) | undefined,
    delivered: undefined as (() => void) | undefined,
    /** Holds the answer to a send back until this is over. */
    slow: undefined as Promise<void> | undefined,
  };
  const from = { emailAddress: { address: input.from } };
  const row = (sent: boolean) =>
    provider === "gmail"
      ? {
          id: sent ? "sent" : "v1",
          threadId: "t",
          labelIds: [sent ? "SENT" : "DRAFT"],
          raw,
          payload: { headers: [{ name: "From", value: input.from }] },
        }
      : {
          id: "d",
          changeKey: "v1",
          isDraft: !sent,
          parentFolderId: sent ? "sentitems" : "drafts",
          from,
          toRecipients: [from],
        };
  const answer = async (path: string): Promise<object | undefined> => {
    if (path.endsWith("/token")) return { access_token: "a", refresh_token: "r", expires_in: 3600 };
    if (path.endsWith("/userinfo") || path === "/graph.microsoft.com/v1.0/me")
      return { id: "subject", email: input.from };
    const own = path.replace(/^\/[^/]+\/(gmail\/v1\/users|v1\.0)\/me/, "");
    if (own === "/drafts/send" || own === "/messages/d/send") {
      box.sends++;
      const wish = box.arrives?.("send");
      if (wish === refuse) return undefined;
      if (wish === silent) {
        await box.slow;
        return undefined;
      }
      box.deliveries++;
      box.delivered?.();
      await box.slow;
      return { id: "sent" };
    }
    const gone = box.deliveries > 0;
    if (own === "/drafts/d" || (own === "/messages/d" && !gone)) {
      box.arrives?.("draft");
      return gone ? undefined : provider === "gmail" ? { message: row(false) } : row(false);
    }
    if (own === "/messages/sent" || own === "/messages/d") {
      box.arrives?.("sent");
      return box.visible ? row(true) : undefined;
    }
    const place = /^\/mailFolders\/(\w+)$/.exec(own)?.[1];
    if (place) return { id: place };
    return { historyId: "1", value: [] };
  };
  const server = createServer((req, res) => {
    void answer(must(req.url?.split("?")[0])).then((body) => {
      res.writeHead(body ? 200 : 404, { "content-type": "application/json" });
      res.end(body && JSON.stringify(body));
    });
  }).listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  return { box, url: "http://127.0.0.1:" + (server.address() as AddressInfo).port };
}

async function freePort() {
  const probe = listener().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  return port;
}
/** The program in this folder, and a browser that has signed in to it. */
async function start(cwd: string, url: string, dies = "") {
  const port = await freePort(),
    origin = "http://localhost:" + port;
  const args = ["--import", resolve("tests/stand-in.ts"), resolve("src/main.ts")];
  const env = {
    PATH: process.env.PATH,
    PORT: String(port),
    STAND_IN: url,
    DIES: dies,
    ...settings,
  };
  const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "inherit"] });
  running.add(child);
  const ended = once(child, "exit").then(() => void running.delete(child));
  await Promise.race([
    once(child.stdout, "data"),
    ended.then(() => assert.fail("It did not start.")),
  ]);
  const cookies = new Map<string, string>();
  const visit = async (path: string | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("cookie", [...cookies.values()].join("; "));
    headers.set("origin", origin);
    const res = await fetch(new URL(path, origin), { ...init, headers, redirect: "manual" });
    for (const one of res.headers.getSetCookie())
      cookies.set(must(one.split("=")[0]), must(one.split(";")[0]));
    return res;
  };
  await visit("/access/signin", {
    method: "POST",
    body: new URLSearchParams({ key: settings.OWNER_KEY }),
  });
  await visit("/");
  const mail = createMail({ baseUrl: origin, fetch: (path, init) => visit(String(path), init) });
  return { mail, origin, visit, child, ended, end: () => child.kill("SIGKILL") };
}

/** A folder with one connected and synced mailbox, copied for every story. */
const connected = {} as Record<Provider, string>;
beforeAll(async () => {
  for (const provider of ["gmail", "outlook"] as const) {
    const { url } = await standIn(provider),
      cwd = join(folder, provider);
    mkdirSync(cwd);
    const one = await start(cwd, url);
    const state = new URL((await one.mail.connect(provider)).url).searchParams.get("state");
    const back = await one.visit("/oauth/" + provider + "?code=x&state=" + state);
    assert.equal(back.headers.get("location"), "/?connected=1");
    while (!(await one.mail.overview()).accounts[0]?.synced) await pause(50);
    one.child.kill("SIGTERM");
    await one.ended;
    connected[provider] = cwd;
  }
});
/** What a send answers when the server is gone in the middle of it. */
const cut = (e: unknown) => {
  assert.ok(!(e instanceof MailError), String(e));
};

async function story(provider: Provider, moment: Moment) {
  const cwd = join(folder, provider + " " + moment),
    { box, url } = await standIn(provider),
    { state, delivered } = moments[moment];
  cpSync(must(connected[provider]), cwd, { recursive: true });
  const first = await start(cwd, url, moment);
  const id = must((await first.mail.overview()).accounts[0]).id;
  if (moment === "while it looks at the draft")
    box.arrives = (what) => what === "draft" && first.end();
  if (moment === "when the request is there and nothing is done yet")
    box.arrives = (what) => what === "send" && first.end() && refuse;
  if (moment === "when the message is on its way") {
    box.delivered = first.end;
    box.slow = first.ended;
  }
  if (moment === "while it looks in Sent") box.arrives = (what) => what === "sent" && first.end();
  const asked = first.mail.account(id).send("d", "v1", "first");
  if (moment === "after it answered") {
    assert.equal((await asked).state, "submitted");
    first.end();
  } else await asked.then(() => assert.fail("It answered."), cut);
  await first.ended;
  Object.assign(box, { arrives: undefined, delivered: undefined, slow: undefined });
  assert.equal(box.deliveries, delivered ? 1 : 0);
  const sends = box.sends;
  await unclaimed(join(cwd, "data/mail.postgres"));

  const { mail, end, ended } = await start(cwd, url),
    mailbox = mail.account(id),
    pending = async () => (await mail.overview()).pending?.map((s) => [s.id, s.state]);
  if (state) {
    await mailbox.sync();
    assert.deepEqual(await pending(), [["first", state]]);
    assert.equal((await mailbox.status("first")).state, state);
    assert.equal((await mailbox.send("d", "v1", "first")).state, state);
    await assert.rejects(mailbox.send("d", "v1", "second"), {
      code: delivered ? "missing" : "duplicate",
    });
    // Outlook keeps the name of the message, so it can be found in Sent. Gmail gives a new one with its answer.
    box.visible = delivered;
    const found = delivered && (provider === "outlook" || state === "submitted");
    assert.equal((await mailbox.status("first")).state, found ? "sent" : state);
    assert.equal(box.sends, sends, "It sent by itself");
  } else {
    await mailbox.sync();
    assert.deepEqual(await pending(), []);
    await assert.rejects(mailbox.status("first"), { status: 404 });
    assert.equal(box.sends, 0, "It sent by itself");
    assert.equal((await mailbox.send("d", "v1", "first")).state, "submitted");
    assert.equal(box.deliveries, 1);
  }
  end();
  await ended;
  rmSync(cwd, { recursive: true, force: true });
}
const stories = (["gmail", "outlook"] as const).flatMap((provider) =>
  (Object.keys(moments) as Moment[]).map((moment) => [provider, moment] as const),
);
describe("the program ends at any moment around a send", () => {
  for (const [provider, moment] of stories)
    test.concurrent(provider + ": " + moment, () => story(provider, moment));
});
for (const provider of ["gmail", "outlook"] as const)
  test(
    provider + ": a server that is asked to stop first waits for the end of a send",
    async () => {
      const cwd = join(folder, provider + " stop"),
        { box, url } = await standIn(provider);
      cpSync(must(connected[provider]), cwd, { recursive: true });
      const { mail, origin, child, ended } = await start(cwd, url);
      const id = must((await mail.overview()).accounts[0]).id;
      /** The server takes no more requests, and one that does not wait for this send would end in this time. */
      const waiting = async () => {
        await closed(origin);
        for (let i = 0; i < 30 && child.exitCode === null; i++) await pause(10);
      };
      box.delivered = () => {
        child.kill("SIGTERM");
        box.slow = waiting();
      };
      assert.equal((await mail.account(id).send("d", "v1", "first")).state, "submitted");
      await ended;
      assert.equal(child.exitCode, 0);
      const next = await start(cwd, url);
      assert.equal((await next.mail.account(id).status("first")).state, "submitted");
      assert.deepEqual([box.sends, box.deliveries], [1, 1]);
      next.end();
      await next.ended;
    },
  );

/** As Docker does it: whoever has not ended after ten seconds is killed, and then it has no `exitCode`. */
function stop(child: ChildProcess) {
  child.kill("SIGTERM");
  const late = setTimeout(() => child.kill("SIGKILL"), 10_000);
  child.once("exit", () => clearTimeout(late));
}
for (const provider of ["gmail", "outlook"] as const)
  for (const delivered of [true, false])
    test.concurrent(`${provider}: a stop does not wait for a provider that says nothing, and a send that ${delivered ? "went out" : "got lost"} stays unclear`, async () => {
      const cwd = join(folder, `${provider} silent ${delivered}`),
        { box, url } = await standIn(provider);
      cpSync(must(connected[provider]), cwd, { recursive: true });
      const first = await start(cwd, url);
      const id = must((await first.mail.overview()).accounts[0]).id;
      box.arrives = (what) => {
        if (what !== "send") return undefined;
        stop(first.child);
        return delivered ? undefined : silent;
      };
      box.slow = first.ended;
      // The person hears it now, and not that the message was not sent.
      assert.equal((await first.mail.account(id).send("d", "v1", "first")).state, "checking");
      await first.ended;
      assert.equal(first.child.exitCode, 0);

      Object.assign(box, { arrives: undefined, slow: undefined });
      const { mail, end, ended } = await start(cwd, url),
        mailbox = mail.account(id);
      await mailbox.sync();
      const pending = (await mail.overview()).pending?.map((each) => [each.id, each.state]);
      assert.deepEqual(pending, [["first", "checking"]]);
      assert.equal((await mailbox.send("d", "v1", "first")).state, "checking");
      await assert.rejects(mailbox.send("d", "v1", "second"), {
        code: delivered ? "missing" : "duplicate",
      });
      assert.deepEqual([box.sends, box.deliveries], [1, delivered ? 1 : 0]);
      end();
      await ended;
    });

test("a database that says nothing does not hold up the stop", async () => {
  const cwd = join(folder, "no database");
  mkdirSync(cwd);
  let asked = () => {};
  const reached = new Promise<void>((done) => (asked = done));
  const database = listener(() => asked()).listen(0, "127.0.0.1");
  await once(database, "listening");
  const { port } = database.address() as AddressInfo;
  const env = {
    ...{ PATH: process.env.PATH, PORT: String(await freePort()), ...settings },
    DATABASE_URL: `postgres://mail:mail@127.0.0.1:${port}/mail`,
  };
  const child = spawn(process.execPath, [resolve("src/main.ts")], { cwd, env, stdio: "ignore" });
  running.add(child);
  await reached;
  stop(child);
  await once(child, "exit");
  running.delete(child);
  database.close();
  assert.equal(child.signalCode, null, "It did not end by itself.");
});
