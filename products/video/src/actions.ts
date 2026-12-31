/** Everything that people and agents can do. AGENTS.md says what a new action needs besides its entry here. */
import { action, int, reply, trimmed, uuid, withDefault } from "@agent-kit/product/effect";
import { Effect, Schema, SchemaTransformation } from "effect";
import { Actor, type ActorShape } from "./actor.ts";
import { Address } from "./address.ts";
import {
  afterCut,
  clip,
  comment,
  given,
  type Misplaced,
  media,
  operation,
  revision,
  savedVersion,
  summary,
  title,
  tracks,
  video,
  videoId,
} from "./cut.ts";
import {
  AnalysisFailed,
  EncoderBusy,
  Invalid,
  NotAllowed,
  NotFound,
  RenderFailed,
  RevisionChanged,
} from "./errors.ts";
import { analyze, frame, probe } from "./media.ts";
import { Renders, type Task } from "./renders.ts";
import { Store } from "./store.ts";
import { parseCaptions, serializeCaptions } from "./subtitles.ts";
import { cutUp, duration } from "./timeline.ts";

const id = { video: videoId };
/** A write names the revision it was made for. After any other edit it is refused, so a repeat cannot double it. */
const target = { ...id, revision };
/** Lets a connection send the same write again after a lost answer. */
export const operationKey = Schema.String.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(128));
const retried = { operationKey: Schema.optionalKey(operationKey) };
/** Clients that keep a reference as text send a number like this. */
const numberAsText = Schema.String.check(Schema.isPattern(/^[1-9][0-9]*$/)).pipe(
  Schema.decodeTo(revision, SchemaTransformation.numberFromString),
);
const least = (n: number) => Schema.Finite.check(Schema.isGreaterThanOrEqualTo(n));
const between = (from: number, to: number) => least(from).check(Schema.isLessThanOrEqualTo(to));

/** What opening a project can end in, and what a change of it can. */
const opens = [NotFound, NotAllowed] as const;
const saves = [...opens, Invalid, RevisionChanged] as const;

const source = Effect.fnUntraced(function* (who: ActorShape, video: string, asset: string) {
  const store = yield* Store;
  const found = (yield* store.assets(who, video)).find((m) => m.id === asset);
  return found ?? (yield* new Invalid({ message: "Choose a media file from this project." }));
});
/** The picture is a part of its own over MCP, and a field over HTTP. A model reads the rest as text. */
const picture = <A extends object>(data: A, image: string) =>
  reply(
    { ...data, image },
    {
      structured: data,
      content: [
        { type: "text", text: JSON.stringify(data) },
        { type: "image", mimeType: "image/jpeg", data: image },
      ],
    },
  );

/** Waits for a film that somebody began. A film of seconds is soon there, and one of minutes is asked for less often. */
const finished = Effect.fnUntraced(function* (task: Task) {
  const renders = yield* Renders;
  let wait = 50;
  while (true) {
    const { status, bytes, problem } = yield* renders.outcome(task);
    if (status === "ready") return bytes ?? 0;
    if (status === "failed") {
      // The cut or the access of the person can have changed meanwhile, and that is the better answer.
      yield* renders.check(task);
      if (problem === null) return yield* Effect.die(new Error("The render broke off. The log has the reason"));
      return yield* new RenderFailed({ message: problem });
    }
    yield* Effect.sleep(wait);
    wait = Math.min(500, wait * 1.5);
  }
});

export const actions = [
  action({
    name: "list_videos",
    path: "/videos",
    description: "Find recent personal and shared projects by title.",
    scope: "read",
    input: { text: trimmed.check(Schema.isMaxCodePoints(200)).pipe(withDefault("")) },
    answer: Schema.Struct({ videos: Schema.Array(summary) }),
    errors: [],
    kit: { panel: false, home: { search: "text" } },
    run: Effect.fnUntraced(function* ({ text }) {
      const videos = yield* (yield* Store).list(yield* Actor, text);
      const items = videos.map(({ id, title, updated }) => ({
        ...{ id, title, type: "video", at: updated },
        open: { tool: "open_video", arguments: { video: id } },
      }));
      return reply({ videos }, { items });
    }),
  }),
  action({
    name: "create_video",
    path: "/videos",
    description:
      "Create a private sequence of titles or 3D scenes in seconds. Import media after creating the project.",
    scope: "write",
    input: {
      ...retried,
      title: title.pipe(withDefault("Untitled video")),
      ...tracks,
      scenes: Schema.optionalKey(given.scenes),
    },
    answer: video,
    errors: [...opens, Invalid],
    kit: { panel: false, start: "New video", actionVersion: 1, retry: "key" },
    run: Effect.fnUntraced(function* ({ operationKey, ...cut }) {
      const opening = {
        ...{ text: "Opening scene", transition: "cut" as const, seconds: 3 },
        ...{ background: "#13283b", color: "#ffffff" },
      };
      const store = yield* Store;
      return yield* store.create(yield* Actor, { ...cut, scenes: cut.scenes ?? [opening] }, operationKey);
    }),
  }),
  action({
    name: "read_video",
    path: "/videos/:video",
    description: "Read the complete cut and current revision. Times are in seconds.",
    scope: "read",
    input: id,
    answer: video,
    errors: opens,
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video }) {
      return yield* (yield* Store).read(yield* Actor, video);
    }),
  }),
  action({
    name: "open_video",
    path: "/videos/:video/open",
    description: "Open the interactive timeline beside chat, with comments and source media.",
    scope: "read",
    opensPanel: true,
    input: id,
    answer: Schema.Struct({
      project: video,
      role: Schema.String,
      media: Schema.Array(media),
      comments: Schema.Array(comment),
      url: Schema.String,
    }),
    errors: opens,
    kit: { panel: true },
    run: Effect.fnUntraced(function* ({ video }) {
      const store = yield* Store;
      const who = yield* Actor;
      return {
        project: yield* store.read(who, video),
        role: who.scopes.includes("write") ? (yield* store.access(who, video)).role : "viewer",
        media: yield* store.assets(who, video),
        comments: yield* store.notes(who, video),
        url: Address.studio(yield* Address, video),
      };
    }),
  }),
  action({
    name: "list_media",
    path: "/videos/:video/media",
    description:
      "List imported asset IDs, types and durations. Import from the editor or POST file bytes to /v1/videos/{video}/media.",
    scope: "read",
    input: id,
    answer: Schema.Struct({ media: Schema.Array(media) }),
    errors: opens,
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video }) {
      return { media: yield* (yield* Store).assets(yield* Actor, video) };
    }),
  }),
  action({
    name: "import_media",
    path: "/videos/:video/import",
    maxBytes: 6 * 1024 * 1024,
    description:
      "Add a small base64-encoded MP4, MP3 or WAV from a client, up to 4 MiB. Prefer the binary SDK upload for files up to 32 MiB. Never paste media into chat.",
    scope: "write",
    input: {
      ...id,
      name: title,
      type: Schema.Literals(["audio/mpeg", "audio/wav", "video/mp4"]),
      base64: Schema.String.check(Schema.isMinCodePoints(4), Schema.isMaxCodePoints(5592408)),
    },
    answer: media,
    errors: [...opens, Invalid],
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, name, type, base64 }) {
      const store = yield* Store;
      const who = yield* Actor;
      yield* store.access(who, video, "editor"); // Before the work of reading the file.
      const bytes = Buffer.from(base64, "base64");
      if (bytes.length > 4 * 1024 * 1024 || bytes.toString("base64") !== base64)
        return yield* new Invalid({ message: "Supply valid base64 for at most 4 MiB." });
      return yield* store.add(who, video, yield* probe(bytes, name, type), bytes);
    }),
  }),
  action({
    name: "add_voiceover",
    path: "/videos/:video/voiceover",
    description:
      "Mix an imported spoken track with the existing audio. Start is timeline time, trim is source time, both in seconds.",
    scope: "write",
    input: { ...target, ...clip },
    answer: video,
    errors: saves,
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, revision, ...clip }) {
      return yield* (yield* Store).edit(yield* Actor, video, revision, (now) =>
        Effect.succeed({ ...now, audio: [...now.audio, { ...clip, kind: "voiceover" }] }),
      );
    }),
  }),
  action({
    name: "set_subtitles",
    path: "/videos/:video/subtitles",
    description:
      "Replace subtitles with plain SRT or WebVTT text. Use edit_video with subtitles for individual timed cues or [] to clear.",
    scope: "write",
    destructive: true,
    input: { ...target, text: Schema.String.check(Schema.isMaxCodePoints(48000)) },
    answer: video,
    errors: saves,
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, revision, text }) {
      return yield* (yield* Store).edit(yield* Actor, video, revision, (now) =>
        Effect.map(Effect.fromResult(parseCaptions(text)), (subtitles) => ({ ...now, subtitles })),
      );
    }),
  }),
  action({
    name: "read_subtitles",
    path: "/videos/:video/subtitles",
    description: "Export current subtitles in SRT or WebVTT format.",
    scope: "read",
    input: { ...id, format: Schema.Literals(["srt", "vtt"]).pipe(withDefault("srt")) },
    answer: Schema.Struct({ revision, text: Schema.String }),
    errors: opens,
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, format }) {
      const { revision, subtitles } = yield* (yield* Store).read(yield* Actor, video);
      return { revision, text: serializeCaptions(subtitles, format) };
    }),
  }),
  action({
    name: "inspect_media",
    path: "/videos/:video/inspect",
    description: "Inspect a source MP4 frame before cutting. Time in seconds.",
    scope: "read",
    method: "POST",
    input: { ...id, asset: videoId, at: between(0, 3600) },
    answer: Schema.Struct({ ...id, asset: videoId, at: Schema.Finite, image: Schema.String }),
    errors: [...opens, Invalid],
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, asset, at }) {
      const who = yield* Actor;
      const media = yield* source(who, video, asset);
      if (media.type !== "video/mp4" || at >= media.duration)
        return yield* new Invalid({ message: "Pick a time inside an MP4." });
      return picture({ video, asset, at }, yield* frame(yield* (yield* Store).asset(who, video, asset), at));
    }),
  }),
  action({
    name: "analyze_media",
    path: "/videos/:video/analyze",
    description:
      "Find scene changes, audio levels, pauses and suggested keep ranges over up to 180 source seconds. Review before using suggested trims with edit_video. Threshold in dB and pause, margin and offset in seconds.",
    scope: "read",
    method: "POST",
    input: {
      ...id,
      asset: videoId,
      threshold: between(-80, -10).pipe(withDefault(-35)),
      pause: between(0.15, 10).pipe(withDefault(0.6)),
      margin: between(0, 2).pipe(withDefault(0.12)),
      offset: between(0, 3600).pipe(withDefault(0)),
    },
    answer: Schema.Struct({
      asset: videoId,
      offset: Schema.Finite,
      end: Schema.Finite,
      sceneChanges: Schema.Array(Schema.Finite),
      gaps: Schema.Array(Schema.Struct({ start: Schema.Finite, end: Schema.Finite })),
      keep: Schema.Array(Schema.Struct({ trim: Schema.Finite, seconds: Schema.Finite })),
      meanDb: Schema.NullOr(Schema.String),
      peakDb: Schema.NullOr(Schema.String),
    }),
    errors: [...opens, Invalid, AnalysisFailed],
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, asset, ...settings }) {
      const who = yield* Actor;
      const media = yield* source(who, video, asset);
      return yield* analyze(yield* (yield* Store).asset(who, video, asset), media, settings);
    }),
  }),
  action({
    name: "edit_video",
    path: "/videos/:video/edits",
    description:
      "Replace only supplied tracks or title at this revision. Preserve omitted tracks. Audio can overlap, with trim, volume and fades. Text and picture-in-picture overlays have absolute times. Use an MP4 asset ID and percent x, y, width for a muted layer.",
    scope: "write",
    destructive: true,
    input: {
      ...target,
      title: Schema.optionalKey(title),
      subtitles: Schema.optionalKey(given.subtitles),
      scenes: Schema.optionalKey(given.scenes),
      audio: Schema.optionalKey(given.audio),
      overlays: Schema.optionalKey(given.overlays),
    },
    answer: video,
    errors: saves,
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, revision, ...edits }) {
      if (!Object.keys(edits).length) return yield* new Invalid({ message: "Supply at least one edit." });
      return yield* (yield* Store).edit(yield* Actor, video, revision, (now) =>
        Effect.succeed({ ...now, ...edits }),
      );
    }),
  }),
  action({
    name: "cut_video",
    path: "/videos/:video/cuts",
    description:
      "Atomically insert, remove, replace, move or split shots. Zero-based indices refer to the result of each preceding operation. Split at seconds relative to that shot. Sounds, layers and captions keep their time. `misplaced` lists those that lie over another shot now, or start at another moment of their shot: move them with edit_video.",
    scope: "write",
    destructive: true,
    input: {
      ...target,
      operations: Schema.Array(operation).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
    },
    answer: afterCut,
    errors: saves,
    kit: { panel: true },
    run: Effect.fnUntraced(function* ({ video, revision, operations }) {
      const store = yield* Store;
      const who = yield* Actor;
      let misplaced: readonly Misplaced[] = [];
      const saved = yield* store.edit(who, video, revision, (now) =>
        Effect.map(Effect.fromResult(cutUp(now, operations)), (made) => {
          misplaced = made.misplaced;
          return made.cut;
        }),
      );
      return misplaced.length ? { ...saved, misplaced } : saved;
    }),
  }),
  action({
    name: "list_comments",
    path: "/videos/:video/comments",
    description: "Read recent review notes with original times and revisions.",
    scope: "read",
    input: id,
    answer: Schema.Struct({ comments: Schema.Array(comment) }),
    errors: opens,
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video }) {
      return { comments: yield* (yield* Store).notes(yield* Actor, video) };
    }),
  }),
  action({
    name: "comment_video",
    path: "/videos/:video/comments",
    description: "Pin a review note to a time and revision.",
    scope: "write",
    input: {
      ...target,
      at: least(0),
      ...retried,
      body: trimmed.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(2000)),
    },
    answer: comment,
    errors: saves,
    kit: { panel: true, actionVersion: 1, retry: "key" },
    run: Effect.fnUntraced(function* ({ video, operationKey, ...about }) {
      return yield* (yield* Store).comment(yield* Actor, video, about, operationKey);
    }),
  }),
  action({
    name: "resolve_comment",
    path: "/videos/:video/resolve",
    description: "Resolve or reopen a review note.",
    scope: "write",
    input: { ...id, comment: uuid, resolved: Schema.Boolean },
    answer: Schema.Struct({ id: uuid, resolved: Schema.Boolean }),
    errors: opens,
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, comment, resolved }) {
      return yield* (yield* Store).resolve(yield* Actor, video, comment, resolved);
    }),
  }),
  action({
    name: "video_history",
    path: "/videos/:video/history",
    description: "List the most recent 100 revisions with people, agent names and timestamps.",
    scope: "read",
    input: id,
    answer: Schema.Struct({ versions: Schema.Array(savedVersion) }),
    errors: opens,
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video }) {
      return { versions: yield* (yield* Store).history(yield* Actor, video) };
    }),
  }),
  action({
    name: "read_revision",
    path: "/videos/:video/revision",
    description: "Inspect one saved timeline revision.",
    scope: "read",
    method: "POST",
    input: { ...id, revision: Schema.Union([revision, numberAsText]) },
    answer: video,
    errors: opens,
    kit: { panel: false, actionVersion: 1, reference: ["video", "revision"] },
    run: Effect.fnUntraced(function* ({ video, revision }) {
      return yield* (yield* Store).past(yield* Actor, video, revision);
    }),
  }),
  action({
    name: "restore_video",
    path: "/videos/:video/restore",
    description: "Restore a saved timeline as a new revision, preserving history.",
    scope: "write",
    destructive: true,
    input: { ...target, from: revision },
    answer: video,
    errors: saves,
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, revision, from }) {
      return yield* (yield* Store).edit(yield* Actor, video, revision, (_now, before) => before(from));
    }),
  }),
  action({
    name: "render_video",
    path: "/videos/:video/render",
    description:
      "Render a short cut synchronously and return the private MP4 URL. Prefer start_render for longer cuts.",
    scope: "write",
    input: target,
    answer: Schema.Struct({ ...target, url: Schema.String, type: Schema.String, bytes: int }),
    errors: [...opens, RevisionChanged, EncoderBusy, RenderFailed],
    kit: { panel: false },
    run: Effect.fnUntraced(function* ({ video, revision }) {
      const bytes = yield* finished(yield* (yield* Renders).begin(yield* Actor, video, revision));
      const url = Address.film(yield* Address, video, revision);
      return { video, revision, url, type: "video/mp4", bytes };
    }),
  }),
  action({
    name: "start_render",
    path: "/videos/:video/jobs",
    description:
      "Queue a HyperFrames MP4 render and return immediately. Check render_status before downloading.",
    scope: "write",
    input: target,
    answer: Schema.Struct({ status: Schema.String, revision, job: Schema.String }),
    errors: [...opens, RevisionChanged, EncoderBusy],
    kit: { panel: true, actionVersion: 1, retry: "job" },
    run: Effect.fnUntraced(function* ({ video, revision }) {
      const { job } = yield* (yield* Renders).begin(yield* Actor, video, revision);
      return { status: "rendering", revision, job };
    }),
  }),
  action({
    name: "render_status",
    path: "/videos/:video/status",
    description:
      "Check the current revision's export. For Kit connections, open Studio to download. The API URL requires a direct Video read token.",
    scope: "read",
    input: id,
    answer: Schema.Struct({
      revision,
      job: Schema.NullOr(Schema.String),
      status: Schema.Literals(["unrendered", "rendering", "ready", "failed"]),
      url: Schema.NullOr(Schema.String),
      studio: Schema.String,
    }),
    errors: opens,
    kit: { panel: true },
    run: Effect.fnUntraced(function* ({ video }) {
      const renders = yield* Renders;
      const who = yield* Actor;
      const address = yield* Address;
      const { revision } = yield* (yield* Store).read(who, video);
      const job = yield* renders.last(who, video, revision);
      const isReady = yield* renders.isReady(who, video, revision);
      const isOver = job?.status === "ready" || (job?.status === "failed" && isReady);
      return {
        revision,
        job: job?.job ?? null,
        status: job && !isOver ? job.status : isReady ? "ready" : "unrendered",
        url: isReady ? Address.film(address, video, revision) : null,
        studio: Address.studio(address, video),
      } as const;
    }),
  }),
  action({
    name: "inspect_frame",
    path: "/videos/:video/frame",
    description: "Inspect an actual frame of the current MP4. Time in seconds, before the end.",
    scope: "read",
    method: "POST",
    input: { ...target, at: between(0, 180) },
    answer: Schema.Struct({ ...target, at: Schema.Finite, image: Schema.String }),
    errors: [...opens, Invalid],
    kit: { panel: true },
    run: Effect.fnUntraced(function* ({ video, revision, at }) {
      const who = yield* Actor;
      const film = yield* (yield* Renders).film(who, video, revision);
      if (at >= duration(yield* (yield* Store).past(who, video, revision)))
        return yield* new Invalid({ message: "Pick a time inside the film." });
      return picture({ video, revision, at }, yield* frame(film, at));
    }),
  }),
] as const;
export type ActionName = (typeof actions)[number]["name"];
