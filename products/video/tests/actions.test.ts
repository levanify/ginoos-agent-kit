/**
 * Every action, tried as everybody who could call it. A new action does not compile until it has an
 * example here, and the example is then run over MCP, HTTP and in the browser, by each role, twice, and against
 * an old revision.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { ROLES } from "@agent-access/client";
import { must } from "@agent-kit/testing";
import { type TestContext, test } from "vitest";
import { z } from "zod";
import type { ActionName } from "../src/actions.ts";
import { bearer, blackThenWhite, has, origin, sameFile, setup, tone } from "./support.ts";

type Prepared = { video: string; revision: number; clip: string; sound: string; comment: string };
type Example = {
  input(p: Prepared): Record<string, unknown>;
  /** A part of the answer that shows that it worked. Lists are given in full. */
  gives(p: Prepared): object;
  /** The answer has a picture of the white half of the footage, which starts after a second. */
  white?: true;
  /** Who may do it in a project that is shared with them. */
  least: "viewer" | "commenter" | "editor" | "anyone";
  /** For the rare write that does its work once more when it is sent again. Say why that is harmless. */
  repeats?: string;
};
const opening = { text: "Opening", seconds: 3 };

const examples: Record<ActionName, Example> = {
  list_videos: {
    least: "viewer",
    input: () => ({ text: "prepar" }),
    gives: (p) => ({ videos: [{ id: p.video, title: "Prepared" }] }),
  },
  create_video: {
    least: "anyone",
    input: () => ({ title: "Second", operationKey: "create-second" }),
    gives: () => ({ title: "Second", revision: 1, scenes: [{ text: "Opening scene" }] }),
  },
  read_video: {
    least: "viewer",
    input: ({ video }) => ({ video }),
    gives: ({ video }) => ({ id: video, revision: 2, scenes: [opening, {}] }),
  },
  open_video: {
    least: "viewer",
    input: ({ video }) => ({ video }),
    gives: (p) => ({
      project: { id: p.video },
      media: [{ id: p.clip }, { id: p.sound }],
      comments: [{ id: p.comment }],
      url: "http://localhost:4800/studio#" + p.video,
    }),
  },
  list_media: {
    least: "viewer",
    input: ({ video }) => ({ video }),
    gives: (p) => ({
      media: [{ id: p.clip, type: "video/mp4", hasAudio: false }, { id: p.sound }],
    }),
  },
  import_media: {
    least: "editor",
    input: ({ video }) => ({
      ...{ video, name: "short.wav", type: "audio/wav" },
      base64: sound.toString("base64"),
    }),
    gives: () => ({ name: "short.wav", type: "audio/wav", duration: 1, hasAudio: true }),
    repeats: "A second copy of a file changes no timeline.",
  },
  add_voiceover: {
    least: "editor",
    input: ({ video, revision, sound }) => ({
      video,
      revision,
      asset: sound,
      start: 1,
      seconds: 0.5,
    }),
    gives: (p) => ({
      revision: 3,
      audio: [{ kind: "music" }, { asset: p.sound, start: 1, seconds: 0.5, kind: "voiceover" }],
    }),
  },
  set_subtitles: {
    least: "editor",
    input: ({ video, revision }) => ({ video, revision, text: "00:01.000 --> 00:02.500\nHello" }),
    gives: () => ({ revision: 3, subtitles: [{ start: 1, seconds: 1.5, text: "Hello" }] }),
  },
  read_subtitles: {
    least: "viewer",
    input: ({ video }) => ({ video, format: "vtt" }),
    gives: () => ({
      revision: 2,
      text: "WEBVTT\n\n1\n00:00:00.500 --> 00:00:01.500\nFirst words\n",
    }),
  },
  inspect_media: {
    least: "viewer",
    input: ({ video, clip }) => ({ video, asset: clip, at: 1.5 }),
    gives: ({ clip }) => ({ asset: clip, at: 1.5 }),
    white: true,
  },
  analyze_media: {
    least: "viewer",
    input: ({ video, clip }) => ({ video, asset: clip }),
    gives: ({ clip }) => ({ asset: clip, offset: 0, end: 2, sceneChanges: [1], gaps: [] }),
  },
  edit_video: {
    least: "editor",
    input: ({ video, revision }) => ({ video, revision, title: "Renamed" }),
    gives: () => ({ revision: 3, title: "Renamed", subtitles: [{ text: "First words" }] }),
  },
  cut_video: {
    least: "editor",
    input: ({ video, revision }) => ({
      video,
      revision,
      operations: [{ op: "move", index: 1, to: 0 }],
    }),
    gives: ({ clip }) => ({
      ...{ revision: 3, scenes: [{ asset: clip }, opening] },
      misplaced: [
        { track: "subtitles", index: 0, start: 0.5, seconds: 1, over: [0, 1] },
        { track: "audio", index: 0, start: 0, seconds: 0.5, over: [0] },
      ],
    }),
  },
  list_comments: {
    least: "viewer",
    input: ({ video }) => ({ video }),
    gives: ({ comment }) => ({
      comments: [{ id: comment, body: "Too long?", at: 1, resolved: 0 }],
    }),
  },
  comment_video: {
    least: "commenter",
    input: ({ video, revision }) => ({
      video,
      revision,
      at: 2,
      body: "Agreed",
      operationKey: "agree",
    }),
    gives: () => ({ body: "Agreed", at: 2, revision: 2 }),
  },
  resolve_comment: {
    least: "editor",
    input: ({ video, comment }) => ({ video, comment, resolved: true }),
    gives: ({ comment }) => ({ id: comment, resolved: true }),
  },
  video_history: {
    least: "viewer",
    input: ({ video }) => ({ video }),
    gives: () => ({ versions: [{ revision: 2 }, { revision: 1 }] }),
  },
  read_revision: {
    least: "viewer",
    input: ({ video }) => ({ video, revision: 1 }),
    gives: () => ({ revision: 1, scenes: [opening], subtitles: [] }),
  },
  restore_video: {
    least: "editor",
    input: ({ video, revision }) => ({ video, revision, from: 1 }),
    gives: () => ({ revision: 3, scenes: [opening], subtitles: [] }),
  },
  render_video: {
    least: "editor",
    input: ({ video, revision }) => ({ video, revision }),
    gives: ({ video }) => ({
      ...{ revision: 2, type: "video/mp4", bytes: clip.length },
      url: `http://localhost:4800/v1/videos/${video}/exports/2`,
    }),
  },
  start_render: {
    least: "editor",
    input: ({ video, revision }) => ({ video, revision }),
    gives: () => ({ revision: 2, status: "rendering" }),
  },
  render_status: {
    least: "viewer",
    input: ({ video }) => ({ video }),
    gives: ({ video }) => ({
      ...{ revision: 2, status: "ready" },
      url: `http://localhost:4800/v1/videos/${video}/exports/2`,
    }),
  },
  inspect_frame: {
    least: "viewer",
    input: ({ video, revision }) => ({ video, revision, at: 1.5 }),
    gives: () => ({ revision: 2, at: 1.5 }),
    white: true,
  },
};

const clip = blackThenWhite();
const sound = tone(1);
const toolName = z.custom<ActionName>(
  (name) => typeof name === "string" && Object.hasOwn(examples, name),
);
const openApi = z.object({
  paths: z.record(z.string(), z.record(z.string(), z.object({ operationId: z.string() }))),
});

/** A project of Alice at revision 2 that has everything the examples use, rendered by a stand-in for the encoder. */
async function fill({ sdk }: Awaited<ReturnType<typeof setup>>): Promise<Prepared> {
  const { id: video } = await sdk.create({ title: "Prepared", scenes: [opening] });
  const [footage, voice] = [
    await sdk.upload(video, "two.mp4", "video/mp4", clip),
    await sdk.upload(video, "voice.wav", "audio/wav", sound),
  ];
  const { revision } = await sdk.edit(video, {
    revision: 1,
    scenes: [opening, { asset: footage.id, seconds: 1 }],
    subtitles: [{ start: 0.5, seconds: 1, text: "First words" }],
    audio: [{ asset: voice.id, start: 0, seconds: 0.5, kind: "music" }],
  });
  await sdk.create({ title: "Another" });
  const comment = await sdk.comment(video, revision, 1, "Too long?");
  await sdk.render(video, revision);
  return { video, revision, clip: footage.id, sound: voice.id, comment: comment.id };
}
async function prepare(t: TestContext) {
  const world = await setup(t, { render: async () => clip });
  const project = await fill(world);
  const { sdk, app, alice } = world;

  const { paths } = openApi.parse(await (await app.request("/v1/openapi.json")).json());
  /** Calls an action over HTTP, at the address that OpenAPI gives for it. Without a token, as Alice in the browser. */
  async function http(
    token: string | null,
    name: string,
    { video, ...input }: Record<string, unknown>,
  ) {
    for (const [path, methods] of Object.entries(paths))
      for (const [method, { operationId }] of Object.entries(methods))
        if (operationId === name) {
          const address = (token ? "/v1" : "/api") + path.replace("{video}", String(video));
          const headers = token ? bearer(token) : { cookie: alice.cookie, origin };
          const query =
            "?" + new URLSearchParams(Object.entries(input).map(([k, v]) => [k, String(v)]));
          return method === "get"
            ? app.request(address + query, { headers })
            : app.request(address, { method: "POST", headers, body: JSON.stringify(input) });
        }
    throw Error(name + " is not in OpenAPI");
  }
  /** Everything of Alice that a write could change. */
  const everything = async () =>
    Promise.all(
      (await sdk.list()).map(async ({ id }) => [await sdk.open(id), await sdk.history(id)]),
    );
  return { ...world, project, http, everything };
}

/** How light a picture is, from 0 to 255. */
const light = (image: string) =>
  must(
    execFileSync(
      "ffmpeg",
      ["-v", "error", "-i", "-", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
      {
        input: Buffer.from(image, "base64"),
      },
    )[0],
  );

for (const [name, { input, gives, white, least, repeats }] of Object.entries(examples)) {
  const title = (text: string) => name + ": " + text;

  test(title("works the same over MCP, HTTP and in the browser"), async (t) => {
    const mcp = await prepare(t);
    const before = mcp.people.actions.length;
    const answer = await mcp.call(mcp.key, name, input(mcp.project));
    assert.equal(answer.isError, false, answer.content[0]?.text);
    has(answer.structuredContent, gives(mcp.project));
    if (white)
      assert.ok(light(must(answer.content[1]?.data)) > 200, "The picture of another moment");
    const { video = answer.structuredContent?.id } = input(mcp.project);
    assert.deepEqual(
      mcp.people.actions.slice(before).map(({ action, outcome, item }) => [action, outcome, item]),
      [[name, "ok", name === "list_videos" ? undefined : video]],
      "Agent Access hears of it once",
    );

    for (const agent of [true, false]) {
      const world = await prepare(t);
      const { length } = world.people.actions;
      const response = await world.http(agent ? world.key : null, name, input(world.project));
      const { image, ...data } = z.record(z.string(), z.unknown()).parse(await response.json());
      assert.equal(response.status, 200, JSON.stringify(data));
      has(data, gives(world.project));
      assert.deepEqual(
        Object.keys(data).sort(),
        Object.keys(must(answer.structuredContent)).sort(),
      );
      assert.equal(image, answer.content[1]?.data);
      const reported = world.people.actions
        .slice(length)
        .map(({ action, outcome }) => [action, outcome]);
      assert.deepEqual(reported, agent ? [[name, "ok"]] : []);
    }
  });

  test(title("needs the right scope, organization and role"), async (t) => {
    const { people, bob, org, alice, other, project, http, tools, share, key, read } =
      await prepare(t);
    const writes =
      must((await tools()).find((tool) => tool.name === name))._meta.kit.scope === "write";
    const status = async (token: string) => (await http(token, name, input(project))).status;
    if (writes) {
      assert.equal(await status(read), 403, "A connection that may only read");
      assert.ok(!(await tools(read)).some((tool) => tool.name === name));
    }
    const asBob = people.allow(bob.id, { organization: org });
    const elsewhere = people.allow(alice.id, { organization: other });
    if (input(project).video) {
      assert.equal(await status(asBob), 404, "Somebody it is not shared with");
      assert.equal(await status(elsewhere), 404, "The owner, for another organization");
    }
    if (least !== "anyone")
      for (const role of ["viewer", "commenter", "editor"] as const) {
        assert.equal((await share(project.video, role)).status, 200);
        const enough: boolean = ROLES.indexOf(role) >= ROLES.indexOf(least);
        assert.equal(await status(asBob), enough ? 200 : 403, "As " + role);
        if (enough) break; // Once more, and the revision would be an old one.
      }
    people.disallow(key);
    assert.equal(await status(key), 401, "After the connection ended");
  });

  test(title("is safe to send again"), async (t) => {
    const { call, key, project, everything, tools, sdk } = await prepare(t);
    const given = input(project);
    const before = await everything();
    const first = await call(key, name, given);
    // A render goes on after its answer, and there is one encoder.
    while ((await sdk.status(project.video)).status === "rendering")
      await new Promise((resolve) => setTimeout(resolve, 10));
    const once = await everything();
    const second = await call(key, name, given);
    const twice = await everything();
    if (repeats) assert.notDeepEqual(twice, once, "It no longer repeats, so remove `repeats`");
    else {
      assert.deepEqual(twice, once);
      if (second.isError) assert.match(must(second.content[0]?.text), /changed_since/);
      else if ("operationKey" in given)
        assert.deepEqual(second.structuredContent, first.structuredContent);
    }
    if (must((await tools()).find((tool) => tool.name === name)).annotations.readOnlyHint)
      assert.deepEqual(once, before, "A read changed something");
    // A render makes the same file again. tests/media.test.ts looks at what it saves.
    else if (!name.includes("render")) assert.notDeepEqual(once, before, "Nothing was saved");
  });

  const nothing = { video: "", revision: 0, clip: "", sound: "", comment: "" };
  if ("revision" in input(nothing) && name !== "read_revision")
    test(title("refuses an old revision"), async (t) => {
      const { project, http, key, everything } = await prepare(t);
      const before = await everything();
      const { status } = await http(key, name, { ...input(project), revision: 1 });
      assert.equal(status, name === "inspect_frame" ? 404 : 409);
      assert.deepEqual(await everything(), before);
    });
}

test("another organization sees nothing and changes nothing, at any address and with any tool", async (t) => {
  const world = await prepare(t);
  const { app, people, other, org, project, everything, tools, call, sdk, client } = world;
  const film = await sdk.download(project.video, project.revision);
  const mallory = people.person("Mallory", other);
  const agent = people.allow(mallory.id, { organization: other });
  const personal = people.allow(mallory.id, {});
  const before = await everything();

  for (const token of [agent, personal]) {
    assert.deepEqual(await client(token).list(), []);
    for (const { name } of await tools(token)) {
      const input = { ...examples[toolName.parse(name)].input(project) };
      if (!("video" in input)) continue;
      const { isError, content, structuredContent, _meta } = await call(token, name, input);
      assert.deepEqual(
        { isError, content, structuredContent, _meta },
        {
          ...{ isError: true, structuredContent: undefined, _meta: undefined },
          content: [{ type: "text", text: "Refused (not_found): Video or asset unavailable." }],
        },
        name,
      );
    }
  }

  /** What to send to the addresses that are no actions. A new one fails here until somebody says what to send. */
  const bytes: Record<string, () => { path?: string; body?: BodyInit; type?: string }> = {
    "GET /videos/:video/exports/:revision": () => ({ path: "/exports/2" }),
    "POST /videos/:video/media": () => ({
      path: "/media?name=a.wav",
      body: new Uint8Array(sound),
      type: "audio/wav",
    }),
    "GET /videos/:video/source": () => ({}),
    "GET /videos/:video/files/:file": () => ({ path: `/files/${project.clip}.mp4` }),
    "GET /videos/:video/preview": () => ({}),
    "GET /videos/:video/sharing": () => ({}),
    ...Object.fromEntries(
      ["POST", "DELETE"].map((method) => [
        method + " /videos/:video/sharing",
        () => ({
          type: "application/json",
          body: JSON.stringify({
            principal: mallory.in(other),
            ...(method === "POST" && { role: "editor" }),
          }),
        }),
      ]),
    ),
  };
  const spec = openApi.parse(await (await app.request("/v1/openapi.json")).json());
  let asked = 0;
  for (const { method, path } of app.routes) {
    const [, prefix, rest] = /^(\/v1|\/api)(\/videos\/:video.*)$/.exec(path) ?? [];
    if (!prefix || !rest) continue;
    const operation =
      spec.paths[rest.replace(/:(\w+)/g, "{$1}")]?.[method.toLowerCase()]?.operationId;
    const known = toolName.safeParse(operation);
    const { video: _, ...input } = known.success ? examples[known.data].input(project) : {};
    const query = new URLSearchParams(Object.entries(input).map(([k, v]) => [k, String(v)]));
    const given = known.success
      ? {
          path: rest.replace("/videos/:video", "") + (method === "GET" ? "?" + query : ""),
          ...(method === "POST" && { body: JSON.stringify(input) }),
        }
      : must(bytes[method + " " + rest], "what to send to " + method + " " + rest)();
    const {
      path: end = rest.replace("/videos/:video", ""),
      body,
      type,
    } = { type: undefined, ...given };
    const callers: Record<string, string>[] =
      prefix === "/v1"
        ? [bearer(agent), bearer(personal)]
        : [
            { cookie: mallory.cookie, origin },
            // Naming the other organization does not make somebody a member of it.
            { cookie: mallory.cookie, origin, "x-organization": org },
          ];
    for (const caller of callers) {
      const response = await app.request(`${prefix}/videos/${project.video}${end}`, {
        ...{ method, body: body ?? null },
        headers: { ...caller, ...(type && { "content-type": type }) },
      });
      assert.equal(response.status, caller["x-organization"] ? 403 : 404, method + " " + path);
      assert.doesNotMatch(await response.text(), /Prepared|Opening|Too long/);
      asked++;
    }
  }
  assert.ok(asked > 100, String(asked));
  assert.deepEqual(await everything(), before);
  sameFile(await sdk.download(project.video, project.revision), film);
});
