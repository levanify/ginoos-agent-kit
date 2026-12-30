import { $, node, pad, run } from "./dom.ts";
import { mayEdit, selected, sourceOf, state } from "./state.ts";

const NAMES = { subtitles: "Subtitle", scenes: "Shot", overlays: "Overlay", audio: "Sound" };
type Value = string | number;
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

function editorOf(name: string, value: Value, choices?: string[]) {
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
  } else input.maxLength = state.track === "subtitles" ? 120 : 80;
  return input;
}

/** Shows the selected clip. `touched` hears of the first change and `save` gets the whole clip. */
export function drawInspector(on: { touched(): void; save(clip: Record<string, Value>): Promise<void> }) {
  const clip = selected();
  if (!clip) return;
  const draft: Record<string, Value> = { ...clip };
  const form = node("form");
  $("inspector").replaceChildren(node("h3", NAMES[state.track] + " " + pad(state.index + 1)), form);
  const media = sourceOf(clip);
  if (media) form.append(node("small", media.name));
  for (const line of FIELDS) {
    const labels = line.flatMap(([name, label, choices]) => {
      const value = draft[name];
      if (value === undefined) return [];
      const editor = editorOf(name, value, choices);
      editor.name = name;
      editor.value = String(value);
      editor.disabled = !mayEdit();
      editor.required = true;
      editor.oninput = () => {
        draft[name] = typeof value === "number" ? Number.parseFloat(editor.value) : editor.value;
        on.touched();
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
  if (!mayEdit()) return;
  form.append(node("button", "Apply changes", "primary"));
  form.onsubmit = (event) => {
    event.preventDefault();
    run(() => on.save(draft));
  };
}
