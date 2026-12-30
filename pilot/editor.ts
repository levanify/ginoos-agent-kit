import { z } from "zod";
declare global {
  interface Window {
    attachPanel(data: unknown): void;
    messages: string[];
  }
}
import { chromium, type FrameLocator } from "playwright";
import assert from "node:assert/strict";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

export async function panel(
  client: Client,
  name: string,
  args: Record<string, string>,
  check: (frame: FrameLocator) => Promise<void>,
) {
  const browser = await chromium.launch({
    ...(process.env.CHROMIUM
      ? { executablePath: process.env.CHROMIUM }
      : { channel: "chrome" }),
    headless: true,
  });
  try {
    const tab = await browser.newPage();
    tab.setDefaultTimeout(9000);
    const errors: string[] = [];
    tab.on("pageerror", (err) => errors.push(err.message));
    const tools = (await client.listTools()).tools;
    const { resourceUri: uri } = z
      .object({ resourceUri: z.string() })
      .parse(tools.find((t) => t.name === name)?._meta?.ui);
    const page = (await client.readResource({ uri })).contents[0];
    assert.ok("text" in page);
    assert.equal(
      page._meta?.ui &&
        (page._meta.ui as Record<string, unknown>).preferredDisplayMode,
      "fullscreen",
    );
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError);
    const allowed = new Set(
      name === "kit_home"
        ? ["kit_home"]
        : name === "video_open_video"
          ? [
              "open_video",
              "cut_video",
              "comment_video",
              "start_render",
              "render_status",
              "inspect_frame",
            ]
          : name === "sites_preview_site"
            ? ["load_preview"]
            : ["fetch", "edit", "undo"],
    );
    await tab.exposeFunction(
      "runTool",
      async (params: { name: string; arguments: Record<string, unknown> }) => {
        assert.ok(
          allowed.has(params.name) ||
            (["tables", "whiteboard", "brain", "memory"].some(
              (key) =>
                name.startsWith(key + "_") && params.name.startsWith(key + "_"),
            ) &&
              tools.some((t) => t.name === params.name)),
        );
        const answer = await client.callTool(params);
        if (answer.isError) console.log("callback refused", params.name);
        return answer;
      },
    );
    await tab.route("http://localhost/pilot", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<iframe sandbox="allow-scripts" style="width:850px;height:680px"></iframe>',
      }),
    );
    await tab.goto("http://localhost/pilot");
    await tab.addScriptTag({ path: "pilot/frame.js" });
    await tab.evaluate((data) => window.attachPanel(data), {
      html: page.text,
      args,
      result,
    });
    const frame = tab.frameLocator("iframe");
    try {
      await check(frame);
      assert.deepEqual(errors, []);
    } catch (err) {
      console.error(
        errors.slice(0, 2),
        (await frame.locator("body").innerText()).slice(0, 300),
      );
      throw err;
    }
  } finally {
    await browser.close();
  }
}

export function panelEdit(
  client: Client,
  sheet: string,
  afterSave: () => Promise<void>,
) {
  return panel(
    client,
    "office_open",
    { id: sheet, place: "Sheet1!B1" },
    async (frame) => {
      await frame.getByRole("gridcell", { name: /^B1 / }).dblclick();
      const field = frame.getByRole("textbox", { name: "New value for B1" });
      await field.fill("150");
      await field.press("Enter");
      await frame.getByLabel("B1 150", { exact: true }).waitFor();
      await afterSave();
      await frame
        .getByLabel("B2 55", { exact: true })
        .waitFor({ timeout: 20000 });
    },
  );
}
export function editText(
  client: Client,
  id: string,
  original: string,
  after: string,
) {
  return panel(client, "office_open", { id }, async (frame) => {
    await frame
      .getByRole("button", { name: new RegExp(": " + original + "$") })
      .dblclick();
    const field = frame.getByRole("textbox", { name: /New text for/ });
    await field.fill(after);
    await field.press("Control+Enter");
    await frame
      .getByRole("button", { name: new RegExp(": " + after + "$") })
      .waitFor();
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
    await frame
      .frameLocator("iframe")
      .getByRole("heading", { name: "Investor update" })
      .waitFor();
  });
}
