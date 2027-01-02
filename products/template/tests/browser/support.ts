import assert from "node:assert/strict";
import type { Route } from "@miso-agent-stack/product/effect";
import { serve } from "@miso-agent-stack/product/effect/node";
import { showPanel, type ToolCall } from "@miso-agent-stack/product/testing";
import { atEnd, type Ending, freePort } from "@miso-agent-stack/testing";
import type { Client } from "@modelcontextprotocol/client";
import { Effect, Exit, Scope } from "effect";
import type { Page } from "playwright";
import { must, start } from "../support.ts";

/** The server of `start` at an address of its own. `more` are routes that only this needs. */
export async function listen(t: Ending, more: readonly Route[] = []) {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const server = await start(t, origin);
  const { routes, app } = server;
  const scope = Scope.makeUnsafe();
  atEnd(t, () => Effect.runPromise(Scope.close(scope, Exit.void)));
  const open = [...more, ...(routes.open ?? [])];
  const served = serve({ ...routes, open }, { port, host: "127.0.0.1" });
  await app.runtime.runPromise(Scope.provide(served, scope));
  return server;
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
