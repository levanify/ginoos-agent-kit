import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { projectFiles } from "./composition.ts";
import { invalid, type Media, media, Refusal, type Video } from "./engine.ts";

const exec = promisify(execFile);
const FORMATS = new Map([
  ["video/mp4", "mov"],
  ["audio/mpeg", "mp3"],
  ["audio/wav", "wav"],
]);
const ffprobe = z.object({
  streams: z.array(
    z.object({
      codec_type: z.string().optional(),
      codec_name: z.string().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      duration: z.string().optional(),
    }),
  ),
  format: z.object({ duration: z.string().optional() }),
});

/** What a file really holds. Refuses one that the timeline could not use. */
export async function probe(bytes: Uint8Array, name: string, type: string) {
  const format = FORMATS.get(type);
  if (!format) invalid("Choose an MP4, MP3 or WAV file.");
  const dir = await mkdtemp(join(tmpdir(), "video-import-"));
  try {
    const path = join(dir, "input");
    await writeFile(path, bytes);
    const { stdout } = await exec(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-f",
        format,
        "-show_entries",
        "stream=codec_name,codec_type,width,height,duration:format=duration",
        "-of",
        "json",
        path,
      ],
      { timeout: 10000 },
    );
    const info = ffprobe.parse(JSON.parse(stdout));
    const picture = info.streams.find((s) => s.codec_type === "video");
    const sound = info.streams.find((s) => s.codec_type === "audio");
    const duration = Number((format === "mov" ? picture : sound)?.duration ?? info.format.duration);
    if (!Number.isFinite(duration) || duration < 0.125 || duration > 3600)
      invalid("Check media duration (0.125 to 3600 seconds).");
    if (
      format === "mov"
        ? picture?.codec_name !== "h264" ||
          (picture.width ?? 0) * (picture.height ?? 0) > 3840 * 2160 ||
          (sound && sound.codec_name !== "aac")
        : !sound
    )
      invalid("Use H.264 MP4 with optional AAC audio up to 4K, MP3 or WAV.");
    return media.parse({ id: randomUUID(), name, type, duration, hasAudio: !!sound, bytes: bytes.length });
  } catch (e) {
    if (e instanceof Refusal) throw e;
    invalid("Could not read this file. Check its format and FFprobe installation.");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function renderVideo(
  v: Video,
  media: Media[] = [],
  asset: (id: string) => Promise<Uint8Array> = async () => invalid("Missing asset."),
) {
  const cwd = await mkdtemp(join(tmpdir(), "agent-video-"));
  try {
    const folder = join(cwd, "project"),
      out = join(cwd, "output.mp4");
    await mkdir(folder);
    for (const [file, bytes] of Object.entries(await projectFiles(v, media, asset)))
      await writeFile(join(folder, file), bytes);
    if (!process.env.PRODUCER_HEADLESS_SHELL_PATH && existsSync("/usr/bin/chromium"))
      process.env.PRODUCER_HEADLESS_SHELL_PATH = "/usr/bin/chromium";
    const { createConsoleLogger, createRenderJob, executeRenderJob } = await import("@hyperframes/producer");
    const job = createRenderJob({
      fps: 24,
      quality: "standard",
      format: "mp4",
      workers: 1,
      logger: createConsoleLogger("warn"),
    });
    await executeRenderJob(job, folder, out);
    if (job.status !== "complete") throw new Error(job.error ?? "Incomplete render");
    return await readFile(out);
  } catch (error) {
    console.error("Video export failed", error);
    throw new Refusal(503, "render_failed", "Check HyperFrames, Chromium, FFmpeg and server storage.");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

/**
 * The frame that a player shows at a time: the last one that began by then. So FFmpeg writes each picture over the
 * one before and stops at that time. It starts two seconds early, because just before a key frame it would jump to
 * that one. A first frame that begins late counts from the start.
 */
export async function frame(bytes: Uint8Array, at: number) {
  const dir = await mkdtemp(join(tmpdir(), "video-frame-"));
  try {
    const [movie, picture] = [join(dir, "movie.mp4"), join(dir, "frame.jpg")];
    await writeFile(movie, bytes);
    const from = Math.max(0, at - 2);
    const untilThen = `setpts='if(eq(N,0),min(PTS,0),PTS)',trim=end=${at - from + 0.001},scale=768:-2`;
    await exec(
      "ffmpeg",
      [
        ...["-loglevel", "error", ...(from ? ["-noaccurate_seek", "-ss", String(from)] : []), "-i", movie],
        ...["-vf", untilThen, "-fps_mode", "passthrough", "-c:v", "mjpeg", "-f", "image2", "-update", "1"],
        picture,
      ],
      { timeout: 15000 },
    );
    return await readFile(picture, "base64");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
