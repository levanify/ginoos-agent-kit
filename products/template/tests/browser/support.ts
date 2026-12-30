import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { serve } from "@hono/node-server";
import { chromium } from "playwright";
import { setup } from "../support.ts";

/** A tab in the browser at `CHROMIUM`, or in the one that Playwright installs. A mistake on the page fails the test. */
export async function openTab(t: TestContext) {
  const { CHROMIUM } = process.env;
  const browser = await chromium.launch(CHROMIUM ? { executablePath: CHROMIUM } : {});
  t.after(() => browser.close());
  const tab = await browser.newPage();
  tab.setDefaultTimeout(8000);
  const errors: string[] = [];
  tab.on("pageerror", ({ message }) => errors.push(message));
  t.after(() => assert.deepEqual(errors, []));
  return tab;
}

/** The world of `setup` at an address of its own. */
export async function listen(t: TestContext) {
  let answer: (request: Request) => Response | Promise<Response> = () => new Response(null, { status: 503 });
  const server = serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => answer(request) });
  await once(server, "listening");
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const world = setup(t, origin);
  answer = world.app.fetch;
  return { ...world, origin };
}
