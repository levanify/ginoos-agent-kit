/** Studio: says what happened, does what `update.ts` answers, and connects the buttons of studio.html. */
import * as api from "./api.ts";
import { connectAgent } from "./connect.ts";
import { $, dialog, download, input, select } from "./dom.ts";
import { draw, showDialog } from "./draw.ts";
import { addOnce } from "./keep.ts";
import { sendMedia } from "./media.ts";
import * as player from "./player.ts";
import {
  type Ask,
  type Command,
  duration,
  empty,
  isUnsaved,
  type Message,
  type Tab,
} from "./state.ts";
import { cursor } from "./timeline.ts";
import { update } from "./update.ts";

let model = empty;
/** Ends when everything that follows is done, one thing after the other, or at the first that fails. */
async function tell(message: Message) {
  const before = model;
  const [next, commands] = update(model, message);
  model = next;
  draw(model, before, say);
  for (const command of commands) await perform(command);
}
function reason(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  if (api.statusOf(error) !== 401) return text;
  if (isUnsaved(model)) return "Sign in again in another tab. What you typed is still here.";
  location.reload();
  return text;
}
/** Does what a click asks for, and says when it is over or why it is not done. */
async function attempt(message: Message) {
  // It waits, or does nothing. Whatever is being done now says when it is over.
  if (model.isBusy) return tell(message);
  let problem: string | undefined;
  try {
    await tell(message);
  } catch (error) {
    problem = reason(error);
  }
  return tell({ is: "done", problem });
}
function say(message: Message) {
  if (message.is === "ask") void attempt(message);
  else tell(message).catch((error) => tell({ is: "said", text: reason(error), isError: true }));
}
const ask = (ask: Ask, canWait = false) => say({ is: "ask", ask, canWait });

async function perform(command: Command): Promise<void> {
  switch (command.do) {
    case "tell":
      return command.message.is === "ask" ? attempt(command.message) : tell(command.message);
    case "confirm": {
      const next = confirm(command.question) ? command.yes : command.no;
      return next && tell(next);
    }
    case "start":
      return tell({ is: "started", me: await api.me(), video: command.video });
    case "read": {
      const { video, own } = command;
      return tell({ is: "read", video, own, now: await api.read(video, "/open") });
    }
    case "save": {
      const { video, route, body } = command;
      return tell({ is: "saved", command, project: await api.edit(video, route, body) });
    }
    case "library":
      return tell({ is: "library", videos: (await api.projects()).videos });
    case "history": {
      const { video } = command;
      return tell({ is: "history", video, versions: (await api.read(video, "/history")).versions });
    }
    case "comments": {
      const { video } = command;
      return tell({
        is: "comments",
        video,
        comments: (await api.read(video, "/comments")).comments,
      });
    }
    case "status": {
      const { video } = command;
      const { revision, status } = await api.read(video, "/status");
      const isTitling = document.activeElement === $("title");
      return tell({ is: "status", video, revision, status, isTitling });
    }
    case "create": {
      const organization = select("organization").value;
      const made = await addOnce(organization, command.body, (body) =>
        api.createVideo(body, organization),
      );
      return tell({ is: "created", video: made.id });
    }
    case "comment": {
      const { video, note } = command;
      await addOnce(video, note, (body) => api.change(video, "/comments", body));
      return tell({ is: "commented", video, body: note.body });
    }
    case "resolve": {
      const { video, comment, resolved } = command;
      await api.change(video, "/resolve", { comment, resolved });
      return;
    }
    case "render":
      await api.change(command.video, "/jobs", { revision: command.revision });
      return;
    case "upload": {
      const { video, file } = command;
      return tell({ is: "uploaded", video, media: await sendMedia(video, file) });
    }
    case "text":
      return tell({ is: "text", text: await command.file.text() });
    case "export subtitles": {
      const { text } = await api.read(command.video, "/subtitles");
      const address = URL.createObjectURL(new Blob([text], { type: "application/x-subrip" }));
      download(command.title + ".srt", address);
      setTimeout(() => URL.revokeObjectURL(address), 30000);
      return;
    }
    case "download":
      return download(command.name, command.address);
    case "address":
      return history.replaceState(null, "", "#" + command.project.id);
    case "player":
      return model.opened
        ? player.load(model.opened.project, () => model.playhead, say)
        : undefined;
    case "seek":
      return player.seek(command.time);
    case "toggle":
      return player.toggle(model.isPlaying);
    case "dialog":
      return showDialog(command.isOpen);
    case "agents":
      return connectAgent();
    case "pick subtitles":
      return $("subtitleFile").click();
    case "leave":
      return location.replace("/studio");
  }
}

const SAMPLE = {
  title: "Orbit studies",
  scenes: [
    { shape: "knot", color: "#ac93ff", background: "#110d25", seconds: 4, turns: 0.5 },
    {
      shape: "icosahedron",
      color: "#62e4c5",
      background: "#092421",
      seconds: 3,
      transition: "zoom",
    },
    { text: "Forms in motion", background: "#2a2050", seconds: 3, transition: "fade" },
  ],
  overlays: [{ text: "01   /   Orbital study", start: 0, seconds: 3.7, size: 36 }],
};
const onClick = (all: Readonly<Record<string, () => void>>) => {
  for (const [id, then] of Object.entries(all)) $(id).onclick = then;
};
onClick({
  new: () => say({ is: "new" }),
  blank: () => say({ is: "new" }),
  example: () => ask({ is: "create", body: SAMPLE }),
  cancel: () => showDialog(false),
  connect: () => ask({ is: "agents" }),
  reload: () => ask({ is: "reload" }),
  source: () => say({ is: "source" }),
  export: () => ask({ is: "export" }),
  importSubs: () => say({ is: "import subtitles" }),
  saveSubs: () => ask({ is: "save subtitles" }),
  play: () => say({ is: "toggle" }),
  next: () => say({ is: "stepped", frames: 1 }),
  prev: () => say({ is: "stepped", frames: -1 }),
  zoomIn: () => say({ is: "zoomed", to: model.zoom + 0.5 }),
  zoomOut: () => say({ is: "zoomed", to: model.zoom - 0.5 }),
  split: () => ask({ is: "split" }),
  duplicate: () => ask({ is: "duplicate" }),
  remove: () => ask({ is: "remove" }),
  addText: () =>
    ask({
      is: "add",
      track: "scenes",
      clip: { text: "New title", seconds: 3, background: "#302659" },
    }),
  addShape: () =>
    ask({
      ...{ is: "add", track: "scenes" },
      clip: { shape: "knot", seconds: 4, color: "#a899ff", background: "#13122a" },
    }),
  addOverlay: () =>
    ask({ is: "add", track: "overlays", clip: { text: "New caption", seconds: 2 } }),
  addCue: () => ask({ is: "add", track: "subtitles", clip: { text: "New subtitle", seconds: 2 } }),
});
const isTab = (name: string | undefined): name is Tab =>
  name === "inspector" || name === "comments" || name === "history";
for (const b of document.querySelectorAll<HTMLElement>("[data-tab]"))
  b.onclick = () => {
    const { tab } = b.dataset;
    if (isTab(tab)) say({ is: "tab", tab });
  };
$("setup").onsubmit = (event) => {
  event.preventDefault();
  ask({ is: "create", body: { title: input("projectName").value } });
};
$("comment").onsubmit = (event) => {
  event.preventDefault();
  ask({ is: "post" });
};
select("library").onchange = () => {
  const video = select("library").value;
  if (video) ask({ is: "open", video }, true);
  else say({ is: "said", ...{ text: model.status.text, isError: model.status.isError } });
};
input("title").oninput = () => say({ is: "titled", text: input("title").value });
input("title").onblur = () => {
  const video = model.opened?.project.id;
  if (video && model.drafts.title.has(video)) ask({ is: "rename", video }, true);
};
input("title").onkeydown = (event) => {
  if (event.key === "Enter") input("title").blur();
};
$("note").oninput = () => say({ is: "noted", text: $("note", HTMLTextAreaElement).value });
input("zoom").oninput = () => say({ is: "zoomed", to: Number(input("zoom").value) });
input("subtitleFile").onchange = () => {
  const file = input("subtitleFile").files?.[0];
  if (file) ask({ is: "subtitles", file });
  input("subtitleFile").value = "";
};
input("upload").onchange = () => {
  const files = Array.from(input("upload").files ?? []);
  input("upload").value = "";
  ask({ is: "upload", files });
};
$("drop").ondragover = (event) => event.preventDefault();
$("drop").ondrop = (event) => {
  event.preventDefault();
  ask({ is: "upload", files: Array.from(event.dataTransfer?.files ?? []) });
};
const seekTo = (event: MouseEvent) => {
  if (model.opened) say({ is: "sought", time: cursor(event, duration(model.opened.project)) });
};
$("ruler").onpointerdown = (event) => {
  if (!model.opened) return;
  $("ruler").setPointerCapture(event.pointerId);
  seekTo(event);
};
$("ruler").onpointermove = (event) => {
  if (event.buttons) seekTo(event);
};
addEventListener("keydown", (event) => {
  const isTyping =
    event.target instanceof Element && event.target.matches("input,select,textarea,button");
  if (!model.opened || isTyping || event.metaKey || event.ctrlKey || dialog("create").open) return;
  if (event.key === " ") {
    event.preventDefault();
    say({ is: "toggle" });
  }
  if (event.key.toLowerCase() === "s") ask({ is: "split" });
  if (event.key === "ArrowRight") say({ is: "stepped", frames: 1 });
  if (event.key === "ArrowLeft") say({ is: "stepped", frames: -1 });
});
addEventListener("beforeunload", (event) => {
  if (isUnsaved(model)) event.preventDefault();
});

async function look() {
  const video = model.opened?.project.id;
  if (!video || document.hidden || model.isChecking) return;
  try {
    await tell({ is: "tick" });
  } catch (error) {
    await tell({
      is: "checked",
      video,
      problem: { text: reason(error), status: api.statusOf(error) },
    });
  }
}
setInterval(() => void look(), 3000);
ask({ is: "start", video: location.hash.slice(1) });
