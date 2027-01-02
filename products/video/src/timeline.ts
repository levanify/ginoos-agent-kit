/** The rules of a cut: what an operation does to it, and what fits together. */
import { Result } from "effect";
import type { Cut, Media, Misplaced, Operation } from "./cut.ts";
import { type Invalid, invalid } from "./errors.ts";

type Checked<A> = Result.Result<A, Invalid>;

export const duration = (v: Pick<Cut, "scenes">) =>
  v.scenes.reduce((total, s) => total + s.seconds, 0);

type Shot = {
  readonly scene: Cut["scenes"][number];
  /** Its place before the operations. */
  readonly was: number | null;
  /** How many seconds of the shot were cut off before this piece. Footage has that in its `trim`. */
  readonly from: number;
};
type Shots = readonly Shot[];
/** Other words or another shape in place of a shot are still that shot. Other footage is another one. */
const material = (scene: Shot["scene"]) =>
  "asset" in scene ? scene.asset : "shape" in scene ? "shape" : "text";
const shotsOf = (input: Cut): Shots => input.scenes.map((scene, was) => ({ scene, was, from: 0 }));
const shown = (shots: Shots) => shots.map(({ scene }) => scene);

function operate(shots: Shots, op: Operation): Checked<Shots> {
  const { index } = op;
  if (op.op === "insert" && index === shots.length)
    return Result.succeed([...shots, { scene: op.scene, was: null, from: 0 }]);
  const old = shots[index];
  if (!old) return invalid("Scene index out of range.");
  switch (op.op) {
    case "replace": {
      const isSame = material(op.scene) === material(old.scene);
      const shot = isSame ? { ...old, scene: op.scene } : { scene: op.scene, was: null, from: 0 };
      return Result.succeed(shots.with(index, shot));
    }
    case "insert":
      return Result.succeed(shots.toSpliced(index, 0, { scene: op.scene, was: null, from: 0 }));
    case "remove":
      return Result.succeed(shots.toSpliced(index, 1));
    case "move":
      if (op.to >= shots.length) return invalid("Destination out of range.");
      return Result.succeed(shots.toSpliced(index, 1).toSpliced(op.to, 0, old));
    case "split": {
      const { scene, was, from } = old;
      const seconds = scene.seconds - op.at;
      if (seconds < 0.125) return invalid("Each piece needs at least 0.125 seconds.");
      const rest =
        "asset" in scene ? { ...scene, seconds, trim: scene.trim + op.at } : { ...scene, seconds };
      const first = { ...old, scene: { ...scene, seconds: op.at } };
      return Result.succeed(
        shots.toSpliced(index, 1, first, { scene: rest, was, from: from + op.at }),
      );
    }
  }
}
const operateAll = (input: Cut, operations: readonly Operation[]): Checked<Shots> =>
  operations.reduce<Checked<Shots>>(
    (shots, op) => Result.flatMap(shots, (now) => operate(now, op)),
    Result.succeed(shotsOf(input)),
  );

/** Two frames. Nobody sees a smaller difference. */
const SEEN = 2 / 24 + 1e-6;
/**
 * The clips that are out of place now: they lie over a shot that they did not lie over before, or start at another
 * moment of their shot. Music that starts with the film belongs to the film, whatever its first shot is.
 */
function outOfPlace(input: Cut, after: Shots): Misplaced[] {
  /** The shots below a clip, each with the time at which its first moment is or would be. */
  const below = (shots: Shots, clip: { start: number; seconds: number }, least: number) => {
    let end = 0;
    return shots.flatMap(({ scene, was, from }, index) => {
      const start = end;
      end += scene.seconds;
      const together = Math.min(end, clip.start + clip.seconds) - Math.max(start, clip.start);
      return together > least
        ? [{ index, was, zero: start - ("asset" in scene ? scene.trim : from) }]
        : [];
    });
  };
  const before = shotsOf(input);
  return (["subtitles", "audio", "overlays"] as const).flatMap((track) =>
    input[track].flatMap((clip, index) => {
      const known = new Map(below(before, clip, 0.001).map(({ was, zero }) => [was, zero]));
      const now = below(after, clip, Math.min(SEEN, clip.seconds / 4));
      const [first] = now;
      const shift = first ? Math.abs(first.zero - (known.get(first.was) ?? first.zero)) : 0;
      const isOfFilm = "kind" in clip && clip.kind === "music" && clip.start === 0;
      if (now.every(({ was }) => known.has(was)) && (shift <= SEEN || isOfFilm)) return [];
      return [
        {
          track,
          index,
          start: clip.start,
          seconds: clip.seconds,
          over: now.map((shot) => shot.index),
        },
      ];
    }),
  );
}
/** The cut after these operations, one after the other, and the clips that they left out of place. */
export const cutUp = <C extends Cut>(
  input: C,
  operations: readonly Operation[],
): Checked<{ readonly cut: C; readonly misplaced: Misplaced[] }> =>
  Result.map(operateAll(input, operations), (shots) => ({
    cut: { ...input, scenes: shown(shots) },
    misplaced: outOfPlace(input, shots),
  }));

/** Whether the tracks fit the picture, and the clips their sources. */
export function fits(v: Cut, assets: readonly Media[]): Checked<void> {
  const end = duration(v);
  // Pieces of a split film can add up to a hair more.
  if (end > 180 + 1e-6) return invalid("A sequence can be up to 180 seconds.");
  let previous = 0;
  for (const cue of v.subtitles) {
    if (cue.start < previous - 1e-6)
      return invalid("Keep subtitle cues in order without overlaps.");
    previous = cue.start + cue.seconds;
  }
  const late = (["subtitles", "audio", "overlays"] as const).flatMap((track) =>
    v[track].flatMap((clip, i) =>
      clip.start + clip.seconds > end + 1e-6 ? [`${track} ${i}`] : [],
    ),
  );
  if (late.length)
    return invalid(
      `The picture ends at ${end} s, before the end of ${late.join(", ")}. Change them and the scenes in one edit_video.`,
    );
  for (const clip of [...v.scenes, ...v.audio, ...v.overlays]) {
    if (!("asset" in clip)) continue;
    const source = assets.find((a) => a.id === clip.asset);
    if (!source) return invalid("Choose media from this project.");
    if ("width" in clip) {
      if (source.type !== "video/mp4" || clip.x + clip.width > 100 || clip.y + clip.width > 100)
        return invalid("Keep the video layer within the picture.");
    } else if ("start" in clip) {
      if (!source.hasAudio || clip.fadeIn + clip.fadeOut > clip.seconds)
        return invalid("Check the audio track and fades.");
    } else if (source.type !== "video/mp4") return invalid("A picture clip needs MP4 video.");
    if (clip.trim + clip.seconds > source.duration + 0.001)
      return invalid("Clip extends past its source.");
  }
  return Result.void;
}
