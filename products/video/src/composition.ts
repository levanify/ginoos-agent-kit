/** How a cut looks and sounds, as a page. */
import type { Media, Video } from "./cut.ts";
import { escapeText, stack } from "./stack.ts";
import { duration } from "./timeline.ts";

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
export function sourceOf(media: readonly Media[], id: string) {
  const found = media.find((m) => m.id === id);
  if (!found) throw new Error("The timeline uses media that is not in the project: " + id);
  return found;
}
/** Where a clip lies on the timeline, for the element with the ID `hf-clip-<its place>`. */
export interface Timing {
  readonly start: number;
  readonly duration: number;
  readonly trackIndex: number;
}

/** The page that HyperFrames plays and films. The times of its clips come beside it. */
export function pageOf(
  v: Video,
  media: readonly Media[],
  base = "",
): { html: string; timing: Timing[] } {
  const clips: string[] = [];
  const timing: Timing[] = [];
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
  const aside = stack(
    v.overlays.filter((s) => "text" in s),
    v.subtitles,
  );
  for (const [i, s] of v.overlays.entries()) {
    if ("asset" in s) {
      clips.push(
        `<video ${attributes(s.start, s.seconds, i + 1)} src="${base}${mediaPath(source(s.asset))}" muted playsinline preload="auto" data-has-audio="false" data-media-start="${s.trim}" style="inset:auto;left:${s.x}%;top:${s.y}%;width:${s.width}%;height:${s.width}%;object-fit:cover;opacity:${s.opacity}"></video>`,
      );
    } else clips.push(aside(s, attributes(s.start, s.seconds, i + 1)));
  }
  for (const [i, s] of v.audio.entries()) {
    clips.push(
      `<audio ${attributes(s.start, s.seconds, 1 + i + v.overlays.length)} src="${base}${mediaPath(source(s.asset))}" data-volume="${s.volume}" data-media-start="${s.trim}" data-fade-in="${s.fadeIn}" data-fade-out="${s.fadeOut}"></audio>`,
    );
  }
  for (const s of v.subtitles)
    clips.push(aside(s, attributes(s.start, s.seconds, 1 + v.overlays.length + v.audio.length)));
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
 *{box-sizing:border-box;margin:0}body,#root{width:1280px;height:720px;overflow:hidden;background:black}
 #root{position:relative;font:700 60px "DejaVu Sans",sans-serif;text-align:center}
 .clip{position:absolute;inset:0;width:100%;height:100%}
 section,aside{display:flex;align-items:center;justify-content:center;padding:64px}
 span{overflow-wrap:anywhere;max-width:100%;white-space:pre-wrap;line-height:1.16}
 aside{flex-direction:column;gap:12px}aside div{display:grid;place-items:center}aside div>span{grid-area:1/1}
 .captions{margin:0 -20px}.captions span{align-self:end}.room{visibility:hidden}
 aside span{padding:.22em .45em;background:#090c15b8;border-radius:.18em}
 </style></head><body><div id="root" data-composition-id="root" data-no-timeline data-width="1280" data-height="720" data-start="0" data-duration="${duration(v)}">${clips.join("\n")}</div>
 <script>window.addEventListener("hf-seek",e=>{for(const el of document.querySelectorAll("[data-transition]")){
 const s=el.dataset,t=e.detail.time-Number(s.start),d=Number(s.duration);
 if(s.transition==="fade")el.style.opacity=Math.max(0,Math.min(1,t*5,(d-t)*5));
 if(s.transition==="zoom")el.style.transform="scale("+(1+.12*Math.min(1,Math.max(0,t/d)))+")";
 }});</script>
 ${v.scenes.some((s) => "shape" in s) ? `<script type="module" src="${base}shape.js"></script>` : ""}
 </body></html>`;
  return { html, timing };
}
