/** What a media file really holds: its length, one picture, and its scenes and pauses. */
import { join } from "node:path";
import { newId } from "@miso-agent-stack/product/effect";
import { Effect, Schema } from "effect";
import { type Media, media } from "./cut.ts";
import { AnalysisFailed, Invalid } from "./errors.ts";
import { type Listening, listen } from "./listen.ts";
import { folder, read, run, write } from "./programs.ts";

const FORMATS = new Map([
  ["video/mp4", "mov"],
  ["audio/mpeg", "mp3"],
  ["audio/wav", "wav"],
]);
const text = Schema.optionalKey(Schema.String);
const number = Schema.optionalKey(Schema.Finite);
const Probed = Schema.fromJsonString(
  Schema.Struct({
    streams: Schema.Array(
      Schema.Struct({
        codec_type: text,
        codec_name: text,
        width: number,
        height: number,
        duration: text,
      }),
    ),
    format: Schema.Struct({ duration: text }),
  }),
);
const unreadable = () =>
  Effect.fail(
    new Invalid({
      message: "Could not read this file. Check its format and FFprobe installation.",
    }),
  );

/** Refuses a file that the timeline could not use. */
export const probe = Effect.fn("probe")(
  function* (bytes: Uint8Array, name: string, type: string) {
    const format = FORMATS.get(type);
    if (!format) return yield* new Invalid({ message: "Choose an MP4, MP3 or WAV file." });
    const dir = yield* folder("video-import-");
    const path = join(dir, "input");
    yield* write(path, bytes);
    const { stdout } = yield* run(
      "ffprobe",
      [
        ...["-v", "error", "-protocol_whitelist", "file", "-f", format],
        ...["-show_entries", "stream=codec_name,codec_type,width,height,duration:format=duration"],
        ...["-of", "json", path],
      ],
      "10 seconds",
    );
    const info = yield* Schema.decodeEffect(Probed)(stdout);
    const picture = info.streams.find((s) => s.codec_type === "video");
    const sound = info.streams.find((s) => s.codec_type === "audio");
    const duration = Number((format === "mov" ? picture : sound)?.duration ?? info.format.duration);
    if (!Number.isFinite(duration) || duration < 0.125 || duration > 3600)
      return yield* new Invalid({ message: "Check media duration (0.125 to 3600 seconds)." });
    if (
      format === "mov"
        ? picture?.codec_name !== "h264" ||
          (picture.width ?? 0) * (picture.height ?? 0) > 3840 * 2160 ||
          (sound && sound.codec_name !== "aac")
        : !sound
    )
      return yield* new Invalid({
        message: "Use H.264 MP4 with optional AAC audio up to 4K, MP3 or WAV.",
      });
    const id = yield* newId;
    const known = { id, name, type, duration, hasAudio: !!sound, bytes: bytes.length };
    return yield* Schema.decodeUnknownEffect(media)(known);
  },
  Effect.scoped,
  Effect.catchTags({ ToolFailed: unreadable, SchemaError: unreadable }),
);

/**
 * The frame that a player shows at a time: the last one that began by then. So FFmpeg writes each picture over the
 * one before and stops at that time. It starts two seconds early, because just before a key frame it would jump to
 * that one. A first frame that begins late counts from the start. It is a JPEG as base64.
 */
export const frame = Effect.fn("frame")(
  function* (bytes: Uint8Array, at: number) {
    const dir = yield* folder("video-frame-");
    const [movie, picture] = [join(dir, "movie.mp4"), join(dir, "frame.jpg")];
    yield* write(movie, bytes);
    const from = Math.max(0, at - 2);
    const untilThen = `setpts='if(eq(N,0),min(PTS,0),PTS)',trim=end=${at - from + 0.001},scale=768:-2`;
    yield* run(
      "ffmpeg",
      [
        ...[
          "-loglevel",
          "error",
          ...(from ? ["-noaccurate_seek", "-ss", String(from)] : []),
          "-i",
          movie,
        ],
        ...[
          "-vf",
          untilThen,
          "-fps_mode",
          "passthrough",
          "-c:v",
          "mjpeg",
          "-f",
          "image2",
          "-update",
          "1",
        ],
        picture,
      ],
      "15 seconds",
    );
    return (yield* read(picture)).toString("base64");
  },
  Effect.scoped,
  // oxlint-disable-next-line kit/no-or-die -- The file was looked at when it came in, so this is ours to repair.
  Effect.catchTag("ToolFailed", (error) => Effect.die(error)),
);

/** Listens to at most 180 seconds of a source, and looks for its cuts. */
export const analyze = Effect.fn("analyze")(
  function* (bytes: Uint8Array, m: Media, settings: Listening) {
    const { threshold, pause, offset } = settings;
    const dir = yield* folder("agent-video-analysis-");
    const path = join(dir, "input");
    yield* write(path, bytes);
    const end = Math.min(m.duration, offset + 180);
    if (offset >= end) return yield* new Invalid({ message: "Start inside the source." });
    const { stderr } = yield* run(
      "ffmpeg",
      [
        ...["-nostdin", "-hide_banner", "-nostats", "-threads", "2", "-protocol_whitelist", "file"],
        ...["-ss", String(offset), "-t", String(end - offset), "-i", path],
        ...(m.type === "video/mp4" ? ["-vf", "scale=240:-2,scdet=threshold=10"] : ["-vn"]),
        ...(m.hasAudio
          ? ["-af", `silencedetect=noise=${threshold}dB:d=${pause},volumedetect`]
          : []),
        ...["-f", "null", "-"],
      ],
      "60 seconds",
    );
    return { asset: m.id, offset, end, ...listen(stderr, end, settings) };
  },
  Effect.scoped,
  Effect.catchTag("ToolFailed", () =>
    Effect.fail(new AnalysisFailed({ message: "Unable to analyze the source within one minute." })),
  ),
);
