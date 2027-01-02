declare global {
  interface Window {
    messages: string[];
  }
}

import assert from "node:assert/strict";
import { showPanel } from "@miso-agent-stack/product/testing";
import type { Client } from "@modelcontextprotocol/client";
import { Schema } from "effect";
import { chromium, type FrameLocator } from "playwright";

/** What the panels of Office, Sites and Video call without the name of their product. */
const PLAIN = new Set([
  ...["fetch", "edit", "undo", "load_preview", "open_video", "cut_video"],
  ...["comment_video", "start_render", "render_status", "inspect_frame"],
]);

const opened = Schema.decodeUnknownSync(Schema.Struct({ resourceUri: Schema.String }));

export async function panel(
  client: Client,
  name: string,
  args: Record<string, string>,
  check: (frame: FrameLocator) => Promise<void>,
) {
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: "chrome" }),
    headless: true,
  });
  try {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(9000);
    const errors: string[] = [];
    tab.on("pageerror", (err) => errors.push(err.message));
    const tools = (await client.listTools()).tools;
    const { resourceUri: uri } = opened(tools.find((t) => t.name === name)?._meta?.ui);
    const page = (await client.readResource({ uri })).contents[0];
    assert.ok(page && "text" in page);
    assert.equal(
      page._meta?.ui && (page._meta.ui as Record<string, unknown>).preferredDisplayMode,
      "fullscreen",
    );
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError);
    await showPanel(tab, {
      html: page.text,
      args,
      result,
      callTool: async (params) => {
        assert.ok(tools.some((tool) => tool.name === params.name) || PLAIN.has(params.name));
        const answer = await client.callTool({ ...params });
        if (answer.isError) console.log("callback refused", params.name);
        return answer;
      },
    });
    const frame = tab.frameLocator("iframe");
    try {
      await check(frame);
      assert.deepEqual(errors, []);
    } catch (err) {
      console.error(errors.slice(0, 2), (await frame.locator("body").innerText()).slice(0, 300));
      throw err;
    }
  } finally {
    await browser.close();
  }
}

export function panelEdit(client: Client, sheet: string, afterSave: () => Promise<void>) {
  return panel(client, "office_open", { id: sheet, place: "Sheet1!B1" }, async (frame) => {
    await frame.getByRole("gridcell", { name: /^B1 / }).dblclick();
    const field = frame.getByRole("textbox", { name: "New value for B1" });
    await field.fill("150");
    await field.press("Enter");
    await frame.getByLabel("B1 150", { exact: true }).waitFor();
    await afterSave();
    await frame.getByLabel("B2 55", { exact: true }).waitFor({ timeout: 20000 });
  });
}
export function editText(client: Client, id: string, original: string, after: string) {
  return panel(client, "office_open", { id }, async (frame) => {
    await frame.getByRole("button", { name: new RegExp(`: ${original}$`) }).dblclick();
    const field = frame.getByRole("textbox", { name: /New text for/ });
    await field.fill(after);
    await field.press("Control+Enter");
    await frame.getByRole("button", { name: new RegExp(`: ${after}$`) }).waitFor();
  });
}
export function picker(client: Client, id: string) {
  return panel(client, "kit_home", {}, async (frame) => {
    const input = frame.getByRole("searchbox");
    await input.fill("Missing search result");
    await input.press("Enter");
    await frame.getByText("No matching work.").waitFor();
    await input.fill("Quarterly");
    await frame.getByRole("button", { name: "Search", exact: true }).click();
    await frame.getByRole("button", { name: /Quarterly revenue/ }).click();
    await frame.getByText("Requested in chat.").waitFor();
    const [text] = await input.page().evaluate(() => window.messages);
    assert.ok(text?.includes("office_open") && text.includes(id));
  });
}

export function sitePreview(client: Client, site: string) {
  return panel(client, "sites_preview_site", { site }, async (frame) => {
    await frame.frameLocator("iframe").getByRole("heading", { name: "Investor update" }).waitFor();
  });
}
