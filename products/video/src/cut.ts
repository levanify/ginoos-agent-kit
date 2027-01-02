/**
 * What a cut is made of: as clients send it, as the database keeps it, and as answers show it. Read what somebody sent
 * with `reading`, which refuses a setting that nobody knows.
 */
import {
  dropping,
  int,
  isoDateTime,
  oneOf,
  trimmed,
  uuid,
  withDefault,
} from "@miso-agent-stack/product/effect";
import { Schema } from "effect";

const { isGreaterThan, isMaxCodePoints, isMaxLength, isMinCodePoints, isMinLength, isPattern } =
  Schema;
const between = (least: number, most: number) =>
  Schema.Finite.check(Schema.isGreaterThanOrEqualTo(least), Schema.isLessThanOrEqualTo(most));
/** One line of text without control characters. */
const words = (most: number) =>
  trimmed.check(isMinCodePoints(1), isMaxCodePoints(most), isPattern(/^[^\p{Cc}]+$/u));

export const videoId = uuid;
export const revision = int.check(isGreaterThan(0));
export const title = trimmed.check(isMinCodePoints(1), isMaxCodePoints(120));
const text = words(80);
const color = Schema.String.check(isPattern(/^#[0-9a-f]{6}$/i));
const time = between(0, 3600);
const seconds = between(0.125, 180);
const volume = between(0, 1).pipe(withDefault(1));
const timed = {
  seconds,
  transition: Schema.Literals(["cut", "fade", "zoom"]).pipe(withDefault("cut")),
};
const backdrop = {
  background: color.pipe(withDefault("#13283b")),
  color: color.pipe(withDefault("#ffffff")),
};
export const scene = Schema.Union([
  Schema.Struct({ ...timed, ...backdrop, text }),
  Schema.Struct({
    ...timed,
    ...backdrop,
    shape: Schema.Literals(["knot", "icosahedron", "torus"]),
    turns: between(-8, 8).pipe(withDefault(1)),
  }),
  Schema.Struct({
    ...timed,
    asset: videoId,
    trim: time.pipe(withDefault(0)),
    volume,
    fit: Schema.Literals(["contain", "cover"]).pipe(withDefault("contain")),
    effect: Schema.Literals(["none", "noir", "sepia", "vivid", "soft"]).pipe(withDefault("none")),
    brightness: between(0.1, 2).pipe(withDefault(1)),
  }),
]);
/** Where a sound lies, and which part of its source it plays. */
export const clip = {
  asset: videoId,
  start: time,
  trim: time.pipe(withDefault(0)),
  seconds,
  volume,
  fadeIn: time.pipe(withDefault(0)),
  fadeOut: time.pipe(withDefault(0)),
};
export const soundtrack = Schema.Struct({
  kind: Schema.Literals(["music", "voiceover", "effects"]).pipe(withDefault("music")),
  ...clip,
});
export const overlay = Schema.Union([
  Schema.Struct({
    text,
    start: time,
    seconds,
    color: color.pipe(withDefault("#ffffff")),
    position: Schema.Literals(["top", "center", "bottom"]).pipe(withDefault("bottom")),
    size: between(18, 112).pipe(withDefault(52)),
  }),
  Schema.Struct({
    asset: videoId,
    start: time,
    trim: time.pipe(withDefault(0)),
    seconds,
    x: between(0, 95).pipe(withDefault(63)),
    y: between(0, 95).pipe(withDefault(5)),
    width: between(5, 100).pipe(withDefault(32)),
    opacity: between(0, 1).pipe(withDefault(1)),
  }).annotate({
    description: "Muted 16:9 video over the picture. x, y and width are percentages of the frame.",
  }),
]);
export const timeline = Schema.Array(scene).check(isMinLength(1), isMaxLength(48));
export const cue = Schema.Struct({ start: time, seconds, text: words(120) });
/** Each track without what it is when somebody leaves it out. */
export const given = {
  subtitles: Schema.Array(cue).check(isMaxLength(150)),
  scenes: timeline,
  audio: Schema.Array(soundtrack).check(isMaxLength(12)),
  overlays: Schema.Array(overlay).check(isMaxLength(32)),
};
export const tracks = {
  subtitles: given.subtitles.pipe(withDefault([])),
  scenes: given.scenes,
  audio: given.audio.pipe(withDefault([])),
  overlays: given.overlays.pipe(withDefault([])),
};
export const cut = Schema.Struct({ title, ...tracks });
const saved = { id: videoId, revision, updated: isoDateTime };
export const video = Schema.Struct({ ...cut.fields, ...saved });
export const summary = Schema.Struct({ ...saved, title });
export const media = dropping({
  id: videoId,
  name: title,
  type: Schema.Literals(["video/mp4", "audio/mpeg", "audio/wav"]),
  duration: Schema.Finite.check(isGreaterThan(0)),
  hasAudio: Schema.Boolean,
  bytes: int.check(isGreaterThan(0)),
});
/** A review note. `resolved` and `created` are missing right after somebody wrote it. */
export const comment = dropping({
  id: videoId,
  revision,
  at: Schema.Finite,
  author: Schema.String,
  body: Schema.String,
  created: Schema.optional(Schema.String),
  resolved: Schema.optional(Schema.Finite),
});
/** Who saved a revision, and when. */
export const savedVersion = dropping({ revision, author: Schema.String, updated: Schema.String });
export type Media = typeof media.Type;
export type Video = typeof video.Type;
export type Cut = typeof cut.Type;
export type Scene = typeof scene.Encoded;
export type Note = typeof comment.Type;
export type Summary = typeof summary.Type;
export type SavedVersion = typeof savedVersion.Type;

const index = int.check(Schema.isGreaterThanOrEqualTo(0));
export const operation = oneOf("op", [
  Schema.Struct({ op: Schema.Literal("replace"), index, scene }),
  Schema.Struct({ op: Schema.Literal("insert"), index, scene }),
  Schema.Struct({ op: Schema.Literal("remove"), index }),
  Schema.Struct({ op: Schema.Literal("move"), index, to: index }),
  Schema.Struct({ op: Schema.Literal("split"), index, at: seconds }),
]);
export type Operation = typeof operation.Type;

/** A clip that is out of place, because it kept its time while the shots changed. It lies `over` these shots now. */
export const misplacedClip = Schema.Struct({
  track: Schema.Literals(["subtitles", "audio", "overlays"]),
  index,
  start: time,
  seconds,
  over: Schema.Array(index),
});
export type Misplaced = typeof misplacedClip.Type;
/** What a cut answers. `misplaced` is missing when every clip is still where it was in its shot. */
export const afterCut = Schema.Struct({
  ...video.fields,
  misplaced: Schema.optional(Schema.Array(misplacedClip)),
});
