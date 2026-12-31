import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { PREFIX_META, toolName } from "@agent-kit/product/panel";
import { showPanel, type ToolCall } from "@agent-kit/product/testing";
import type { Scope } from "@agent-access/client";
import { create, project, setup } from "../support.ts";
import { chrome, newPage } from "./chrome.ts";

/** The panel in a chat, on a project with one task. `prefix` is what Kit writes into its page. */
async function panel(
  t: TestContext,
  { prefix = "", scopes = ["read", "write"] as Scope[] } = {},
) {
  const w = await setup(t);
  const writer = w.agent(["read", "write"], { delegated: !!prefix });
  const { rpc, call } = w.agent(scopes, { delegated: !!prefix });
  const commit = async (expectedRevision: number, ...edits: object[]) => {
    const requestId = "test" + expectedRevision;
    const change = { project, expectedRevision, requestId, edits };
    const { isError, content } = await writer.call("commit", change);
    assert(!isError, content[0].text);
  };
  await commit(0, ...create(null).edits);
  const { uri } = (await rpc("resources/list")).resources[0];
  const { contents } = await rpc("resources/read", { uri });
  const html: string = contents[0].text;
  const meta = `<meta name="${PREFIX_META}" content="${prefix}">`;
  const calls: ToolCall[] = [];
  let answer = (args: ToolCall): unknown =>
    call(args.name.slice(prefix.length), args.arguments);
  const page = await newPage(t, await chrome(t));
  await showPanel(page, {
    html: prefix ? html.replace("<!doctype html>", "$&" + meta) : html,
    args: { project },
    result: await call("project", { project }),
    callTool(args) {
      calls.push(args);
      return answer(args);
    },
  });
  const frame = page.frameLocator("iframe");
  await frame.getByText("WEB-1").waitFor();
  return {
    ...{ frame, page, calls, commit, call },
    move: frame.getByLabel("Move WEB-1"),
    refresh: frame.getByRole("button", { name: "Refresh" }),
    answerWith(next: typeof answer) {
      answer = next;
    },
  };
}

for (const prefix of ["", "kanban_", "boards_"])
  test(`the panel moves a task with tools that begin with "${prefix}"`, async (t) => {
    const { frame, move, calls, call } = await panel(t, { prefix });
    await move.selectOption("doing");
    await frame.getByText("In progress · 1").waitFor();
    const page = {
      querySelector: () => ({ getAttribute: () => prefix }) as never,
    };
    assert.deepEqual(
      calls.map(({ name }) => name),
      [toolName("commit", page), toolName("project", page)],
    );
    const { structuredContent } = await call("task", {
      project,
      task: "WEB-1",
    });
    assert.equal(structuredContent.task.column, "doing");
  });

test("the panel shows what others changed after Refresh, as text", async (t) => {
  const { frame, page, refresh, commit } = await panel(t);
  await frame.getByText("WEB · Revision 1").waitFor();
  const title = "<img src=x> & more";
  await commit(
    1,
    { type: "create", column: "todo", fields: { title, priority: "high" } },
    { type: "archive", task: "WEB-1", archived: true },
  );
  await refresh.click();
  await frame.getByText("WEB · Revision 2").waitFor();
  await frame.getByText("WEB-2 · high").waitFor();
  assert.equal(await frame.locator("article div").innerText(), title);
  assert.equal(await frame.locator("article").count(), 1);
  assert.equal(await frame.locator("img").count(), 0);
  assert.equal(await page.locator("iframe").count(), 1);
});

test("the panel offers no move to who may only read", async (t) => {
  const { frame, move, refresh, calls } = await panel(t, { scopes: ["read"] });
  await frame.getByText("Read only").waitFor();
  assert.equal(await move.count(), 0);
  await refresh.click();
  await frame.getByText("Read only").waitFor();
  assert(calls.every(({ name }) => name === "project"));
});

test("the panel hides the project when a call is refused or lost, and comes back", async (t) => {
  const { frame, move, refresh, commit, answerWith, call } = await panel(t);
  // The panel knows revision 1, so its change is refused.
  await commit(1, { type: "comment", task: "WEB-1", body: "Meanwhile" });
  await move.selectOption("doing");
  await frame.getByText("Refresh before continuing").waitFor();
  assert.equal(await frame.locator("article").count(), 0);
  await refresh.click();
  await frame.getByText("Backlog · 1").waitFor();
  answerWith(() => "lost");
  await refresh.click();
  await frame.getByText("Refresh before continuing").waitFor();
  assert.equal(await frame.locator("article").count(), 0);
  answerWith(({ name, arguments: args }) => call(name, args));
  await refresh.click();
  await frame.getByText("WEB-1").waitFor();
});

test("the panel forgets the project when the chat closes it", async (t) => {
  const { frame, page } = await panel(t);
  await page.evaluate(() => {
    const message = { jsonrpc: "2.0", id: 99, method: "ui/resource-teardown" };
    document.querySelector("iframe")?.contentWindow?.postMessage(message, "*");
  });
  await frame.locator("article").waitFor({ state: "detached" });
  assert.equal(await frame.getByText("First").count(), 0);
});
