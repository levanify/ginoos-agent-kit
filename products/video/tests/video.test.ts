import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { type TestContext, test } from "node:test";
import { readPeople } from "@agent-access/client";
import { pretendPeople } from "@agent-access/client/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createClient } from "../src/client.ts";
import { createVideo, peopleOf, type VideoOptions } from "../src/server.ts";

const origin = "http://localhost:4800";
const options = peopleOf(origin);
const headers = (token: string) => ({ authorization: "Bearer " + token });

function setup(t: TestContext, render?: VideoOptions["render"]) {
  const people = pretendPeople(options);
  const org = people.organization("Studio");
  const other = people.organization("Other");
  const alice = people.person("Alice", org, other);
  const bob = people.person("Bob", org);
  const key = people.allow(alice.id, { organization: org });
  const read = people.allow(alice.id, { organization: org, scopes: ["read"] });
  const { app, close } = createVideo({ origin, people, database: ":memory:", render });
  t.after(close);
  const client = (token: string) =>
    createClient({
      origin,
      token,
      fetch: async (url, init) => app.request(url.toString(), init),
    });
  return { app, people, org, other, alice, bob, key, read, client, sdk: client(key) };
}

test("owner login and agent authorization use separate credentials", async (t) => {
  const owner = "example-owner-key-for-tests";
  const people = readPeople({ OWNER_KEY: owner }, options);
  const { app, close } = createVideo({ origin, people, database: ":memory:" });
  t.after(close);
  const login = await app.request(origin + "/access/signin", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ key: owner, return: "/" }),
  });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const root = await app.request("/connect", { headers: { cookie } });
  assert.match(root.headers.get("cache-control")!, /no-store/);
  const { address, key } = await root.json();
  assert.equal(address, origin + "/mcp");
  assert.notEqual(key, owner);
  for (const auth of [new Headers({ cookie }), new Headers(headers(owner)), new Headers()]) {
    const res = await app.request("/v1/videos", { headers: auth });
    assert.equal(res.status, 401);
    assert.match(res.headers.get("www-authenticate")!, /Bearer/);
  }
  assert.equal((await app.request("/v1/videos", { headers: headers(key) })).status, 200);
});

test("read scopes, organization and person boundaries, revocation", async (t) => {
  const { app, people, org, other, alice, bob, sdk, key, read, client } = setup(t, async () =>
    Uint8Array.of(1),
  );
  const video = await sdk.create();
  await sdk.render(video.id, video.revision);
  assert.deepEqual(await client(read).read(video.id), video);
  assert.equal((await sdk.open(video.id)).role, "owner");
  assert.equal((await client(read).open(video.id)).role, "viewer");
  assert.equal((await client(read).status(video.id)).studio, origin + "/studio#" + video.id);
  assert.equal((await sdk.list("x".repeat(200))).length, 0);
  await assert.rejects(client(read).create(), { status: 403 });
  for (const token of [
    people.allow(bob.id, { organization: org }),
    people.allow(alice.id, { organization: other }),
  ]) {
    const stranger = client(token);
    assert.deepEqual(await stranger.list(), []);
    await assert.rejects(stranger.read(video.id), { status: 404 });
    await assert.rejects(stranger.download(video.id, 1), { status: 404 });
    await assert.rejects(stranger.render(video.id, 1), { status: 404 });
  }
  people.disallow(key);
  await assert.rejects(sdk.read(video.id), { status: 401 });
  assert.equal((await app.request("/mcp", { method: "POST", headers: headers(key) })).status, 401);
});

test("OpenAPI, malformed requests, origin and input limits", async (t) => {
  const { app, key } = setup(t);
  const spec = await (await app.request("/v1/openapi.json")).json();
  assert.equal(spec.paths["/videos/{video}/render"].post.operationId, "render_video");
  const post = (body: string, from = origin) =>
    app.request("/v1/videos", {
      method: "POST",
      headers: { ...headers(key), origin: from },
      body,
    });
  for (const invalid of [
    "[",
    "null",
    "[]",
    '{"scenes":[]}',
    '{"video":1}',
    '{"unknown":true}',
    JSON.stringify({ scenes: [{ text: "Test", seconds: 1, background: "red,fade" }] }),
  ])
    assert.equal((await post(invalid)).status, 400);
  assert.equal((await post("x".repeat(65537))).status, 413);
  assert.equal((await post("{}", "https://example.org")).status, 403);
});

test("real MP4 export, stale edits, search and export invalidation", async (t) => {
  const { sdk } = setup(t);
  const v = await sdk.create({
    title: "Summer",
    scenes: [
      { text: "100% %{n} : 'one'", seconds: 1 },
      { text: "Two", seconds: 1, background: "#003355" },
    ],
  });
  assert.equal((await sdk.list("SUM"))[0].id, v.id);
  assert.deepEqual(await sdk.list("missing"), []);
  const rendered = await sdk.render(v.id, 1);
  const bytes = await sdk.download(v.id, 1);
  assert.equal(bytes.length, rendered.bytes);
  assert.equal(rendered.url, origin + "/v1/videos/" + v.id + "/exports/1");
  const probe = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_name,width,height,r_frame_rate,nb_frames",
        "-of",
        "json",
        "pipe:0",
      ],
      { input: bytes, encoding: "utf8" },
    ),
  );
  assert.deepEqual(probe.streams, [
    { codec_name: "h264", width: 1280, height: 720, r_frame_rate: "24/1", nb_frames: "48" },
  ]);
  const change = { title: "Winter", scenes: v.scenes, revision: 1 };
  assert.equal((await sdk.edit(v.id, change)).revision, 2);
  await assert.rejects(sdk.edit(v.id, change), { status: 409 });
  await assert.rejects(sdk.render(v.id, 1), { status: 409 });
  await assert.rejects(sdk.download(v.id, 1), { status: 404 });
});

test("editing while encoding discards the stale render and releases the encoder", async (t) => {
  const started = Promise.withResolvers<void>();
  const output = Promise.withResolvers<Uint8Array>();
  const { sdk } = setup(t, async () => {
    started.resolve();
    return output.promise;
  });
  const v = await sdk.create();
  const encoding = sdk.render(v.id, 1);
  await started.promise;
  await assert.rejects(sdk.render(v.id, 1), { status: 503 });
  await sdk.edit(v.id, { title: "Changed", scenes: v.scenes, revision: 1 });
  output.resolve(Uint8Array.of(1));
  await assert.rejects(encoding, { status: 409 });
  await assert.rejects(sdk.download(v.id, 2), { status: 404 });
  await sdk.render(v.id, 2);
});

test("MCP client discovers allowed tools and shares state with REST", async (t) => {
  const { app, key, read, sdk } = setup(t);
  for (const token of [read, key]) {
    const client = new Client({ name: "test-agent", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(options.resource), {
        fetch: async (url, init) => app.request(url.toString(), init),
        requestInit: { headers: headers(token) },
      }),
    );
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name);
      assert.ok(names.includes("open_video") && names.includes("read_video"));
      assert.equal(names.includes("cut_video"), token === key);
      assert.equal(names.includes("comment_video"), token === key);
      const resources = await client.listResources();
      const panel = await client.readResource({ uri: resources.resources[0].uri });
      assert.equal(panel.contents[0].mimeType, "text/html;profile=mcp-app");
      if (token === key) {
        const made = await client.callTool({ name: "create_video", arguments: { title: "Shared protocol" } });
        assert.ok(!made.isError);
        assert.equal((await sdk.list())[0].title, "Shared protocol");
      }
    } finally {
      await client.close();
    }
  }
});

test("Kit can discover, start, search and open a video without an MCP session", async (t) => {
  const { app, key, sdk } = setup(t);
  const rpc = async (method: string, params: object) => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        ...headers(key),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    assert.equal(res.status, 200);
    return (await res.json()).result;
  };
  const { tools } = await rpc("tools/list", {});
  const kit = (name: string) => tools.find((tool: { name: string }) => tool.name === name)._meta.kit;
  assert.deepEqual(kit("list_videos"), { v: 1, panel: false, scope: "read", home: { search: "text" } });
  assert.deepEqual(kit("create_video"), {
    v: 1,
    panel: false,
    scope: "write",
    actionVersion: 1,
    retry: "key",
    start: "New video",
  });
  assert.deepEqual(
    tools
      .filter(({ name }: { name: string }) => kit(name).panel)
      .map(({ name }: { name: string }) => name)
      .sort(),
    ["comment_video", "cut_video", "inspect_frame", "open_video", "render_status", "start_render"],
  );
  const call = (name: string, args: object) => rpc("tools/call", { name, arguments: args });
  await call("create_video", {});
  const [project] = await sdk.list();
  const { items } = (await call("list_videos", { text: "Untitled" }))._meta.kit;
  assert.deepEqual(items[0].open, { tool: "open_video", arguments: { video: project.id } });
  const opened = await call(items[0].open.tool, items[0].open.arguments);
  assert.equal(JSON.parse(opened.content[0].text).project.id, project.id);
  const stale = await call("render_video", { video: project.id, revision: 2 });
  assert.equal(stale.isError, true);
  assert.equal(stale._meta.kit.refused, "request");
});

test("human grants project roles, another agent comments, edits and loses access on revocation", async (t) => {
  const { app, alice, bob, people, org, sdk, key, client } = setup(t);
  const project = await sdk.create({ title: "Documentary", scenes: [{ text: "Opening", seconds: 4 }] });
  const url = "/videos/" + project.id;
  const share = (method: string, role?: string, cookie = alice.cookie) =>
    app.request("/api" + url + "/sharing", {
      method,
      headers: { cookie, origin, "content-type": "application/json" },
      body: JSON.stringify({ principal: bob.in(org), role }),
    });
  const codex = people.allow(bob.id, { organization: org, name: "Codex" });
  const other = client(codex);
  const request = (suffix: string, body?: object, token = codex) =>
    app.request("/v1" + url + suffix, {
      method: body ? "POST" : "GET",
      headers: headers(token),
      body: body && JSON.stringify(body),
    });
  assert.equal((await share("POST", "viewer")).status, 200);
  assert.equal((await other.list())[0].id, project.id);
  assert.equal((await request("/comments", { revision: 1, at: 1, body: "Review" })).status, 403);
  assert.equal((await share("POST", "commenter")).status, 200);
  const note = await request("/comments", { revision: 1, at: 1, body: "Split here" });
  assert.equal(note.status, 200);
  assert.equal(
    (await request("/cuts", { revision: 1, operations: [{ op: "split", index: 0, at: 1 }] })).status,
    403,
  );
  assert.equal((await share("POST", "editor", bob.cookie)).status, 403);
  assert.equal((await share("POST", "editor")).status, 200);
  assert.equal(
    (
      await request("/cuts", {
        revision: 1,
        operations: [
          { op: "split", index: 0, at: 1 },
          { op: "remove", index: 9 },
        ],
      })
    ).status,
    400,
  );
  assert.equal((await sdk.read(project.id)).revision, 1);
  assert.equal(
    (await request("/cuts", { revision: 1, operations: [{ op: "split", index: 0, at: 1 }] })).status,
    200,
  );
  const latest = await sdk.read(project.id);
  assert.deepEqual(
    latest.scenes.map((s) => s.seconds),
    [1, 3],
  );
  await assert.rejects(sdk.edit(project.id, { revision: 1, title: "Stale" }), { status: 409 });
  const history = await (await request("/history", undefined, key)).json();
  assert.match(history.versions[0].author, /Bob via Codex/);
  const comments = await (await request("/comments", undefined, key)).json();
  assert.equal(comments.comments[0].body, "Split here");
  const restored = await (await request("/restore", { revision: 2, from: 1 }, key)).json();
  assert.equal(restored.revision, 3);
  assert.equal(restored.scenes.length, 1);
  assert.equal((await share("DELETE")).status, 200);
  await assert.rejects(other.read(project.id), { status: 404 });
  assert.equal((await request("/history")).status, 404);
  assert.equal((await request("/source")).status, 404);
  assert.deepEqual(await other.list(), []);
});

test("script-like text stays inert in a HyperFrames composition and omitted tracks survive edits", async (t) => {
  const { app, alice, sdk, key } = setup(t);
  const text = "</span><script>alert(1)</script>";
  const project = await sdk.create({ scenes: [{ text, seconds: 3 }] });
  const path = "/videos/" + project.id;
  const overlay = await app.request("/v1" + path + "/edits", {
    method: "POST",
    headers: headers(key),
    body: JSON.stringify({ revision: 1, overlays: [{ text: "Act I", start: 0, seconds: 2 }] }),
  });
  assert.equal(overlay.status, 200);
  const v = await sdk.edit(project.id, { revision: 2, title: "Chapter one" });
  assert.ok("text" in v.overlays[0] && v.overlays[0].text === "Act I");
  const html = await (
    await app.request("/api" + path + "/preview", { headers: { cookie: alice.cookie } })
  ).text();
  assert.ok(html.includes("&lt;script&gt;") && !html.includes("<script>alert"));
  assert.match(html, /data-track-index="1"/);
  assert.equal(
    (
      await app.request("/api" + path + "/edits", {
        method: "POST",
        headers: { cookie: alice.cookie },
        body: "{}",
      })
    ).status,
    403,
  );
});

test("two separate agent sessions resume the project, history, notes and media after a restart", async (t) => {
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "video-resume-"));
  const people = pretendPeople(options);
  const org = people.organization("Design");
  const alice = people.person("Alice", org);
  const start = () => createVideo({ origin, people, database: join(dir, "project.sqlite") });
  let server = start();
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const connect = (name: string) =>
    createClient({
      origin,
      token: people.allow(alice.id, { name, organization: org }),
      fetch: async (url, init) => server.app.request(url.toString(), init),
    });
  const first = connect("Claude");
  const v = await first.create({ title: "Shared cut" });
  const bytes = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=330:duration=1",
    "-f",
    "mp3",
    "-",
  ]);
  const music = await first.upload(v.id, "cue.mp3", "audio/mpeg", bytes);
  await first.edit(v.id, { revision: 1, audio: [{ asset: music.id, start: 0, seconds: 0.75 }] });
  await first.comment(v.id, 2, 0.25, "Check the cue.");
  server.close();
  server = start();
  const next = connect("Codex");
  const doc = await next.open(v.id);
  assert.equal(doc.media[0].id, music.id);
  assert.match(doc.comments[0].author, /Claude/);
  const updated = await next.cut(v.id, 2, [{ op: "split", index: 0, at: 1 }]);
  assert.deepEqual(updated.audio, doc.project.audio);
  assert.match((await next.history(v.id))[0].author, /Codex/);
  const other = await next.create();
  await assert.rejects(next.edit(other.id, { revision: 1, audio: updated.audio }), { status: 400 });
});

test("timed speech, caption interchange, conflicts and validation", async (t) => {
  const { sdk, client, read } = setup(t);
  const { id } = await sdk.create({});
  const data = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=660:duration=3",
    "-af",
    "volume=enable='between(t,1,2)':volume=0",
    "-f",
    "wav",
    "-",
  ]);
  const speech = await sdk.upload(id, "spoken.wav", "audio/wav", data);
  const info = await sdk.analyze(id, speech.id);
  assert.equal(info.gaps.length, 1);
  assert.ok(Math.abs(info.gaps[0].start - 1) < 0.05 && Math.abs(info.gaps[0].end - 2) < 0.05);
  assert.equal(info.keep.length, 2);
  assert.ok(info.keep[0].seconds > 1.1 && info.keep[1].trim < 1.95);
  await assert.rejects(sdk.inspect(id, speech.id, 0), { status: 400 });
  await assert.rejects(client(read).addVoiceover(id, 1, { asset: speech.id, start: 0, seconds: 2 }), {
    status: 403,
  });
  const mix = await sdk.addVoiceover(id, 1, { asset: speech.id, start: 0.5, seconds: 2, volume: 0.8 });
  assert.equal(mix.audio[0].kind, "voiceover");
  const text =
    "WEBVTT\r\n\r\n00:00.100 --> 00:00.990\r\nA test\r\nline\r\n\r\nid\n00:01.500 --> 00:02.300\nNext";
  await assert.rejects(sdk.setSubtitles(id, 1, text), { status: 409 });
  const withSubs = await sdk.setSubtitles(id, 2, text);
  assert.equal(withSubs.subtitles[0].text, "A test line");
  assert.equal(
    (await sdk.subtitles(id)).text,
    "1\n00:00:00,100 --> 00:00:00,990\nA test line\n\n2\n00:00:01,500 --> 00:00:02,300\nNext\n",
  );
  assert.match((await sdk.subtitles(id, "vtt")).text, /^WEBVTT/);
  for (const input of [
    "",
    text.replace("02.300", "04.300"),
    text.replace("01.500", "00.500"),
    "bad",
    text.replace("01.500", "02.299"),
  ])
    await assert.rejects(sdk.setSubtitles(id, 3, input), { status: 400 });
  const renamed = await sdk.edit(id, { revision: 3, title: "Revised" });
  assert.deepEqual(renamed.subtitles, withSubs.subtitles);
  assert.deepEqual(renamed.audio, mix.audio);
  const copy = await sdk.importSource(await sdk.source(id));
  assert.notEqual(copy.id, id);
  assert.deepEqual(copy.subtitles, renamed.subtitles);
  assert.notEqual(copy.audio[0].asset, speech.id);
  assert.equal(copy.audio[0].kind, "voiceover");

  assert.deepEqual((await sdk.restore(id, 4, 2)).subtitles, []);
});

test("agents can locate cuts and inspect a source without a render", async (t) => {
  const { sdk } = setup(t);
  const { id } = await sdk.create();
  const mp4 = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=black:s=320x180:r=24:d=1[a];color=white:s=320x180:r=24:d=1[b];[a][b]concat=n=2:v=1:a=0",
    "-c:v",
    "libx264",
    "-movflags",
    "frag_keyframe+empty_moov",
    "-f",
    "mp4",
    "-",
  ]);
  const m = await sdk.upload(id, "two.mp4", "video/mp4", mp4);
  const scan = await sdk.analyze(id, m.id);
  assert.ok(
    scan.sceneChanges.some((t) => Math.abs(t - 1) < 0.1),
    JSON.stringify(scan),
  );
  assert.ok((await sdk.inspect(id, m.id, 1.2)).image.startsWith("/9j/"));
  const other = await sdk.create();
  await assert.rejects(sdk.analyze(other.id, m.id), { status: 400 });
  await assert.rejects(sdk.inspect(other.id, m.id, 0), { status: 400 });
});

test("scoped intent receipts keep independent comments and a restarted worker fences late results", async (t) => {
  const { people, key } = setup(t);
  const actor = await people.agent(new Request(origin + "/mcp", { headers: headers(key) }));
  if (actor instanceof Response) throw Error("expected an actor");
  const { openStore } = await import("../src/store.ts");
  const { cut } = await import("../src/engine.ts");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const directory = mkdtempSync(tmpdir() + "/video-jobs-");
  const path = directory + "/video.sqlite";
  let store = openStore(path);
  t.after(() => {
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const input = cut.parse({
    title: "test",
    scenes: [{ text: "demo", seconds: 3, background: "#13283b", color: "#ffffff", transition: "cut" }],
  });
  const v = store.create(actor, input, "first");
  assert.equal(store.create(actor, input, "first").id, v.id);
  assert.throws(() => store.create(actor, { ...input, title: "changed" }, "first"));
  const comment = store.comment(actor, v.id, 1, 0, "Here", "one");
  const job = store.begin(actor, v.id, 1, 1);
  assert.throws(() => store.begin(actor, v.id, 1, 2));
  store.close();
  store = openStore(path);
  assert.equal(store.comment(actor, v.id, 1, 0, "Here", "one").id, comment.id);
  assert.throws(() => store.comment(actor, v.id, 1, 0, "There", "one"));
  assert.notEqual(store.comment(actor, v.id, 1, 0, "Here", "two").id, comment.id);
  assert.equal(store.job(actor, v.id, 1)?.status, "failed");
  const next = store.begin(actor, v.id, 1);
  assert.throws(() => store.save(actor, v.id, 1, new Uint8Array([1]), job));
  store.save(actor, v.id, 1, new Uint8Array([2]), next);
  assert.equal(store.job(actor, v.id, 1)?.status, "ready");
});
