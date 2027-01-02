/**
 * The compact editor beside a chat, as an MCP App. It runs in a sandbox and speaks only to its host. It draws the
 * state, tells it what happened, and does what it asks for. The decisions are in `panel-state.ts`.
 */
import { toolName } from "@miso-agent-stack/product/panel";
import type { Video } from "../src/cut.ts";
import {
  begin,
  type Command,
  empty,
  fields,
  type Message,
  type Model,
  type Opened,
  update,
} from "./panel-state.ts";
import { addOnce } from "./studio/keep.ts";

/** The tools that the panel calls, and the part of their answers that it uses. */
type Answers = {
  cut_video: Video;
  comment_video: unknown;
  inspect_frame: unknown;
  open_video: Opened;
  render_status: { revision: number; status: string };
  start_render: unknown;
};
type Tool = keyof Answers;
type Answer = { isError?: boolean; content: { type: string; text?: string; data?: string }[] };
type Sent = {
  jsonrpc?: string;
  id?: number;
  method?: string;
  params?: Answer;
  result?: unknown;
  error?: { message: string };
};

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

let last = 0;
const requests = new Map<number, (answer: Sent) => void>();
const post = (sent: object) => parent.postMessage({ jsonrpc: "2.0", ...sent }, "*");
function rpc(method: string, params: object) {
  const id = ++last;
  return new Promise<unknown>((resolve, reject) => {
    const alarm = setTimeout(() => {
      requests.delete(id);
      reject(Error("Host did not respond."));
    }, 30000);
    requests.set(id, (answer) => {
      clearTimeout(alarm);
      if (answer.error) reject(Error(answer.error.message));
      else resolve(answer.result);
    });
    post({ id, method, params });
  });
}
const isAnswer = (given: unknown): given is Answer =>
  typeof given === "object" && given !== null && "content" in given && Array.isArray(given.content);
async function call(name: Tool, given: object) {
  const answer = await rpc("tools/call", { name: toolName(name), arguments: given });
  if (!isAnswer(answer)) throw Error("The chat app gave no answer of the tool.");
  return answer;
}
function unpack<Name extends Tool>(answer: Answer) {
  const text = answer.content[0]?.text ?? "";
  if (answer.isError) throw Error(text);
  const said: unknown = JSON.parse(text);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The server that made this page also made the answer.
  return said as Answers[Name];
}
const ask = async <Name extends Tool>(name: Name, given: object) =>
  unpack<Name>(await call(name, given));

let model = empty;
let timer: ReturnType<typeof setTimeout> | undefined;
function tell(message: Message) {
  const before = model;
  const [next, commands] = update(model, message);
  model = next;
  draw(model, before);
  for (const command of commands) attempt(() => perform(command));
}
/** What goes wrong stands in the status line. */
function attempt(work: () => unknown) {
  Promise.resolve()
    .then(work)
    .catch((error) =>
      tell({ is: "failed", text: error instanceof Error ? error.message : String(error) }),
    );
}
async function perform(command: Command) {
  switch (command.do) {
    case "open": {
      const now = await ask("open_video", { video: command.video });
      return tell({ is: "opened", now, isAsked: command.isAsked });
    }
    case "status": {
      const { video, revision: asked } = command;
      clearTimeout(timer);
      const { revision, status } = await ask("render_status", { video });
      return tell({ is: "status", asked, revision, status });
    }
    case "wait":
      clearTimeout(timer);
      timer = setTimeout(() => tell({ is: "looked" }), 2000);
      return;
    case "frame": {
      const { do: _, ...given } = command;
      const found = (await call("inspect_frame", given)).content.find(
        ({ type }) => type === "image",
      );
      return (
        found && tell({ is: "framed", command, picture: "data:image/jpeg;base64," + found.data })
      );
    }
    case "cut": {
      const { before, operation } = command;
      const given = { video: before.id, revision: before.revision, operations: [operation] };
      const project = await ask("cut_video", given);
      return tell({ is: "cut", command, project });
    }
    case "comment": {
      const { do: _, video, ...note } = command;
      await addOnce(video, note, (once) => ask("comment_video", { video, ...once }));
      return tell({ is: "commented", body: note.body });
    }
    case "render": {
      const { video, revision } = command;
      await ask("start_render", { video, revision });
      return tell({ is: "looked" });
    }
    case "studio":
      return rpc("ui/open-link", { url: command.url });
  }
}

addEventListener("message", ({ source, data }: MessageEvent<Sent | undefined>) => {
  if (source !== parent || data?.jsonrpc !== "2.0") return;
  const { id, method, params } = data;
  const waiting = id !== undefined && requests.get(id);
  if (method === "ui/notifications/tool-result" && params)
    attempt(() => tell({ is: "opened", now: unpack<"open_video">(params), isAsked: false }));
  else if (method === "ui/resource-teardown") {
    clearTimeout(timer);
    document.body.replaceChildren();
    post({ id, result: {} });
  } else if (waiting) {
    requests.delete(id);
    waiting(data);
  }
});
attempt(async () => {
  await rpc("ui/initialize", {
    appInfo: { name: "Agent Video", version: "0.1.0" },
    protocolVersion: "2026-01-26",
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
  });
  post({ method: "ui/notifications/initialized" });
  new ResizeObserver(() =>
    post({
      method: "ui/notifications/size-changed",
      params: { height: document.body.offsetHeight },
    }),
  ).observe(document.body);
});

function draw(now: Model, before: Model) {
  $("status").textContent = now.status;
  fill("message", now.note);
  const { opened } = now;
  if (!opened) return;
  if (opened !== before.opened) drawProject(now);
  const { index, picture, time } = now;
  const isMoved = index !== before.index || opened !== before.opened;
  if (isMoved || picture !== before.picture) drawDisplay(now);
  if (isMoved)
    for (const [i, b] of [...$("track").children].entries())
      b.classList.toggle("active", i === index);
  input("bar").value = String(time);
  $("clock").textContent = time.toFixed(2) + " s";
  const { caption = "", seconds = "" } = fields(now) ?? {};
  fill("caption", caption);
  fill("seconds", seconds);
  enable("back", index > 0);
  enable("next", index < opened.project.scenes.length - 1);
}
function drawProject({ opened, index }: Model) {
  if (!opened) return;
  const { project, comments, role } = opened;
  const { scenes } = project;
  $("name").textContent = project.title;
  $("rev").textContent = "r" + project.revision;
  input("bar").max = String(begin(scenes, scenes.length));
  $("track").replaceChildren(
    ...scenes.map((shot, i) => {
      const b = document.createElement("button");
      b.style.flex = String(shot.seconds);
      b.textContent = "text" in shot ? shot.text : "shape" in shot ? shot.shape : "Video";
      b.classList.toggle("active", i === index);
      b.onclick = () => tell({ is: "chosen", index: i });
      return b;
    }),
  );
  $("notes").replaceChildren(
    ...comments.map((note) => {
      const p = document.createElement("p");
      p.textContent = `${note.resolved ? "✓ " : ""}${note.at}s · ${note.author} — ${note.body}`;
      return p;
    }),
  );
  const isReader = role !== "editor" && role !== "owner";
  $("edit").hidden = isReader;
  $("comment").hidden = role === "viewer";
  for (const id of ["back", "next", "split", "render"]) $(id).hidden = isReader;
}
function drawDisplay({ opened, index, picture }: Model) {
  const shot = opened?.project.scenes[index];
  if (!opened || !shot) return;
  $("caption").hidden = !("text" in shot);
  $("display").style.background = "background" in shot ? shot.background : "#111";
  if (picture) {
    const image = new Image();
    image.src = picture;
    return $("display").replaceChildren(image);
  }
  const title = document.createElement("strong");
  const file = "asset" in shot ? opened.media.find(({ id }) => id === shot.asset)?.name : undefined;
  title.textContent = "text" in shot ? shot.text : "shape" in shot ? shot.shape : (file ?? "");
  title.style.color = "color" in shot ? shot.color : "white";
  $("display").replaceChildren(title);
}

$("back").onclick = () => tell({ is: "moved", by: -1 });
$("next").onclick = () => tell({ is: "moved", by: 1 });
$("split").onclick = () => tell({ is: "split" });
input("caption").oninput = () => tell({ is: "typed", draft: { caption: input("caption").value } });
input("seconds").oninput = () => tell({ is: "typed", draft: { seconds: input("seconds").value } });
input("message").oninput = () => tell({ is: "noted", text: input("message").value });
input("bar").oninput = () => tell({ is: "sought", time: Number(input("bar").value) });
input("bar").onchange = () => tell({ is: "looked" });
for (const [button, form, is] of [
  ["apply", "edit", "applied"],
  ["post", "comment", "posted"],
] as const) {
  $(button).onclick = () => tell({ is });
  $(form).onsubmit = (event) => {
    event.preventDefault();
    tell({ is });
  };
}
$("refresh").onclick = () => tell({ is: "refresh" });
$("full").onclick = () => tell({ is: "studio" });
$("render").onclick = () => tell({ is: "render" });
