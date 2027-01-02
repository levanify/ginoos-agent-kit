/** The fields of the selected clip. */
import { $, node, pad } from "./dom.ts";
import {
  type Model,
  mayEdit,
  selected,
  sourceOf,
  type Tell,
  typedClip,
  type Value,
} from "./state.ts";

const NAMES = { subtitles: "Subtitle", scenes: "Shot", overlays: "Overlay", audio: "Sound" };
/** The fields of every kind of clip, in the order they are shown. Two in a row share a line. */
const FIELDS: [name: string, label: string, choices?: string[]][][] = [
  [["kind", "Audio role", ["music", "voiceover", "effects"]]],
  [["text", "Text"]],
  [["shape", "Geometry", ["knot", "icosahedron", "torus"]]],
  [
    ["start", "Start (s)"],
    ["seconds", "Duration (s)"],
  ],
  [
    ["trim", "Source in (s)"],
    ["volume", "Volume (0–1)"],
  ],
  [
    ["fadeIn", "Fade in (s)"],
    ["fadeOut", "Fade out (s)"],
  ],
  [
    ["color", "Color"],
    ["background", "Background"],
  ],
  [["turns", "Rotations"]],
  [
    ["x", "Left (%)"],
    ["y", "Top (%)"],
  ],
  [
    ["width", "Width (%)"],
    ["opacity", "Opacity (0–1)"],
  ],
  [
    ["size", "Size (px)"],
    ["position", "Placement", ["top", "center", "bottom"]],
  ],
  [
    ["fit", "Framing", ["contain", "cover"]],
    ["brightness", "Brightness"],
  ],
  [["effect", "Effect", ["none", "noir", "sepia", "vivid", "soft"]]],
  [["transition", "Motion", ["cut", "fade", "zoom"]]],
];

function editorOf(name: string, value: Value, longest: number, choices?: string[]) {
  if (choices) {
    const list = node("select");
    list.append(...choices.map((choice) => new Option(choice, choice)));
    return list;
  }
  const input = node("input");
  if (name === "background" || name === "color") input.type = "color";
  else if (typeof value === "number") {
    input.type = "number";
    input.step = "any";
    input.min = name === "turns" ? "-8" : "0";
  } else input.maxLength = longest;
  return input;
}

/** Shows the selected clip with what is typed for it. The cursor stays in its field. */
export function drawInspector(model: Model, tell: Tell) {
  const { selection } = model;
  const clip = selected(model);
  if (!selection || !clip)
    return $("inspector").replaceChildren("Select a clip to edit its properties.");
  const values: Record<string, Value> = { ...clip, ...typedClip(model) };
  const writing = $("inspector").querySelector<HTMLInputElement>(":focus")?.name;
  const form = node("form");
  $("inspector").replaceChildren(
    node("h3", NAMES[selection.track] + " " + pad(selection.index + 1)),
    form,
  );
  const media = sourceOf(model, clip);
  if (media) form.append(node("small", media.name));
  for (const line of FIELDS) {
    const labels = line.flatMap(([name, label, choices]) => {
      const value = values[name];
      if (value === undefined) return [];
      const editor = editorOf(name, value, selection.track === "subtitles" ? 120 : 80, choices);
      editor.name = name;
      editor.value = String(value);
      editor.disabled = !mayEdit(model);
      editor.required = true;
      editor.oninput = () => {
        const typed = typeof value === "number" ? Number.parseFloat(editor.value) : editor.value;
        tell({ is: "typed", name, value: typed });
      };
      const wrapper = node("label", label);
      wrapper.append(editor);
      return [wrapper];
    });
    if (labels.length === 2) {
      const row = node("div", undefined, "row");
      row.append(...labels);
      form.append(row);
    } else form.append(...labels);
  }
  if (writing) form.querySelector<HTMLInputElement>(`[name="${writing}"]`)?.focus();
  if (!mayEdit(model)) return;
  form.append(node("button", "Apply changes", "primary"));
  form.onsubmit = (event) => {
    event.preventDefault();
    tell({ is: "ask", ask: { is: "applied" } });
  };
}
