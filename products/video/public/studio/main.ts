/** Opens a project, saves changes and connects the buttons of studio.html. */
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
  say,
  select,
} from "./dom.ts";
import { drawInspector } from "./inspector.ts";
import { isPlaying, preview, seek, step, toggle } from "./player.ts";
import { drawHistory, drawNotes, refreshNotes } from "./review.ts";
import { type Clip, cut, duration, mayEdit, opened, selected, start, state, type Track } from "./state.ts";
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
const versions = () => drawHistory((from) => canLeave() && save({ from }, "/restore"));
for (const b of document.querySelectorAll<HTMLElement>("[data-tab]"))
  b.onclick = () => show(b.dataset.tab ?? "");

function clean() {
  state.dirty = false;
  $("saved").textContent = "r" + cut().revision + " · Saved";
}
function touched() {
  state.dirty = true;
  $("saved").textContent = "Unapplied";
}
const canLeave = () => !state.dirty || confirm("Discard unapplied changes?");
addEventListener("beforeunload", (event) => {
  if (state.dirty) event.preventDefault();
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
          await save({ operations: [{ op: "move", index, to }] }, "/cuts");
          choose(track, to);
        } else {
          const clip = cut()[track][index];
          if (!clip) return;
          const moved = { ...clip, start: round(Math.min(at, duration() - clip.seconds)) };
          choose(track, await put(track, index, moved));
        }
      }),
  });
}
const inspector = () =>
  drawInspector({
    touched,
    async save(clip) {
      const { track, index } = state;
      const now = await put(track, index, clip);
      if (now !== index) choose(track, now);
    },
  });
function choose(track: Track, index: number) {
  if (!canLeave()) return;
  clean();
  state.track = track;
  state.index = index;
  seek(start(track, index));
  timeline();
  inspector();
  show("inspector");
}

async function projects() {
  library = (await api.projects()).videos;
  const list = select("library");
  list.replaceChildren(new Option("Projects", ""), ...library.map(({ title, id }) => new Option(title, id)));
  list.value = state.opened?.project.id ?? "";
}
async function load(id: string, reset = false) {
  const now = await api.read(id, "/open");
  state.opened = now;
  const v = now.project;
  if (reset) {
    state.playhead = 0;
    note().value = "";
    show("inspector");
  }
  if (reset || !selected()) {
    state.track = "scenes";
    state.index = 0;
  }
  history.replaceState(null, "", "#" + v.id);
  input("title").hidden = false;
  input("title").value = v.title;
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
  clean();
  renderMedia();
  inspector();
  timeline();
  drawNotes();
  preview();
  await projects();
  await checkRender();
  if (!$("history").hidden) await versions();
  say("Saved to workspace · " + v.scenes.length + " shots");
}
/** Every change goes through here. The server refuses it if somebody else saved a newer revision. */
async function save(changes: object, route: "/edits" | "/cuts" | "/subtitles" | "/restore" = "/edits") {
  const { id, revision } = cut();
  await api.change(id, route, { revision, ...changes });
  await load(id);
}
/** A clip with the fields of the inspector. */
type Changed = { start?: string | number; seconds?: string | number };
/** Saves a clip in place of the one at `index`, and gives its place from now on. Subtitles stay in order of time. */
async function put(track: Track, index: number, clip: Changed) {
  const clips: Changed[] = [...cut()[track]];
  clips[index] = clip;
  if (track === "subtitles") clips.sort((a, b) => Number(a.start) - Number(b.start));
  await save({ [track]: clips });
  return clips.indexOf(clip);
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
  const { id } = await api.createVideo(body, select("organization").value);
  dialog("create").close();
  await load(id, true);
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
  if (id && canLeave()) run(() => load(id, true));
  else list.value = state.opened?.project.id ?? "";
};
$("reload").onclick = () =>
  run(() => {
    if (state.opened && canLeave()) return load(cut().id);
    return undefined;
  });
$("source").onclick = () => location.assign(`/api/videos/${cut().id}/source`);
input("title").onchange = () =>
  run(async () => {
    if (canLeave()) await save({ title: input("title").value });
    else input("title").value = cut().title;
  });
input("title").onkeydown = (event) => {
  if (event.key === "Enter") input("title").blur();
};

/** Adds a clip at the playhead, or a shot at the end. */
async function add(track: Track, clip: Record<string, string | number> & { seconds: number }) {
  if (!mayEdit() || !canLeave()) return;
  const v = cut();
  if (track === "scenes") {
    await save({ scenes: [...v.scenes, clip] });
    return choose(track, v.scenes.length);
  }
  const at = state.playhead >= duration() - 0.125 ? 0 : round(state.playhead);
  const added = { ...clip, start: at, seconds: Math.min(clip.seconds, round(duration() - at)) };
  if (track !== "subtitles") {
    await save({ [track]: [...v[track], added] });
    return choose(track, v[track].length);
  }
  const index = v.subtitles.filter((cue) => cue.start <= at).length;
  const next = v.subtitles[index];
  if (next) added.seconds = Math.min(added.seconds, round(next.start - at));
  const taken = v.subtitles.some((cue) => at >= cue.start && at < cue.start + cue.seconds - 1e-6);
  if (added.seconds < 0.125 || taken) throw Error("Move the playhead to a gap between subtitles.");
  await save({ subtitles: [...v.subtitles.slice(0, index), added, ...v.subtitles.slice(index)] });
  choose(track, index);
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
async function upload(files: File[]) {
  if (!mayEdit()) throw Error("Open an editable project first.");
  const { project, media } = opened();
  for (const file of files) {
    say("Importing " + file.name + "…");
    const type = file.name.toLowerCase().endsWith(".wav") ? "audio/wav" : file.type;
    media.push(await api.upload(project.id, file, type));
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
    await save({ text: await file.text() }, "/subtitles");
    choose("subtitles", 0);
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
    await save({ operations: [{ op: "split", index, at }] }, "/cuts");
    choose("scenes", index + 1);
  });
$("duplicate").onclick = () =>
  run(async () => {
    const clip = state.opened && selected();
    if (!clip || !mayEdit() || !canLeave()) return;
    const { track, index } = state;
    const clips: Clip[] = [...cut()[track]];
    if (track !== "subtitles") return save({ [track]: clips.toSpliced(index, 0, clip) });
    const from = round(start(track, index) + clip.seconds);
    const end = index + 1 < clips.length ? start(track, index + 1) : duration();
    if (end - from < 0.125) throw Error("Make room after this subtitle before duplicating it.");
    const copy = { ...clip, start: from, seconds: Math.min(clip.seconds, round(end - from)) };
    return save({ subtitles: clips.toSpliced(index + 1, 0, copy) });
  });
$("remove").onclick = () =>
  run(async () => {
    if (!state.opened || !mayEdit() || !canLeave()) return;
    const { track, index } = state;
    await save({ [track]: cut()[track].filter((_, i) => i !== index) });
  });

$("comment").onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    const { id, revision } = cut();
    const body = note().value;
    await api.change(id, "/comments", { at: round(state.playhead), revision, body });
    note().value = "";
    await refreshNotes();
    say("Comment saved");
  });
};
async function checkRender() {
  const { id, revision } = cut();
  const now = await api.read(id, "/status");
  if (state.opened?.project.id !== id) return;
  if (now.revision !== revision) {
    if (state.dirty || document.activeElement === $("title") || isPlaying() || busy())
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
    if (state.dirty) throw Error("Apply your changes before exporting.");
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
  try {
    await checkRender();
    if (!$("comments").hidden) await refreshNotes();
  } catch (error) {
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
  if (id && /^[a-f0-9-]{36}$/.test(id)) await load(id, true);
  else say("Workspace ready");
});
