/** Real files through FFmpeg, Chromium and HyperFrames. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { pretendPeople } from "@agent-access/client/testing";
import { atEnd, must } from "@agent-kit/testing";
import { Effect } from "effect";
import { test, vi } from "vitest";
import { createClient } from "../src/client.ts";
import { run } from "../src/programs.ts";
import { createVideo } from "../src/server.ts";
import {
  blackThenWhite,
  ffmpeg,
  folder,
  lasting,
  options,
  origin,
  setup,
  tone,
} from "./support.ts";

test("a cut becomes an MP4, and editing it ends the export", async (t) => {
  const { sdk } = await setup(t);
  const v = await sdk.create({
    title: "Summer",
    scenes: [
      { text: "100% %{n} : 'one'", seconds: 1 },
      { text: "Two", seconds: 1, background: "#003355" },
    ],
  });
  const rendered = await sdk.render(v.id, 1);
  const bytes = await sdk.download(v.id, 1);
  assert.equal(bytes.length, rendered.bytes);
  assert.equal(rendered.url, origin + "/v1/videos/" + v.id + "/exports/1");
  const entries = "stream=codec_name,width,height,r_frame_rate,nb_frames";
  const probe = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", entries, "-of", "json", "pipe:0"],
    {
      input: bytes,
      encoding: "utf8",
    },
  );
  assert.deepEqual(JSON.parse(probe).streams, [
    { codec_name: "h264", width: 1280, height: 720, r_frame_rate: "24/1", nb_frames: "48" },
  ]);
  await sdk.edit(v.id, { title: "Winter", revision: 1 });
  await assert.rejects(sdk.render(v.id, 1), { status: 409 });
  await assert.rejects(sdk.download(v.id, 1), { status: 404 });
  await assert.rejects(sdk.download(v.id, 2), { status: 404 });
});

test("editing while encoding discards the stale render and releases the encoder", async (t) => {
  const started = Promise.withResolvers<void>();
  const output = Promise.withResolvers<Uint8Array>();
  const { sdk } = await setup(t, {
    render: async () => {
      started.resolve();
      return output.promise;
    },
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

test("a render that fails in the background shows as failed and can be tried again", async (t) => {
  let fail = true;
  const { sdk } = await setup(t, {
    render: async () => {
      if (fail) throw Error("No space left");
      return Uint8Array.of(1);
    },
  });
  const { id } = await sdk.create();
  const ended = async () => {
    for (;;) {
      const { status } = await sdk.status(id);
      if (status !== "rendering") return status;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  assert.equal((await sdk.status(id)).status, "unrendered");
  await sdk.startRender(id, 1);
  assert.equal(await ended(), "failed");
  fail = false;
  await sdk.startRender(id, 1);
  assert.equal(await ended(), "ready");
});

test("another agent resumes the project, history, notes and media after a restart", async (t) => {
  const database = await lasting(t);
  const people = pretendPeople(options);
  const org = people.organization("Design");
  const alice = people.person("Alice", org);
  const start = () => createVideo({ origin, people, database });
  let server = await start();
  atEnd(t, () => server.close());
  const connect = (name: string) =>
    createClient({
      origin,
      token: people.allow(alice.id, { name, organization: org }),
      fetch: async (url, init) => server.app.request(url.toString(), init),
    });
  const first = connect("Claude");
  const v = await first.create({ title: "Shared cut" });
  const cue = ffmpeg("sine=frequency=330:duration=1", "-f", "mp3");
  const music = await first.upload(v.id, "cue.mp3", "audio/mpeg", cue);
  await first.edit(v.id, { revision: 1, audio: [{ asset: music.id, start: 0, seconds: 0.75 }] });
  await first.comment(v.id, 2, 0.25, "Check the cue.");
  await server.close();
  server = await start();
  const next = connect("Codex");
  const { media, comments, project } = await next.open(v.id);
  assert.equal(media[0]?.id, music.id);
  assert.equal(comments[0]?.author, "Alice via Claude");
  const updated = await next.cut(v.id, 2, [{ op: "split", index: 0, at: 1 }]);
  assert.deepEqual(updated.audio, project.audio);
  assert.equal((await next.history(v.id))[0]?.author, "Alice via Codex");
  const other = await next.create();
  await assert.rejects(next.edit(other.id, { revision: 1, audio: updated.audio }), { status: 400 });
});

test("timed speech, caption interchange, conflicts and validation", async (t) => {
  const { sdk } = await setup(t);
  const { id } = await sdk.create({});
  const silence = "volume=enable='between(t,1,2)':volume=0";
  const spoken = ffmpeg("sine=frequency=660:duration=3", "-af", silence, "-f", "wav");
  const speech = await sdk.upload(id, "spoken.wav", "audio/wav", spoken);
  const { gaps, keep } = await sdk.analyze(id, speech.id);
  const [gap, ...more] = gaps;
  assert.equal(more.length, 0);
  assert.ok(gap && Math.abs(gap.start - 1) < 0.05 && Math.abs(gap.end - 2) < 0.05);
  const [before, after] = keep;
  assert.ok(before && after && keep.length === 2 && before.seconds > 1.1 && after.trim < 1.95);
  await assert.rejects(sdk.inspect(id, speech.id, 0), { status: 400 });

  const mix = await sdk.addVoiceover(id, 1, {
    asset: speech.id,
    start: 0.5,
    seconds: 2,
    volume: 0.8,
  });
  assert.equal(mix.audio[0]?.kind, "voiceover");
  const text =
    "WEBVTT\r\n\r\n00:00.100 --> 00:00.990\r\nA test\r\nline\r\n\r\nid\n00:01.500 --> 00:02.300\nNext";
  const withSubs = await sdk.setSubtitles(id, 2, text);
  assert.equal(withSubs.subtitles[0]?.text, "A test line");
  assert.equal(
    (await sdk.subtitles(id)).text,
    "1\n00:00:00,100 --> 00:00:00,990\nA test line\n\n2\n00:00:01,500 --> 00:00:02,300\nNext\n",
  );
  assert.match((await sdk.subtitles(id, "vtt")).text, /^WEBVTT/);
  for (const wrong of [
    "",
    text.replace("02.300", "04.300"),
    text.replace("01.500", "00.500"),
    "bad",
    text.replace("01.500", "02.299"),
    text.replace("--> 00:02.300", "--> 00:02.300 --> 00:02.400"),
  ])
    await assert.rejects(sdk.setSubtitles(id, 3, wrong), { status: 400 }, wrong);
  const renamed = await sdk.edit(id, { revision: 3, title: "Revised" });
  assert.deepEqual(renamed.subtitles, withSubs.subtitles);
  assert.deepEqual(renamed.audio, mix.audio);

  const copy = await sdk.importSource(await sdk.source(id));
  assert.notEqual(copy.id, id);
  assert.deepEqual(copy.subtitles, renamed.subtitles);
  const [track] = copy.audio;
  assert.equal(track?.kind, "voiceover");
  const [asset] = await sdk.media(copy.id);
  assert.equal(track?.asset, must(asset).id);
  assert.notEqual(track?.asset, speech.id, "The copy has its own media");
  assert.deepEqual((await sdk.restore(id, 4, 2)).subtitles, []);
});

test("agents can locate cuts and look at a source before they render", async (t) => {
  const { sdk } = await setup(t);
  const { id } = await sdk.create();
  const { id: clip } = await sdk.upload(id, "two.mp4", "video/mp4", blackThenWhite());
  const { sceneChanges } = await sdk.analyze(id, clip);
  assert.ok(
    sceneChanges.some((at) => Math.abs(at - 1) < 0.1),
    String(sceneChanges),
  );
  const [black, white] = [await sdk.inspect(id, clip, 0.2), await sdk.inspect(id, clip, 1.2)];
  assert.ok(black.image.startsWith("/9j/") && white.image.startsWith("/9j/"), "JPEG");
  assert.notEqual(black.image, white.image);
  await assert.rejects(sdk.inspect(id, clip, 2), { status: 400 });
  const other = await sdk.create();
  await assert.rejects(sdk.analyze(other.id, clip), { status: 400 });
  await assert.rejects(sdk.inspect(other.id, clip, 0), { status: 400 });
});

test("a time gives the frame that a player shows then, until the last moment", async (t) => {
  for (const film of [blackThenWhite(), blackThenWhite(2)]) {
    const { sdk } = await setup(t, { render: async () => film });
    const { id } = await sdk.create({ scenes: [{ text: "Two seconds", seconds: 2 }] });
    await sdk.render(id, 1);
    const { id: asset } = await sdk.upload(id, "two.mp4", "video/mp4", film);
    const light = (jpeg: string) =>
      execFileSync(
        "ffmpeg",
        [
          "-v",
          "error",
          "-i",
          "pipe:0",
          ...["-vf", "scale=1:1", "-pix_fmt", "gray", "-f", "rawvideo", "-"],
        ],
        { input: Buffer.from(jpeg, "base64") },
      )[0];
    for (const [at, white] of [
      ...[0, 0.5, 0.97].map((at) => [at, false] as const),
      ...[1, 1.5, 1.95, 1.97, 1.999].map((at) => [at, true] as const),
    ])
      for (const { image } of [await sdk.frame(id, 1, at), await sdk.inspect(id, asset, at)])
        assert.equal(must(light(image)) > 128, white, String(at));
    await assert.rejects(sdk.frame(id, 1, 2), { status: 400 });
    await assert.rejects(sdk.inspect(id, asset, 2), { status: 400 });
  }
});

test("only real media of the right kind gets in", async (t) => {
  const { sdk } = await setup(t);
  const { id } = await sdk.create();
  const wav = tone(1);
  await assert.rejects(sdk.upload(id, "a.wav", "audio/wav", Uint8Array.of(1, 2, 3)), {
    status: 400,
  });
  await assert.rejects(sdk.upload(id, "a.mp4", "video/mp4", wav), { status: 400 });
  await assert.rejects(sdk.upload(id, "", "audio/wav", wav), { status: 400 });
  await assert.rejects(sdk.upload(id, "a.wav", "audio/wav", tone(0.1)), { status: 400 });
  assert.deepEqual(await sdk.media(id), []);
  const { duration, bytes } = await sdk.upload(id, "a.wav", "audio/wav", wav);
  assert.deepEqual([duration, bytes], [1, wav.length]);
});

test("a program that is not wanted any more ends with all that it started", async (t) => {
  const place = folder(t);
  const late = join(place, "late");
  writeFileSync(join(place, "ffmpeg"), `#!/bin/sh\nsh -c 'sleep 10; : > "${late}"'\n`, {
    mode: 0o755,
  });
  vi.stubEnv("PATH", [place, process.env.PATH].join(delimiter));
  const failure = await Effect.runPromise(Effect.flip(run("ffmpeg", [], "1 second")));
  assert.equal(failure.cause, "It took too long");
  assert.ok(!existsSync(late), "What the program started went on to its end");
});
