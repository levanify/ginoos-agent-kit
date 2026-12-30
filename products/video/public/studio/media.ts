import { upload as send } from "./api.ts";
import { $, button, input, node, run, say } from "./dom.ts";
import { newKey } from "./keep.ts";
import { cut, mayEdit, opened, type Track } from "./state.ts";

type Add = (track: Track, clip: Record<string, string | number> & { seconds: number }) => Promise<void>;

/** The key of each file, for as long as the page is open. A file that is chosen again is the one from before. */
const uploads = new Map<string, string>();

/** The media of the film and the ways to import more. `add` puts one on the timeline. Gives what draws the list. */
export function mediaBin(add: Add) {
  function draw() {
    $("assets").replaceChildren(
      ...opened().media.map((m) => {
        const video = m.type === "video/mp4";
        const whole = Math.floor(m.duration * 1000) / 1000;
        const clip = { asset: m.id, seconds: Math.min(10, whole) };
        const b = button("", () => add(video ? "scenes" : "audio", clip), "asset");
        const label = node("div", m.name);
        label.append(node("small", m.duration.toFixed(2) + " s"));
        b.append(node("i", video ? "▶︎" : "♫"), label, node("span", "＋"));
        b.disabled = !mayEdit();
        if (!mayEdit()) return b;
        const tools = node("div", undefined, "row");
        if (video) tools.append(button("＋ Layer", () => add("overlays", clip)));
        if (video && m.hasAudio) tools.append(button("＋ Audio", () => add("audio", clip)));
        if (m.hasAudio)
          tools.append(
            button("＋ Voiceover", () => add("audio", { asset: m.id, kind: "voiceover", seconds: whole })),
          );
        const wrap = node("div", undefined, "assetWrap");
        wrap.append(b, tools);
        return wrap;
      }),
    );
  }
  async function upload(files: File[]) {
    if (!mayEdit()) throw Error("Open an editable project first.");
    const { id } = cut();
    for (const file of files) {
      say("Importing " + file.name + "…");
      const type = file.name.toLowerCase().endsWith(".wav") ? "audio/wav" : file.type;
      const what = JSON.stringify([id, file.name, file.size, file.lastModified]);
      const key = uploads.get(what) ?? newKey();
      uploads.set(what, key);
      const added = await send(id, file, type, key);
      const { media } = opened();
      if (!media.some((m) => m.id === added.id)) media.push(added);
      draw();
    }
    say("Media imported. Select a file to add it to the timeline.");
  }
  input("upload").onchange = () => {
    const files = Array.from(input("upload").files ?? []);
    input("upload").value = "";
    run(() => upload(files));
  };
  $("drop").ondragover = (event) => event.preventDefault();
  $("drop").ondrop = (event) => {
    event.preventDefault();
    const files = Array.from(event.dataTransfer?.files ?? []);
    run(() => upload(files));
  };
  return draw;
}
