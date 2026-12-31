/** Everything that the page knows, what can happen to it, and what it asks the browser to do. */
import type { Answer, Me } from "../src/calls.js";
import type { Change, Column, Edit, Filter, Project } from "../src/model.js";
import type { Icon } from "./icons.ts";

export type Space = Answer<"workspace">;
export type Found = Answer<"search">[number];
export type Person = Space["members"][number];

export const tabs = {
  Board: "Columns3",
  List: "List",
  Backlog: "Inbox",
  Schedule: "CalendarDays",
  Cycles: "RefreshCw",
  Insights: "ChartNoAxesColumn",
} as const satisfies Record<string, Icon>;
export type Tab = keyof typeof tabs;

/** What can be changed in each form. The names are those of its controls. */
export type Fields = {
  task: {
    title: string;
    description: string;
    column: string;
    assignee: string | null;
    priority: Project["tasks"][number]["priority"];
    kind: Project["tasks"][number]["kind"];
    start: string | null;
    due: string | null;
    labels: string[];
    cycle: string | null;
    parent: string | null;
    estimate: number | null;
    blockedBy: string[];
    links: string[];
    checklist: { title: string; done: boolean }[];
    comment: string;
  };
  settings: { name: string; description: string; columns: Column[] };
  cycle: { name: string; start: string; end: string };
  view: { name: string };
};
export type FormName = keyof Fields;
/** What a form is about. A task without an ID is a new one. */
export type Abouts = {
  task: { id: string | undefined; column: string };
  settings: null;
  cycle: { id: string };
  view: { filter: Filter };
};
/** What somebody made of a form. `before` is what it showed. */
export type Draft<Name extends FormName = FormName> = {
  [Each in Name]: {
    form: Each;
    about: Abouts[Each];
    before: Fields[Each];
    mine: Fields[Each];
  };
}[Name];

/**
 * One thing that is being saved. The server does a request only once. So when an answer was lost, that same change is
 * sent again before anything else, and as long as it is on its way, a second click sends nothing.
 */
export interface Job {
  id: number;
  title: string;
  /** The organization in which it began. */
  organization: string;
  /** The dialog that ends with it. Somebody can have closed it meanwhile. */
  dialog: number | undefined;
  work:
    | { type: "form"; draft: Draft }
    | { type: "click"; edit: Edit; seen: Project }
    | { type: "project" };
  change: Change;
  state: "sent" | "lost";
  /** An answer was lost before, so the server may have done it already. */
  isUnsure: boolean;
  /** Why the server refused it, while the page looks who was first. */
  refusal?: string;
}
export interface Dialog {
  id: number;
  title: string;
  /** Somebody is filling it in. Nothing else takes its place. */
  saves: boolean;
  /** The project as this form shows it. */
  project: Project | undefined;
}

export interface Model {
  me: Me;
  /** `blank` while another organization is loaded. */
  stage: "starting" | "nowhere" | "failed" | "blank" | "open";
  /** The session is over, or somebody else signed in. Only a new page ends that. */
  ended: boolean;
  organization: string;
  space: Space;
  project: Project | undefined;
  /** The name of everybody who is known here, by ID. */
  people: ReadonlyMap<string, string>;
  /** The key of the project to stay with. */
  current: string;
  tab: Tab;
  filter: Filter;
  /** Counts what was loaded, so that an answer from before the last one can be dropped. */
  run: number;
  dialog: Dialog | undefined;
  jobs: readonly Job[];
}

/** `requestId` is a new one each time, in case that this leads to a change. */
export type Message =
  | { type: "started"; me: Me }
  | { type: "load"; key?: string }
  | {
      type: "loaded";
      run: number;
      key: string;
      space: Space;
      project: Project | undefined;
      people: readonly Person[];
      /** The task to open now. */
      task: string | undefined;
    }
  | { type: "failed"; error: Failure }
  /** From time to time: did others change something? */
  | { type: "looked"; run: number; space: Space }
  | { type: "tab"; tab: Tab }
  | { type: "filter"; filter: Filter; tab?: Tab }
  | { type: "search"; text: string }
  | { type: "project"; key: string }
  | { type: "task"; id: string }
  | { type: "organization"; id: string }
  | { type: "opened"; dialog: Dialog }
  | { type: "closed"; id: number }
  | { type: "submit"; draft: Draft; requestId: string }
  | { type: "create"; change: Change }
  | { type: "click"; id: number; edit: Edit; requestId: string }
  | { type: "saved"; job: number }
  | { type: "refused"; job: number; error: Failure }
  | { type: "lost"; job: number }
  /** The project as it is now, after somebody else was first. */
  | {
      type: "changed";
      job: number;
      project: Project;
      people: readonly Person[];
      now: Draft["mine"] | undefined;
      requestId: string;
    };

/** `code` is missing if no answer came, or none of ours. */
export type Failure = { message: string; code?: string | undefined };

export type Command =
  | {
      type: "load";
      run: number;
      key: string;
      organization: string;
      task?: string | undefined;
    }
  | { type: "send"; job: number; organization: string; change: Change }
  | { type: "look"; job: Job; isPartial: boolean }
  | { type: "openTask"; id: string }
  | { type: "close"; dialog: number }
  /** Asks in the form which of two versions to keep. */
  | {
      type: "ask";
      dialog: number;
      draft: Draft;
      project: Project;
      clashes: string[];
      all: Draft["mine"];
    }
  | { type: "warn"; text: string }
  | { type: "hush" }
  | { type: "signIn"; name: string }
  | { type: "reload" };

export const initial: Model = {
  me: {
    person: { id: "", name: "" },
    organizations: [],
    connecting: { address: "", page: null, key: null },
  },
  stage: "starting",
  ended: false,
  organization: "",
  space: {
    organization: "",
    delegated: false,
    actor: { id: "", name: "" },
    admin: false,
    write: false,
    members: [],
    directoryPartial: false,
    projects: [],
    unread: 0,
  },
  project: undefined,
  people: new Map(),
  current: "",
  tab: "Board",
  filter: {},
  run: 0,
  dialog: undefined,
  jobs: [],
};
