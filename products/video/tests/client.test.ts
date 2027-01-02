/**
 * The client that programs use. A new method does not compile until it is tried here, against a real server and by
 * what is saved or read there.
 */
import assert from "node:assert/strict";
import { must } from "@agent-kit/testing";
import { Effect, Option, Redacted, Result, Schema } from "effect";
import { strToU8, zipSync } from "fflate";
import { test } from "vitest";
import { createClient, VideoError } from "../src/client.ts";
import {
  makeVideoClient,
  VideoClient,
  VideoRefused,
  VideoUnreachable,
  WrongAddress,
  WrongArchive,
} from "../src/effect.ts";
import { blackThenWhite, has, origin, sameFile, setup, tone } from "./support.ts";

const scenes = [
  { text: "One", seconds: 2 },
  { text: "Two", seconds: 1 },
];
const srt = "1\n00:00:00,500 --> 00:00:01,500\nHello\n";
const film = blackThenWhite();
const sound = tone(1);
type World = Awaited<ReturnType<typeof setup>> & { id: string };
type Client = ReturnType<typeof createClient>;

/** `id` is a project at revision 1 with two shots and nothing else. */
const methods: Record<keyof Client, (world: World) => Promise<void>> = {
  async list({ sdk, id }) {
    await sdk.create({ title: "Other" });
    assert.deepEqual(
      (await sdk.list("prepar")).map((video) => video.id),
      [id],
    );
    assert.equal((await sdk.list()).length, 2);
  },
  async create({ sdk }) {
    const made = await sdk.create({
      title: "Made",
      scenes,
      subtitles: [{ start: 0, seconds: 1, text: "Hi" }],
    });
    has(await sdk.read(made.id), {
      title: "Made",
      scenes,
      subtitles: [{ text: "Hi" }],
    });
  },
  async read({ sdk, id }) {
    has(await sdk.read(id), { id, title: "Prepared", revision: 1, scenes });
  },
  async open({ sdk, id }) {
    const { project, role, url, media, comments } = await sdk.open(id);
    assert.deepEqual([project.id, role, url], [id, "owner", origin + "/studio#" + id]);
    assert.deepEqual([media, comments], [[], []]);
  },
  async edit({ sdk, id }) {
    assert.equal((await sdk.edit(id, { revision: 1, title: "New" })).revision, 2);
    has(await sdk.read(id), { title: "New", revision: 2, scenes });
  },
  async cut({ sdk, id }) {
    await sdk.cut(id, 1, [{ op: "move", index: 1, to: 0 }]);
    has((await sdk.read(id)).scenes, [{ text: "Two" }, { text: "One" }]);
  },
  async upload({ sdk, id, key, send }) {
    const { id: asset, name } = await sdk.upload(id, "Ton & Co.wav", "audio/wav", sound);
    assert.equal(name, "Ton & Co.wav");
    const file = await send(key, "GET", `/videos/${id}/files/${asset}.wav`);
    assert.equal(file.headers.get("content-type"), "audio/wav");
    sameFile(await file.bytes(), sound);
  },
  async media({ sdk, id }) {
    const added = await sdk.upload(id, "a.wav", "audio/wav", sound);
    assert.deepEqual(await sdk.media(id), [added]);
  },
  async addVoiceover({ sdk, id }) {
    const { id: asset } = await sdk.upload(id, "a.wav", "audio/wav", sound);
    await sdk.addVoiceover(id, 1, { asset, start: 0.5, seconds: 1 });
    has((await sdk.read(id)).audio, [{ asset, start: 0.5, kind: "voiceover" }]);
  },
  async setSubtitles({ sdk, id }) {
    await sdk.setSubtitles(id, 1, srt);
    assert.deepEqual((await sdk.read(id)).subtitles, [{ start: 0.5, seconds: 1, text: "Hello" }]);
  },
  async subtitles({ sdk, id }) {
    await sdk.setSubtitles(id, 1, srt);
    assert.deepEqual(await sdk.subtitles(id), { revision: 2, text: srt });
    assert.match((await sdk.subtitles(id, "vtt")).text, /^WEBVTT\n\n1\n00:00:00\.500 --> /);
  },
  async inspect({ sdk, id }) {
    const { id: asset } = await sdk.upload(id, "a.mp4", "video/mp4", film);
    const [black, white] = [await sdk.inspect(id, asset, 0.2), await sdk.inspect(id, asset, 1.2)];
    assert.match(black.image, /^\/9j\//);
    assert.notEqual(black.image, white.image);
  },
  async analyze({ sdk, id }) {
    const { id: asset } = await sdk.upload(id, "a.mp4", "video/mp4", film);
    const { sceneChanges, keep, end } = await sdk.analyze(id, asset, { offset: 0.5 });
    assert.deepEqual([sceneChanges, keep, end], [[1], [{ trim: 0.5, seconds: 1.5 }], 2]);
  },
  async comments({ sdk, id }) {
    const { id: note } = await sdk.comment(id, 1, 2, "Too long?");
    has(await sdk.comments(id), [{ id: note, at: 2, body: "Too long?", resolved: 0 }]);
  },
  async comment({ sdk, id }) {
    await sdk.comment(id, 1, 2, "First");
    await sdk.comment(id, 1, 0, "Second");
    const bodies = (await sdk.comments(id)).map(({ body, at }) => `${body} at ${at}`);
    assert.deepEqual(bodies.sort(), ["First at 2", "Second at 0"]);
  },
  async resolve({ sdk, id }) {
    const { id: note } = await sdk.comment(id, 1, 2, "Too long?");
    const resolved = async () => (await sdk.comments(id))[0]?.resolved;
    assert.deepEqual(await sdk.resolve(id, note), { id: note, resolved: true });
    assert.equal(await resolved(), 1);
    await sdk.resolve(id, note, false);
    assert.equal(await resolved(), 0);
  },
  async history({ sdk, id }) {
    await sdk.edit(id, { revision: 1, title: "New" });
    has(await sdk.history(id), [{ revision: 2 }, { revision: 1 }]);
  },
  async revision({ sdk, id }) {
    const first = await sdk.read(id);
    await sdk.edit(id, { revision: 1, title: "New" });
    assert.deepEqual(await sdk.revision(id, 1), first);
  },
  async restore({ sdk, id }) {
    await sdk.edit(id, { revision: 1, title: "New" });
    await sdk.restore(id, 2, 1);
    has(await sdk.read(id), { title: "Prepared", revision: 3 });
  },
  async render({ sdk, id }) {
    const { bytes, url } = await sdk.render(id, 1);
    assert.deepEqual([bytes, url], [film.length, `${origin}/v1/videos/${id}/exports/1`]);
    sameFile(await sdk.download(id, 1), film);
  },
  async startRender({ sdk, id }) {
    assert.deepEqual(await sdk.startRender(id, 1), { revision: 1, status: "rendering" });
    while ((await sdk.status(id)).status === "rendering") await new Promise(setImmediate);
    sameFile(await sdk.download(id, 1), film);
  },
  async status({ sdk, id }) {
    const studio = origin + "/studio#" + id;
    assert.deepEqual(await sdk.status(id), {
      revision: 1,
      status: "unrendered",
      url: null,
      studio,
    });
    const { url } = await sdk.render(id, 1);
    assert.deepEqual(await sdk.status(id), { revision: 1, status: "ready", url, studio });
  },
  async frame({ sdk, id }) {
    await sdk.render(id, 1);
    const [black, white] = [await sdk.frame(id, 1, 0.2), await sdk.frame(id, 1, 1.2)];
    assert.match(black.image, /^\/9j\//);
    assert.notEqual(black.image, white.image);
  },
  async download({ sdk, id }) {
    await assert.rejects(sdk.download(id, 1), { status: 404 });
    await sdk.render(id, 1);
    sameFile(await sdk.download(id, 1), film);
  },
  async source({ sdk, id }) {
    const { id: copy } = await sdk.importSource(await sdk.source(id));
    has(await sdk.read(copy), { title: "Prepared", scenes });
  },
  async importSource({ sdk, id }) {
    const { id: asset } = await sdk.upload(id, "a.wav", "audio/wav", sound);
    await sdk.addVoiceover(id, 1, { asset, start: 0, seconds: 1 });
    const copy = await sdk.importSource(await sdk.source(id));
    const [own] = await sdk.media(copy.id);
    assert.notEqual(must(own).id, asset, "The copy has its own media");
    assert.equal((await sdk.read(copy.id)).audio[0]?.asset, must(own).id);
    await assert.rejects(
      sdk.importSource(zipSync({ "index.html": strToU8("<script>") })),
      /timeline\.json/,
    );
  },
};

for (const [name, use] of Object.entries(methods))
  test(`${name}: a program gets what the server has`, async (t) => {
    const world = await setup(t, { render: async () => film });
    const { id } = await world.sdk.create({ title: "Prepared", scenes });
    await use({ ...world, id });
  });

test("a refusal has the status and the reason, whatever the server sends", async (t) => {
  const { sdk } = await setup(t);
  const { id } = await sdk.create();
  await assert.rejects(sdk.edit(id, { revision: 9, title: "Old" }), (error) => {
    assert.ok(error instanceof VideoError);
    assert.deepEqual(
      [error.status, error.message],
      [409, "Read the latest revision before applying changes."],
    );
    return true;
  });
  const proxy = async () =>
    new Response("<h1>Bad gateway</h1>", { status: 502, statusText: "Bad Gateway" });
  await assert.rejects(createClient({ origin, token: "x", fetch: proxy }).list(), {
    ...{ status: 502, message: "Bad Gateway" },
  });
});

test("the token goes only to the server that was named, and never along with a redirect", async () => {
  const asked: { url: string; init: RequestInit | undefined }[] = [];
  const sdk = createClient({
    ...{ origin: "https://video.example.com/some/page", token: "secret" },
    fetch: async (url, init) => {
      asked.push({ url: String(url), init });
      return Response.json({ videos: [] });
    },
  });
  await sdk.list("a&b");
  assert.equal(asked[0]?.url, "https://video.example.com/v1/videos?text=a%26b");
  assert.equal(new Headers(asked[0]?.init?.headers).get("authorization"), "Bearer secret");
  assert.equal(asked[0]?.init?.redirect, "error");
  assert.throws(() => sdk.read("../../connect"));
  assert.throws(() => sdk.download(crypto.randomUUID(), 0), /revision/);
  assert.equal(asked.length, 1, "An address that is no project is never asked for");
});

test("each request has the token of its moment, and has left before the call returns", async () => {
  const sent: (string | null)[] = [];
  const token = (init: RequestInit | undefined) => new Headers(init?.headers).get("authorization");
  const options = {
    ...{ origin, token: "first" },
    fetch: async (_: unknown, init?: RequestInit) => {
      sent.push(token(init));
      return Response.json({ error: { message: "No" } }, { status: 401 });
    },
  };
  const sdk = createClient(options);
  const effects = makeVideoClient(options);
  const id = crypto.randomUUID();
  const calls = [
    ...[() => sdk.list(), () => sdk.create(), () => sdk.read(id), () => sdk.media(id)],
    ...[
      () => sdk.upload(id, "a.wav", "audio/wav", sound),
      () => sdk.source(id),
      () => sdk.download(id, 1),
    ],
    () => Effect.runPromise(effects.read(id)),
  ];
  for (const [n, call] of calls.entries()) {
    options.token = `token ${n}`;
    const answer = assert.rejects(call());
    options.token = "too late";
    assert.deepEqual(sent, [`Bearer token ${n}`]);
    sent.length = 0;
    await answer;
  }
  let asked = 0;
  const renewing = createClient({
    ...{ origin, fetch: options.fetch },
    get token() {
      return `renewed ${++asked}`;
    },
  });
  await assert.rejects(renewing.list());
  await assert.rejects(renewing.list());
  assert.deepEqual(sent, ["Bearer renewed 1", "Bearer renewed 2"]);
});

test("a program on Effect gets the same as a service, with each failure in its type", async (t) => {
  const { app, key, sdk } = await setup(t);
  const [project] = await sdk.list();
  const asked: string[] = [];
  const layer = VideoClient.layer({
    origin,
    token: Redacted.make(key),
    fetch: (url, init) => {
      asked.push(String(url));
      return app.fetch(new Request(url, init));
    },
  });
  const tried = <A, E>(work: (video: typeof VideoClient.Service) => Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.result(Effect.flatMap(VideoClient, work)).pipe(Effect.provide(layer)));

  const made = Result.getOrThrow(
    await tried((video) => video.create({ title: "By Effect", scenes })),
  );
  assert.deepEqual(await sdk.read(made.id), made);
  assert.notEqual(made.id, project?.id);

  const failure = async (work: Parameters<typeof tried>[0]) =>
    must(Result.getFailure(await tried(work)));
  const refused = Option.getOrThrow(
    await failure((video) => video.edit(made.id, { revision: 9, title: "Old" })),
  );
  assert.ok(Schema.is(VideoRefused)(refused));
  assert.equal(refused.status, 409);
  const before = asked.length;
  for (const id of ["", "../videos", "none"])
    assert.ok(
      Schema.is(WrongAddress)(Option.getOrThrow(await failure((video) => video.read(id)))),
      id,
    );
  assert.equal(asked.length, before, "Nothing is asked for an address that cannot be one");
  const notes = zipSync({ "notes.txt": strToU8("Hello") });
  assert.ok(
    Schema.is(WrongArchive)(Option.getOrThrow(await failure((video) => video.importSource(notes)))),
  );

  const away = makeVideoClient({
    origin,
    token: key,
    fetch: () => Promise.reject(new Error("No network")),
  });
  const gone = Result.getFailure(await Effect.runPromise(Effect.result(away.list())));
  const lost = Option.getOrThrow(gone);
  assert.ok(Schema.is(VideoUnreachable)(lost));
});
