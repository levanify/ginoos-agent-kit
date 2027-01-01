/** The media of the film and the ways to put one on the timeline. */
import { upload } from "./api.ts";
import { $, button, node } from "./dom.ts";
import { newKey } from "./keep.ts";
import { type Model, mayEdit, type Tell, type Track } from "./state.ts";

export function drawMedia(model: Model, tell: Tell) {
  const isEditor = mayEdit(model);
  const media = model.opened?.media ?? [];
  $("assets").replaceChildren(
    ...media.map((m) => {
      const isVideo = m.type === "video/mp4";
      const whole = Math.floor(m.duration * 1000) / 1000;
      const clip = { asset: m.id, seconds: Math.min(10, whole) };
      const add =
        (track: Track, added = clip) =>
        () =>
          tell({ is: "ask", ask: { is: "add", track, clip: added } });
      const b = button("", add(isVideo ? "scenes" : "audio"), "asset");
      const label = node("div", m.name);
      label.append(node("small", m.duration.toFixed(2) + " s"));
      b.append(node("i", isVideo ? "▶︎" : "♫"), label, node("span", "＋"));
      b.disabled = !isEditor;
      if (!isEditor) return b;
      const tools = node("div", undefined, "row");
      const voice = { asset: m.id, kind: "voiceover", seconds: whole };
      if (isVideo) tools.append(button("＋ Layer", add("overlays")));
      if (isVideo && m.hasAudio) tools.append(button("＋ Audio", add("audio")));
      if (m.hasAudio) tools.append(button("＋ Voiceover", add("audio", voice)));
      const wrap = node("div", undefined, "assetWrap");
      wrap.append(b, tools);
      return wrap;
    }),
  );
}

/** The key of each file, for as long as the page is open. A file that is chosen again is the one from before. */
const uploads = new Map<string, string>();
export function sendMedia(video: string, file: File) {
  const type = file.name.toLowerCase().endsWith(".wav") ? "audio/wav" : file.type;
  const what = JSON.stringify([video, file.name, file.size, file.lastModified]);
  const key = uploads.get(what) ?? newKey();
  uploads.set(what, key);
  return upload(video, file, type, key);
}
