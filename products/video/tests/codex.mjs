// Exercise the Codex app-server transport directly, without a model turn or user config changes.

import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { readPeople } from "@agent-access/client";
import { serve } from "@hono/node-server";
import { createVideo, peopleOf } from "../src/server.ts";

const home = await mkdtemp(join(tmpdir(), "codex-video-"));
let service;
const server = serve({ hostname: "127.0.0.1", port: 0, fetch: (r) => service.app.fetch(r) });
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const people = readPeople({ OWNER_KEY: randomUUID() }, peopleOf(origin));
service = createVideo({ origin, database: ":memory:", people });
const token = (await people.connecting(await people.identity("me"))).key;
const child = spawn(
  "codex",
  ["app-server", "-c", `mcp_servers.video={url="${origin}/mcp",bearer_token_env_var="VIDEO_ACCESS"}`],
  {
    cwd: home,
    env: { ...process.env, CODEX_HOME: home, VIDEO_ACCESS: token },
    stdio: ["pipe", "pipe", "inherit"],
  },
);
const waiting = new Map();
let counter = 0;
function rpc(method, params) {
  const id = ++counter;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timeout " + method)), 120000);
    waiting.set(id, (msg) => {
      clearTimeout(timer);
      if (msg.error) reject(new Error(method + ": " + JSON.stringify(msg.error)));
      else resolve(msg.result);
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
}
createInterface({ input: child.stdout }).on("line", (line) => {
  const msg = JSON.parse(line);
  waiting.get(msg.id)?.(msg);
  waiting.delete(msg.id);
});
try {
  if (process.env.CLAUDE_BIN) {
    const config = {
      mcpServers: {
        video: { type: "http", url: origin + "/mcp", headers: { Authorization: "Bearer " + token } },
      },
    };
    await writeFile(join(home, ".claude.json"), JSON.stringify(config), { mode: 0o600 });
    const { stdout } = await promisify(execFile)(process.env.CLAUDE_BIN, ["mcp", "list"], {
      cwd: home,
      env: {
        PATH: process.env.PATH,
        HOME: home,
        CLAUDE_CONFIG_DIR: home,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      },
      timeout: 30000,
    });
    console.log(stdout);
    assert.match(stdout, /video.*Connected/i);
  }
  await rpc("initialize", {
    clientInfo: { name: "video_test", title: "Video test", version: "1" },
    capabilities: { experimentalApi: true },
  });
  child.stdin.write('{"jsonrpc":"2.0","method":"initialized"}\n');
  const { thread } = await rpc("thread/start", {
    ephemeral: true,
    cwd: home,
    approvalPolicy: "never",
    sandbox: "read-only",
  });
  const params = { threadId: thread.id, server: "video" };
  const status = await rpc("mcpServerStatus/list", { threadId: thread.id, serverName: "video" });
  const inventory = status.data.find((s) => s.name === "video");
  assert.ok(inventory?.tools.open_video, "Missing video registration: " + inventory?.runtimeStatus);
  console.log("Codex discovered", Object.keys(inventory.tools).length, "tools");
  const uri = inventory.tools.open_video._meta.ui.resourceUri;
  const panel = await rpc("mcpServer/resource/read", { ...params, uri });
  assert.match(panel.contents[0].text, /ui\/initialize/);
  console.log("Codex retrieved", uri);
  async function call(tool, args) {
    const result = await rpc("mcpServer/tool/call", { ...params, tool, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    console.log("Codex called", tool);
    return JSON.parse(result.content[0].text);
  }
  const v = await call("create_video", {
    title: "Codex test",
    scenes: [
      { text: "First cut", seconds: 1 },
      { shape: "knot", seconds: 1 },
    ],
  });
  const p = { video: v.id, revision: v.revision };
  await call("comment_video", { ...p, at: 0.5, body: "Start with 3D" });
  const result = await call("cut_video", { ...p, operations: [{ op: "move", index: 1, to: 0 }] });
  const { project, comments } = await call("open_video", { video: v.id });
  assert.equal(project.scenes[0].shape, "knot");
  assert.equal(comments.length, 1);
  assert.equal(project.revision, result.revision);
  if (process.env.VIDEO_RENDER === "1") {
    const { stdout: audio } = await promisify(execFile)(
      "ffmpeg",
      ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-ar", "16000", "-f", "wav", "-"],
      { encoding: "buffer" },
    );
    const asset = await call("import_media", {
      video: v.id,
      name: "test.wav",
      type: "audio/wav",
      base64: audio.toString("base64"),
    });
    const levels = await call("analyze_media", { video: v.id, asset: asset.id });
    assert.ok(levels.peakDb);
    const dubbed = await call("add_voiceover", {
      video: v.id,
      revision: result.revision,
      asset: asset.id,
      start: 0.1,
      seconds: 0.9,
    });
    assert.equal(dubbed.audio[0].kind, "voiceover");
    const captioned = await call("set_subtitles", {
      video: v.id,
      revision: dubbed.revision,
      text: "WEBVTT\n\n00:00.200 --> 00:00.800\nAgent cut",
    });
    assert.match((await call("read_subtitles", { video: v.id })).text, /Agent cut/);
    const job = { video: v.id, revision: captioned.revision };
    await call("start_render", job);
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const state = await call("render_status", { video: v.id });
      if (state.status === "ready") break;
      assert.equal(state.status, "rendering");
    }
    const frame = await rpc("mcpServer/tool/call", {
      ...params,
      tool: "inspect_frame",
      arguments: { ...job, at: 0.5 },
    });
    assert.ok(frame.content.some((item) => item.type === "image" && item.data.length > 1000));
    console.log("Codex received an exported JPEG frame");
  }
} finally {
  child.stdin.end();
  child.kill();
  server.close();
  server.closeAllConnections();
  service.close();
  await rm(home, { recursive: true, force: true });
}
