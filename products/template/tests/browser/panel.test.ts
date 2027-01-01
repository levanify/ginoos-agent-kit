/** The panel in a chat, with the tools of the real server behind it. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolCall } from "@agent-kit/product/testing";
import { atEnd } from "@agent-kit/testing";
import { openTab } from "@agent-kit/testing/browser";
import { type TestContext, test } from "vitest";
import { must, setup } from "../support.ts";
import { showTool } from "./support.ts";

/** `before` can answer a call in place of the server. "lost" is an answer that did not arrive. */
async function open(
  t: TestContext,
  { canWrite = true, before = (_: ToolCall): unknown => undefined } = {},
) {
  const { connect, send, key, read } = await setup(t);
  const { id } = await (
    await send(key, "POST", "/v1/notes", { title: "<b>Plan</b>", body: "One" })
  ).json();
  const client = await connect(canWrite ? key : read);
  const { tools } = await client.listTools();
  const opens = must(tools.find(({ _meta }) => JSON.stringify(_meta?.ui)?.includes("resourceUri")));
  const panel = await showTool(await openTab(t), client, opens.name, { note: id }, before);
  await panel.getByText(/^Revision 1 · Alice via Claude/).waitFor();
  return { panel, now: async () => (await send(key, "GET", `/v1/notes/${id}`)).json() };
}

test("somebody adds and undoes in the panel", async (t) => {
  const { panel, now } = await open(t);
  await panel.getByRole("heading", { name: "<b>Plan</b>" }).waitFor();
  await panel.getByLabel("Add to it").fill("Two");
  await panel.getByLabel("Add to it").press("Enter");
  await panel.getByText("One Two").waitFor();
  assert.equal((await now()).body, "One\nTwo");
  await panel.getByRole("button", { name: "Undo the last change" }).click();
  await panel.getByText(/^Revision 3/).waitFor();
  assert.equal((await now()).body, "One");
});

test("after a lost answer the text is still there, and sending it again adds it once", async (t) => {
  let isLost = true;
  const { panel, now } = await open(t, {
    before({ name }) {
      if (name !== "add_to_note" || !isLost) return undefined;
      isLost = false;
      return "lost";
    },
  });
  await panel.getByLabel("Add to it").fill("Two");
  await panel.getByRole("button", { name: "Add" }).click();
  await panel.getByText(/Connection unavailable/).waitFor();
  assert.equal(await panel.getByLabel("Add to it").inputValue(), "Two");
  await panel.getByRole("button", { name: "Add" }).click();
  await panel.getByText(/^Revision 2/).waitFor();
  assert.equal((await now()).body, "One\nTwo");
});

test("somebody who may only read is offered nothing else", async (t) => {
  const { panel } = await open(t, { canWrite: false });
  await panel.getByText("One").waitFor();
  assert.deepEqual(await panel.getByRole("button").allTextContents(), ["Refresh"]);
});

test("the panel is empty after access ended", async (t) => {
  let isOver = false;
  const { panel } = await open(t, { before: () => (isOver ? "lost" : undefined) });
  isOver = true;
  await panel.getByRole("button", { name: "Refresh" }).click();
  await panel.getByText(/Connection unavailable/).waitFor();
  assert.equal(await panel.getByText("One").count(), 0);
});

test("pnpm try takes a picture of a panel and of the page", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "try-"));
  atEnd(t, () => rmSync(folder, { recursive: true, force: true }));
  for (const args of [["read_note"], []]) {
    const picture = join(folder, `${args.length}.png`);
    execFileSync("node", ["scripts/try.ts", ...args, "--as", "viewer", "--picture", picture], {
      stdio: "pipe",
    });
    assert.ok(statSync(picture).size > 5000);
  }
});
