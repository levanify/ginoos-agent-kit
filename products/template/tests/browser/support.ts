import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { showPanel, type ToolCall } from "@agent-kit/product/testing";
import { serve } from "@hono/node-server";
import type { Client } from "@modelcontextprotocol/client";
import { chromium, type Page } from "playwright";
import { type Ending, must, setup } from "../support.ts";

/** A tab in the browser at `CHROMIUM`, or in the one that Playwright installs. A mistake on the page fails the test. */
export async function openTab(t: Ending) {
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
export async function listen(t: Ending) {
  let answer: (request: Request) => Response | Promise<Response> = () => new Response(null, { status: 503 });
  const server = serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => answer(request) });
  await once(server, "listening");
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const world = setup(t, origin);
  answer = world.app.fetch;
  return { ...world, origin };
}

/** Calls a tool and shows its panel, as a chat does. `before` can answer a call of the panel in place of the server. */
export async function showTool(
  tab: Page,
  client: Client,
  name: string,
  args: Record<string, unknown>,
  before = (_: ToolCall): unknown => undefined,
) {
  const { uri } = must((await client.listResources()).resources[0]);
  const [content] = (await client.readResource({ uri })).contents;
  assert.ok(content && "text" in content);
  const result = await client.callTool({ name, arguments: args });
  const callTool = async (call: ToolCall) => {
    const instead = before(call);
    const answer = await client.callTool(call);
    return instead ?? answer;
  };
  await showPanel(tab, { html: content.text, args, result, callTool });
  return tab.frameLocator("iframe");
}
