/** Decides what follows from what happened. It changes nothing itself: the page does what the commands say. */
import type { Video } from "../../src/cut.ts";
import { edit } from "./edits.ts";
import { follow } from "./keep.ts";
import {
  type Ask,
  type Command,
  type Drafts,
  duration,
  type Message,
  type Model,
  type Own,
  round,
  type Save,
  type Selection,
  selected,
  start,
  typedClip,
} from "./state.ts";

export type Next = readonly [Model, readonly Command[]];

const say = (model: Model, text: string, isError = false): Model => ({
  ...model,
  status: { text, isError },
});
/** A draft with this value, or without one. */
function withDraft<Field extends keyof Drafts>(
  { drafts }: Model,
  field: Field,
  film: string,
  value: string | Record<string, string | number> | undefined,
): Drafts {
  const next = new Map<string, unknown>(drafts[field]);
  if (value === undefined) next.delete(film);
  else next.set(film, value);
  return { ...drafts, [field]: next };
}
/** `sent` was saved. If somebody typed on since, the draft stays. */
const settle = (model: Model, field: keyof Drafts, film: string, sent: unknown): Model =>
  model.drafts[field].get(film) === sent
    ? { ...model, drafts: withDraft(model, field, film, undefined) }
    : model;

/** Asks before the typed properties of the clip are given up. */
const mayLeave = (yes: Message, no?: Message): Command => ({
  ...{ do: "confirm", question: "Discard unapplied changes?" },
  yes: { is: "agreed", to: yes },
  no,
});
const tell = (message: Message): Command => ({ do: "tell", message });

function seek(model: Model, to: number): Next {
  if (!model.opened) return [model, []];
  const length = duration(model.opened.project);
  const playhead = Math.min(Math.max(0, Math.min(length - 0.001, to)), length);
  return [{ ...model, playhead }, [{ do: "seek", time: playhead }]];
}
/** Goes to the selected clip, unless somebody is typing. */
function reveal(model: Model): Next {
  const { opened, selection } = model;
  if (!opened || !selection || typedClip(model)) return [model, []];
  return seek({ ...model, tab: "inspector" }, start(opened.project, selection));
}

/** The clip that is selected now, in a newer cut. */
function followed(
  { selection: now }: Model,
  before: Video,
  after: Video,
  own?: Own,
): Selection | null {
  // Somebody may have selected another clip while the change was on its way.
  const isOwn = own && own.was === now;
  const selection = isOwn ? own.next : now;
  if (!selection) return null;
  const { track } = selection;
  const index = follow((isOwn ? own.project : before)[track], after[track], selection.index);
  return index === null ? null : { track, index };
}
/** Shows the newest cut of a film, if somebody still wants to see it. */
function read(model: Model, message: Message & { is: "read" }): Next {
  const { video, now, own } = message;
  if (model.wanted !== video) return [model, []];
  const before = model.opened?.project;
  let next: Model;
  let isLost = false;
  if (before?.id === video) {
    if (now.project.revision < before.revision) return [model, []];
    const selection = followed(model, before, now.project, own);
    if (!selection && typedClip(model))
      return [say(model, "New revision available. Reload before editing.", true), []];
    isLost = model.selection !== null && selection === null;
    next = { ...model, selection };
  } else {
    if (typedClip(model)) return [model, [mayLeave(message, { is: "kept" })]];
    next = {
      ...model,
      playhead: 0,
      selection: { track: "scenes", index: 0 },
      tab: "inspector",
      versions: [],
    };
  }
  const { project } = now;
  // A cut that became shorter takes the playhead along.
  const playhead = Math.min(next.playhead, duration(project));
  return [
    { ...next, opened: now, playhead, isBehind: false },
    [
      { do: "address", project },
      ...([{ do: "player" }, { do: "library" }, { do: "status", video }] as const),
      ...(next.tab === "history" ? [{ do: "history", video } as const] : []),
      tell({ is: "shown", isLost }),
    ],
  ];
}

/** Asks for the newest cut of the film that is open. */
const load = (video: string, own?: Own): Command => ({ do: "read", video, own });
function status(model: Model, message: Message & { is: "status" }): Next {
  const { video, revision, isTitling } = message;
  const { opened } = model;
  if (opened?.project.id !== video) return [model, []];
  if (opened.project.revision !== revision) {
    if (typedClip(model) || isTitling || model.isPlaying || model.isBusy)
      return [say(model, "New revision available. Reload before editing.", true), []];
    return [model, [load(video)]];
  }
  const next = { ...model, render: message.status };
  if (message.status === "failed")
    return [say(next, "Render failed. Check server logs, then retry.", true), []];
  const isReady = message.status === "ready" && model.status.text.startsWith("Rendering");
  return [isReady ? say(next, "Export ready · Download MP4") : next, []];
}
function saved(model: Model, { command, project }: Message & { is: "saved" }): Next {
  const { video, sent, was, next, isRemoval } = command;
  const settled = sent ? settle(model, sent.field, video, sent.draft) : model;
  const own = next && { project, was, next };
  const selection = isRemoval ? null : settled.selection;
  return [{ ...settled, selection, isBehind: true }, [load(video, own)]];
}

/** What a click asks for. An answer in words is why it cannot be done. */
function act(model: Model, ask: Ask): Next | string {
  const { opened } = model;
  if (ask.is === "start") return [model, [{ do: "start", video: ask.video }]];
  if (ask.is === "agents") return [model, [{ do: "agents" }]];
  if (ask.is === "create") return [model, [{ do: "create", body: ask.body }]];
  if (ask.is === "open") {
    if (typedClip(model)) return [model, [mayLeave({ is: "ask", ask })]];
    return [{ ...model, wanted: ask.video }, [load(ask.video)]];
  }
  if (ask.is === "reload" && !opened) return [model, []];
  if (ask.is === "upload" && !(opened?.role === "editor" || opened?.role === "owner"))
    return "Open an editable project first.";
  if ((ask.is === "duplicate" || ask.is === "remove") && !selected(model))
    return "Nothing is selected. Select a clip first.";
  if (!opened)
    return ask.is === "split" || ask.is === "add" ? [model, []] : "Open a project first.";
  const { id: video, revision, title } = opened.project;
  switch (ask.is) {
    case "reload":
      return typedClip(model) ? [model, [mayLeave({ is: "ask", ask })]] : [model, [load(video)]];
    case "upload": {
      const files = ask.files.flatMap((file): Command[] => [
        tell({ is: "said", text: `Importing ${file.name}…` }),
        { do: "upload", video, file },
      ]);
      const text = "Media imported. Select a file to add it to the timeline.";
      return [model, [...files, tell({ is: "said", text })]];
    }
    case "save subtitles":
      return [model, [{ do: "export subtitles", video, title }]];
    case "post": {
      const note = {
        at: round(model.playhead),
        revision,
        body: model.drafts.note.get(video) ?? "",
      };
      const after = tell({ is: "said", text: "Comment saved" });
      return [model, [{ do: "comment", video, note }, { do: "comments", video }, after]];
    }
    case "resolve": {
      const { comment, resolved } = ask;
      return [
        model,
        [
          { do: "resolve", video, comment, resolved },
          { do: "comments", video },
        ],
      ];
    }
    case "export": {
      if (typedClip(model)) return "Apply your changes before exporting.";
      if (model.render === "ready") {
        const address = `/api/videos/${video}/exports/${revision}`;
        return [model, [{ do: "download", name: `${title}.mp4`, address }]];
      }
      const after = tell({ is: "said", text: `Rendering revision ${revision}` });
      return [model, [{ do: "render", video, revision }, { do: "status", video }, after]];
    }
    default:
      return edit(model, opened.project, ask, mayLeave);
  }
}
/** Does what was asked, or says why not. */
function answered(model: Model, ask: Ask): Next {
  const next = act(model, ask);
  return typeof next === "string" ? [say(model, next, true), []] : next;
}
/** After the last command of a click. What waited begins. */
function done(model: Model, problem?: string): Next {
  const [first, ...waiting] = model.waiting;
  // A film that could not be opened is not wanted any more.
  const wanted = problem === undefined ? model.wanted : model.opened?.project.id;
  const next = { ...model, waiting, wanted, isBusy: false, isBehind: false };
  const said = problem === undefined ? next : say(next, problem, true);
  return [said, first ? [tell({ is: "ask", ask: first })] : []];
}
function tick(model: Model): Next {
  const { opened, isBusy, isChecking, tab } = model;
  if (!opened || isBusy || isChecking) return [model, []];
  const video = opened.project.id;
  const comments: Command[] = tab === "comments" ? [{ do: "comments", video }] : [];
  return [
    { ...model, isChecking: true },
    [{ do: "status", video }, ...comments, tell({ is: "checked", video })],
  ];
}
function checked(model: Model, { video, problem }: Message & { is: "checked" }): Next {
  const next = { ...model, isChecking: false };
  if (!problem || model.wanted !== video) return [next, []];
  if (problem.status === 403 || problem.status === 404) return [next, [{ do: "leave" }]];
  return [say(next, problem.text, true), []];
}

export function update(model: Model, message: Message): Next {
  const { opened } = model;
  const film = opened?.project.id;
  switch (message.is) {
    case "ask": {
      if (!model.isBusy) return answered({ ...model, isBusy: true }, message.ask);
      return [message.canWait ? { ...model, waiting: [...model.waiting, message.ask] } : model, []];
    }
    case "agreed": {
      const free = film ? { ...model, drafts: withDraft(model, "clip", film, undefined) } : model;
      const { to } = message;
      // It is a part of what the person asked for, which keeps the page busy already.
      return to.is === "ask" ? answered(free, to.ask) : update(free, to);
    }
    case "kept":
      return [{ ...model, wanted: film }, []];
    case "done":
      return done(model, message.problem);
    case "said":
      return [say(model, message.text, message.isError), []];
    case "started": {
      const next = { ...model, me: message.me };
      return [next, [{ do: "library" }, tell({ is: "first", video: message.video })]];
    }
    case "first": {
      const video = message.video || model.library[0]?.id;
      if (!video || !/^[a-f0-9-]{36}$/.test(video)) return [say(model, "Workspace ready"), []];
      return [{ ...model, wanted: video }, [load(video)]];
    }
    case "library":
      return [{ ...model, library: message.videos }, []];
    case "read":
      return read(model, message);
    case "shown": {
      const lost =
        "The cut changed. Your clip is gone, or cannot be told from an equal one. Select it again.";
      const text = `Saved to workspace · ${opened?.project.scenes.length ?? 0} shots`;
      return [say(model, message.isLost ? lost : text), []];
    }
    case "saved":
      return saved(model, message);
    case "reveal":
      return reveal(model);
    case "created":
      return [
        { ...model, wanted: message.video },
        [{ do: "dialog", isOpen: false }, load(message.video)],
      ];
    case "replace":
      return [model, [{ do: "text", file: message.file }]];
    case "text": {
      if (!opened) return [model, []];
      const { id: video, revision } = opened.project;
      const command: Save = {
        ...{ do: "save", video, route: "/subtitles", body: { revision, text: message.text } },
        ...{ was: model.selection, next: { track: "subtitles", index: 0 } },
      };
      return [model, [command, tell({ is: "reveal" })]];
    }
    case "uploaded": {
      const { media } = message;
      if (!opened || film !== message.video || opened.media.some(({ id }) => id === media.id))
        return [model, []];
      return [{ ...model, opened: { ...opened, media: [...opened.media, media] } }, []];
    }
    case "commented":
      return [settle(model, "note", message.video, message.body), []];
    case "comments": {
      const { comments, video } = message;
      return [opened && film === video ? { ...model, opened: { ...opened, comments } } : model, []];
    }
    case "history":
      return [film === message.video ? { ...model, versions: message.versions } : model, []];
    case "status":
      return status(model, message);
    case "tick":
      return tick(model);
    case "checked":
      return checked(model, message);
    case "tab": {
      const { tab } = message;
      return [{ ...model, tab }, tab === "history" && film ? [{ do: "history", video: film }] : []];
    }
    case "typed": {
      if (!film) return [model, []];
      const typed = { ...model.drafts.clip.get(film), [message.name]: message.value };
      return [{ ...model, drafts: withDraft(model, "clip", film, typed) }, []];
    }
    case "titled":
      return [
        film ? { ...model, drafts: withDraft(model, "title", film, message.text) } : model,
        [],
      ];
    case "noted":
      return [
        film
          ? { ...model, drafts: withDraft(model, "note", film, message.text || undefined) }
          : model,
        [],
      ];
    case "sought":
      return seek(model, message.time);
    case "stepped":
      return seek(model, model.playhead + message.frames / 24);
    case "played": {
      if (!opened) return [model, []];
      const playhead = Math.min(Math.max(0, message.time), duration(opened.project));
      return [{ ...model, playhead }, []];
    }
    case "playing":
      return [{ ...model, isPlaying: message.now }, []];
    case "toggle": {
      if (!opened) return [model, []];
      const isOver = !model.isPlaying && model.playhead >= duration(opened.project) - 0.01;
      const [next, commands] = isOver ? seek(model, 0) : [model, []];
      return [next, [...commands, { do: "toggle" }]];
    }
    case "new":
      if (typedClip(model)) return [model, [mayLeave(message)]];
      return [model, [{ do: "dialog", isOpen: true }]];
    case "import subtitles":
      return [model, [typedClip(model) ? mayLeave(message) : { do: "pick subtitles" }]];
    case "source":
      return [
        model,
        film ? [{ do: "download", name: "", address: `/api/videos/${film}/source` }] : [],
      ];
    case "zoomed":
      return [{ ...model, zoom: Math.min(8, Math.max(1, message.to)) }, []];
  }
}
