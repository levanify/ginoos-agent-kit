/** Captions as SRT and WebVTT, the texts that people and speech services exchange. */
import { Result } from "effect";
import type { Cut } from "./cut.ts";
import { type Invalid, invalid } from "./errors.ts";

type Cue = Cut["subtitles"][number];
type Checked<A> = Result.Result<A, Invalid>;

function parseTime(value: string): Checked<number> {
  const m = /^(?:(\d{1,2}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value);
  if (!m) return invalid("Use SRT or WebVTT timecodes with milliseconds.");
  // Whole milliseconds first: 1 + 0.707 is not 1.707.
  const whole = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return Result.succeed((whole * 1000 + Number(m[4])) / 1000);
}
const parseCue = (block: string, i: number): Checked<Cue> =>
  Result.gen(function* () {
    const lines = block.split("\n");
    if (!lines[0]?.includes("-->")) lines.shift();
    const [from, to, ...rest] = (lines.shift() ?? "").trim().split(/\s+-->\s+/);
    if (from === undefined || to === undefined || rest.length || !lines.length)
      return yield* invalid("Invalid cue " + (i + 1));
    const start = yield* parseTime(from);
    const end = yield* parseTime(to.replace(/\s.*/, ""));
    return {
      start,
      seconds: Math.round((end - start) * 1000) / 1000,
      text: lines.join(" ").trim(),
    };
  });
/** Reads SRT, and WebVTT without its header, notes, styles and regions. */
export function parseCaptions(text: string): Checked<readonly Cue[]> {
  const normalized = text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  const web = /^WEBVTT(?=\s|$)/.test(normalized);
  // The header ends at an empty line or at the first cue.
  const body = web ? normalized.replace(/^.*(?:\n(?!.*-->).+)*/, "").trim() : normalized;
  const blocks = body
    .split(/\n[ \t]*\n+/)
    .filter(
      (block) =>
        block && !(web && /^(?:NOTE|STYLE|REGION)(?=\s|$)/.test(block) && !block.includes("-->")),
    );
  if (!blocks.length) return invalid("Supply at least one subtitle.");
  return Result.all(blocks.map(parseCue));
}
export function serializeCaptions(cues: Cut["subtitles"], format: "srt" | "vtt" = "srt") {
  const pad = (v: number) => String(v).padStart(2, "0");
  const stamp = (value: number) => {
    const t = Math.round(value * 1000);
    return (
      [Math.floor(t / 3600000), Math.floor(t / 60000) % 60, Math.floor(t / 1000) % 60]
        .map(pad)
        .join(":") +
      (format === "srt" ? "," : ".") +
      String(t % 1000).padStart(3, "0")
    );
  };
  return (
    (format === "vtt" ? "WEBVTT\n\n" : "") +
    cues
      .map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.start + c.seconds)}\n${c.text}\n`)
      .join("\n")
  );
}
