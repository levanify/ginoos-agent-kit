/** The compact editor in a sandboxed frame, with a page that speaks MCP Apps as a chat app does. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { PREFIX_META } from "@agent-kit/product/panel";
import { showPanel } from "@agent-kit/product/testing";
import { blackThenWhite, setup } from "../support.ts";
import { openBrowser } from "./support.ts";

/** `handle` is what Kit calls this product. Without one, the panel is shown by Agent Video itself. */
async function panel(t: TestContext, { canWrite = true, handle = "" } = {}) {
  const world = setup(t, { render: async () => blackThenWhite() });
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
  t.after(() => assert.deepEqual(errors, []));
  const called: string[] = [];
  await showPanel(page, {
    // Kit writes the handle into the page, and offers the tools under that name.
    html: handle
      ? html.replace(/^<!doctype html>/i, `$&<meta name="${PREFIX_META}" content="${handle}">`)
      : html,
    args,
    result: await call(token, "open_video", args),
    callTool: ({ name, arguments: input }) => {
      called.push(name);
      return name.startsWith(handle) ? call(token, name.slice(handle.length), input) : "lost";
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
    assert.partialDeepStrictEqual(project.scenes, [
      { text: "The end" },
      { text: "Light in motion", seconds: 4 },
    ]);
    assert.equal(comments.length, 1);

    await frame.locator("#render").click();
    await frame.getByText(/Rendered frame/).waitFor();
    assert.match(
      (await frame.locator("#display img").getAttribute("src")) ?? "",
      /^data:image\/jpeg;base64,/,
    );
    assert.deepEqual(
      [...new Set(called)].sort(),
      ["comment_video", "cut_video", "inspect_frame", "open_video", "render_status", "start_render"].map(
        (name) => handle + name,
      ),
    );
    if (process.env.ARTIFACTS) await page.screenshot({ path: join(process.env.ARTIFACTS, "panel.png") });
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

test("offers nothing that a viewer may not do", async (t) => {
  const { frame } = await panel(t, { canWrite: false });
  for (const id of ["edit", "comment", "split", "render", "back", "next"])
    assert.equal(await frame.locator("#" + id).isVisible(), false, id);
});
