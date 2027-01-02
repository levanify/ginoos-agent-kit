/** The changes of the timeline that a click asks for. Every one goes to the server, which refuses it for an old cut. */
import type { Video } from "../../src/cut.ts";
import {
  type Ask,
  type Clip,
  type Command,
  duration,
  type Loose,
  type Message,
  type Model,
  mayEdit,
  round,
  type Save,
  type Selection,
  selected,
  start,
  type Track,
  typedClip,
} from "./state.ts";

type Next = readonly [Model, readonly Command[]] | string;
const REVEAL: Command = { do: "tell", message: { is: "reveal" } };

function save(
  { selection: was }: Model,
  { id: video, revision }: Video,
  changes: object,
  more: Partial<Pick<Save, "route" | "next" | "sent" | "isRemoval">> = {},
): Save {
  return {
    ...{ do: "save", video, route: "/edits", body: { revision, ...changes }, was },
    ...more,
  };
}
/** A clip with the fields of the inspector. */
type Changed = { readonly start?: string | number; readonly seconds?: string | number };
/** Saves a clip in place of another one, and selects it. Subtitles stay in order of time. */
function put(
  model: Model,
  cut: Video,
  { track, index }: Selection,
  clip: Changed,
  sent?: Save["sent"],
): Save {
  const clips: Changed[] = [...cut[track]];
  clips[index] = clip;
  if (track === "subtitles") clips.sort((a, b) => Number(a.start) - Number(b.start));
  return save(
    model,
    cut,
    { [track]: clips },
    { next: { track, index: clips.indexOf(clip) }, sent },
  );
}

/** Adds a clip at the playhead, or a shot at the end. */
function add(model: Model, cut: Video, track: Track, clip: Loose): Next {
  const index = cut[track].length;
  if (track === "scenes")
    return [
      model,
      [save(model, cut, { scenes: [...cut.scenes, clip] }, { next: { track, index } }), REVEAL],
    ];
  const length = duration(cut);
  const at = model.playhead >= length - 0.125 ? 0 : round(model.playhead);
  const seconds = Math.min(clip.seconds, round(length - at));
  const added = { ...clip, start: at, seconds };
  if (track !== "subtitles")
    return [
      model,
      [save(model, cut, { [track]: [...cut[track], added] }, { next: { track, index } }), REVEAL],
    ];
  const cues = cut.subtitles;
  const place = cues.filter((cue) => cue.start <= at).length;
  const after = cues[place];
  const room = after ? Math.min(seconds, round(after.start - at)) : seconds;
  const isTaken = cues.some((cue) => at >= cue.start && at < cue.start + cue.seconds - 1e-6);
  if (room < 0.125 || isTaken) return "Move the playhead to a gap between subtitles.";
  const subtitles = [...cues.slice(0, place), { ...added, seconds: room }, ...cues.slice(place)];
  return [model, [save(model, cut, { subtitles }, { next: { track, index: place } }), REVEAL]];
}
function split(model: Model, cut: Video): Next {
  const { scenes } = cut;
  const { playhead } = model;
  const beginning = (index: number) => start(cut, { track: "scenes", index });
  const index = scenes.findIndex((shot, i) => playhead < beginning(i) + shot.seconds);
  const at = round(playhead - beginning(index));
  const shot = scenes[index];
  if (!shot || at < 0.125 || shot.seconds - at < 0.125)
    return "Position the playhead inside a shot.";
  const operations = [{ op: "split", index, at }];
  const next: Selection = { track: "scenes", index: index + 1 };
  return [model, [save(model, cut, { operations }, { route: "/cuts", next }), REVEAL]];
}
function duplicate(model: Model, cut: Video, clip: Clip, next: Selection): Next {
  const { track, index } = next;
  const clips: Clip[] = [...cut[track]];
  if (track !== "subtitles")
    return [model, [save(model, cut, { [track]: clips.toSpliced(index, 0, clip) }, { next })]];
  const from = round(start(cut, next) + clip.seconds);
  const end = index + 1 < clips.length ? start(cut, { track, index: index + 1 }) : duration(cut);
  if (end - from < 0.125) return "Make room after this subtitle before duplicating it.";
  const copy = { ...clip, start: from, seconds: Math.min(clip.seconds, round(end - from)) };
  return [model, [save(model, cut, { subtitles: clips.toSpliced(index + 1, 0, copy) }, { next })]];
}
function drop(model: Model, cut: Video, { track, index }: Selection, at: number): Next {
  if (track === "scenes") {
    const after = cut.scenes.findIndex(
      (shot, i) => at < start(cut, { track, index: i }) + shot.seconds,
    );
    const to = after < 0 ? cut.scenes.length - 1 : after;
    const operations = [{ op: "move", index, to }];
    return [
      model,
      [save(model, cut, { operations }, { route: "/cuts", next: { track, index: to } }), REVEAL],
    ];
  }
  const clip = cut[track][index];
  if (!clip) return [model, [REVEAL]];
  const moved = { ...clip, start: round(Math.min(at, duration(cut) - clip.seconds)) };
  return [model, [put(model, cut, { track, index }, moved), REVEAL]];
}
function rename(model: Model, cut: Video, video: string): Next {
  const draft = model.drafts.title.get(video);
  if (draft === undefined || cut.id !== video) return [model, []];
  const sent = { field: "title", draft } as const;
  if (draft.trim() && draft.trim() !== cut.title)
    return [model, [save(model, cut, { title: draft }, { sent })]];
  // Nothing to save, so the field shows the title again.
  const title = new Map(model.drafts.title);
  title.delete(video);
  return [{ ...model, drafts: { ...model.drafts, title } }, []];
}
function subtitles(model: Model, cut: Video, file: File): Next {
  if (file.size > 48000) return "Use a subtitle file up to 48 KB.";
  if (!cut.subtitles.length) return [model, [{ do: "text", file }]];
  const question = "Replace subtitles for this cut?";
  return [model, [{ do: "confirm", question, yes: { is: "replace", file } }]];
}

type Edit = Extract<
  Ask,
  {
    is:
      | "chosen"
      | "dropped"
      | "applied"
      | "split"
      | "duplicate"
      | "remove"
      | "rename"
      | "add"
      | "subtitles"
      | "restore";
  }
>;
/** Before these, somebody who typed something is asked whether to give it up. */
const LEAVES = ["chosen", "dropped", "split", "duplicate", "remove", "add", "restore"];
const CHANGES = ["split", "duplicate", "remove", "add"];
export function edit(
  model: Model,
  cut: Video,
  ask: Edit,
  mayLeave: (yes: Message) => Command,
): Next {
  if (CHANGES.includes(ask.is) && !mayEdit(model)) return [model, []];
  if (LEAVES.includes(ask.is) && typedClip(model)) return [model, [mayLeave({ is: "ask", ask })]];
  const { selection } = model;
  const clip = selected(model);
  switch (ask.is) {
    case "chosen":
      return [{ ...model, selection: ask.selection }, [REVEAL]];
    case "dropped":
      return drop(model, cut, ask.selection, ask.at);
    case "applied": {
      const draft = typedClip(model);
      if (!selection) return [model, []];
      const sent = draft ? { field: "clip" as const, draft } : undefined;
      return [model, [put(model, cut, selection, { ...clip, ...draft }, sent)]];
    }
    case "split":
      return split(model, cut);
    case "duplicate":
      return clip && selection ? duplicate(model, cut, clip, selection) : [model, []];
    case "remove": {
      if (!selection) return [model, []];
      const { track, index } = selection;
      const changes = { [track]: cut[track].filter((_, i) => i !== index) };
      return [model, [save(model, cut, changes, { isRemoval: true })]];
    }
    case "rename":
      return rename(model, cut, ask.video);
    case "add":
      return add(model, cut, ask.track, ask.clip);
    case "subtitles":
      return subtitles(model, cut, ask.file);
    case "restore":
      return [model, [save(model, cut, { from: ask.from }, { route: "/restore" })]];
  }
}
