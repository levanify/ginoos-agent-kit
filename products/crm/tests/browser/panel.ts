/** The record view of Kit, in a stand-in for a chat app. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { showPanel, type ToolCall } from "@agent-kit/product/testing";
import { chromium } from "playwright";
import { first, organizations } from "../crew.ts";

test("the record view shows the record, follows changes and empties itself when access ends", async (t) => {
  const { CHROMIUM } = process.env;
  const browser = await chromium.launch(
    CHROMIUM ? { executablePath: CHROMIUM } : {},
  );
  t.after(() => browser.close());
  const { access, agent } = await organizations(t);
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  const kit = agent(alex, team, { kit: { personal: false } });
  const { id: companyId } = await kit.api.create("companies", {
    name: "Lumen",
  });
  const deal = await kit.api.create("deals", {
    ...{ name: "<b>Series A</b>", companyId, amount: 250000 },
    ...{ pipeline: "Investment", stage: "Sourced" },
  });
  const args = { kind: "deals", id: deal.id };
  const { uri } = first((await kit.rpc("resources/list")).resources);
  const page = first((await kit.rpc("resources/read", { uri })).contents).text;

  // As Kit serves it, where the tools of every product have a word in front.
  const html = page.replace(
    "<title>",
    '<meta name="agent-kit-tools" content="sales_"><title>',
  );
  const calls: ToolCall[] = [];
  const tab = await browser.newPage();
  tab.setDefaultTimeout(8000);
  await tab.clock.install();
  await showPanel(tab, {
    html,
    // Opened from a link in another product, so the tool was called with that link.
    args: { reference: "kitref.v1.abc" },
    result: await kit.call("get", args),
    callTool: async (call) => {
      calls.push(call);
      const plain = call.name.replace(/^sales_/, "");
      if ((await kit.send("tools/list")).status !== 200)
        return {
          isError: true,
          content: [{ type: "text", text: "No access" }],
        };
      return kit.call(plain, call.arguments);
    },
  });
  const panel = tab.frameLocator("iframe");
  await panel.getByRole("heading", { name: "<b>Series A</b>" }).waitFor();
  await panel.getByText("Sourced").waitFor();
  await panel.getByText("2500 USD").waitFor();
  assert.deepEqual(calls[0], { name: "sales_get", arguments: args });

  await kit.api.update("deals", deal.id, 1, { stage: "Screening" });
  await panel.getByRole("button", { name: "Refresh" }).click();
  await panel.getByText("Screening").waitFor();
  await panel.getByText("Version 2").waitFor();

  access.disallow(kit.token);
  await tab.clock.runFor(40_000);
  await panel.getByText("No access").waitFor();
  assert.equal(await panel.getByText("Series A").count(), 0);
});
