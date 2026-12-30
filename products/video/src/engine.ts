import { z } from "zod";

export class Refusal extends Error {
  readonly refused: string;
  readonly status: 400 | 403 | 404 | 409 | 503;
  constructor(status: Refusal["status"], refused: string, message: string) {
    super(message);
    this.status = status;
    this.refused = refused;
  }
}
export const changed = () =>
  new Refusal(409, "changed_since", "Read the latest revision before applying changes.");
export function invalid(reason: string): never {
  throw new Refusal(400, "invalid", reason);
}

export const videoId = z.uuid();
export const revision = z.int().positive();
export const title = z.string().trim().min(1).max(120);
const text = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}]+$/u);
const color = z.string().regex(/^#[0-9a-f]{6}$/i);
const time = z.number().min(0).max(3600);
const seconds = z.number().min(0.125).max(180);
const volume = z.number().min(0).max(1).default(1);
const timed = { seconds, transition: z.enum(["cut", "fade", "zoom"]).default("cut") };
const backdrop = { background: color.default("#13283b"), color: color.default("#ffffff") };
export const scene = z.union([
  z.strictObject({ ...timed, ...backdrop, text }),
  z.strictObject({
    ...timed,
    ...backdrop,
    shape: z.enum(["knot", "icosahedron", "torus"]),
    turns: z.number().min(-8).max(8).default(1),
  }),
  z.strictObject({
    ...timed,
    asset: videoId,
    trim: time.default(0),
    volume,
    fit: z.enum(["contain", "cover"]).default("contain"),
    effect: z.enum(["none", "noir", "sepia", "vivid", "soft"]).default("none"),
    brightness: z.number().min(0.1).max(2).default(1),
  }),
]);
export const soundtrack = z.strictObject({
  kind: z.enum(["music", "voiceover", "effects"]).default("music"),
  asset: videoId,
  start: time,
  trim: time.default(0),
  seconds,
  volume,
  fadeIn: time.default(0),
  fadeOut: time.default(0),
});
export const overlay = z.union([
  z.strictObject({
    text,
    start: time,
    seconds,
    color: color.default("#ffffff"),
    position: z.enum(["top", "center", "bottom"]).default("bottom"),
    size: z.number().min(18).max(112).default(52),
  }),
  z
    .strictObject({
      asset: videoId,
      start: time,
      trim: time.default(0),
      seconds,
      x: z.number().min(0).max(95).default(63),
      y: z.number().min(0).max(95).default(5),
      width: z.number().min(5).max(100).default(32),
      opacity: z.number().min(0).max(1).default(1),
    })
    .describe("Muted 16:9 video over the picture. x, y and width are percentages of the frame."),
]);
export const timeline = z.array(scene).min(1).max(48);
export const cue = z.strictObject({
  start: time,
  seconds,
  text: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\p{Cc}]+$/u),
});
export const tracks = {
  subtitles: z.array(cue).max(150).default([]),
  scenes: timeline,
  audio: z.array(soundtrack).max(12).default([]),
  overlays: z.array(overlay).max(32).default([]),
};
export const cut = z.strictObject({ title, ...tracks });
export const video = cut.extend({ id: videoId, revision, updated: z.iso.datetime() });
export const summary = video.pick({ id: true, title: true, revision: true, updated: true });
export const media = z.object({
  id: videoId,
  name: title,
  type: z.enum(["video/mp4", "audio/mpeg", "audio/wav"]),
  duration: z.number().positive(),
  hasAudio: z.boolean(),
  bytes: z.int().positive(),
});
/** A review note. `resolved` and `created` are missing right after somebody wrote it. */
export const comment = z.object({
  id: videoId,
  revision,
  at: z.number(),
  author: z.string(),
  body: z.string(),
  created: z.string().optional(),
  resolved: z.number().optional(),
});
/** Who saved a revision, and when. */
export const savedVersion = z.object({ revision, author: z.string(), updated: z.string() });
export type Media = z.output<typeof media>;
export type Video = z.output<typeof video>;
export type Cut = z.output<typeof cut>;
export type Scene = z.input<typeof scene>;
export const duration = (v: Cut) => v.scenes.reduce((total, s) => total + s.seconds, 0);
const index = z.int().nonnegative();
export const operation = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("replace"), index, scene }),
  z.strictObject({ op: z.literal("insert"), index, scene }),
  z.strictObject({ op: z.literal("remove"), index }),
  z.strictObject({ op: z.literal("move"), index, to: index }),
  z.strictObject({ op: z.literal("split"), index, at: seconds }),
]);
export function applyOperations(input: Video, operations: z.output<typeof operation>[]) {
  const scenes = input.scenes.slice();
  for (const op of operations) {
    if (op.op === "insert" && op.index === scenes.length) {
      scenes.push(op.scene);
      continue;
    }
    const old = scenes[op.index];
    if (!old) invalid("Scene index out of range.");
    switch (op.op) {
      case "replace":
        scenes[op.index] = op.scene;
        break;
      case "insert":
        scenes.splice(op.index, 0, op.scene);
        break;
      case "remove":
        scenes.splice(op.index, 1);
        break;
      case "move":
        if (op.to >= scenes.length) invalid("Destination out of range.");
        scenes.splice(op.index, 1);
        scenes.splice(op.to, 0, old);
        break;
      case "split":
        if (old.seconds - op.at < 0.125) invalid("Each piece needs at least 0.125 seconds.");
        scenes.splice(
          op.index,
          1,
          { ...old, seconds: op.at },
          { ...old, seconds: old.seconds - op.at, ...("asset" in old ? { trim: old.trim + op.at } : {}) },
        );
        break;
    }
  }
  return { ...input, scenes };
}
export function validateCut(v: Cut, assets: Media[]) {
  const end = duration(v);
  if (end > 180) invalid("A sequence can be up to 180 seconds.");
  let previous = 0;
  for (const cue of v.subtitles) {
    if (cue.start < previous - 1e-6) invalid("Keep subtitle cues in order without overlaps.");
    previous = cue.start + cue.seconds;
  }
  for (const clip of [...v.audio, ...v.overlays, ...v.subtitles]) {
    if (clip.start + clip.seconds > end + 1e-6)
      invalid("A sound, subtitle or overlay ends after the picture.");
  }
  for (const clip of [...v.scenes, ...v.audio, ...v.overlays]) {
    if (!("asset" in clip)) continue;
    const source = assets.find((a) => a.id === clip.asset);
    if (!source) invalid("Choose media from this project.");
    if ("width" in clip) {
      if (source.type !== "video/mp4" || clip.x + clip.width > 100 || clip.y + clip.width > 100)
        invalid("Keep the video layer within the picture.");
    } else if ("start" in clip) {
      if (!source.hasAudio || clip.fadeIn + clip.fadeOut > clip.seconds)
        invalid("Check the audio track and fades.");
    } else if (source.type !== "video/mp4") invalid("A picture clip needs MP4 video.");
    if (clip.trim + clip.seconds > source.duration + 0.001) invalid("Clip extends past its source.");
  }
}
