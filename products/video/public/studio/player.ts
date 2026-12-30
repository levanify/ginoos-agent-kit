import type { HyperframesPlayer } from "@hyperframes/player";
import { $, say, timecode } from "./dom.ts";
import { cut, duration, percent, state } from "./state.ts";

declare global {
  interface HTMLElementTagNameMap {
    "hyperframes-player": HyperframesPlayer;
  }
}
let player: HyperframesPlayer | null = null;
let playing = false;
export const isPlaying = () => playing;

/** Shows the time without moving the picture. */
export function stamp(t: number) {
  state.playhead = Math.min(Math.max(0, t), duration());
  $("time").textContent = timecode(state.playhead);
  $("head").style.left = percent(state.playhead);
}
export function seek(t: number) {
  if (!state.opened) return;
  stamp(Math.min(duration() - 0.001, t));
  if (player?.duration) player.seek(state.playhead);
}
export function step(frames: number) {
  seek(state.playhead + frames / 24);
}
function show(now: boolean) {
  playing = now;
  $("play").textContent = playing ? "Ⅱ" : "▶︎";
}
export function preview() {
  const { id, revision } = cut();
  const current = document.createElement("hyperframes-player");
  player = current;
  show(false);
  const on = (event: string, then: () => void) =>
    current.addEventListener(event, () => {
      if (player === current) then();
    });
  on("ready", () => seek(state.playhead));
  on("timeupdate", () => {
    if (playing) stamp(current.currentTime);
  });
  on("error", () => say("Preview unavailable. Reload the cut.", true));
  on("play", () => show(true));
  on("pause", () => show(false));
  on("ended", () => {
    show(false);
    stamp(duration());
  });
  current.setAttribute("src-carries-runtime", "");
  current.setAttribute("src", `/api/videos/${id}/preview?r=${revision}`);
  $("stage").replaceChildren(current);
}
export function toggle() {
  if (!player) return;
  if (playing) player.pause();
  else {
    if (state.playhead >= duration() - 0.01) seek(0);
    player.play();
  }
}
