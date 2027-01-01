/**
 * How soon does Agent Mail show what is in a mailbox? The real server (`src/main.ts`) connects made-up mailboxes over
 * OAuth and syncs them by itself, and a browser that nobody touches searches it. No model and no real mail.
 *
 * Gmail and Outlook are simulated here. Every request takes 100 ms, and both refuse what is over their documented limits.
 * The clock is simulated too: it moves on when the server has nothing left to do, so hours pass in seconds, and two runs
 * give the same minutes. The work of this computer takes no simulated time: `ms` shows that part.
 *
 * Kind to the app: the simulated providers never fail, and list the newest mail first. Graph promises no order without
 * `$orderby`. There is no push, as in a server without the settings for it, and nobody presses Refresh.
 *
 * Each mailbox is one independent source, in four groups. None is held back: they differ in size and folders only, so
 * there is nothing to learn by heart. `LARGEST=10000 pnpm bench` tries larger ones, which takes many minutes.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as turn } from "node:timers/promises";
import { createMail, type Folder, type Provider, type Query } from "../src/sdk.ts";

const { BENCH_OUT, BENCH_VERSION, BENCH_MACHINE } = process.env;
if (!BENCH_OUT) throw Error("Run it with `pnpm bench`");
const LARGEST = Number(process.env.LARGEST ?? 3000);
const MAILBOXES = 12;
const LATENCY = 100;
const [MINUTE, DAY] = [60_000, 86_400_000];
const names = { gmail: "Gmail", outlook: "Outlook" };

/** Each mailbox has a seed of its own. A faster version then meets the same mail and the same moments. */
function random(seed: number) {
  const roll = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const pick = <T>(list: readonly T[]): T => {
    const one = list[Math.floor(roll() * list.length)];
    if (one === undefined) throw Error("Nothing to pick from");
    return one;
  };
  // Neighbouring seeds begin with nearly the same numbers.
  for (let i = 0; i < 5; i++) roll();
  return { roll, pick };
}

// Time. The server and this file see the simulated clock only.
let now = Date.UTC(2026, 5, 1, 8);
let activity = 0;
let asking = 0;
let broken: Error | undefined;
const asError = (error: unknown) =>
  error instanceof Error ? error : new Error(String(error), { cause: error });
globalThis.Date = new Proxy(Date, {
  construct: (real, given, made) => Reflect.construct(real, given.length ? given : [now], made),
  get: (real, name) => (name === "now" ? () => now : Reflect.get(real, name)),
});
type Timer = { at: number; every: number | undefined; run: () => void };
const timers = new Set<Timer>();
function timer(run: () => void, wait = 0, every?: number) {
  activity++;
  const one: Timer & Record<string, unknown> = { at: now + wait, every, run };
  one.ref = one.unref = () => one;
  one.refresh = () => {
    one.at = now + wait;
    timers.add(one);
    return one;
  };
  timers.add(one);
  return one;
}
type Run = (...all: unknown[]) => void;
const clear = (one: unknown) => void timers.delete(one as Timer);
Object.assign(globalThis, {
  setTimeout: (run: Run, wait?: number, ...all: unknown[]) => timer(() => run(...all), wait),
  setInterval: (run: Run, wait = 1, ...all: unknown[]) => timer(() => run(...all), wait, wait),
  clearTimeout: clear,
  clearInterval: clear,
});
const sleep = (wait: number) => new Promise<void>((done) => timer(done, wait));
const waiting = new Set<{ ready: () => boolean; go: () => void }>();
const until = (ready: () => boolean) => new Promise<void>((go) => waiting.add({ ready, go }));
/** Lets everything happen that waits for this computer, and not for the clock. */
async function settle() {
  for (let quiet = 0; quiet < 4 && !broken;) {
    const before = activity;
    await turn();
    quiet = asking || activity !== before ? 0 : quiet + 1;
  }
}
async function play(finished: () => boolean) {
  const end = now + 7 * DAY;
  for (;;) {
    await settle();
    if (broken) throw broken;
    if (finished()) return;
    const ready = [...waiting].filter((one) => one.ready());
    for (const one of ready) {
      waiting.delete(one);
      one.go();
    }
    if (ready.length) continue;
    now = Math.max(now, Math.min(...[...timers].map(({ at }) => at)));
    assert(now < end, "Mail is still missing after a week");
    for (const one of [...timers].filter(({ at }) => at <= now)) {
      if (one.every) one.at += one.every;
      else timers.delete(one);
      one.run();
    }
  }
}

// The mailboxes.
const standard = {
  inbox: { folder: "inbox", labels: ["INBOX"] },
  sentitems: { folder: "sent", labels: ["SENT"] },
  drafts: { folder: "drafts", labels: ["DRAFT"] },
  archive: { folder: "archive", labels: [] },
  deleteditems: { folder: "trash", labels: ["TRASH"] },
  junkemail: { folder: "junk", labels: ["SPAM"] },
} satisfies Record<string, { folder: Folder; labels: string[] }>;
const isStandard = (place: string): place is keyof typeof standard => place in standard;
type Mail = {
  id: string;
  date: number;
  subject: string;
  from: string;
  place: string;
  unread: boolean;
};
const words =
  "invoice contract budget launch review pricing onboarding report offer travel dinner photos".split(
    " ",
  );
/** One in ten is in a folder of one's own. */
const usual = "inbox inbox inbox inbox sentitems sentitems archive deleteditems junkemail".split(
  " ",
);
const weekAgo = now - 7 * DAY;
function makeBox(provider: Provider, i: number) {
  const { roll, pick } = random(700 + i + (provider === "gmail" ? 0 : MAILBOXES));
  let made = 0;
  const write = (date: number, place: string): Mail => {
    const id = `${provider}-${i}-${String(++made).padStart(6, "0")}`;
    const subject = `${pick(words)} ${pick(words)} [${id}]`;
    return { id, date, subject, from: `${pick(words)}@example.com`, place, unread: roll() < 0.2 };
  };
  const size = Math.round(100 * (LARGEST / 100) ** (i / (MAILBOXES - 1)));
  const perDay = 10 + 50 * roll();
  const own = Array.from({ length: [0, 3, 10, 30][i % 4] ?? 0 }, (_, n) => `own-${n}`);
  const place = () => pick([...usual, own.length ? pick(own) : "inbox"]);
  const mails = Array.from({ length: size }, (_, n) =>
    write(Math.floor(now - ((n + roll()) * DAY) / perDay), place()),
  );
  return {
    roll,
    pick,
    write,
    provider,
    key: `${provider}-${i}`,
    email: `${provider}-${i}@example.com`,
    name: `${names[provider]}, ${size} messages, ${own.length} folders`,
    folders: [...Object.keys(standard), ...own],
    /** The newest first. */
    mails,
    log: [] as { id: string; was: string; is: string }[],
    /** What the server has not been told yet. Searching before that cannot find it, and costs time. */
    untold: new Set(mails.map(({ id }) => id)),
    untoldRecent: new Set(mails.filter(({ date }) => date >= weekAgo).map(({ id }) => id)),
    requests: 0,
    running: 0,
    spent: [] as { at: number; units: number }[],
  };
}
type Box = ReturnType<typeof makeBox>;
const boxes = (["gmail", "outlook"] as const).flatMap((provider) =>
  Array.from({ length: MAILBOXES }, (_, i) => makeBox(provider, i)),
);

// The providers. They know what the app uses, and end the run on anything else.
const told = (box: Box, id: string) => {
  box.untold.delete(id);
  box.untoldRecent.delete(id);
};
const only = (query: URLSearchParams, ...known: string[]) =>
  assert(
    [...query.keys()].every((name) => known.includes(name)),
    `Teach evals/arrival.ts what ?${query} means`,
  );
function gmail(box: Box, path: string, query: URLSearchParams): object | undefined {
  const historyId = String(box.log.length + 1);
  if (path === "/labels") {
    const own = box.folders.filter((id) => !isStandard(id));
    return { labels: own.map((id) => ({ id, name: id, type: "user" })) };
  }
  if (path === "/settings/sendAs") return { sendAs: [{ sendAsEmail: box.email, isPrimary: true }] };
  if (path === "/profile") return { emailAddress: box.email, historyId };
  if (path === "/history") {
    only(query, "startHistoryId");
    const changes = box.log.slice(Number(query.get("startHistoryId")) - 1);
    return { historyId, history: changes.map(({ id }) => ({ messages: [{ id }] })) };
  }
  if (path === "/messages") {
    only(query, "includeSpamTrash", "maxResults", "pageToken");
    assert.equal(query.get("includeSpamTrash"), "true", "Teach evals/arrival.ts to leave out junk");
    const from = Number(query.get("pageToken") ?? 0);
    const to = from + Math.min(500, Number(query.get("maxResults") ?? 100));
    const messages = box.mails.slice(from, to).map(({ id }) => ({ id, threadId: id }));
    return { messages, ...(to < box.mails.length && { nextPageToken: String(to) }) };
  }
  const wanted = path.replace("/messages/", "");
  const mail = box.mails.find(({ id }) => id === wanted);
  if (!mail) return undefined;
  assert.equal(query.get("format"), "metadata", "Teach evals/arrival.ts the other formats");
  told(box, mail.id);
  const { id, date, subject, from, place, unread } = mail;
  return {
    id,
    threadId: id,
    internalDate: String(date),
    snippet: subject,
    labelIds: [
      ...(isStandard(place) ? standard[place].labels : [place]),
      ...(unread ? ["UNREAD"] : []),
    ],
    payload: {
      headers: Object.entries({
        From: from,
        To: box.email,
        Subject: subject,
        "Message-ID": `<${id}@example.com>`,
      }).map(([name, value]) => ({ name, value })),
    },
  };
}
function graph(
  box: Box,
  path: string,
  query: URLSearchParams,
  headers: Headers,
): object | undefined {
  if (path === "/mailFolders")
    return { value: box.folders.map((id) => ({ id, displayName: id, childFolderCount: 0 })) };
  const folder = box.folders.find((id) =>
    [`/mailFolders/${id}`, `/mailFolders/${id}/messages/delta`].includes(path),
  );
  if (!folder) return undefined;
  if (!path.endsWith("/delta")) return { id: folder };
  only(query, "$select", "$orderby", "$top", "$skiptoken", "$deltatoken");
  const link = (token: string) => `https://graph.microsoft.com/v1.0/me${path}?${token}`;
  const since = query.get("$deltatoken");
  if (since) {
    const touched = box.log
      .slice(Number(since))
      .filter(({ was, is }) => [was, is].includes(folder));
    const value = [...new Set(touched.map(({ id }) => id))].map((id) => {
      const mail = box.mails.find((one) => one.id === id && one.place === folder);
      return mail ? row(box, mail) : { id, "@removed": { reason: "deleted" } };
    });
    return { value, "@odata.deltaLink": link("$deltatoken=" + box.log.length) };
  }
  const [from = 0, start = box.log.length] = query.get("$skiptoken")?.split("-").map(Number) ?? [];
  const wished =
    /maxpagesize=(\d+)/.exec(headers.get("prefer") ?? "")?.[1] ?? query.get("$top") ?? 10;
  const to = from + Math.min(1000, Number(wished));
  const inside = box.mails.filter(({ place }) => place === folder);
  const value = inside.slice(from, to).map((mail) => row(box, mail));
  return to < inside.length
    ? { value, "@odata.nextLink": link(`$skiptoken=${to}-${start}`) }
    : { value, "@odata.deltaLink": link("$deltatoken=" + start) };
}
function row(box: Box, { id, date, subject, from, place, unread }: Mail) {
  told(box, id);
  const [at, recipient] = [new Date(date).toISOString(), { emailAddress: { address: box.email } }];
  return {
    ...{ id, conversationId: id, changeKey: id, internetMessageId: `<${id}@example.com>` },
    ...{
      subject,
      bodyPreview: subject,
      from: { emailAddress: { address: from } },
      toRecipients: [recipient],
    },
    ...{
      receivedDateTime: at,
      lastModifiedDateTime: at,
      parentFolderId: place,
      isDraft: place === "drafts",
    },
    ...{ isRead: !unread, hasAttachments: false, categories: [] },
  };
}
/**
 * What a provider refuses, by developers.google.com/workspace/gmail/api/reference/quota (6,000 units a minute, 20 for a
 * message) and learn.microsoft.com/graph/throttling-limits (10,000 requests in 10 minutes, 4 at a time).
 */
function refused(box: Box, path: string) {
  const isGmail = box.provider === "gmail";
  const units = !isGmail ? 1 : path.startsWith("/messages/") ? 20 : path === "/messages" ? 5 : 2;
  const [most, period] = isGmail ? [6000, MINUTE] : [10_000, 10 * MINUTE];
  box.spent = box.spent.filter(({ at }) => at > now - period);
  if (
    box.spent.reduce((sum, one) => sum + one.units, units) > most ||
    (!isGmail && box.running > 4)
  )
    return isGmail
      ? Response.json({ error: { errors: [{ reason: "userRateLimitExceeded" }] } }, { status: 403 })
      : Response.json({}, { status: 429, headers: { "retry-after": "10" } });
  box.spent.push({ at: now, units });
  return undefined;
}
const web = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "localhost") return web(input, init);
  // After a mailbox is disconnected.
  if (url.pathname === "/revoke") return new Response();
  activity++;
  try {
    const body = init.body instanceof URLSearchParams ? init.body : new URLSearchParams();
    const headers = new Headers(init.headers);
    const key =
      body.get("code") ?? body.get("refresh_token") ?? headers.get("authorization")?.slice(7);
    const box = boxes.find((one) => one.key === key);
    assert(box, `Nobody asked for ${url.origin}${url.pathname}`);
    box.requests++;
    box.running++;
    const path = url.pathname.replace(/^\/(gmail\/v1\/users|v1\.0)\/me/, "");
    const no = refused(box, path);
    // The browser waits while the server signs in, and the clock goes on in the meantime.
    if (body.has("code")) asking--;
    await sleep(LATENCY);
    box.running--;
    if (no) return no;
    if (path.endsWith("/token"))
      return Response.json({ access_token: key, refresh_token: key, expires_in: 3600 });
    if (path === "/oauth2/v2/userinfo" || (path === "" && box.provider === "outlook")) {
      asking++;
      return Response.json({ id: key, email: box.email });
    }
    const answer =
      box.provider === "gmail"
        ? gmail(box, path, url.searchParams)
        : graph(box, path, url.searchParams, headers);
    assert(answer, `Teach evals/arrival.ts ${init.method ?? "GET"} ${path}`);
    return Response.json(answer);
  } catch (error) {
    // The server would only note that the provider is unavailable.
    broken ??= asError(error);
    throw error;
  }
};

// The released server, and a browser that is signed in.
const folder = mkdtempSync(join(tmpdir(), "mail-bench-"));
const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address() as AddressInfo;
probe.close();
const origin = `http://localhost:${port}`;
const OWNER_KEY = "only-for-this-benchmark";
for (const name of Object.keys(process.env))
  if (/^(MAIL|GOOGLE|MICROSOFT|GMAIL|GRAPH|AGENT|HOST)/.test(name)) delete process.env[name];
Object.assign(process.env, {
  ...{ PORT: `${port}`, OWNER_KEY, MAIL_KEY: Buffer.alloc(32, 45).toString("base64") },
  ...{ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
  ...{ MICROSOFT_CLIENT_ID: "id", MICROSOFT_CLIENT_SECRET: "secret" },
});
const cookies = new Map<string, string>();
async function visit(url: string, init: RequestInit = {}) {
  activity++;
  asking++;
  try {
    const cookie = [...cookies.values()].join("; ");
    const headers = { ...(init.headers as Record<string, string>), cookie, origin };
    const res = await web(url, { ...init, headers, redirect: "manual" });
    for (const set of res.headers.getSetCookie())
      cookies.set(set.split("=")[0] ?? "", set.split(";")[0] ?? "");
    return new Response(await res.text(), {
      status: res.status,
      headers: { location: res.headers.get("location") ?? "" },
    });
  } finally {
    asking--;
  }
}
const mail = createMail({ baseUrl: origin, fetch: (url, init) => visit(String(url), init) });

type Case = { id: string; group: string; from: string; values: Record<string, number> };
const cases: Case[] = [];
const note = (box: Box, what: string, minutes: number, more = {}) =>
  cases.push({
    id: `${what}, ${box.name}`,
    group: `${what}, ${names[box.provider]}`,
    from: box.name,
    values: { minutes: Number(minutes.toFixed(3)), ...more },
  });
/** Waits until the browser can find `count` messages. */
async function shows(accountId: string, untold: Set<string>, count: number, query: Query = {}) {
  for (let last = 0; ;) {
    await until(() => !untold.size && now > last);
    last = now;
    const { total } = await mail.search({ accountId, limit: 1, ...query });
    assert(total <= count, `Search shows ${total} of ${count} messages`);
    if (total === count) return;
  }
}
const folderOf = (box: Box, place: string): Folder =>
  isStandard(place) ? standard[place].folder : box.provider === "gmail" ? "archive" : "other";
/** Another device changes something, or a mail arrives. Gives the minutes until the browser shows it. */
async function follow(box: Box, accountId: string, one: Mail, change: () => void) {
  const [was, start] = [one.place, now];
  change();
  box.log.push({ id: one.id, was, is: one.place });
  box.untold.add(one.id);
  for (let last = 0; ;) {
    await until(() => !box.untold.size && now > last);
    last = now;
    const { items } = await mail.search({ accountId, subject: one.subject });
    const [shown] = items;
    if (
      items.length === 1 &&
      shown?.folder === folderOf(box, one.place) &&
      shown.unread === one.unread
    )
      return (now - start) / MINUTE;
    assert(now - start < 60 * MINUTE, `A change does not show after an hour: ${box.name}`);
  }
}
/** Is each message there, once, in the right order and as the provider has it? */
async function check(box: Box, accountId: string) {
  const right = box.mails
    .toSorted((a, b) => b.date - a.date)
    .map((one) => [one.id, one.date, one.subject, one.from, folderOf(box, one.place), one.unread]);
  let cursor: string | undefined;
  let at = 0;
  do {
    const { items, next, partial, unavailable } = await mail.search({
      accountId,
      limit: 100,
      cursor,
    });
    assert.deepEqual([partial, unavailable], [[], []]);
    const shown = items.map((m) => [m.id, m.date, m.subject, m.from.email, m.folder, m.unread]);
    assert.deepEqual(shown, right.slice(at, at + 100), box.name);
    at += items.length;
    cursor = next;
    // Each page reads the whole mailbox, so the largest are checked at the top only. Their totals were right.
  } while (cursor && right.length <= 1500);
}
async function live(box: Box) {
  // Accounts are connected at any moment between two polls.
  await sleep(Math.floor(box.roll() * MINUTE));
  const { url } = await mail.connect(box.provider);
  const state = new URL(url).searchParams.get("state") ?? "";
  const recent = box.untoldRecent.size;
  const start = now;
  const back = `${origin}/oauth/${box.provider}?${new URLSearchParams({ code: box.key, state })}`;
  const { headers } = await visit(back);
  assert.equal(headers.get("location"), "/?connected=1");
  const id = (await mail.overview()).accounts.find(({ email }) => email === box.email)?.id;
  assert(id);
  await shows(id, box.untoldRecent, recent, { after: weekAgo });
  note(box, "last 7 days", (now - start) / MINUTE);
  await shows(id, box.untold, box.mails.length);
  const [minutes, { requests }] = [(now - start) / MINUTE, box];
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const before = performance.now();
    await mail.search({ accountId: id, folder: "inbox", q: "invoice" });
    times.push(performance.now() - before);
  }
  note(box, "everything", minutes, {
    requests,
    ms: Number(times.sort((a, b) => a - b)[2]?.toFixed(2)),
  });
  let [arrival, change] = [0, 0];
  for (const [i, act] of [
    (one: Mail) => (one.unread = false),
    (one: Mail) => (one.place = "archive"),
    (one: Mail) => (one.place = "deleteditems"),
  ].entries()) {
    // Spread over two minutes, so that no case is lucky with the moment, and counted from a whole minute: a version
    // that was ready a second earlier meets the same moments between two polls.
    const wait = () =>
      sleep(MINUTE - (now % MINUTE) + Math.floor(((i + box.roll()) / 3) * 2 * MINUTE));
    await wait();
    const fresh = box.write(now, "inbox");
    arrival += await follow(box, id, fresh, () => box.mails.unshift(fresh));
    await wait();
    const known = box.pick(box.mails.filter(({ place, unread }) => place === "inbox" && unread));
    change += await follow(box, id, known, () => act(known));
  }
  note(box, "new mail", arrival / 3);
  note(box, "change on another device", change / 3);
  await check(box, id);
  // Polling the finished ones would only take time. The server first ends a sync, for which the clock has to go on.
  await until(() => !box.running);
  await mail.account(id).disconnect();
}

try {
  process.chdir(folder);
  await import("../src/main.ts");
  // The program may still be starting.
  while ((await Promise.allSettled([visit(origin)]))[0].status === "rejected") await turn();
  await settle();
  await visit(`${origin}/access/signin`, {
    method: "POST",
    body: new URLSearchParams({ key: OWNER_KEY }),
  });
  // It gives the cookie that every connection needs.
  await mail.overview();
  let done = false;
  void Promise.all(boxes.map(live)).then(
    () => (done = true),
    (error: unknown) => (broken ??= asError(error)),
  );
  await play(() => done);
  const result = {
    benchmark: "arrival",
    form: "synthetic",
    question: "How soon does the app show what is in the mailbox?",
    data: {
      source: "evals/arrival.ts",
      version: `1, up to ${LARGEST} messages`,
      licence: "Apache-2.0",
    },
    subject: { name: "agent-mail-sdk", version: BENCH_VERSION },
    run: {
      command: "pnpm bench",
      machine: BENCH_MACHINE,
      at: new Date(performance.timeOrigin + performance.now()).toISOString(),
      model: null,
    },
    metrics: {
      minutes: { unit: "minutes", better: "lower" },
      requests: { unit: "requests", better: "lower" },
      ms: { unit: "ms", better: "lower" },
    },
    main: "minutes",
    cases,
  };
  writeFileSync(BENCH_OUT, JSON.stringify(result));
} finally {
  rmSync(folder, { recursive: true, force: true });
}
// The server would run on.
process.exit(0);
