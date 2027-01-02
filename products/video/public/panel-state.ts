/**
 * What the compact editor shows, and what happens next. `update` is the only place that decides: it takes what
 * happened, and gives the new state and what to ask the host. `panel.ts` does the asking and draws the state.
 */
import type { Role } from "@agent-access/client";
import type { comment, Media, operation, Video } from "../src/cut.ts";
import { follow } from "./studio/keep.ts";

export type Opened = {
  readonly project: Video;
  readonly media: readonly Media[];
  readonly comments: readonly (typeof comment.Type)[];
  readonly role: Role;
  readonly url: string;
};
type Shots = Video["scenes"];
type Shot = Shots[number];
type Operation = typeof operation.Encoded;
/** What somebody typed for a shot and did not apply yet. */
export type Draft = { readonly caption?: string; readonly seconds?: string };
/** What our own change does to the places of the shots. */
type Own =
  | { readonly is: "same" }
  | { readonly is: "swapped"; readonly from: number; readonly to: number }
  | { readonly is: "split"; readonly from: number };

export interface Model {
  readonly opened: Opened | null;
  /** The playhead in seconds, and the shot below it. */
  readonly time: number;
  readonly index: number;
  /** By shot. An answer never writes over them. */
  readonly drafts: ReadonlyMap<number, Draft>;
  readonly note: string;
  /** The picture of the film at the playhead, once there is one. */
  readonly picture: string | null;
  readonly status: string;
}
type Cut = {
  readonly do: "cut";
  readonly before: Video;
  readonly operation: Operation;
  readonly own: Own;
  /** The draft that is saved by this. */
  readonly sent?: Draft | undefined;
};
type Frame = {
  readonly do: "frame";
  readonly video: string;
  readonly revision: number;
  readonly at: number;
};
type Comment = {
  readonly do: "comment";
  readonly video: string;
  readonly revision: number;
  readonly at: number;
  readonly body: string;
};
export type Command =
  | { readonly do: "open"; readonly video: string; readonly isAsked: boolean }
  | { readonly do: "status" | "render"; readonly video: string; readonly revision: number }
  /** Asks for the status again in two seconds. */
  | { readonly do: "wait" }
  | { readonly do: "studio"; readonly url: string }
  | Cut
  | Frame
  | Comment;
export type Message =
  | { readonly is: "opened"; readonly now: Opened; readonly isAsked: boolean }
  /** The playhead goes along with a finger, and `looked` is where it stops. */
  | { readonly is: "sought"; readonly time: number }
  | { readonly is: "looked" | "split" | "applied" | "posted" | "render" | "refresh" | "studio" }
  | { readonly is: "chosen"; readonly index: number }
  | { readonly is: "moved"; readonly by: -1 | 1 }
  | { readonly is: "typed"; readonly draft: Draft }
  | { readonly is: "noted"; readonly text: string }
  | { readonly is: "cut"; readonly command: Cut; readonly project: Video }
  | {
      readonly is: "status";
      readonly asked: number;
      readonly revision: number;
      readonly status: string;
    }
  | { readonly is: "framed"; readonly command: Frame; readonly picture: string }
  | { readonly is: "commented"; readonly body: string }
  | { readonly is: "failed"; readonly text: string };
type Next = readonly [Model, readonly Command[]];

export const empty: Model = {
  ...{ opened: null, time: 0, index: 0, drafts: new Map(), note: "", picture: null },
  status: "",
};

/** When a shot begins. */
export const begin = (shots: Shots, shot: number) =>
  shots.slice(0, shot).reduce((sum, { seconds }) => sum + seconds, 0);
/** What the fields of the selected shot hold. */
export function fields({ opened, index, drafts }: Model) {
  const shot = opened?.project.scenes[index];
  if (!shot) return undefined;
  const { caption, seconds } = drafts.get(index) ?? {};
  return {
    caption: caption ?? ("text" in shot ? shot.text : ""),
    seconds: seconds ?? String(shot.seconds),
  };
}

/** Moves the playhead, and with it the selected shot. */
function moveTo(model: Model, to: number): Model {
  const shots = model.opened?.project.scenes ?? [];
  const time = Math.max(0, Math.min(to, begin(shots, shots.length) - 0.001));
  return {
    ...model,
    time,
    index: shots.findIndex((_, i) => time < begin(shots, i + 1)),
    picture: null,
  };
}
/** Where a shot is in the next cut, or null if nobody can say. */
function placeOf(own: Own, shot: number) {
  if (own.is === "split") return shot < own.from ? shot : shot + 1;
  if (own.is === "swapped") return shot === own.from ? own.to : shot === own.to ? own.from : shot;
  return shot;
}
/**
 * Takes a newer state of the project. The playhead and what is typed go with their shots. If a typed text would lose
 * its shot, the cut stays as it is until somebody presses Refresh.
 */
function take(
  model: Model,
  now: Opened,
  { own, isAsked = false }: { own?: Own; isAsked?: boolean },
): Model {
  const old = model.opened?.project;
  if (old?.id !== now.project.id) return moveTo({ ...model, opened: now, drafts: new Map() }, 0);
  if (now.project.revision < old.revision) return model;
  const { scenes } = now.project;
  const place = (shot: number) => (own ? placeOf(own, shot) : follow(old.scenes, scenes, shot));
  const drafts = new Map<number, Draft>();
  for (const [shot, draft] of model.drafts) {
    const to = place(shot);
    if (to !== null) drafts.set(to, draft);
    else if (!isAsked) return { ...model, opened: { ...now, project: old } };
  }
  const { time, index } = model;
  const to = place(index);
  const next = { ...model, opened: now, drafts };
  if (to === null || (time >= begin(scenes, to) && time < begin(scenes, to + 1)))
    return moveTo(next, time);
  const offset = time - begin(old.scenes, index);
  return moveTo(next, Math.min(begin(scenes, to) + offset, begin(scenes, to + 1) - 0.001));
}

const preview = ({ id, revision }: Video): Command => ({ do: "status", video: id, revision });
function cut(model: Model, project: Video, operation: Operation, own: Own = { is: "same" }): Next {
  const sent = operation.op === "replace" ? model.drafts.get(operation.index) : undefined;
  return [model, [{ do: "cut", before: project, operation, own, sent }]];
}
function applied(model: Model, project: Video, shot: Shot): Next {
  const { caption = "", seconds = "" } = fields(model) ?? {};
  const timed = { ...shot, seconds: Number(seconds) };
  const scene = "text" in timed ? { ...timed, text: caption } : timed;
  return cut(model, project, { op: "replace", index: model.index, scene });
}
function shownStatus(model: Model, project: Video, message: Message & { is: "status" }): Next {
  const says = (status: string, ...commands: Command[]): Next => [{ ...model, status }, commands];
  const { asked, revision, status } = message;
  if (revision !== asked) return says("A new edit is available. Refresh to load it.");
  if (status === "rendering") return says("Rendering…", { do: "wait" });
  if (status === "failed") return says("Render failed.");
  if (status !== "ready") return says("Timeline preview · Render to inspect frames.");
  return [model, [{ do: "frame", video: project.id, revision, at: model.time }]];
}

export function update(model: Model, message: Message): Next {
  if (message.is === "opened") {
    const next = take(model, message.now, message);
    return [{ ...next, picture: null }, next.opened ? [preview(next.opened.project)] : []];
  }
  if (message.is === "failed") return [{ ...model, status: message.text }, []];
  if (message.is === "noted") return [{ ...model, note: message.text }, []];
  const { opened, index, time } = model;
  const shot = opened?.project.scenes[index];
  if (!opened || !shot) return [{ ...model, status: "Opening timeline…" }, []];
  const { project } = opened;
  const { id: video, revision, scenes } = project;
  switch (message.is) {
    case "sought":
      return [moveTo(model, message.time), []];
    case "looked":
      return [model, [preview(project)]];
    case "chosen":
      return [moveTo(model, begin(scenes, message.index)), [preview(project)]];
    case "typed": {
      const drafts = new Map(model.drafts).set(index, {
        ...model.drafts.get(index),
        ...message.draft,
      });
      return [{ ...model, drafts }, []];
    }
    case "moved": {
      const to = index + message.by;
      return cut(model, project, { op: "move", index, to }, { is: "swapped", from: index, to });
    }
    case "split": {
      const at = time - begin(scenes, index);
      return cut(model, project, { op: "split", index, at }, { is: "split", from: index });
    }
    case "applied":
      return applied(model, project, shot);
    case "posted": {
      const { note: body } = model;
      return [model, body.trim() ? [{ do: "comment", video, revision, at: time, body }] : []];
    }
    case "render":
      return [model, [{ do: "render", video, revision }]];
    case "refresh":
      return [model, [{ do: "open", video, isAsked: true }]];
    case "studio":
      return [model, [{ do: "studio", url: opened.url }]];
    case "cut": {
      const { before, own, sent } = message.command;
      const drafts = new Map([...model.drafts].filter(([, draft]) => draft !== sent));
      const saved = { ...model, drafts };
      const isOurs = project === before;
      const next = isOurs ? take(saved, { ...opened, project: message.project }, { own }) : saved;
      return [next, [{ do: "open", video, isAsked: false }]];
    }
    case "status":
      return shownStatus(model, project, message);
    case "framed": {
      const { command, picture } = message;
      if (command.at !== time || command.revision !== revision) return [model, []];
      return [{ ...model, picture, status: `Rendered frame · ${time.toFixed(2)} s` }, []];
    }
    case "commented": {
      const note = model.note === message.body ? "" : model.note;
      return [{ ...model, note }, [{ do: "open", video, isAsked: false }]];
    }
  }
}
