import { type Cut, invalid } from "./engine.ts";

function parseTime(value: string) {
  const m = /^(?:(\d{1,2}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value);
  if (!m) invalid("Use SRT or WebVTT timecodes with milliseconds.");
  // Whole milliseconds first: 1 + 0.707 is not 1.707.
  return ((Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 + Number(m[4])) / 1000;
}
/** Reads SRT, and WebVTT without its header, notes, styles and regions. */
export function parseCaptions(text: string): Cut["subtitles"] {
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
      (block) => block && !(web && /^(?:NOTE|STYLE|REGION)(?=\s|$)/.test(block) && !block.includes("-->")),
    );
  if (!blocks.length) invalid("Supply at least one subtitle.");
  return blocks.map((block, i) => {
    const lines = block.split("\n");
    if (!lines[0]?.includes("-->")) lines.shift();
    const [from, to, ...rest] = (lines.shift() ?? "").trim().split(/\s+-->\s+/);
    if (from === undefined || to === undefined || rest.length || !lines.length)
      invalid("Invalid cue " + (i + 1));
    const start = parseTime(from),
      end = parseTime(to.replace(/\s.*/, ""));
    return { start, seconds: Math.round((end - start) * 1000) / 1000, text: lines.join(" ").trim() };
  });
}
export function serializeCaptions(cues: Cut["subtitles"], format: "srt" | "vtt" = "srt") {
  const pad = (v: number) => String(v).padStart(2, "0");
  const stamp = (value: number) => {
    const t = Math.round(value * 1000);
    return (
      [Math.floor(t / 3600000), Math.floor(t / 60000) % 60, Math.floor(t / 1000) % 60].map(pad).join(":") +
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
