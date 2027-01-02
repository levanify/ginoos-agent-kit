import assert from "node:assert/strict";
import { test } from "node:test";
import { showPanel } from "@miso-agent-stack/product/testing";
import { chromium } from "playwright";
import { homeView } from "../src/home.ts";

test("The home view asks for an item by its name", async (t) => {
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM && { executablePath: process.env.CHROMIUM }),
  });
  t.after(() => browser.close());
  const tab = await browser.newPage();
  const open = { tool: "tables_read_base", arguments: { base: "b_1" } };
  const items = [{ id: "b_1", title: "Orders", type: "base", open }];
  const result = { content: [], structuredContent: { partial: false, start: [], items } };
  await showPanel(tab, { html: homeView.text, args: {}, result, callTool: () => result });
  const frame = tab.frameLocator("iframe");
  await frame.getByRole("button", { name: /Orders/ }).click();
  await frame.getByText("Requested in chat.").waitFor();
  const [text] = await tab.evaluate(() => (window as unknown as { messages: string[] }).messages);
  assert.match(text ?? "", /^Open “Orders”/);
  assert.match(text ?? "", /tables_read_base .*{"base":"b_1"}/);
});
