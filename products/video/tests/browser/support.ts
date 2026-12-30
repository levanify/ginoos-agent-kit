import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { readPeople } from "@agent-access/client";
import { serve } from "@hono/node-server";
import { type Browser, chromium } from "playwright";
import { createClient } from "../../src/client.ts";
import { createVideo, peopleOf } from "../../src/server.ts";
import { must } from "../support.ts";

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
  const { app, close } = createVideo({ origin, people, database: ":memory:" });
  answer = app.fetch;
  t.after(() => {
    server.close();
    if ("closeAllConnections" in server) server.closeAllConnections();
    close();
  });
  const token = must((await people.connecting(must(await people.identity("me")))).key, "a token");
  return { origin, OWNER_KEY, token, sdk: createClient({ origin, token }) };
}
