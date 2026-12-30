import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { panel } from "./editor.ts";

// Exercise the real Video service through the same gateway and grants as the other products.
export async function exerciseVideo({
  first,
  second,
  viewer,
  colleague,
  other,
  excluded,
}) {
  const uri = (await first.client.listResources()).resources.find((r) =>
    r.uri.startsWith("ui://agent-video/"),
  )?.uri;
  assert.ok(uri);
  const tools = await first.tools();
  assert.equal(
    new Set(tools).size,
    tools.length,
    "Tool aliases must be unique across products",
  );
  assert.ok(!tools.includes("create_video"));
  assert.ok(tools.includes("cut_video"));
  assert.ok(!(await viewer.tools()).includes("video_create_video"));
  assert.ok(!(await viewer.tools()).includes("cut_video"));
  assert.ok(!(await excluded.tools()).includes("video_open_video"));
  await assert.rejects(excluded.client.readResource({ uri }));
  await assert.rejects(excluded.raw("open_video"), /not shared/);

  const home = await first.call("kit_home");
  const start = home.start.find(
    ({ open }) => open.tool === "video_create_video",
  );
  assert.ok(start);
  const { id: video, revision } = await first.call(
    start.open.tool,
    start.open.arguments,
  );
  const title = "A short film";
  const edited = await first.call("video_edit_video", {
    video,
    revision,
    title,
    scenes: [{ text: "First cut", seconds: 1 }],
  });
  const search = await second.call("kit_home", { query: title });
  assert.equal(search.partial, false);
  assert.deepEqual(
    search.items.map((i) => i.id),
    [video],
  );
  assert.deepEqual(search.items[0].open, {
    tool: "video_open_video",
    arguments: { video },
  });
  for (const denied of [excluded, colleague, other]) {
    const results = await denied.call("kit_home", { query: title });
    assert.equal(results.items.length, 0);
  }
  for (const stranger of [colleague, other]) {
    assert.ok((await stranger.raw("video_open_video", { video })).isError);
  }
  const view = await viewer.call("video_open_video", { video });
  assert.equal(view.role, "viewer");
  assert.equal(view.project.title, title);
  // Video omits writes from its live catalog for a viewer. No dispatch is permitted.
  await assert.rejects(
    viewer.raw("video_edit_video", {
      video,
      revision: edited.revision,
      title: "Forbidden",
    }),
    { code: -32602, message: /not shared/ },
  );
  assert.equal((await first.call("video_read_video", { video })).title, title);
  assert.ok(
    !(await viewer.call("kit_home")).start.some(
      (i) => i.open.tool === "video_create_video",
    ),
  );

  await panel(second.client, "video_open_video", { video }, async (frame) => {
    await frame.locator("#caption").fill("Final cut");
    await frame.getByRole("button", { name: "Apply" }).click();
    await frame.getByText("r3", { exact: true }).waitFor();
    await frame.locator("#message").fill("Ready for review");
    await frame.getByRole("button", { name: "Post" }).click();
    await frame.getByText(/Ready for review/).waitFor();
  });
  const { project, comments } = await first.call("video_open_video", { video });
  assert.equal(project.scenes[0].text, "Final cut");
  assert.equal(comments[0].body, "Ready for review");
  const conflict = await first.raw("video_edit_video", {
    video,
    revision: edited.revision,
    title: "Old cut",
  });
  assert.ok(conflict.isError);
  assert.equal(conflict._meta.kit.refused, "request");
  assert.equal(
    (await first.call("video_video_history", { video })).versions.length,
    3,
  );
  console.log(
    "Video search, consent, project isolation, panel edits and handoff passed",
  );

  if (process.env.KIT_VIDEO_RENDER === "1") {
    const job = { video, revision: project.revision };
    await first.call("video_start_render", job);
    for (let count = 0; count < 120; count++) {
      const state = await second.call("video_render_status", { video });
      assert.equal(state.revision, job.revision);
      if (state.status === "ready") {
        assert.ok(state.studio.endsWith("/studio#" + video));
        break;
      }
      assert.equal(state.status, "rendering");
      await delay(1000);
    }
    const inspected = await viewer.raw("video_inspect_frame", {
      ...job,
      at: 0.5,
    });
    assert.ok(
      inspected.content.some(
        (c) =>
          c.type === "image" &&
          c.mimeType === "image/jpeg" &&
          c.data.startsWith("/9j/"),
      ),
    );
    console.log("Video render and private frame review passed");
  }
}
