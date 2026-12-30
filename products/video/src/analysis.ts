import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { invalid, type Media, Refusal } from "./engine.ts";

const exec = promisify(execFile);
const round = (v: number) => Math.round(v * 1000) / 1000;
export async function analyze(
  bytes: Uint8Array,
  m: Media,
  { threshold, pause, margin, offset }: { threshold: number; pause: number; margin: number; offset: number },
) {
  const dir = await mkdtemp(join(tmpdir(), "agent-video-analysis-"));
  try {
    const path = join(dir, "input");
    await writeFile(path, bytes);
    const end = Math.min(m.duration, offset + 180);
    if (offset >= end) invalid("Start inside the source.");
    const args = [
      "-nostdin",
      "-hide_banner",
      "-nostats",
      "-threads",
      "2",
      "-protocol_whitelist",
      "file",
      "-ss",
      String(offset),
      "-t",
      String(end - offset),
      "-i",
      path,
    ];
    if (m.type === "video/mp4") args.push("-vf", "scale=240:-2,scdet=threshold=10");
    else args.push("-vn");
    if (m.hasAudio) args.push("-af", `silencedetect=noise=${threshold}dB:d=${pause},volumedetect`);
    const { stderr } = await exec("ffmpeg", [...args, "-f", "null", "-"], {
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const scenes = Array.from(stderr.matchAll(/lavfi.scd.time: ([\d.]+)/g), (x) =>
      round(offset + Number(x[1])),
    );
    const gaps = Array.from(stderr.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g), (x) => ({
      start: round(Math.max(offset, offset + Number(x[1]) - Number(x[2]))),
      end: round(Math.min(end, offset + Number(x[1]))),
    }));
    const keep: { trim: number; seconds: number }[] = [];
    let cursor = offset;
    function add(to: number) {
      if (to - cursor >= 0.125) keep.push({ trim: round(cursor), seconds: round(to - cursor) });
    }
    for (const gap of gaps) {
      if (gap.end - gap.start <= margin * 2) continue;
      add(gap.start + margin);
      cursor = gap.end - margin;
    }
    add(end);
    const volume = (key: string) => stderr.match(new RegExp(key + "_volume: (-?[0-9.]+) dB"))?.[1];
    return {
      asset: m.id,
      offset,
      end,
      sceneChanges: scenes,
      gaps,
      keep,
      meanDb: volume("mean") ?? null,
      peakDb: volume("max") ?? null,
    };
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(503, "analysis_failed", "Unable to analyze the source within one minute.");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
