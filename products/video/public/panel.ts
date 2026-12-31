/** The compact editor beside a chat, as an MCP App. It runs in a sandbox and speaks only to its host. */
import type { Role } from "@agent-access/client";
import { toolName } from "@agent-kit/product/panel";
import type { comment, Media, operation, Video } from "../src/engine.ts";
import { addOnce, follow } from "./studio/keep.ts";

/** The tools that the panel calls. */
type Tool = "cut_video" | "comment_video" | "inspect_frame" | "open_video" | "render_status" | "start_render";
type Opened = {
  project: Video;
  media: Media[];
  comments: (typeof comment.Type)[];
  role: Role;
  url: string;
};
type Answer = { isError?: boolean; content: { type: string; text?: string; data?: string }[] };
type Message = {
  jsonrpc?: string;
  id?: number;
  method?: string;
  params?: Answer;
  result?: unknown;
  error?: { message: string };
};
type Operation = typeof operation.Encoded;
/** What somebody typed for a shot and did not apply yet. */
type Draft = { caption?: string; seconds?: string };
/** Where a shot of the cut that is shown is in the next one, or null if nobody can say. */
type Place = (shot: number) => number | null;
/** `index` is added for the selected shot. */
type Cut = Operation extends infer One ? (One extends Operation ? Omit<One, "index"> : never) : never;

const el = <T extends HTMLElement>(id: string, kind: new () => T) => {
  const found = document.getElementById(id);
  if (!(found instanceof kind)) throw Error(`panel.html has no ${kind.name} #${id}`);
  return found;
};
const $ = (id: string) => el(id, HTMLElement);
const input = (id: string) => el(id, HTMLInputElement);
/** Leaves a field alone that has this value, because somebody may be typing in it. */
const fill = (id: string, value: string) => {
  if (input(id).value !== value) input(id).value = value;
};
const enable = (id: string, enabled: boolean) => $(id).toggleAttribute("disabled", !enabled);

let doc: Opened | null = null;
let index = 0;
let time = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
/** By shot. An answer never writes over them. */
let drafts = new Map<number, Draft>();
const opened = () => {
  if (!doc) throw Error("Opening timeline…");
  return doc;
};

let last = 0;
const requests = new Map<number, (message: Message) => void>();
const post = (message: object) => parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
function rpc(method: string, params: object) {
  const id = ++last;
  return new Promise<unknown>((resolve, reject) => {
    const alarm = setTimeout(() => {
      requests.delete(id);
      reject(Error("Host did not respond."));
    }, 30000);
    requests.set(id, (message) => {
      clearTimeout(alarm);
      if (message.error) reject(Error(message.error.message));
      else resolve(message.result);
    });
    post({ id, method, params });
  });
}
const say = (text: string) => {
  $("status").textContent = text;
};
function run(action: () => unknown) {
  Promise.resolve()
    .then(action)
    .catch((error) => say(error instanceof Error ? error.message : String(error)));
}
function unpack(answer: Answer) {
  const text = answer.content[0]?.text ?? "";
  if (answer.isError) throw Error(text);
  return JSON.parse(text);
}
async function call(name: Tool, input: object = {}) {
  const video = opened().project.id;
  return (await rpc("tools/call", { name: toolName(name), arguments: { video, ...input } })) as Answer;
}
addEventListener("message", ({ source, data }: MessageEvent<Message | undefined>) => {
  if (source !== parent || data?.jsonrpc !== "2.0") return;
  const { id, method, params } = data;
  const waiting = id !== undefined && requests.get(id);
  if (method === "ui/notifications/tool-result" && params) run(() => show(unpack(params)));
  else if (method === "ui/resource-teardown") {
    clearTimeout(timer);
    document.body.replaceChildren();
    post({ id, result: {} });
  } else if (waiting) {
    requests.delete(id);
    waiting(data);
  }
});
run(async () => {
  await rpc("ui/initialize", {
    appInfo: { name: "Agent Video", version: "0.1.0" },
    protocolVersion: "2026-01-26",
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  });
  post({ method: "ui/notifications/initialized" });
  new ResizeObserver(() =>
    post({ method: "ui/notifications/size-changed", params: { height: document.body.offsetHeight } }),
  ).observe(document.body);
});

const begin = (shot: number) =>
  opened()
    .project.scenes.slice(0, shot)
    .reduce((sum, s) => sum + s.seconds, 0);
/** Moves the playhead, and with it the selected shot. */
function moveTo(t: number) {
  const { scenes } = opened().project;
  time = Math.max(0, Math.min(t, begin(scenes.length) - 0.001));
  index = scenes.findIndex((_, i) => time < begin(i + 1));
}
const nameOf = (s: Video["scenes"][number]) =>
  "text" in s ? s.text : "shape" in s ? s.shape : opened().media.find((m) => m.id === s.asset)?.name;
function select(t: number) {
  moveTo(t);
  const { scenes } = opened().project;
  const shot = scenes[index];
  if (!shot) return;
  input("bar").value = String(time);
  $("clock").textContent = time.toFixed(2) + " s";
  for (const [i, b] of Array.from($("track").children).entries()) b.classList.toggle("active", i === index);
  const title = document.createElement("strong");
  title.textContent = nameOf(shot) ?? "";
  title.style.color = "color" in shot ? shot.color : "white";
  $("display").replaceChildren(title);
  $("display").style.background = "background" in shot ? shot.background : "#111";
  $("caption").hidden = !("text" in shot);
  const draft = drafts.get(index);
  fill("caption", draft?.caption ?? ("text" in shot ? shot.text : ""));
  fill("seconds", draft?.seconds ?? String(shot.seconds));
  enable("back", index > 0);
  enable("next", index < scenes.length - 1);
}
async function preview() {
  clearTimeout(timer);
  const { revision } = opened().project;
  const state: { revision: number; status: string } = unpack(await call("render_status"));
  if (state.revision !== revision) {
    say("A new edit is available. Refresh to load it.");
    return;
  }
  if (state.status === "rendering") {
    say("Rendering…");
    timer = setTimeout(() => run(preview), 2000);
    return;
  }
  if (state.status !== "ready") {
    say(state.status === "failed" ? "Render failed." : "Timeline preview · Render to inspect frames.");
    return;
  }
  const at = time;
  const frame = (await call("inspect_frame", { revision, at })).content.find((c) => c.type === "image");
  if (frame && at === time && opened().project.revision === revision) {
    const image = new Image();
    image.src = "data:image/jpeg;base64," + frame.data;
    $("display").replaceChildren(image);
    say("Rendered frame · " + time.toFixed(2) + " s");
  }
}
/**
 * Takes a newer state of the project. The playhead and what is typed go with their shots. If a typed text would lose
 * its shot, the cut stays as it is until somebody presses Refresh.
 */
function take(now: Opened, { place, isAsked = false }: { place?: Place; isAsked?: boolean } = {}) {
  const old = doc?.project;
  if (old?.id !== now.project.id) {
    doc = now;
    drafts = new Map();
    moveTo(0);
    return;
  }
  if (now.project.revision < old.revision) return;
  const placeOf = place ?? ((shot) => follow(old.scenes, now.project.scenes, shot));
  const moved = new Map<number, Draft>();
  for (const [shot, draft] of drafts) {
    const to = placeOf(shot);
    if (to !== null) moved.set(to, draft);
    else if (!isAsked) {
      doc = { ...now, project: old };
      return;
    }
  }
  const to = placeOf(index);
  const offset = time - begin(index);
  doc = now;
  drafts = moved;
  const isThere = to === null || (time >= begin(to) && time < begin(to + 1));
  moveTo(isThere ? time : Math.min(begin(to) + offset, begin(to + 1) - 0.001));
}
function show(now: Opened, isAsked = false) {
  take(now, { isAsked });
  const { project, comments, role } = opened();
  $("name").textContent = project.title;
  $("rev").textContent = "r" + project.revision;
  input("bar").max = String(begin(project.scenes.length));
  $("track").replaceChildren(
    ...project.scenes.map((s, i) => {
      const b = document.createElement("button");
      b.style.flex = String(s.seconds);
      b.textContent = "text" in s ? s.text : "shape" in s ? s.shape : "Video";
      b.onclick = () => {
        select(begin(i));
        run(preview);
      };
      return b;
    }),
  );
  $("notes").replaceChildren(
    ...comments.map((note) => {
      const p = document.createElement("p");
      p.textContent = (note.resolved ? "✓ " : "") + note.at + "s · " + note.author + " — " + note.body;
      return p;
    }),
  );
  const readonly = role !== "editor" && role !== "owner";
  $("edit").hidden = readonly;
  $("comment").hidden = role === "viewer";
  for (const id of ["back", "next", "split", "render"]) $(id).hidden = readonly;
  select(time);
  return preview();
}

const refresh = async (isAsked = false) => show(unpack(await call("open_video")), isAsked);
/** Changes the selected shot. `place` says where each shot is after that. */
const cut = (operation: Cut, place: Place = (shot) => shot) =>
  run(async () => {
    const before = opened();
    const sent = operation.op === "replace" && drafts.get(index);
    const operations = [{ index, ...operation }];
    const project: Video = unpack(await call("cut_video", { revision: before.project.revision, operations }));
    for (const [shot, draft] of drafts) if (draft === sent) drafts.delete(shot);
    if (opened().project === before.project) take({ ...opened(), project }, { place });
    await refresh();
  });
function move(to: number) {
  const from = index;
  cut({ op: "move", to }, (shot) => (shot === from ? to : shot === to ? from : shot));
}
$("back").onclick = () => move(index - 1);
$("next").onclick = () => move(index + 1);
$("split").onclick = () => {
  const from = index;
  cut({ op: "split", at: time - begin(from) }, (shot) => (shot < from ? shot : shot + 1));
};
input("caption").oninput = () => drafts.set(index, { ...drafts.get(index), caption: input("caption").value });
input("seconds").oninput = () => drafts.set(index, { ...drafts.get(index), seconds: input("seconds").value });
input("bar").oninput = () => select(Number(input("bar").value));
input("bar").onchange = () => run(preview);
function apply(event: Event) {
  event.preventDefault();
  const shot = opened().project.scenes[index];
  if (!shot) return;
  const scene = { ...shot, seconds: Number(input("seconds").value) };
  cut({ op: "replace", scene: "text" in scene ? { ...scene, text: input("caption").value } : scene });
}
$("apply").onclick = apply;
$("edit").onsubmit = apply;
function send(event: Event) {
  event.preventDefault();
  run(async () => {
    const { id, revision } = opened().project;
    const body = input("message").value;
    if (!body.trim()) return;
    await addOnce(id, { revision, at: time, body }, async (note) =>
      unpack(await call("comment_video", note)),
    );
    if (input("message").value === body) input("message").value = "";
    await refresh();
  });
}
$("post").onclick = send;
$("comment").onsubmit = send;
$("refresh").onclick = () => run(() => refresh(true));
$("full").onclick = () => run(() => rpc("ui/open-link", { url: opened().url }));
$("render").onclick = () =>
  run(async () => {
    unpack(await call("start_render", { revision: opened().project.revision }));
    await preview();
  });
