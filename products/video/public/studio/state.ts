import type { Cut, Media } from "../../src/engine.ts";
import type { Opened } from "./api.ts";

export type Track = "scenes" | "audio" | "overlays" | "subtitles";
export type Clip = Cut[Track][number];

/** What the page shows. The modules draw it, and `main.ts` changes it. */
export const state: {
  opened: Opened | null;
  playhead: number;
  track: Track;
  index: number;
  /** The inspector holds changes that are not saved. */
  dirty: boolean;
} = { opened: null, playhead: 0, track: "scenes", index: 0, dirty: false };

export function opened() {
  if (!state.opened) throw Error("Open a project first.");
  return state.opened;
}
export const cut = () => opened().project;
export const mayEdit = () => state.opened?.role === "editor" || state.opened?.role === "owner";
export const duration = () => cut().scenes.reduce((sum, s) => sum + s.seconds, 0);
/** Where a clip begins on the timeline. */
export const start = (track: Track, index: number) =>
  track === "scenes"
    ? cut()
        .scenes.slice(0, index)
        .reduce((sum, s) => sum + s.seconds, 0)
    : (cut()[track][index]?.start ?? 0);
export const selected = (): Clip | undefined => cut()[state.track][state.index];
export const percent = (t: number) => (100 * t) / duration() + "%";
export const sourceOf = (clip: Clip): Media | undefined =>
  "asset" in clip ? opened().media.find((m) => m.id === clip.asset) : undefined;
