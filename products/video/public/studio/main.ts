/** Opens a project, saves changes and connects the buttons of studio.html. */
import type { Video } from "../../src/engine.ts";
import * as api from "./api.ts";
import {
  $,
  busy,
  button,
  dialog,
  download,
  enable,
  input,
  node,
  reason,
  round,
  run,
  runNext,
  say,
  select,
} from "./dom.ts";
import { drafts, settle, unsaved } from "./drafts.ts";
import { drawInspector } from "./inspector.ts";
import { addOnce, follow, newKey } from "./keep.ts";
import { isPlaying, preview, seek, step, toggle } from "./player.ts";
import { drawHistory, drawNotes, refreshNotes } from "./review.ts";
import {
  type Clip,
  cut,
  duration,
  mayEdit,
  opened,
  type Selection,
  selected,
  start,
  state,
  type Track,
} from "./state.ts";
import { cursor, drawTimeline } from "./timeline.ts";
import "./connect.ts";

let mode: Awaited<ReturnType<typeof api.me>>["mode"] = "me";
const note = () => $("note", HTMLTextAreaElement);
let library: Awaited<ReturnType<typeof api.projects>>["videos"] = [];
let render: Awaited<ReturnType<typeof api.read<"/status">>>["status"] = "unrendered";

const show = (what: string) => {
  for (const b of document.querySelectorAll<HTMLElement>("[data-tab]")) {
    const name = b.dataset.tab ?? "";
    b.classList.toggle("active", name === what);
    $(name).hidden = name !== what;
  }
  if (what === "history") versions().catch((error) => say(reason(error), true));
};
const versions = () => drawHistory((from) => canLeave() && save({ from }, { route: "/restore" }));
for (const b of document.querySelectorAll<HTMLElement>("[data-tab]"))
  b.onclick = () => show(b.dataset.tab ?? "");

function mark() {
  const { id, revision } = cut();
  const isTyped = drafts.clip.has(id) || drafts.title.has(id);
  $("saved").textContent = `r${revision} · ${isTyped ? "Unapplied" : "Saved"}`;
}
/** Asks before the typed properties of the clip are given up. */
function canLeave() {
  const film = state.opened?.project.id;
  if (!film || !drafts.clip.has(film)) return true;
  if (!confirm("Discard unapplied changes?")) return false;
  drafts.clip.delete(film);
  mark();
  inspector();
  return true;
}
addEventListener("beforeunload", (event) => {
  if (unsaved()) event.preventDefault();
});

function timeline() {
  drawTimeline({
    choose,
    drop: (track, index, at) =>
      run(async () => {
        if (!canLeave()) return;
        if (track === "scenes") {
          const after = cut().scenes.findIndex((s, i) => at < start(track, i) + s.seconds);
          const to = after < 0 ? cut().scenes.length - 1 : after;
          const operations = [{ op: "move", index, to }];
          await save({ operations }, { route: "/cuts", next: { track, index: to } });
        } else {
          const clip = cut()[track][index];
          if (!clip) return;
          const moved = { ...clip, start: round(Math.min(at, duration() - clip.seconds)) };
          await put({ track, index }, moved);
        }
        reveal();
      }),
  });
}
const inspector = () =>
  drawInspector({
    typed: mark,
    async save() {
      const { selection } = state;
      if (!selection) return;
      const { id } = cut();
      const typed = drafts.clip.get(id);
      await put(selection, { ...selected(), ...typed }, () => typed && settle(drafts.clip, id, typed));
    },
  });
function choose(track: Track, index: number) {
  if (!canLeave()) return;
  state.selection = { track, index };
  timeline();
  inspector();
  reveal();
}
/** Goes to the selected clip, unless somebody is typing. */
function reveal() {
  if (!state.selection || drafts.clip.has(cut().id)) return;
  seek(start(state.selection.track, state.selection.index));
  show("inspector");
}

async function projects() {
  library = (await api.projects()).videos;
  const list = select("library");
  list.replaceChildren(new Option("Projects", ""), ...library.map(({ title, id }) => new Option(title, id)));
  list.value = state.opened?.project.id ?? "";
}
/** The film that somebody asked for last. An answer about another one is too late. */
let wanted: string | undefined;
async function open(id: string) {
  wanted = id;
  try {
    await load(id);
  } catch (error) {
    if (wanted === id) wanted = state.opened?.project.id;
    throw error;
  }
}
/** Our own change: the cut that it made, what was selected before it, and what to select in the new cut. */
type Own = { project: Video; was: Selection | null; next: Selection };
/** The clip that is selected now, in a newer cut. */
function followed(before: Video, after: Video, own?: Own): Selection | null {
  // Somebody may have selected another clip while the change was on its way.
  const isOwn = own && own.was === state.selection;
  const selection = isOwn ? own.next : state.selection;
  if (!selection) return null;
  const { track } = selection;
  const index = follow((isOwn ? own.project : before)[track], after[track], selection.index);
  return index === null ? null : { track, index };
}
/** Shows the newest cut of a film, if somebody still wants to see it. */
async function load(id: string, own?: Own) {
  const now = await api.read(id, "/open");
  if (wanted !== id) return;
  const before = state.opened?.project;
  const v = now.project;
  if (before?.id === id) {
    if (v.revision < before.revision) return;
    const selection = followed(before, v, own);
    if (!selection && drafts.clip.has(id)) return say("New revision available. Reload before editing.", true);
    state.selection = selection;
  } else {
    if (!canLeave()) {
      wanted = before?.id;
      return;
    }
    state.playhead = 0;
    state.selection = { track: "scenes", index: 0 };
    note().value = drafts.note.get(id) ?? "";
    show("inspector");
  }
  state.opened = now;
  history.replaceState(null, "", "#" + v.id);
  input("title").hidden = false;
  input("title").value = drafts.title.get(id) ?? v.title;
  document.title = v.title + " · Agent Video";
  $("role").textContent = now.role;
  $("comment").hidden = now.role === "viewer";
  $("share").replaceChildren();
  if (mode !== "me") {
    const share = document.createElement("agent-share");
    share.setAttribute("src", `/api/videos/${v.id}/sharing`);
    $("share").append(share);
  }
  const editing = "title addCue importSubs upload addText addShape addOverlay duplicate remove split";
  for (const name of editing.split(" ")) enable(name, mayEdit());
  enable("source", true);
  enable("saveSubs", v.subtitles.length > 0);
  mark();
  renderMedia();
  if (!drafts.clip.has(id)) inspector();
  timeline();
  drawNotes();
  preview();
  await projects();
  await checkRender();
  if (!$("history").hidden) await versions();
  say("Saved to workspace · " + v.scenes.length + " shots");
}
/** Every change goes through here. The server refuses it if somebody else saved a newer revision. */
async function save(
  changes: object,
  { route = "/edits", next, saved }: { route?: api.Edit; next?: Selection; saved?: () => void } = {},
) {
  const { id, revision } = cut();
  const was = state.selection;
  const project = await api.edit(id, route, { revision, ...changes });
  saved?.();
  await load(id, next && { project, was, next });
}
/** A clip with the fields of the inspector. */
type Changed = { start?: string | number; seconds?: string | number };
/** Saves a clip in place of another one, and selects it. Subtitles stay in order of time. */
async function put({ track, index }: Selection, clip: Changed, saved?: () => void) {
  const clips: Changed[] = [...cut()[track]];
  clips[index] = clip;
  if (track === "subtitles") clips.sort((a, b) => Number(a.start) - Number(b.start));
  const next = { track, index: clips.indexOf(clip) };
  await save({ [track]: clips }, { next, ...(saved && { saved }) });
}

const SAMPLE = {
  title: "Orbit studies",
  scenes: [
    { shape: "knot", color: "#ac93ff", background: "#110d25", seconds: 4, turns: 0.5 },
    { shape: "icosahedron", color: "#62e4c5", background: "#092421", seconds: 3, transition: "zoom" },
    { text: "Forms in motion", background: "#2a2050", seconds: 3, transition: "fade" },
  ],
  overlays: [{ text: "01   /   Orbital study", start: 0, seconds: 3.7, size: 36 }],
};
async function create(body: object) {
  const organization = select("organization").value;
  const what = JSON.stringify(["film", organization, body]);
  const { id } = await addOnce(what, body, (input) => api.createVideo(input, organization));
  dialog("create").close();
  await open(id);
}
for (const id of ["new", "blank"])
  $(id).onclick = () => {
    if (canLeave()) dialog("create").showModal();
  };
$("example").onclick = () => run(() => create(SAMPLE));
$("cancel").onclick = () => dialog("create").close();
$("setup").onsubmit = (event) => {
  event.preventDefault();
  run(() => create({ title: input("projectName").value }));
};
select("library").onchange = () => {
  const list = select("library");
  const id = list.value;
  runNext(async () => {
    try {
      if (id && canLeave()) await open(id);
    } finally {
      list.value = state.opened?.project.id ?? "";
    }
  });
};
$("reload").onclick = () =>
  run(() => {
    if (state.opened && canLeave()) return load(cut().id);
    return undefined;
  });
$("source").onclick = () => download("", `/api/videos/${cut().id}/source`);
input("title").oninput = () => {
  drafts.title.set(cut().id, input("title").value);
  mark();
};
input("title").onblur = () => {
  const { id } = cut();
  if (drafts.title.has(id)) runNext(() => saveTitle(id));
};
async function saveTitle(id: string) {
  const title = drafts.title.get(id);
  if (title === undefined || cut().id !== id) return;
  const saved = () => settle(drafts.title, id, title);
  if (title.trim() && title.trim() !== cut().title) return save({ title }, { saved });
  saved();
  mark();
  input("title").value = drafts.title.get(id) ?? cut().title;
}
input("title").onkeydown = (event) => {
  if (event.key === "Enter") input("title").blur();
};

/** Adds a clip at the playhead, or a shot at the end. */
async function add(track: Track, clip: Record<string, string | number> & { seconds: number }) {
  if (!mayEdit() || !canLeave()) return;
  const v = cut();
  if (track === "scenes") {
    await save({ scenes: [...v.scenes, clip] }, { next: { track, index: v.scenes.length } });
    return reveal();
  }
  const at = state.playhead >= duration() - 0.125 ? 0 : round(state.playhead);
  const added = { ...clip, start: at, seconds: Math.min(clip.seconds, round(duration() - at)) };
  if (track !== "subtitles") {
    await save({ [track]: [...v[track], added] }, { next: { track, index: v[track].length } });
    return reveal();
  }
  const index = v.subtitles.filter((cue) => cue.start <= at).length;
  const next = v.subtitles[index];
  if (next) added.seconds = Math.min(added.seconds, round(next.start - at));
  const taken = v.subtitles.some((cue) => at >= cue.start && at < cue.start + cue.seconds - 1e-6);
  if (added.seconds < 0.125 || taken) throw Error("Move the playhead to a gap between subtitles.");
  const subtitles = [...v.subtitles.slice(0, index), added, ...v.subtitles.slice(index)];
  await save({ subtitles }, { next: { track, index } });
  reveal();
}
function renderMedia() {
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
/** The key of each file, for as long as the page is open. A file that is chosen again is the one from before. */
const uploads = new Map<string, string>();
async function upload(files: File[]) {
  if (!mayEdit()) throw Error("Open an editable project first.");
  const { id } = cut();
  for (const file of files) {
    say("Importing " + file.name + "…");
    const type = file.name.toLowerCase().endsWith(".wav") ? "audio/wav" : file.type;
    const what = JSON.stringify([id, file.name, file.size, file.lastModified]);
    const key = uploads.get(what) ?? newKey();
    uploads.set(what, key);
    const added = await api.upload(id, file, type, key);
    const { media } = opened();
    if (!media.some((m) => m.id === added.id)) media.push(added);
    renderMedia();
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
$("addText").onclick = () =>
  run(() => add("scenes", { text: "New title", seconds: 3, background: "#302659" }));
$("addShape").onclick = () =>
  run(() => add("scenes", { shape: "knot", seconds: 4, color: "#a899ff", background: "#13122a" }));
$("addOverlay").onclick = () => run(() => add("overlays", { text: "New caption", seconds: 2 }));
$("addCue").onclick = () => run(() => add("subtitles", { text: "New subtitle", seconds: 2 }));
$("importSubs").onclick = () => {
  if (canLeave()) $("subtitleFile").click();
};
input("subtitleFile").onchange = () => {
  const file = input("subtitleFile").files?.[0];
  run(async () => {
    if (!file) return;
    if (file.size > 48000) throw Error("Use a subtitle file up to 48 KB.");
    if (cut().subtitles.length && !confirm("Replace subtitles for this cut?")) return;
    const next: Selection = { track: "subtitles", index: 0 };
    await save({ text: await file.text() }, { route: "/subtitles", next });
    reveal();
  });
  input("subtitleFile").value = "";
};
$("saveSubs").onclick = () =>
  run(async () => {
    const { text } = await api.read(cut().id, "/subtitles");
    const address = URL.createObjectURL(new Blob([text], { type: "application/x-subrip" }));
    download(cut().title + ".srt", address);
    setTimeout(() => URL.revokeObjectURL(address), 30000);
  });

$("play").onclick = toggle;
$("next").onclick = () => step(1);
$("prev").onclick = () => step(-1);
$("ruler").onpointerdown = (event) => {
  if (!state.opened) return;
  $("ruler").setPointerCapture(event.pointerId);
  seek(cursor(event));
};
$("ruler").onpointermove = (event) => {
  if (state.opened && event.buttons) seek(cursor(event));
};
const zoom = (by: number) => {
  input("zoom").value = String(Number(input("zoom").value) + by);
  if (state.opened) timeline();
};
input("zoom").oninput = () => zoom(0);
$("zoomIn").onclick = () => zoom(0.5);
$("zoomOut").onclick = () => zoom(-0.5);
$("split").onclick = () =>
  run(async () => {
    if (!state.opened || !mayEdit() || !canLeave()) return;
    const { scenes } = cut();
    const index = scenes.findIndex((s, i) => state.playhead < start("scenes", i) + s.seconds);
    const at = round(state.playhead - start("scenes", index));
    const shot = scenes[index];
    if (!shot || at < 0.125 || shot.seconds - at < 0.125) throw Error("Position the playhead inside a shot.");
    const next: Selection = { track: "scenes", index: index + 1 };
    await save({ operations: [{ op: "split", index, at }] }, { route: "/cuts", next });
    reveal();
  });
$("duplicate").onclick = () =>
  run(async () => {
    const clip = state.opened && selected();
    const next = state.selection;
    if (!clip || !next || !mayEdit() || !canLeave()) return;
    const { track, index } = next;
    const clips: Clip[] = [...cut()[track]];
    if (track !== "subtitles") return save({ [track]: clips.toSpliced(index, 0, clip) }, { next });
    const from = round(start(track, index) + clip.seconds);
    const end = index + 1 < clips.length ? start(track, index + 1) : duration();
    if (end - from < 0.125) throw Error("Make room after this subtitle before duplicating it.");
    const copy = { ...clip, start: from, seconds: Math.min(clip.seconds, round(end - from)) };
    return save({ subtitles: clips.toSpliced(index + 1, 0, copy) }, { next });
  });
$("remove").onclick = () =>
  run(async () => {
    if (!state.selection || !mayEdit() || !canLeave()) return;
    const { track, index } = state.selection;
    await save({ [track]: cut()[track].filter((_, i) => i !== index) });
  });

note().oninput = () => {
  const { id } = cut();
  if (note().value) drafts.note.set(id, note().value);
  else drafts.note.delete(id);
};
$("comment").onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    const { id, revision } = cut();
    const body = note().value;
    await addOnce(
      JSON.stringify(["note", id, body]),
      { at: round(state.playhead), revision, body },
      (input) => api.change(id, "/comments", input),
    );
    settle(drafts.note, id, body);
    note().value = drafts.note.get(id) ?? "";
    await refreshNotes();
    say("Comment saved");
  });
};
async function checkRender() {
  const { id, revision } = cut();
  const now = await api.read(id, "/status");
  if (state.opened?.project.id !== id) return;
  if (now.revision !== revision) {
    if (drafts.clip.has(id) || document.activeElement === $("title") || isPlaying() || busy())
      say("New revision available. Reload before editing.", true);
    else await load(id);
    return;
  }
  render = now.status;
  if (render === "ready" && $("status").textContent.startsWith("Rendering"))
    say("Export ready · Download MP4");
  $("export").textContent = {
    ...{ ready: "Download MP4", rendering: "Rendering…", failed: "Retry export" },
    unrendered: "Export MP4",
  }[render];
  enable("export", render !== "rendering" && (mayEdit() || render === "ready"));
  if (render === "failed") say("Render failed. Check server logs, then retry.", true);
}
$("export").onclick = () =>
  run(async () => {
    if (drafts.clip.has(cut().id)) throw Error("Apply your changes before exporting.");
    const { id, revision, title } = cut();
    if (render === "ready") return download(title + ".mp4", `/api/videos/${id}/exports/${revision}`);
    await api.change(id, "/jobs", { revision });
    await checkRender();
    say("Rendering revision " + revision);
  });
addEventListener("keydown", (event) => {
  const typing = event.target instanceof Element && event.target.matches("input,select,textarea,button");
  if (!state.opened || typing || event.metaKey || event.ctrlKey || dialog("create").open) return;
  if (event.key === " ") {
    event.preventDefault();
    toggle();
  }
  if (event.key.toLowerCase() === "s") $("split").click();
  if (event.key === "ArrowRight") step(1);
  if (event.key === "ArrowLeft") step(-1);
});

let checking = false;
async function check() {
  if (!state.opened || busy() || checking || document.hidden) return;
  checking = true;
  const { id } = cut();
  try {
    await checkRender();
    if (!$("comments").hidden) await refreshNotes();
  } catch (error) {
    if (wanted !== id) return;
    if (error instanceof api.RequestError && [403, 404].includes(error.status)) location.replace("/studio");
    else say(reason(error), true);
  } finally {
    checking = false;
  }
}
setInterval(() => void check(), 3000);

run(async () => {
  const user = await api.me();
  mode = user.mode;
  $("person").textContent = user.name;
  const personal = [new Option("Personal", "")];
  const organizations = user.organizations.map(({ name, id }) => new Option(name, id));
  select("organization").replaceChildren(...(organizations.length ? organizations : personal));
  await projects();
  const id = location.hash.slice(1) || library[0]?.id;
  if (id && /^[a-f0-9-]{36}$/.test(id)) await open(id);
  else say("Workspace ready");
});
