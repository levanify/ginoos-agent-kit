import { readFileSync } from "node:fs";
import { openComposition } from "@hyperframes/sdk";
import { strToU8 } from "fflate";
import { duration, type Media, type Video, video } from "./engine.ts";
import { serializeCaptions } from "./subtitles.ts";

const escapeText = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const captionText = (text: string) =>
  `<span style="font-size:${text.length > 85 ? 30 : 36}px">${escapeText(text)}</span>`;
const effects = {
  none: "",
  noir: "grayscale(1)",
  sepia: "sepia(.85)",
  vivid: "saturate(1.75) contrast(1.12)",
  soft: "blur(3px)",
};
export function mediaPath(m: Media) {
  return m.id + "." + { "video/mp4": "mp4", "audio/wav": "wav", "audio/mpeg": "mp3" }[m.type];
}
function sourceOf(media: Media[], id: string) {
  const found = media.find((m) => m.id === id);
  if (!found) throw Error("The timeline uses media that is not in the project: " + id);
  return found;
}
export const threeFile = new URL("./three.core.js", import.meta.resolve("three"));
export const shapeFile = new URL("../public/shape.js", import.meta.url);

export async function compose(input: Video, media: Media[], base = "") {
  const v = video.parse(input);
  const clips: string[] = [];
  const timing: { start: number; duration: number; trackIndex: number }[] = [];
  function attributes(start: number, seconds: number, trackIndex: number) {
    const id = "hf-clip-" + timing.length;
    timing.push({ start, duration: seconds, trackIndex });
    return `id="${id}" data-hf-id="${id}" class="clip" data-start="0" data-duration="1"`;
  }
  const source = (id: string) => sourceOf(media, id);
  let pos = 0;
  for (const s of v.scenes) {
    const attr = attributes(pos, s.seconds, 0) + ` data-transition="${s.transition}"`;
    if ("asset" in s) {
      const m = source(s.asset);
      clips.push(
        `<video ${attr} src="${base}${mediaPath(m)}" playsinline preload="auto" data-media-start="${s.trim}" data-volume="${s.volume}" data-has-audio="${m.hasAudio}" ${!m.hasAudio || !s.volume ? "muted" : ""} style="object-fit:${s.fit};filter:brightness(${s.brightness}) ${effects[s.effect]}"></video>`,
      );
    } else if ("shape" in s) {
      clips.push(
        `<canvas ${attr} data-shape="${s.shape}" data-turns="${s.turns}" data-color="${s.color}" style="background:radial-gradient(ellipse at top left,#34445a,${s.background} 75%)" width="1280" height="720"></canvas>`,
      );
    } else {
      clips.push(
        `<section ${attr} style="background:${s.background};color:${s.color};font-size:${Math.min(92, Math.floor(2400 / s.text.length))}px"><span>${escapeText(s.text)}</span></section>`,
      );
    }
    pos += s.seconds;
  }
  for (const [i, s] of v.overlays.entries()) {
    if ("asset" in s) {
      clips.push(
        `<video ${attributes(s.start, s.seconds, i + 1)} src="${base}${mediaPath(source(s.asset))}" muted playsinline preload="auto" data-has-audio="false" data-media-start="${s.trim}" style="inset:auto;left:${s.x}%;top:${s.y}%;width:${s.width}%;height:${s.width}%;object-fit:cover;opacity:${s.opacity}"></video>`,
      );
    } else {
      const captions = v.subtitles.filter(
        (c) => c.start < s.start + s.seconds && s.start < c.start + c.seconds && s.position === "bottom",
      );
      // The captions once more, unseen, so that the browser leaves as much room as they need.
      const room = captions.map((c) => captionText(c.text)).join("");
      clips.push(
        `<aside ${attributes(s.start, s.seconds, i + 1)} style="color:${s.color};font-size:${s.size}px;align-items:${room ? "center" : { top: "flex-start", center: "center", bottom: "flex-end" }[s.position]}"${room && ' data-above=""'}><span>${escapeText(s.text)}</span>${room && `<div class="room" aria-hidden="true">${room}</div>`}</aside>`,
      );
    }
  }
  for (const [i, s] of v.audio.entries()) {
    clips.push(
      `<audio ${attributes(s.start, s.seconds, 1 + i + v.overlays.length)} src="${base}${mediaPath(source(s.asset))}" data-volume="${s.volume}" data-media-start="${s.trim}" data-fade-in="${s.fadeIn}" data-fade-out="${s.fadeOut}"></audio>`,
    );
  }
  for (const s of v.subtitles)
    clips.push(
      `<aside ${attributes(s.start, s.seconds, 1 + v.overlays.length + v.audio.length)} style="align-items:flex-end;color:white;padding:0 44px 36px">${captionText(s.text)}</aside>`,
    );
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
 *{box-sizing:border-box;margin:0}body,#root{width:1280px;height:720px;overflow:hidden;background:black}
 #root{position:relative;font:700 60px "DejaVu Sans",sans-serif;text-align:center}
 .clip{position:absolute;inset:0;width:100%;height:100%}
 section,aside{display:flex;align-items:center;justify-content:center;padding:64px}
 span{overflow-wrap:anywhere;max-width:100%;white-space:pre-wrap;line-height:1.16}
 aside[data-above]{flex-direction:column;justify-content:flex-end;gap:12px;padding-bottom:36px}
 .room{display:grid;justify-items:center;margin:0 -20px;visibility:hidden}.room span{grid-area:1/1;align-self:end}
 aside span{padding:.22em .45em;background:#090c15b8;border-radius:.18em}
 </style></head><body><div id="root" data-composition-id="root" data-no-timeline data-width="1280" data-height="720" data-start="0" data-duration="${duration(v)}">${clips.join("\n")}</div>
 <script>window.addEventListener("hf-seek",e=>{for(const el of document.querySelectorAll("[data-transition]")){
 const s=el.dataset,t=e.detail.time-Number(s.start),d=Number(s.duration);
 if(s.transition==="fade")el.style.opacity=Math.max(0,Math.min(1,t*5,(d-t)*5));
 if(s.transition==="zoom")el.style.transform="scale("+(1+.12*Math.min(1,Math.max(0,t/d)))+")";
 }});</script>
 ${v.scenes.some((s) => "shape" in s) ? `<script type="module" src="${base}shape.js"></script>` : ""}
 </body></html>`;
  const comp = await openComposition(html);
  try {
    comp.batch(() => {
      for (const [i, t] of timing.entries()) comp.setTiming("hf-clip-" + i, t);
    });
    return comp.serialize();
  } finally {
    comp.dispose();
  }
}
export async function projectFiles(v: Video, media: Media[], asset: (id: string) => Uint8Array) {
  const files: Record<string, Uint8Array> = {
    "index.html": strToU8(await compose(v, media)),
    "timeline.json": strToU8(JSON.stringify(v, null, 2)),
  };
  if (v.subtitles.length) files["captions.srt"] = strToU8(serializeCaptions(v.subtitles));
  for (const clip of [...v.scenes, ...v.audio, ...v.overlays])
    if ("asset" in clip) {
      const file = mediaPath(sourceOf(media, clip.asset));
      files[file] ??= asset(clip.asset);
    }
  if (v.scenes.some((s) => "shape" in s)) {
    files["three.core.js"] = readFileSync(threeFile);
    files["three.LICENSE"] = readFileSync(new URL("../LICENSE", threeFile));
    files["shape.js"] = readFileSync(shapeFile);
  }
  return files;
}
