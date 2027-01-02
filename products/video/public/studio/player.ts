/** The player of HyperFrames. It says how far it is, and does what it is told. */
import type { HyperframesPlayer } from "@hyperframes/player";
import type { Video } from "../../src/cut.ts";
import { $ } from "./dom.ts";
import type { Tell } from "./state.ts";

declare global {
  interface HTMLElementTagNameMap {
    "hyperframes-player": HyperframesPlayer;
  }
}
let player: HyperframesPlayer | null = null;

export function seek(time: number) {
  if (player?.duration) player.seek(time);
}
export function toggle(isPlaying: boolean) {
  if (isPlaying) player?.pause();
  else player?.play();
}
/** Loads a cut. `playhead` is asked when it is ready, because somebody may have moved it meanwhile. */
export function load({ id, revision }: Video, playhead: () => number, tell: Tell) {
  const current = document.createElement("hyperframes-player");
  player = current;
  let isPlaying = false;
  const show = (now: boolean) => {
    isPlaying = now;
    tell({ is: "playing", now });
  };
  show(false);
  const on = (event: string, then: () => void) =>
    current.addEventListener(event, () => {
      if (player === current) then();
    });
  on("ready", () => tell({ is: "sought", time: playhead() }));
  on("timeupdate", () => {
    if (isPlaying) tell({ is: "played", time: current.currentTime });
  });
  on("error", () =>
    tell({ is: "said", text: "Preview unavailable. Reload the cut.", isError: true }),
  );
  on("play", () => show(true));
  on("pause", () => show(false));
  on("ended", () => {
    show(false);
    tell({ is: "played", time: Number.POSITIVE_INFINITY });
  });
  current.setAttribute("src-carries-runtime", "");
  current.setAttribute("src", `/api/videos/${id}/preview?r=${revision}`);
  $("stage").replaceChildren(current);
}
