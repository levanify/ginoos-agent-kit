/** What goes wrong with every server one day. The names of the tests say what is left out, and why. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { until } from "@miso-agent-stack/testing";
import {
  type Changes,
  FAILURES,
  type FailureName,
  failureTests,
  type Losing,
  type Reads,
  STUBBORN,
  type Thing,
  type Tried,
  type World,
} from "@miso-agent-stack/testing/failures";
import { afterAll, describe, test } from "vitest";
import { leftBy } from "../services.ts";
import { blackThenWhite, tone } from "../support.ts";

/** How many steps the database of 0.5.1 has run: see the released ones in tests/schema.test.ts. */
const RELEASED = 4;

const place = mkdtempSync(join(tmpdir(), "video-failures-"));
afterAll(() => rmSync(place, { recursive: true }));
const movie = blackThenWhite();
const sound = tone(1);
writeFileSync(join(place, "film.mp4"), movie);
/** FFmpeg hears this threshold only from the test that stops a server, and then it does not stop when it is asked to. */
const DEAF = -79;
const ffmpeg = execFileSync("which", ["ffmpeg"], { encoding: "utf8" }).trim();
writeFileSync(
  join(place, "ffmpeg"),
  `#!/bin/sh
case "$*" in *noise=${DEAF}dB*)
  "${process.execPath}" "${STUBBORN}" &
  : > "${place}/asked-$PORT"
  exec "${process.execPath}" "${STUBBORN}";;
esac
exec "${ffmpeg}" "$@"
`,
  { mode: 0o755 },
);

const aVideo = async ({ call }: World, title = "One"): Promise<Thing> => {
  const { id, revision } = await call("create_video", { title });
  return { video: id, revision };
};
const withFile =
  (name: string, type: string, bytes: Uint8Array) =>
  async (world: World): Promise<Thing> => {
    const made = await aVideo(world);
    const base64 = Buffer.from(bytes).toString("base64");
    const { id } = await world.call("import_media", { video: made.video, name, type, base64 });
    return { ...made, asset: id, file: id };
  };
const withSound = withFile("one.wav", "audio/wav", sound);
const withMovie = withFile("one.mp4", "video/mp4", movie);
const withNote = async (world: World): Promise<Thing> => {
  const { video, revision } = await aVideo(world);
  const about = { video, revision, at: 1, body: "Too long?" };
  return { video, comment: (await world.call("comment_video", about)).id };
};
const withFilm = async (world: World): Promise<Thing> => {
  const made = await aVideo(world);
  await world.call("render_video", made);
  return made;
};
const edited = async (world: World): Promise<Thing> => {
  const { video, revision } = await aVideo(world);
  const next = await world.call("edit_video", { video, revision, title: "Two" });
  return { video, revision: next.revision };
};

/** What changes the cut of a revision. Nobody doubles it, because the revision is another one afterwards. */
const edit = (input: Changes["input"], on = aVideo): Changes => ({
  on: (world) => on(world),
  input: ({ video, revision, ...thing }, text) => ({ video, revision, ...input(thing, text) }),
  /** The revisions that came after it, and have the text if there is one in them. */
  async happened({ call }, { video, revision, ...thing }, text) {
    const { versions } = await call("video_history", { video });
    const hasText = JSON.stringify(input(thing, text)).includes(text);
    let count = 0;
    for (const { revision: later } of versions)
      if (later > revision) {
        const cut = await call("read_revision", { video, revision: later });
        if (!hasText || JSON.stringify(cut).includes(text)) count += 1;
      }
    return count;
  },
  again: ["changed_since"],
});
const open = { on: aVideo, input: ({ video }: Thing) => ({ video }) } satisfies Reads;

/** How long the films may take that the queue is tried with. */
const LONGEST = 180_000;
/** The last video that was filmed, by the address of its server. */
const filmed = new Map<string, Thing>();
const toFilm = async (world: World): Promise<Thing> => {
  // There is one encoder, whoever asks for it.
  const last = filmed.get(world.origin);
  const isFree = async () =>
    !last || (await world.call("render_status", { video: last.video })).status !== "rendering";
  await until(isFree, { what: "the encoder is free", within: LONGEST });
  const made = await aVideo(world);
  filmed.set(world.origin, made);
  return made;
};
const render = {
  on: toFilm,
  input: ({ video, revision }) => ({ video, revision }),
  async happened({ call }, { video }) {
    return (await call("render_status", { video })).status === "unrendered" ? 0 : 1;
  },
  again: ["busy"],
} satisfies Changes;
const films = { start_render: render, render_video: render };
const apart = "Films have one encoder for everybody, and are tried on their own below.";
const edits = {
  add_voiceover: edit(({ asset }) => ({ asset, start: 0, seconds: 1 }), withSound),
  set_subtitles: edit((_, text) => ({ text: `00:01.000 --> 00:02.500\n${text}` })),
  edit_video: edit((_, text) => ({ title: text })),
  cut_video: edit((_, text) => ({
    operations: [{ op: "insert", index: 0, scene: { text, seconds: 1 } }],
  })),
  restore_video: edit(() => ({ from: 1 }), edited),
};
const actions = {
  list_videos: { input: () => ({}) },
  read_video: open,
  open_video: open,
  list_media: open,
  read_subtitles: open,
  list_comments: open,
  video_history: open,
  read_revision: { on: aVideo },
  inspect_media: { on: withMovie, input: ({ video, asset }) => ({ video, asset, at: 1.5 }) },
  analyze_media: { on: withMovie, input: ({ video, asset }) => ({ video, asset }) },
  render_status: { ...open, on: withFilm },
  inspect_frame: { on: withFilm, input: (film) => ({ ...film, at: 1.5 }) },
  "the film": { on: withFilm, at: "GET /v1/videos/:video/exports/:revision" },
  "the source": { ...open, at: "GET /v1/videos/:video/source" },
  "a media file": {
    ...{ on: withMovie, at: "GET /v1/videos/:video/files/:file" },
    input: ({ video, file }) => ({ video, file: `${file}.mp4` }),
  },
  // Sending a file is not here, because these tests send JSON and no bytes. `import_media` does the same with JSON.
  create_video: {
    input: (_, text) => ({ title: text, operationKey: text }),
    async happened({ call }, _, text) {
      const { videos } = await call("list_videos", { text });
      return videos.length;
    },
    apart: "Whoever makes a video owns it, and nobody else sees it yet.",
  },
  import_media: {
    on: aVideo,
    input: ({ video }, text) => ({
      ...{ video, name: text, type: "audio/wav", base64: sound.toString("base64") },
      operationKey: text,
    }),
    async happened({ call }, { video }, text) {
      const { media } = await call("list_media", { video });
      return media.filter(({ name }: { name: string }) => name === text).length;
    },
  },
  ...edits,
  comment_video: {
    on: aVideo,
    input: ({ video, revision }, text) => ({
      ...{ video, revision, at: 1 },
      ...{ body: text, operationKey: text },
    }),
    async happened({ call }, { video }, text) {
      const { comments } = await call("list_comments", { video });
      return comments.filter(({ body }: { body: string }) => body === text).length;
    },
  },
  resolve_comment: {
    on: withNote,
    input: ({ video, comment }) => ({ video, comment, resolved: true }),
    async happened({ call }, { video, comment }) {
      const { comments } = await call("list_comments", { video });
      return comments.find(({ id }: { id: string }) => id === comment).resolved;
    },
  },
  start_render: apart,
  render_video: apart,
} satisfies Tried["actions"];

/** What Alice does on the page of sharing. */
async function share({ origin, more }: World, { video }: Thing, role: "editor" | null) {
  // What is not about a video needs no share.
  if (!video) return;
  const answer = await fetch(`${origin}/api/videos/${video}/sharing`, {
    method: role ? "POST" : "DELETE",
    headers: { cookie: more.alice ?? "", origin, "content-type": "application/json" },
    body: JSON.stringify({ principal: more.bob, ...(role && { role }) }),
  });
  assert.equal(answer.status, 200, await answer.text());
}
const give: Losing["give"] = (world, thing) => share(world, thing, "editor");

const queue: Tried["queue"] = {
  async put(world, what, text) {
    const { video, revision } = await aVideo(world, `${what} ${text}`);
    // Who comes while the encoder works is told so, and comes again.
    await until(
      async () => {
        const answer = await world.ask("start_render", { video, revision });
        assert(answer.ok || answer.code === "busy", answer.text);
        return answer.ok;
      },
      { within: LONGEST, what: "the encoder is free" },
    );
  },
  async isDone({ call }, text) {
    const { videos } = await call("list_videos", { text });
    const { status } = await call("render_status", { video: videos[0].id });
    return status === "ready";
  },
};

const tried: Tried = {
  program: new URL("program.ts", import.meta.url),
  database: testDatabase,
  env: {
    FILM: join(place, "film.mp4"),
    PATH: [place, process.env.PATH].join(delimiter),
  },
  actions,
  losing: {
    give,
    take: ({ tell }) => tell("leave"),
    restore: ({ tell }) => tell("come"),
    underWay: "Agent Access says who is in an organization, and is asked once per request.",
  },
  /** FFmpeg is ours. Chromium belongs to HyperFrames, which ends it when it hears that nobody wants the film. */
  async programs(world) {
    const { video, asset } = await withSound(world);
    void world.ask("analyze_media", { video, asset, threshold: DEAF }).catch(() => {});
    const asked = join(place, `asked-${new URL(world.origin).port}`);
    await until(() => existsSync(asked), { what: "FFmpeg is started", within: 30_000 });
  },
  queue,
  released: (url) => leftBy(url, RELEASED),
  longestWork: LONGEST,
};
const only = (also: Partial<Tried>, when: string, ...names: FailureName[]) =>
  failureTests({ ...tried, ...also })
    .filter(({ name }) => names.some((each) => FAILURES[each] === name))
    .map((each) => ({ ...each, name: `${each.name}, ${when}` }));

const needsNoShare = "It is not about a video that somebody shares.";
const shared = {
  ...actions,
  ...films,
  list_videos: { ...actions.list_videos, keeps: needsNoShare },
  create_video: { ...actions.create_video, keeps: needsNoShare },
};
/** Alice takes the video back, and Video itself knows that. */
const unshared: Losing = { give, take: (world, thing) => share(world, thing, null) };
const others = Object.fromEntries(
  Object.entries(actions).filter(([name]) => !Object.hasOwn(edits, name)),
);
/** `render_video` does the same, and then asks whether the film is there, each time as often as it takes. */
const { start_render } = films;

// Each has a server and a database of its own, and mostly waits.
describe("what goes wrong one day", { concurrent: true }, () => {
  const all = [
    ...failureTests(tried).filter(({ name }) => name !== FAILURES.twoAtOnce),
    // It takes longest, and mostly waits. In two parts, which run at the same time, a job in CI needs half as long.
    ...only({ actions: edits }, "with edits", "twoAtOnce"),
    ...only({ actions: others }, "with all but edits", "twoAtOnce"),
    ...only({ actions: shared, losing: unshared }, "when a video is not shared any more", "refuse"),
    // Not killed, and not without its database for a moment: a render is tried once, because it may be what ended the
    // server. Its person sees that it failed, and starts it again. tests/worker.test.ts has that. And not from eight
    // servers at once, because seven of them hear that the encoder is busy.
    ...only({ actions: films }, "with films", "refuse"),
    ...only({ actions: { start_render } }, "with films", "interrupt", "twoAtOnce"),
  ];
  for (const { name, options, run } of all) test(name, options, run);
});
