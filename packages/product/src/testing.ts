/** A stand-in for the chat app, to test a panel in a real browser with Playwright. */
import { fileURLToPath } from "node:url";

/** The parts of a Playwright `Page` that this needs. */
export interface Tab {
  exposeFunction(name: string, work: (call: ToolCall) => unknown): Promise<unknown>;
  route(url: string, answer: (route: Route) => Promise<void>): Promise<unknown>;
  goto(url: string): Promise<unknown>;
  addScriptTag(script: { path: string }): Promise<unknown>;
  evaluate<Input>(work: (input: Input) => void, input: Input): Promise<unknown>;
}
interface Route {
  fulfill(answer: { contentType: string; body: string }): Promise<void>;
}
export interface ToolCall {
  name: string;
  arguments: Record<string, unknown>;
}
export interface Shown {
  html: string;
  /** What the tool that opened the panel was called with, and what it answered. */
  args: Record<string, unknown>;
  result: unknown;
  /** Answers the calls of the panel. "lost" is a call that the chat app could not deliver. */
  callTool: (call: ToolCall) => unknown;
  /** The chat gives the panel the height that it asks for. Otherwise it has a tab of its own. */
  inline?: boolean;
}

/** Then look at `tab.frameLocator("iframe")`. What the panel said in the chat is in `window.messages`. */
export async function showPanel(tab: Tab, shown: Shown): Promise<void> {
  const { html, args, result, callTool, inline = false } = shown;
  const [fits, size] = inline
    ? ['data-fits="yes" ', "width:700px;height:120px"]
    : ["", "width:850px;height:680px"];
  await tab.exposeFunction("runTool", callTool);
  await tab.route("http://localhost/panel", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<iframe ${fits}sandbox="allow-scripts" style="${size}"></iframe>`,
    }),
  );
  await tab.goto("http://localhost/panel");
  await tab.addScriptTag({ path: fileURLToPath(new URL("../assets/chat.js", import.meta.url)) });
  await tab.evaluate((data) => (globalThis as unknown as Chat).attachPanel(data), {
    html,
    args,
    result,
  });
}
interface Chat {
  attachPanel(data: object): void;
}
