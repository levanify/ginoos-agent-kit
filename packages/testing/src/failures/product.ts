/** What a product says about itself for the failure tests. */
import type { Callers, Who } from "../program.ts";
import type { Answer } from "./answer.ts";

/** Why something is left out. It stands in the name of the test, so that everybody sees it. */
export type Reason = string;
export type Input = Readonly<Record<string, unknown>>;
/** What an action is about, such as the ID of a note and its revision. */
// oxlint-disable-next-line typescript/no-explicit-any -- the actions of a product read what its `on` gave.
export type Thing = Readonly<Record<string, any>>;

/** The server that runs, for the functions of a product. */
export interface World {
  /** The address of the server. */
  readonly origin: string;
  readonly callers: Callers;
  readonly more: Readonly<Record<string, string>>;
  /** Does an action as `able`, or as somebody else, and gives its data. It fails the test if it is refused. */
  // oxlint-disable-next-line typescript/no-explicit-any -- a test reads what it expects, and fails where that is not there.
  call(action: string, input: Input, as?: Who): Promise<any>;
  /** The same, and a refusal is an answer too. */
  ask(action: string, input: Input, as?: Who): Promise<Answer>;
  /** Asks a control of the test program, such as `leave`. */
  tell(control: string): Promise<void>;
}

export interface Reads {
  /** Makes what it reads. Left out: it reads everything, as a list does. */
  readonly on?: (world: World) => Promise<Thing>;
  /** Left out: what `on` gave. */
  readonly input?: (thing: Thing, text: string) => Input;
  /** For a product or an action without MCP: `GET /api/notes/:note`. The fields of the path are taken from the input. */
  readonly at?: string;
  /** Why nobody can lose the right to it while it waits. */
  readonly keeps?: Reason;
  /** Why somebody of another organization is not refused with our IDs, such as that it only looks at their own things. */
  readonly apart?: Reason;
  /** Why a fresh server asks the database for more the first time, such as for a list that it keeps for a minute. */
  readonly remembers?: Reason;
  /** Why it starts a program, such as one that draws for everybody and then stays. */
  readonly starts?: Reason;
  /** Why reading saves something, such as what an agent was shown, so that a change can be held against it. */
  readonly saves?: Reason;
}
export interface Changes extends Omit<Reads, "input" | "remembers" | "starts" | "saves"> {
  /**
   * `text` is another one for each change. Put it where a person writes something, and make the ID of the change from
   * it, so that the same text is the same change. It may have at most 24 letters and digits.
   */
  readonly input: (thing: Thing, text: string) => Input;
  /** How often the change with this text was done, as somebody sees it who looks: 0 or 1, or more if something is wrong. */
  readonly happened: (world: World, thing: Thing, text: string) => Promise<number>;
  /** The codes that the same change is refused with when it was done already. Left out: it gets the first answer again. */
  readonly again?: readonly string[];
  /** The codes that a change is refused with when another one came first. Left out: as `again`. */
  readonly behind?: readonly string[];
}
export type Example = Reads | Changes | Reason;

export interface Losing {
  /** Lets `losing` do everything with the thing. */
  readonly give?: (world: World, thing: Thing) => Promise<unknown>;
  /** Takes it back, so that the product knows it. If another service decides, ask the product once as `losing`. */
  readonly take: (world: World, thing: Thing) => Promise<unknown>;
  /** Puts back what `take` took, if the next test needs that. */
  readonly restore?: (world: World) => Promise<unknown>;
  /**
   * For a product that asks another service once per request, such as Agent Access: who is asked. Once it
   * has asked, the request has to be answered, and the next one to be refused.
   */
  readonly underWay?: Reason;
}
export interface Queue {
  /** Puts something in. `unreadable` cannot be understood, and `silent` waits for an answer that never comes. */
  readonly put: (
    world: World,
    what: "good" | "unreadable" | "silent",
    text: string,
  ) => Promise<unknown>;
  readonly isDone: (world: World, text: string) => Promise<boolean>;
}

export interface Tried {
  /** The test program: the real server with pretend people, that calls `ready` of `@agent-kit/testing/program`. */
  readonly program: URL;
  /** More settings for it. It always gets `PORT`, `HOST` and `DATABASE_URL`. */
  readonly env?: Readonly<Record<string, string>>;
  /** `testDatabase` of `@agent-kit/database/testing`. */
  readonly database: () => Promise<{ readonly url: string; remove(): Promise<unknown> }>;
  /** The address of MCP, or why there is none. Then each action has `at`. `/mcp` if left out. */
  readonly mcp?: string;
  /** One for each action, or why it cannot be tried here. The list of the server is compared with this. */
  readonly actions: Readonly<Record<string, Example>>;
  /** What a product saves once for each person, whatever they ask first. Many servers at once are tried without it. */
  readonly firstUse?: { readonly why: Reason; readonly by: (world: World) => Promise<unknown> };
  /**
   * For a product that gives each caller something of their own, such as a token for what they were shown: the thing as
   * this caller has to send it. What they cannot get stays as it is.
   */
  readonly asSeenBy?: (world: World, thing: Thing, who: Who) => Promise<Thing>;
  readonly losing: Losing | Reason;
  /** Makes the server start `STUBBORN`, where it would start a program of its own. Or: why it starts none. */
  readonly programs: ((world: World) => Promise<unknown>) | Reason;
  readonly queue: Queue | Reason;
  /** Fills an empty database as the last release left one. Or: why there is none. */
  readonly released: ((url: string) => Promise<unknown>) | Reason;
  /** Milliseconds until all that the server does by itself came round once, if that is more than one second. */
  readonly comesRound?: number;
  /** Milliseconds that work in the background may take, such as a job after a crash. A minute if left out. */
  readonly longestWork?: number;
  /** Whole tests, with the reason. */
  readonly leaveOut?: Readonly<Partial<Record<FailureName, Reason>>>;
}
export const FAILURES = {
  coldRead: "Cold read: a fresh server only reads, and needs no more statements with more data",
  interrupt: "Interrupt: who goes away in the middle of a change leaves nothing half done",
  crash: "Crash: killed after each save, everything is done exactly once",
  stop: "Stop: it ends in time, answers what was asked, and leaves nothing running",
  refuse:
    "Refuse: every action is refused to whoever lacks a right, also when they lose it while it waits",
  secrets: "Secrets: no key, no address with one and nothing that people wrote is in the log",
  manyServers:
    "Many servers: eight start at once on an empty database, and on that of the last release",
  badNeighbour:
    "Bad neighbour: what cannot be read and what never answers does not hold up the rest",
  notSaved:
    "Not saved: the database fails at each write, nothing is done twice, and no answer is wrong",
  twoAtOnce: "Two at once: the same change happens once, and another one is not lost",
} as const;
export type FailureName = keyof typeof FAILURES;
