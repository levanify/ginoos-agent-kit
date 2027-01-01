/** The tracks with their clips. */
import type { Video } from "../../src/cut.ts";
import { $, button, node, timecode } from "./dom.ts";
import {
  type Clip,
  duration,
  type Model,
  mayEdit,
  round,
  sourceOf,
  start,
  type Tell,
  type Track,
} from "./state.ts";

const LANES: [track: Track, letter: string, label: string][] = [
  ["subtitles", "C", "Captions"],
  ["overlays", "L", "Layers"],
  ["scenes", "V", "Picture"],
  ["audio", "A", "Sound"],
];
/** The time under the pointer. */
export function cursor(event: MouseEvent, length: number) {
  const box = $("tracks").getBoundingClientRect();
  return Math.max(0, (length * (event.clientX - box.left)) / box.width);
}
export const percent = (t: number, length: number) => (100 * t) / length + "%";
function titleOf(model: Model, clip: Clip) {
  if ("text" in clip) return clip.text;
  if ("shape" in clip) return clip.shape;
  const name = sourceOf(model, clip)?.name || "Clip";
  return "kind" in clip && clip.kind === "voiceover" ? "Voice · " + name : name;
}
function thumb(clip: Clip) {
  const icon = node("i", "shape" in clip ? "◇" : "text" in clip ? "T" : "▶︎");
  icon.style.background = "background" in clip ? clip.background : "#25213d";
  icon.style.color = "color" in clip ? clip.color : "white";
  return icon;
}
type Shown = { readonly model: Model; readonly cut: Video; readonly tell: Tell };
function clipButton({ model, cut, tell }: Shown, track: Track, index: number, clip: Clip) {
  const { selection } = model;
  const length = duration(cut);
  const isChosen = selection?.track === track && selection.index === index;
  const choose = () => tell({ is: "ask", ask: { is: "chosen", selection: { track, index } } });
  const b = button("", choose, isChosen ? "sel" : "");
  b.style.left = percent(start(cut, { track, index }), length);
  b.style.width = percent(clip.seconds, length);
  b.draggable = mayEdit(model);
  const { revision } = cut;
  b.ondragstart = (event) =>
    event.dataTransfer?.setData("text/plain", JSON.stringify({ track, index, revision }));
  if (track === "scenes") b.append(thumb(clip));
  b.title = titleOf(model, clip);
  b.append(node("b", b.title), node("small", round(clip.seconds) + "s"));
  return b;
}
/** Clips that overlap go into lanes below each other. */
function lanesOf(shown: Shown, track: Track) {
  const { cut } = shown;
  const lanes: { end: number; el: HTMLElement }[] = [];
  for (const [index, clip] of cut[track].entries()) {
    const at = start(cut, { track, index });
    let lane = lanes.find(({ end }) => end <= at + 0.00001);
    if (!lane) {
      lane = { end: 0, el: node("div", undefined, "lane " + track) };
      lanes.push(lane);
    }
    lane.end = at + clip.seconds;
    lane.el.append(clipButton(shown, track, index, clip));
  }
  if (lanes.length) return lanes.map(({ el }) => el);
  const el = node("div", undefined, "lane " + track);
  el.append(
    node(
      "span",
      track === "audio" ? "Add music or voice from your media bin" : "Add a text overlay",
    ),
  );
  return [el];
}
function dropped(event: DragEvent, { cut, tell }: Shown, track: Track) {
  event.preventDefault();
  let moved: { track?: unknown; index?: unknown; revision?: unknown } | null = null;
  try {
    const given: unknown = JSON.parse(event.dataTransfer?.getData("text/plain") ?? "");
    if (typeof given === "object") moved = given;
  } catch {} // Something else than a clip was dropped.
  const index = moved?.index;
  if (index !== undefined && moved?.revision !== cut.revision)
    return tell({
      ...{ is: "said", isError: true },
      text: "The cut changed while you dragged. Drag the clip again.",
    });
  if (moved?.track === track && typeof index === "number" && cut[track][index]) {
    const at = cursor(event, duration(cut));
    tell({ is: "ask", ask: { is: "dropped", selection: { track, index }, at } });
  }
}
export function drawTimeline(model: Model, cut: Video, tell: Tell) {
  const shown = { model, cut, tell };
  const length = duration(cut);
  $("length").textContent = timecode(length);
  $("tracks").style.width = model.zoom * 100 + "%";
  const ticks = Math.ceil(model.zoom * 10);
  $("ruler").replaceChildren(
    ...Array.from({ length: ticks }, (_, i) => {
      const el = node("span", ((length * i) / ticks).toFixed(1) + "s");
      el.style.left = (100 * i) / ticks + "%";
      return el;
    }),
  );
  $("names").replaceChildren();
  $("lanes").replaceChildren();
  for (const [track, letter, label] of LANES) {
    if (track === "subtitles" && !cut.subtitles.length) continue;
    for (const [i, lane] of lanesOf(shown, track).entries()) {
      const name = node("div", undefined, track);
      name.append(node("b", letter + (i + 1)), label);
      $("names").append(name);
      lane.ondragover = (event) => event.preventDefault();
      lane.ondrop = (event) => dropped(event, shown, track);
      $("lanes").append(lane);
    }
  }
}
