/** Draws what changed since the last state. */
import type { Video } from "../../src/cut.ts";
import { $, dialog, enable, fill, input, select, timecode } from "./dom.ts";
import { drawInspector } from "./inspector.ts";
import { drawMedia } from "./media.ts";
import { drawHistory, drawNotes } from "./review.ts";
import {
  duration,
  type Me,
  type Model,
  mayEdit,
  noteOf,
  type Tell,
  titleOf,
  typedClip,
} from "./state.ts";
import { drawTimeline, percent } from "./timeline.ts";

const EDITING =
  "title addCue importSubs upload addText addShape addOverlay duplicate remove split".split(" ");
const EXPORT = {
  ...{ ready: "Download MP4", rendering: "Rendering…", failed: "Retry export" },
  unrendered: "Export MP4",
};

function drawMe({ name, organizations }: Me) {
  $("person").textContent = name;
  const all = organizations.length ? organizations : [{ name: "Personal", id: "" }];
  select("organization").replaceChildren(...all.map(({ name, id }) => new Option(name, id)));
}
/** What only changes when a cut is loaded. */
function drawProject(model: Model, project: Video) {
  const role = model.opened?.role ?? "viewer";
  input("title").hidden = false;
  document.title = project.title + " · Agent Video";
  $("role").textContent = role;
  $("comment").hidden = role === "viewer";
  $("share").replaceChildren();
  if (model.me?.mode !== "me") {
    const share = document.createElement("agent-share");
    share.setAttribute("src", `/api/videos/${project.id}/sharing`);
    $("share").append(share);
  }
  for (const name of EDITING) enable(name, mayEdit(model));
  enable("source", true);
  enable("saveSubs", project.subtitles.length > 0);
}
function drawPlace({ playhead, opened }: Model) {
  if (!opened) return;
  $("time").textContent = timecode(playhead);
  $("head").style.left = percent(playhead, duration(opened.project));
}
function savedLine({ opened, drafts: { clip, title } }: Model) {
  if (!opened) return "";
  const { id, revision } = opened.project;
  return `r${revision} · ${clip.has(id) || title.has(id) ? "Unapplied" : "Saved"}`;
}
function drawTabs({ tab }: Model) {
  for (const b of document.querySelectorAll<HTMLElement>("[data-tab]")) {
    const name = b.dataset.tab ?? "";
    b.classList.toggle("active", name === tab);
    $(name).hidden = name !== tab;
  }
}
function drawStatus({ status: { text, isError } }: Model) {
  $("status").textContent = text;
  $("status").classList.toggle("error", isError);
}

export function draw(now: Model, before: Model, tell: Tell) {
  const { opened, render } = now;
  const isNew = (...names: (keyof Model)[]) => names.some((name) => now[name] !== before[name]);
  if (now.me && isNew("me")) drawMe(now.me);
  if (isNew("status")) drawStatus(now);
  if (isNew("tab")) drawTabs(now);
  if (isNew("isPlaying")) $("play").textContent = now.isPlaying ? "Ⅱ" : "▶︎";
  fill(input("zoom"), String(now.zoom));
  const library = select("library");
  if (isNew("library"))
    library.replaceChildren(
      ...[new Option("Projects", ""), ...now.library.map(({ title, id }) => new Option(title, id))],
    );
  if (!now.isBusy || isNew("library")) fill(library, opened?.project.id ?? "");
  if (!opened) return;
  const { project } = opened;
  const isLoaded = opened !== before.opened;
  const isCut = project !== before.opened?.project;
  if (isCut) drawProject(now, project);
  if (isCut || opened.media !== before.opened?.media) drawMedia(now, tell);
  // What is typed into the fields of the inspector is there already.
  const isTyped = Boolean(typedClip(now));
  const isDropped = Boolean(typedClip(before)) && !now.isBehind;
  if (!isTyped && (isCut || isNew("selection") || isDropped)) drawInspector(now, tell);
  if (isCut || isNew("selection", "zoom")) drawTimeline(now, project, tell);
  if (isCut || isNew("selection", "zoom", "playhead")) drawPlace(now);
  if (isLoaded) drawNotes(now, tell);
  if (isCut || isNew("versions")) drawHistory(now, tell);
  const line = savedLine(now);
  if (line !== savedLine(before)) $("saved").textContent = line;
  fill(input("title"), titleOf(now));
  fill($("note", HTMLTextAreaElement), noteOf(now));
  $("export").textContent = EXPORT[render];
  enable("export", render !== "rendering" && (mayEdit(now) || render === "ready"));
}
export const showDialog = (isOpen: boolean) =>
  isOpen ? dialog("create").showModal() : dialog("create").close();
