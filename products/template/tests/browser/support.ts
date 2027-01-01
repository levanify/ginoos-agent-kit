import assert from "node:assert/strict";
import type { Route } from "@agent-kit/product/effect";
import { serve } from "@agent-kit/product/effect/node";
import { showPanel, type ToolCall } from "@agent-kit/product/testing";
import type { Client } from "@modelcontextprotocol/client";
import { Effect, Exit, Scope } from "effect";
import { chromium, type Page } from "playwright";
import { type Ending, freePort, must, setup } from "../support.ts";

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

/** The world of `setup` at an address of its own. `more` are routes that only this needs. */
export async function listen(t: Ending, more: readonly Route[] = []) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const { routes, app, ...world } = await setup(t, origin);
  const scope = Scope.makeUnsafe();
  t.after(() => Effect.runPromise(Scope.close(scope, Exit.void)));
  const open = [...more, ...(routes.open ?? [])];
  const served = serve({ ...routes, open }, { port, host: "127.0.0.1" });
  await app.runtime.runPromise(Scope.provide(served, scope));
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
