import { once } from "node:events";
import { connect } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { pretendPeople } from "@agent-access/client/effect/testing";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { afterAll, afterEach } from "vitest";
import { createMail, type Draft, type Provider } from "../src/sdk.ts";
import {
  appFor,
  type Config,
  type Local,
  newAccount,
  type operation,
  Service,
  Store,
  type Who,
} from "./promised.ts";
export const key = Buffer.alloc(32, 45);
export const origin = "http://localhost:3000";
export const client = { id: "client-id", secret: "client-secret" };
export const grant = {
  subject: "stable-subject",
  access: "mock-access",
  refresh: "mock-refresh",
  expires: Date.now() + 600000,
};
export const input: Draft = {
  kind: "new",
  from: "alex@studiowest.example",
  to: ["person@example.com"],
  subject: "Lunch",
  text: "Hello",
  cc: [],
  bcc: [],
  files: [],
};
/** How many random cases a property tries. The nightly run sets more. */
export const runs = Number(process.env.RUNS ?? 100);
/** The value, or a failed test when there is none. */
export function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error("The test expected a value here.");
  return value;
}
/** Somebody in these organizations. */
export const person = (owner: string, ...organizations: string[]): Who => ({
  owner,
  organizations,
});
export const whoOf = (a: Local) => person(a.owner, ...(a.organization ? [a.organization] : []));
const opened: { db: Store; remove: () => Promise<void>; again: boolean }[] = [],
  idle: Store[] = [];
/**
 * An empty store. After the test, or `finished`, another one gets it, because a new database takes long to make.
 * Not `again` for a test that moves the clock: a connection keeps timers, and the clock of the next test would
 * take one of its own away in their place.
 */
export async function store(again = true) {
  const used = again && idle.pop();
  if (used) {
    for (const table of ["accounts", "sends", "connecting"])
      await used.db.run("DELETE FROM " + table);
    return used;
  }
  const { url, remove } = await testDatabase();
  const db = await Store.open({ url, key });
  opened.push({ db, remove, again });
  return db;
}
export const finished = (db: Store) => void idle.push(db);
afterEach(
  () => void idle.splice(0, idle.length, ...opened.filter((o) => o.again).map((o) => o.db)),
);
afterAll(async () => {
  for (const { db, remove } of opened) {
    await db.close();
    await remove();
  }
});
/** More than the database has connections, which is ten. */
const EVERY_CONNECTION = Array.from({ length: 12 });
/**
 * Lets whatever runs beside the test go on. Every connection of the database has answered each time, so others have got
 * what they asked for meanwhile, however slow this computer is.
 */
export async function giveWay({ db }: Store) {
  for (let i = 0; i < 40; i++) {
    await Promise.all(EVERY_CONNECTION.map(() => db.run("SELECT 1")));
    await new Promise(setImmediate);
  }
}
/** What 30 seconds do after a server ended in the middle of its work: its mailboxes are free again. */
export async function unclaimed(url: string) {
  const db = await Store.open({ url, key });
  await db.db.run("UPDATE accounts SET busy_until = now()");
  await db.close();
}
export const signedIn = () => pretendPeople({ origin, resource: origin + "/mcp", scopes: [] });
/** A request of the page. */
export const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: "POST",
  body: JSON.stringify(body),
  headers: { "x-mail-client": "1", "content-type": "application/json", ...headers },
});
/** A valid input for every operation, about the message or draft `id`. */
export const inputs = (id: string, revision: string, thread: string) =>
  ({
    sync: {},
    settings: { name: "Taken", signature: "" },
    disconnect: {},
    open: { messageId: id },
    thread: { thread },
    draft: { ...input, draftId: id, revision },
    discard: { draftId: id, revision },
    send: { draftId: id, revision, key: "k" },
    status: { key: "k" },
    update: { ids: [id], action: { type: "trash" } },
  }) satisfies Record<(typeof operation.options)[number], unknown>;
/** Until nothing listens there. A connection that is open already may still be used then, so each try is a new one. */
export async function closed(url: string) {
  const { hostname, port } = new URL(url);
  for (;;) {
    const socket = connect({ host: hostname, port: Number(port) });
    const isOpen = await once(socket, "connect").then(
      () => true,
      () => false,
    );
    socket.destroy();
    if (!isOpen) return;
    await pause(10);
  }
}
/** What a request has, and these headers too. */
export const withHeaders = (init: RequestInit | undefined, more: Record<string, string>) => {
  const headers = new Headers(init?.headers);
  for (const [name, value] of Object.entries(more)) headers.set(name, value);
  return { ...init, headers };
};
type App = { request: (url: string, init?: RequestInit) => Promise<Response> };
/** The SDK as somebody's browser uses it: over HTTP, keeping the cookies that the server sets. */
export function browserOf(app: App, cookie = "") {
  return createMail({
    baseUrl: origin,
    fetch: async (url, init) => {
      const res = await app.request(String(url), withHeaders(init, { cookie }));
      const set = res.headers.get("set-cookie")?.split(";")[0];
      if (set) cookie = [cookie, set].filter(Boolean).join("; ");
      return res;
    },
  });
}
/** Two people with two sample mailboxes each, in an organization each. `a` and `b` belong to the first. */
export async function setup(clients: Config["clients"] = {}) {
  const people = signedIn(),
    home = people.organization("Studio"),
    away = people.organization("Elsewhere"),
    one = people.person("One", home),
    two = people.person("Two", away),
    who = person(one.id, home);
  const db = await store(),
    mail = new Service(db, { origin, clients });
  await db.seed(one.id, home);
  await db.seed(two.id, away);
  const app = await appFor(mail, people),
    sdk = browserOf(app, one.cookie);
  const accounts = await db.accounts(who),
    a = must(accounts[0]),
    b = must(accounts[1]);
  return {
    db,
    mail,
    app,
    people,
    one,
    two,
    who,
    home,
    away,
    a,
    b,
    sdk,
    other: browserOf(app, two.cookie),
    box: sdk.account(a.id),
  };
}
/** One live account whose provider is `handler`. */
export async function fake(
  provider: Provider,
  handler: (path: string, init: RequestInit) => Response | Promise<Response>,
  push: Config["push"] = {},
  kept?: Store,
) {
  const people = signedIn(),
    one = people.person("One");
  const db = kept ?? (await store());
  const calls: { path: string; init: RequestInit }[] = [];
  const mail = new Service(db, {
    origin,
    clients: { [provider]: client },
    push,
    fetch: async (url, init = {}) => {
      const u = new URL(String(url));
      const path = u.pathname.replace(/^\/(gmail\/v1\/users|v1\.0)\/me/, "") + u.search;
      calls.push({ path, init });
      return handler(path, init);
    },
  });
  const a = newAccount(one.id, provider, input.from, grant);
  await db.insert(a);
  const app = await appFor(mail, people),
    sdk = browserOf(app, one.cookie);
  return {
    db,
    mail,
    app,
    people,
    one,
    who: person(one.id),
    calls,
    a,
    api: mail.adapter(a),
    sdk,
    box: sdk.account(a.id),
  };
}
export const header = (init: RequestInit, name: string) => new Headers(init.headers).get(name);
