import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { readPeople } from "@agent-access/client";
import { serve } from "@hono/node-server";
import { type Request as Asked, type Browser, chromium, type Page } from "playwright";
import { createClient } from "../../src/client.ts";
import { createVideo, peopleOf } from "../../src/server.ts";
import { atEnd, database, must } from "../support.ts";

/** Chromium, or the browser at `CHROMIUM`. It closes after the test. */
export async function openBrowser(t: TestContext): Promise<Browser> {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
  t.after(() => browser.close());
  return browser;
}

/** A server for one person on a free port, with a token for an agent of that person. */
export async function listen(t: TestContext) {
  const OWNER_KEY = crypto.randomUUID();
  let answer: (request: Request) => Response | Promise<Response> = () => new Response(null, { status: 503 });
  const server = serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => answer(request) });
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const people = readPeople({ OWNER_KEY }, peopleOf(origin));
  const { app, close } = await createVideo({ origin, people, database: await database(t) });
  answer = app.fetch;
  atEnd(t, async () => {
    server.close();
    if ("closeAllConnections" in server) server.closeAllConnections();
    await close();
  });
  const token = must((await people.connecting(must(await people.identity("me")))).key, "a token");
  return { origin, OWNER_KEY, token, sdk: createClient({ origin, token }) };
}

/** Keeps back the answer to the next request that matches. `asked` ends when the server has answered it. */
export async function hold(page: Page, matches: (request: Asked) => boolean) {
  const [asked, released] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  let holds = true;
  await page.route("**/api/**", async (route) => {
    if (!holds || !matches(route.request())) return route.fallback();
    holds = false;
    const response = await route.fetch();
    asked.resolve();
    await released.promise;
    return route.fulfill({ response });
  });
  return { asked: asked.promise, release: released.resolve };
}
/** The server does what the next request that matches asks for, and its answer gets lost. */
export async function lose(page: Page, matches: (request: Asked) => boolean) {
  let loses = true;
  await page.route("**/api/**", async (route) => {
    if (!loses || !matches(route.request())) return route.fallback();
    loses = false;
    await route.fetch();
    return route.abort("connectionreset");
  });
}
/** Requests that write to an address that ends like this. */
export const writes = (end: string) => (request: Asked) =>
  request.method() === "POST" && new URL(request.url()).pathname.endsWith(end);
