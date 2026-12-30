import { $, button, input, node, round, say, timecode } from "./dom.ts";
import { stamp } from "./player.ts";
import { type Clip, cut, duration, mayEdit, percent, sourceOf, start, state, type Track } from "./state.ts";

const LANES: [track: Track, letter: string, label: string][] = [
  ["subtitles", "C", "Captions"],
  ["overlays", "L", "Layers"],
  ["scenes", "V", "Picture"],
  ["audio", "A", "Sound"],
];
type On = {
  choose(track: Track, index: number): void;
  /** A clip was dropped at a time on its own track. */
  drop(track: Track, index: number, at: number): void;
};

/** The time under the pointer. */
export function cursor(event: MouseEvent) {
  const box = $("tracks").getBoundingClientRect();
  return Math.max(0, (duration() * (event.clientX - box.left)) / box.width);
}
function titleOf(clip: Clip) {
  if ("text" in clip) return clip.text;
  if ("shape" in clip) return clip.shape;
  return ("kind" in clip && clip.kind === "voiceover" ? "Voice · " : "") + (sourceOf(clip)?.name || "Clip");
}
function thumb(clip: Clip) {
  const icon = node("i", "shape" in clip ? "◇" : "text" in clip ? "T" : "▶︎");
  icon.style.background = "background" in clip ? clip.background : "#25213d";
  icon.style.color = "color" in clip ? clip.color : "white";
  return icon;
}
function clipButton(track: Track, index: number, clip: Clip, on: On) {
  const chosen = state.selection?.track === track && state.selection.index === index;
  const b = button("", () => on.choose(track, index), chosen ? "sel" : "");
  b.style.left = percent(start(track, index));
  b.style.width = percent(clip.seconds);
  b.draggable = mayEdit();
  const { revision } = cut();
  b.ondragstart = (event) =>
    event.dataTransfer?.setData("text/plain", JSON.stringify({ track, index, revision }));
  if (track === "scenes") b.append(thumb(clip));
  b.title = titleOf(clip);
  b.append(node("b", b.title), node("small", round(clip.seconds) + "s"));
  return b;
}
/** Clips that overlap go into lanes below each other. */
function lanesOf(track: Track, on: On) {
  const lanes: { end: number; el: HTMLElement }[] = [];
  for (const [index, clip] of cut()[track].entries()) {
    const at = start(track, index);
    let lane = lanes.find(({ end }) => end <= at + 0.00001);
    if (!lane) {
      lane = { end: 0, el: node("div", undefined, "lane " + track) };
      lanes.push(lane);
    }
    lane.end = at + clip.seconds;
    lane.el.append(clipButton(track, index, clip, on));
  }
  if (lanes.length) return lanes.map(({ el }) => el);
  const el = node("div", undefined, "lane " + track);
  el.append(
    node("span", track === "audio" ? "Add music or voice from your media bin" : "Add a text overlay"),
  );
  return [el];
}
function dropped(event: DragEvent, track: Track, on: On) {
  event.preventDefault();
  let moved: { track?: unknown; index?: unknown; revision?: unknown } | null = null;
  try {
    moved = JSON.parse(event.dataTransfer?.getData("text/plain") ?? "");
  } catch {} // Something else than a clip was dropped.
  const index = moved?.index;
  if (index !== undefined && moved?.revision !== cut().revision)
    return say("The cut changed while you dragged. Drag the clip again.", true);
  if (moved?.track === track && typeof index === "number" && cut()[track][index])
    on.drop(track, index, cursor(event));
}
export function drawTimeline(on: On) {
  $("length").textContent = timecode(duration());
  const width = Number(input("zoom").value);
  $("tracks").style.width = width * 100 + "%";
  const ticks = Math.ceil(width * 10);
  $("ruler").replaceChildren(
    ...Array.from({ length: ticks }, (_, i) => {
      const el = node("span", ((duration() * i) / ticks).toFixed(1) + "s");
      el.style.left = (100 * i) / ticks + "%";
      return el;
    }),
  );
  $("names").replaceChildren();
  $("lanes").replaceChildren();
  for (const [track, letter, label] of LANES) {
    if (track === "subtitles" && !cut().subtitles.length) continue;
    for (const [i, lane] of lanesOf(track, on).entries()) {
      const name = node("div", undefined, track);
      name.append(node("b", letter + (i + 1)), label);
      $("names").append(name);
      lane.ondragover = (event) => event.preventDefault();
      lane.ondrop = (event) => dropped(event, track, on);
      $("lanes").append(lane);
    }
  }
  stamp(state.playhead);
}
