/** Everything that people and agents can do. AGENTS.md says what a new action needs besides its entry here. */
import { action, reply, trimmed, uuid, withDefault } from "@miso-agent-stack/product/effect";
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
import { AnalysisFailed, Invalid } from "./errors.ts";
import { filmActions } from "./films.ts";
import { analyze, frame, probe } from "./media.ts";
import { between, id, least, opens, picture, retried, saves, target } from "./parts.ts";
import { Store } from "./store.ts";
import { parseCaptions, serializeCaptions } from "./subtitles.ts";
import { cutUp } from "./timeline.ts";

/** Clients that keep a reference as text send a number like this. */
const numberAsText = Schema.String.check(Schema.isPattern(/^[1-9][0-9]*$/)).pipe(
  Schema.decodeTo(revision, SchemaTransformation.numberFromString),
);
const source = Effect.fnUntraced(function* (who: ActorShape, video: string, asset: string) {
  const store = yield* Store;
  const found = (yield* store.assets(who, video)).find((m) => m.id === asset);
  return found ?? (yield* new Invalid({ message: "Choose a media file from this project." }));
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
      const who = yield* Actor;
      const videos = yield* (yield* Store).list(who, text);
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
      const who = yield* Actor;
      return yield* store.create(who, { ...cut, scenes: cut.scenes ?? [opening] }, operationKey);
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
      const who = yield* Actor;
      return yield* (yield* Store).read(who, video);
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
      const address = yield* Address;
      return {
        project: yield* store.read(who, video),
        role: who.scopes.includes("write") ? (yield* store.access(who, video)).role : "viewer",
        media: yield* store.assets(who, video),
        comments: yield* store.notes(who, video),
        url: Address.studio(address, video),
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
      const who = yield* Actor;
      return { media: yield* (yield* Store).assets(who, video) };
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
      ...retried,
    },
    answer: media,
    errors: [...opens, Invalid],
    kit: { panel: false, actionVersion: 2, retry: "key" },
    run: Effect.fnUntraced(function* ({ video, name, type, base64, operationKey }) {
      const store = yield* Store;
      const who = yield* Actor;
      yield* store.access(who, video, "editor"); // Before the work of reading the file.
      const bytes = Buffer.from(base64, "base64");
      if (bytes.length > 4 * 1024 * 1024 || bytes.toString("base64") !== base64)
        return yield* new Invalid({ message: "Supply valid base64 for at most 4 MiB." });
      const known = yield* probe(bytes, name, type);
      return yield* store.add(who, video, known, bytes, operationKey);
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
      const who = yield* Actor;
      return yield* (yield* Store).edit(who, video, revision, (now) =>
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
      const who = yield* Actor;
      return yield* (yield* Store).edit(who, video, revision, (now) =>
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
      const who = yield* Actor;
      const { revision, subtitles } = yield* (yield* Store).read(who, video);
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
      const movie = yield* (yield* Store).asset(who, video, asset);
      const image = yield* frame(movie, at);
      return picture({ video, asset, at }, image);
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
      const bytes = yield* (yield* Store).asset(who, video, asset);
      return yield* analyze(bytes, media, settings);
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
      if (!Object.keys(edits).length)
        return yield* new Invalid({ message: "Supply at least one edit." });
      const who = yield* Actor;
      return yield* (yield* Store).edit(who, video, revision, (now) =>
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
      const who = yield* Actor;
      return { comments: yield* (yield* Store).notes(who, video) };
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
      const who = yield* Actor;
      return yield* (yield* Store).comment(who, video, about, operationKey);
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
      const who = yield* Actor;
      return yield* (yield* Store).resolve(who, video, comment, resolved);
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
      const who = yield* Actor;
      return { versions: yield* (yield* Store).history(who, video) };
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
      const who = yield* Actor;
      return yield* (yield* Store).past(who, video, revision);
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
      const who = yield* Actor;
      return yield* (yield* Store).edit(who, video, revision, (_now, before) => before(from));
    }),
  }),
  ...filmActions,
] as const;
export type ActionName = (typeof actions)[number]["name"];
