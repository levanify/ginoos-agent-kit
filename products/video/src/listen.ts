/** Reads what FFmpeg says about a source: its cuts, how loud it is, and what is worth keeping. */
export interface Listening {
  /** In dB. What is quieter is a pause. */
  readonly threshold: number;
  /** The shortest pause, in seconds. */
  readonly pause: number;
  /** What stays of a pause on each side, in seconds. */
  readonly margin: number;
  readonly offset: number;
}
const round = (v: number) => Math.round(v * 1000) / 1000;

export function listen(said: string, end: number, { margin, offset }: Listening) {
  const sceneChanges = Array.from(said.matchAll(/lavfi.scd.time: ([\d.]+)/g), (x) =>
    round(offset + Number(x[1])),
  );
  const gaps = Array.from(
    said.matchAll(/silence_end: ([\d.]+) \| silence_duration: ([\d.]+)/g),
    (x) => ({
      start: round(Math.max(offset, offset + Number(x[1]) - Number(x[2]))),
      end: round(Math.min(end, offset + Number(x[1]))),
    }),
  );
  const keep: { trim: number; seconds: number }[] = [];
  let cursor = offset;
  const add = (to: number) => {
    if (to - cursor >= 0.125) keep.push({ trim: round(cursor), seconds: round(to - cursor) });
  };
  for (const gap of gaps) {
    if (gap.end - gap.start <= margin * 2) continue;
    add(gap.start + margin);
    cursor = gap.end - margin;
  }
  add(end);
  const volume = (key: "mean" | "max") =>
    said.match(new RegExp(key + "_volume: (-?[0-9.]+) dB"))?.[1] ?? null;
  return { sceneChanges, gaps, keep, meanDb: volume("mean"), peakDb: volume("max") };
}
