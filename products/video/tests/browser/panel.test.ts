/** The compact editor in a sandboxed frame, with a page that speaks MCP Apps as a chat app does. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { PREFIX_META } from "@miso-agent-stack/product/panel";
import { showPanel } from "@miso-agent-stack/product/testing";
import { atEnd } from "@miso-agent-stack/testing";
import { type TestContext, test } from "vitest";
import { blackThenWhite, has, setup } from "../support.ts";
import { openBrowser } from "./support.ts";

/** `handle` is what Kit calls this product. Without one, the panel is shown by Agent Video itself. */
async function panel(
  t: TestContext,
  { canWrite = true, handle = "", answer = async (_tool: string) => true } = {},
) {
  const world = await setup(t, { render: async () => blackThenWhite() });
  const { key, read, sdk, call } = world;
  const token = canWrite ? key : read;
  const { id } = await sdk.create({
    title: "Story review",
    scenes: [
      { text: "The opening", seconds: 4 },
      { text: "The end", seconds: 2 },
    ],
  });
  const args = { video: id };
  const html = await world.panel(token);
  const browser = await openBrowser(t);
  const page = await browser.newPage({ viewport: { width: 900, height: 720 } });
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  atEnd(t, () => assert.deepEqual(errors, []));
  const called: string[] = [];
  await showPanel(page, {
    // Kit writes the handle into the page, and offers the tools under that name.
    html: handle
      ? html.replace(/^<!doctype html>/i, `$&<meta name="${PREFIX_META}" content="${handle}">`)
      : html,
    args,
    result: await call(token, "open_video", args),
    callTool: async ({ name, arguments: input }) => {
      called.push(name);
      if (!name.startsWith(handle)) return "lost";
      const tool = name.slice(handle.length);
      const result = await call(token, tool, input);
      return (await answer(tool))
        ? result
        : { isError: true, content: [{ type: "text", text: "Connection lost" }] };
    },
  });
  const frame = page.frameLocator("iframe");
  await frame.getByText("Story review").waitFor();
  return { frame, page, sdk, id, called };
}

for (const handle of ["", "films_"])
  test(`edits, notes and renders, with ${handle || "no"} prefix for its tools`, async (t) => {
    const { frame, page, sdk, id, called } = await panel(t, { handle });
    await frame.locator("#caption").fill("Light in motion");
    await frame.getByText("Apply").click();
    await frame.getByText("r2", { exact: true }).waitFor();
    await frame.locator("#message").fill("Shorten the pause here.");
    await frame.getByText("Post").click();
    await frame.getByText(/Shorten the pause here/).waitFor();
    await frame.locator("#next").click();
    await frame.getByText("r3", { exact: true }).waitFor();
    const { project, comments } = await sdk.open(id);
    has(project.scenes, [{ text: "The end" }, { text: "Light in motion", seconds: 4 }]);
    assert.equal(comments.length, 1);

    await frame.locator("#render").click();
    await frame.getByText(/Rendered frame/).waitFor();
    assert.match(
      (await frame.locator("#display img").getAttribute("src")) ?? "",
      /^data:image\/jpeg;base64,/,
    );
    assert.deepEqual(
      [...new Set(called)].sort(),
      [
        "comment_video",
        "cut_video",
        "inspect_frame",
        "open_video",
        "render_status",
        "start_render",
      ].map((name) => handle + name),
    );
    if (process.env.ARTIFACTS)
      await page.screenshot({ path: join(process.env.ARTIFACTS, "panel.png") });
  });

test("splits a shot where the playhead is, and shows what somebody else changed", async (t) => {
  const { frame, sdk, id } = await panel(t);
  await frame.locator("#bar").fill("1.5");
  await frame.locator("#split").click();
  await frame.getByText("r2", { exact: true }).waitFor();
  assert.deepEqual(
    (await sdk.read(id)).scenes.map(({ seconds }) => seconds),
    [1.5, 2.5, 2],
  );
  await sdk.edit(id, { revision: 2, title: "By an agent" });
  await frame.getByText("Apply").click();
  await frame.getByText(/Read the latest revision/).waitFor();
  assert.equal((await sdk.read(id)).title, "By an agent", "Nobody's work was overwritten");
  await frame.locator("#refresh").click();
  await frame.getByText("By an agent").waitFor();
});

test("keeps a caption that is typed for a shot, and its shot, while the cut changes", async (t) => {
  const { frame, sdk, id } = await panel(t);
  const caption = frame.locator("#caption");
  const isTyped = async (text: string) => assert.equal(await caption.inputValue(), text);
  await caption.fill("Words I typed");
  await frame.locator("#message").fill("A note");
  await frame.locator("#post").click();
  await frame.getByText(/A note/).waitFor();
  await isTyped("Words I typed");
  await frame.locator("#track button").nth(1).click();
  await isTyped("The end");
  await frame.locator("#track button").first().click();
  await isTyped("Words I typed");

  await sdk.cut(id, 1, [{ op: "insert", index: 0, scene: { text: "Intro", seconds: 1 } }]);
  await frame.locator("#refresh").click();
  await frame.getByText("r2", { exact: true }).waitFor();
  await isTyped("Words I typed");
  await frame.locator("#apply").click();
  await frame.getByText("r3", { exact: true }).waitFor();
  const words = async () =>
    (await sdk.read(id)).scenes.map((scene) => ("text" in scene ? scene.text : ""));
  assert.deepEqual(await words(), ["Intro", "Words I typed", "The end"]);
  await frame.locator("#next").click();
  await frame.getByText("r4", { exact: true }).waitFor();
  assert.deepEqual(await words(), ["Intro", "The end", "Words I typed"]);
  await isTyped("Words I typed");

  await caption.fill("Later words");
  const changed = { text: "By an agent", seconds: 2 };
  await sdk.cut(id, 4, [{ op: "replace", index: 2, scene: changed }]);
  await sdk.comment(id, 5, 0, "From an agent");
  await frame.locator("#message").fill("Refused");
  await frame.locator("#post").click();
  await frame.getByText(/Read the latest revision/).waitFor();
  await isTyped("Later words");
  await frame.locator("#refresh").click();
  await frame.getByText("r5", { exact: true }).waitFor();
  await isTyped("By an agent");
  assert.equal(await frame.locator("#message").inputValue(), "Refused");
});

test("a note is added once, and never takes the next one with it", async (t) => {
  let answer = async () => true;
  const { frame, sdk, id } = await panel(t, {
    answer: async (tool) => tool !== "comment_video" || answer(),
  });
  const [message, post] = [frame.locator("#message"), frame.locator("#post")];
  const written = async () => (await sdk.comments(id)).map(({ body }) => body).sort();
  const slow = Promise.withResolvers<boolean>();
  answer = () => slow.promise;
  await message.fill("First");
  await post.dblclick();
  await message.fill("Second, half wr");
  slow.resolve(true);
  await frame.locator("#notes", { hasText: "First" }).waitFor();
  assert.equal(await message.inputValue(), "Second, half wr");
  assert.deepEqual(await written(), ["First"]);

  answer = async () => false;
  await message.fill("Third");
  await post.click();
  await frame.getByText("Connection lost").waitFor();
  assert.equal(await message.inputValue(), "Third");
  answer = async () => true;
  await post.click();
  await frame.locator("#notes", { hasText: "Third" }).waitFor();
  assert.deepEqual(await written(), ["First", "Third"]);
});

test("offers nothing that a viewer may not do", async (t) => {
  const { frame } = await panel(t, { canWrite: false });
  for (const id of ["edit", "comment", "split", "render", "back", "next"])
    assert.equal(await frame.locator("#" + id).isVisible(), false, id);
});
