/** The installed Codex talks to a server here through its app server. No model turn, and no change to your settings. */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { atEnd, must } from "@miso-agent-stack/testing";
import { type TestContext, test } from "vitest";
import { z } from "zod";
import { listen } from "../browser/support.ts";
import { folder, has, tone } from "../support.ts";

const reply = z.object({
  id: z.number(),
  result: z.unknown().optional(),
  error: z.unknown().optional(),
});
const answer = z.object({
  isError: z.boolean().nullish(),
  content: z.array(
    z.object({ type: z.string(), text: z.string().optional(), data: z.string().optional() }),
  ),
});

async function codex(t: TestContext) {
  const { origin, token, sdk } = await listen(t);
  const home = folder(t);
  const server = `mcp_servers.video={url="${origin}/mcp",bearer_token_env_var="VIDEO_ACCESS"}`;
  const child = spawn("codex", ["app-server", "-c", server], {
    cwd: home,
    env: { ...process.env, CODEX_HOME: home, VIDEO_ACCESS: token },
    stdio: ["pipe", "pipe", "inherit"],
  });
  atEnd(t, () => child.kill());
  const waiting = new Map<number, (message: z.output<typeof reply>) => void>();
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message = reply.safeParse(JSON.parse(line));
    if (message.success) waiting.get(message.data.id)?.(message.data);
  });
  async function rpc<T extends z.ZodType>(
    schema: T,
    method: string,
    params: object,
  ): Promise<z.output<T>> {
    const id = waiting.size + 1;
    const { promise, resolve } = Promise.withResolvers<z.output<typeof reply>>();
    waiting.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    const { result, error } = await promise;
    if (error) throw Error(method + ": " + JSON.stringify(error));
    return schema.parse(result);
  }
  await rpc(z.unknown(), "initialize", {
    clientInfo: { name: "video_test", title: "Video test", version: "1" },
    capabilities: { experimentalApi: true },
  });
  child.stdin.write('{"jsonrpc":"2.0","method":"initialized"}\n');
  const { thread } = await rpc(z.object({ thread: z.object({ id: z.string() }) }), "thread/start", {
    ...{ ephemeral: true, cwd: home, approvalPolicy: "never", sandbox: "read-only" },
  });
  const params = { threadId: thread.id, server: "video" };
  const call = async (tool: string, input: object) => {
    const result = await rpc(answer, "mcpServer/tool/call", { ...params, tool, arguments: input });
    assert.ok(!result.isError, result.content[0]?.text);
    return result.content;
  };
  return { rpc, params, call, sdk };
}

test("Codex finds the tools and the panel, and edits a cut", { timeout: 90_000 }, async (t) => {
  const { rpc, params, call, sdk } = await codex(t);
  const inventory = z.object({
    data: z.array(
      z.object({
        name: z.string(),
        tools: z.record(
          z.string(),
          z.object({ _meta: z.object({ ui: z.object({ resourceUri: z.string() }).optional() }) }),
        ),
      }),
    ),
  });
  const { data } = await rpc(inventory, "mcpServerStatus/list", {
    ...{ threadId: params.threadId, serverName: "video" },
  });
  const { tools } = must(data.find(({ name }) => name === "video"));
  const uri = must(tools.open_video?._meta.ui?.resourceUri, "the panel of open_video");
  const resource = z.object({ contents: z.array(z.object({ text: z.string() })) });
  const { contents } = await rpc(resource, "mcpServer/resource/read", { ...params, uri });
  assert.match(must(contents[0]).text, /ui\/initialize/);

  await call("create_video", {
    title: "Codex test",
    scenes: [
      { text: "First cut", seconds: 1 },
      { shape: "knot", seconds: 1 },
    ],
  });
  const { id: video, revision } = must((await sdk.list())[0]);
  await call("comment_video", { video, revision, at: 0.5, body: "Start with 3D" });
  await call("cut_video", { video, revision, operations: [{ op: "move", index: 1, to: 0 }] });
  const { project, comments } = await sdk.open(video);
  has(project, { revision: 2, scenes: [{ shape: "knot" }, { text: "First cut" }] });
  assert.equal(comments.length, 1);

  const base64 = tone(1).toString("base64");
  await call("import_media", { video, name: "test.wav", type: "audio/wav", base64 });
  const asset = must((await sdk.media(video))[0]).id;
  await call("add_voiceover", { video, revision: 2, asset, start: 0.1, seconds: 0.9 });
  await call("start_render", { video, revision: 3 });
  for (;;) {
    const { status } = await sdk.status(video);
    if (status === "ready") break;
    assert.equal(status, "rendering");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const frame = await call("inspect_frame", { video, revision: 3, at: 0.5 });
  assert.ok(frame.some(({ type, data }) => type === "image" && must(data).length > 1000));
});

// Set CLAUDE_BIN to ask it too.
test("Claude Code connects", { skip: !process.env.CLAUDE_BIN }, async (t) => {
  const { origin, token } = await listen(t);
  const home = folder(t);
  const headers = { Authorization: "Bearer " + token };
  const config = { mcpServers: { video: { type: "http", url: origin + "/mcp", headers } } };
  await writeFile(join(home, ".claude.json"), JSON.stringify(config), { mode: 0o600 });
  const { stdout } = await promisify(execFile)(process.env.CLAUDE_BIN ?? "", ["mcp", "list"], {
    cwd: home,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      CLAUDE_CONFIG_DIR: home,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
    timeout: 30000,
  });
  assert.match(stdout, /video.*Connected/i);
});
