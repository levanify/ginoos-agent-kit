/** What Studio shows, what can happen to it, and what it can ask for. `update.ts` decides what follows from what. */
import type { Role } from "@agent-access/client";
import type { Cut, comment, Media, savedVersion, summary, Video } from "../../src/cut.ts";

export type Track = "scenes" | "audio" | "overlays" | "subtitles";
export type Clip = Cut[Track][number];
/** The place of a clip in the cut that the page shows. */
export type Selection = { readonly track: Track; readonly index: number };
export type Comment = typeof comment.Type;
export type Summary = typeof summary.Type;
export type Version = typeof savedVersion.Type;
export type Opened = {
  readonly project: Video;
  readonly media: readonly Media[];
  readonly comments: readonly Comment[];
  readonly role: Role;
};
export type Render = "unrendered" | "rendering" | "ready" | "failed";
export type Me = {
  readonly name: string;
  readonly mode: "access" | "me" | "host";
  readonly organizations: readonly { readonly id: string; readonly name: string }[];
};
export type Tab = "inspector" | "comments" | "history";
export type Value = string | number;
/** The changed properties of the selected clip. */
export type Typed = Readonly<Record<string, Value>>;
/** A clip that is not on the timeline yet, or not saved with these fields. */
export type Loose = Readonly<Record<string, Value>> & { readonly seconds: number };

/**
 * What somebody typed and what is not saved yet, for each film. An answer of the server never writes over it. Only
 * saving it takes it away, or the person.
 */
export type Drafts = {
  readonly title: ReadonlyMap<string, string>;
  readonly note: ReadonlyMap<string, string>;
  readonly clip: ReadonlyMap<string, Typed>;
};
export interface Model {
  readonly me: Me | null;
  readonly library: readonly Summary[];
  readonly opened: Opened | null;
  /** The film that somebody asked for last. An answer about another one is too late. */
  readonly wanted: string | undefined;
  readonly playhead: number;
  readonly isPlaying: boolean;
  readonly selection: Selection | null;
  readonly drafts: Drafts;
  readonly render: Render;
  readonly versions: readonly Version[];
  readonly tab: Tab;
  readonly zoom: number;
  /** While a click is being worked on, another one does nothing. What must not get lost waits for its turn. */
  readonly isBusy: boolean;
  readonly waiting: readonly Ask[];
  /** Our change is saved, and the page still shows the cut from before it. */
  readonly isBehind: boolean;
  /** Looks at the server every few seconds, one look at a time. */
  readonly isChecking: boolean;
  readonly status: { readonly text: string; readonly isError: boolean };
}

/** Tells the state what happened. */
export type Tell = (message: Message) => void;

/** Our own change: the cut that it made, what was selected before it, and what to select in the new cut. */
export type Own = {
  readonly project: Video;
  readonly was: Selection | null;
  readonly next: Selection;
};
export type Route = "/edits" | "/cuts" | "/subtitles" | "/restore";
/** A draft that a change saves. If somebody types on meanwhile, it stays. */
export type Sent =
  | { readonly field: "title"; readonly draft: string }
  | { readonly field: "clip"; readonly draft: Typed };
export type Save = {
  readonly do: "save";
  readonly video: string;
  readonly route: Route;
  readonly body: { readonly revision: number; readonly [change: string]: unknown };
  readonly was: Selection | null;
  readonly next?: Selection | undefined;
  readonly sent?: Sent | undefined;
  /** What was selected is gone with this change. */
  readonly isRemoval?: boolean | undefined;
};
export type Command =
  | Save
  | { readonly do: "start"; readonly video: string }
  | { readonly do: "read"; readonly video: string; readonly own?: Own | undefined }
  | { readonly do: "library" | "leave" | "player" | "toggle" | "pick subtitles" | "agents" }
  | { readonly do: "history" | "comments" | "status"; readonly video: string }
  | { readonly do: "create"; readonly body: Readonly<Record<string, unknown>> }
  | { readonly do: "dialog"; readonly isOpen: boolean }
  | { readonly do: "address"; readonly project: Video }
  | { readonly do: "seek"; readonly time: number }
  | {
      readonly do: "comment";
      readonly video: string;
      readonly note: { at: number; revision: number; body: string };
    }
  | {
      readonly do: "resolve";
      readonly video: string;
      readonly comment: string;
      readonly resolved: boolean;
    }
  | { readonly do: "render"; readonly video: string; readonly revision: number }
  | { readonly do: "upload"; readonly video: string; readonly file: File }
  | { readonly do: "text"; readonly file: File }
  | { readonly do: "export subtitles"; readonly video: string; readonly title: string }
  | { readonly do: "download"; readonly name: string; readonly address: string }
  /** Asks the person. `yes` is what follows if they agree, and `no` if they do not. */
  | {
      readonly do: "confirm";
      readonly question: string;
      readonly yes: Message;
      readonly no?: Message | undefined;
    }
  /** What follows when everything before it is done. */
  | { readonly do: "tell"; readonly message: Message };

type Named<Name> = Name extends string ? { readonly is: Name } : never;
/** What a person asks for with a click, one at a time. */
export type Ask =
  | { readonly is: "chosen"; readonly selection: Selection }
  | { readonly is: "dropped"; readonly selection: Selection; readonly at: number }
  /** Reads who somebody is and which films there are, and opens one. */
  | { readonly is: "start"; readonly video: string }
  | Named<"applied" | "split" | "duplicate" | "remove">
  | Named<"reload" | "export" | "post" | "agents" | "save subtitles">
  | { readonly is: "open"; readonly video: string }
  | { readonly is: "rename"; readonly video: string }
  | { readonly is: "add"; readonly track: Track; readonly clip: Loose }
  | { readonly is: "subtitles"; readonly file: File }
  | { readonly is: "upload"; readonly files: readonly File[] }
  | { readonly is: "create"; readonly body: Readonly<Record<string, unknown>> }
  | { readonly is: "resolve"; readonly comment: string; readonly resolved: boolean }
  | { readonly is: "restore"; readonly from: number };
export type Message =
  | { readonly is: "ask"; readonly ask: Ask; readonly canWait?: boolean }
  /** The same after "Discard unapplied changes?". */
  | { readonly is: "agreed"; readonly to: Message }
  | { readonly is: "kept" }
  | { readonly is: "done"; readonly problem?: string | undefined }
  | { readonly is: "said"; readonly text: string; readonly isError?: boolean }
  | { readonly is: "started"; readonly me: Me; readonly video: string }
  /** The film of the address, or else the last one that somebody worked on. */
  | { readonly is: "first"; readonly video: string }
  | { readonly is: "library"; readonly videos: readonly Summary[] }
  | {
      readonly is: "read";
      readonly video: string;
      readonly now: Opened;
      readonly own?: Own | undefined;
    }
  | { readonly is: "shown"; readonly isLost: boolean }
  | { readonly is: "saved"; readonly command: Save; readonly project: Video }
  | { readonly is: "reveal" }
  | { readonly is: "created"; readonly video: string }
  | { readonly is: "text"; readonly text: string }
  | { readonly is: "replace"; readonly file: File }
  | { readonly is: "uploaded"; readonly video: string; readonly media: Media }
  | { readonly is: "commented"; readonly video: string; readonly body: string }
  | { readonly is: "comments"; readonly video: string; readonly comments: readonly Comment[] }
  | { readonly is: "history"; readonly video: string; readonly versions: readonly Version[] }
  | {
      readonly is: "status";
      readonly video: string;
      readonly revision: number;
      readonly status: Render;
      /** The cursor is in the title. */
      readonly isTitling: boolean;
    }
  | { readonly is: "tick" }
  | {
      readonly is: "checked";
      readonly video: string;
      readonly problem?: { text: string; status?: number | undefined };
    }
  | { readonly is: "tab"; readonly tab: Tab }
  | { readonly is: "typed"; readonly name: string; readonly value: Value }
  | { readonly is: "titled" | "noted"; readonly text: string }
  | { readonly is: "sought"; readonly time: number }
  | { readonly is: "played"; readonly time: number }
  | { readonly is: "playing"; readonly now: boolean }
  | { readonly is: "stepped"; readonly frames: number }
  | { readonly is: "toggle" | "new" | "import subtitles" | "source" }
  | { readonly is: "zoomed"; readonly to: number };

export const empty: Model = {
  ...{ me: null, library: [], opened: null, wanted: undefined },
  ...{ playhead: 0, isPlaying: false, selection: null },
  drafts: { title: new Map(), note: new Map(), clip: new Map() },
  ...{ render: "unrendered", versions: [], tab: "inspector", zoom: 1 },
  ...{ isBusy: false, waiting: [], isBehind: false, isChecking: false },
  status: { text: "Connecting…", isError: false },
};

export const round = (n: number) => Math.round(n * 1000) / 1000;
export const mayEdit = ({ opened }: Model) => opened?.role === "editor" || opened?.role === "owner";
export const duration = ({ scenes }: Cut) => scenes.reduce((sum, { seconds }) => sum + seconds, 0);
/** Where a clip begins on the timeline. */
export const start = (cut: Cut, { track, index }: Selection) =>
  track === "scenes"
    ? cut.scenes.slice(0, index).reduce((sum, { seconds }) => sum + seconds, 0)
    : (cut[track][index]?.start ?? 0);
export const selected = ({ opened, selection }: Model): Clip | undefined =>
  selection ? opened?.project[selection.track][selection.index] : undefined;
export const sourceOf = ({ opened }: Model, clip: Clip): Media | undefined =>
  "asset" in clip ? opened?.media.find(({ id }) => id === clip.asset) : undefined;
export const isUnsaved = ({ drafts }: Model) => Object.values(drafts).some(({ size }) => size > 0);
export const typedClip = ({ opened, drafts }: Model) =>
  opened && drafts.clip.get(opened.project.id);
export const titleOf = ({ opened, drafts }: Model) =>
  opened ? (drafts.title.get(opened.project.id) ?? opened.project.title) : "";
export const noteOf = ({ opened, drafts }: Model) =>
  (opened && drafts.note.get(opened.project.id)) ?? "";
