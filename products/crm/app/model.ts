/** Everything that the page knows, what can happen to it, and what it can ask for. state.ts says what follows from what. */
import type { Call } from "../src/calls.ts";
import type { RefusalCode } from "../src/codes.ts";
import type {
  Change,
  Kind,
  Me,
  Pipeline,
  Preview,
  Row,
  Workspace,
} from "../src/model.ts";
import type { Data, Filing, Saved } from "./filing.ts";
import type { Draft, Editing, Item, Page } from "./names.ts";

/** Why something did not work. Without a code nobody answered. */
export interface Failure {
  readonly message: string;
  readonly code?: RefusalCode;
  readonly status?: number;
}
export interface Role {
  readonly personId: string;
  readonly role: string;
}
/** What was chosen in a form and decides which fields it has. What somebody types is in the fields. */
export interface Choices {
  readonly pipeline: Pipeline;
  readonly stage: string | undefined;
  readonly roles: readonly Role[];
  readonly followsUp: boolean;
}
/** What the dialog shows. */
export type Focus =
  | { readonly mode: "view"; readonly item: Item }
  | {
      readonly mode: "history";
      readonly item: Item;
      readonly changes: readonly Change[];
    }
  | {
      readonly mode: "edit";
      readonly editing: Editing;
      readonly choices: Choices;
      readonly filing: Filing;
    }
  | {
      readonly mode: "import";
      /** Counts the files that were chosen, because an earlier one can be read later. */
      readonly chosen: number;
      readonly file?: { readonly csv: string; readonly preview: Preview };
      /** Why the file could not be read. */
      readonly why: string;
    };
/** Each dialog has its own number, because an answer can come when another one is open. */
export type Dialog = Focus & { readonly id: number };

/** What is being saved. There is one at a time. */
export interface Saving {
  /** Where somebody clicked. Undefined on the page itself. */
  readonly from: number | undefined;
  /** What to say when it is saved. */
  readonly done: string;
  /** Of a form. It stays here when the form is closed. */
  readonly form?: { readonly editing: Editing; readonly filing: Filing };
}

export interface Model {
  /** The last answer. It stays when the next one fails. */
  readonly loaded?: { readonly me: Me; readonly workspace: Workspace };
  /** Why the page could not be brought up to date. */
  readonly failure: Failure | undefined;
  /** Which of their organizations this tab is for. */
  readonly organization: string | undefined;
  /** For whom this page is and writes: the first member that it saw. */
  readonly member: string | undefined;
  /** The session is over, or somebody else's. Until they sign in again, only a form that is open stays. */
  readonly ended: boolean;
  /** Of these questions for everything, only the last one counts. */
  readonly asked: number;
  readonly page: Page;
  readonly tab: string;
  readonly pipeline: Pipeline;
  readonly query: string;
  /** Whether the menu of a small screen is open. */
  readonly menu: boolean;
  /** Whether the list of what can be made new is open. */
  readonly choosing: boolean;
  readonly dialog: Dialog | undefined;
  /** How many dialogs there were. */
  readonly dialogs: number;
  readonly saving: Saving | undefined;
  readonly failed:
    { readonly from: number | undefined; readonly why: string } | undefined;
  readonly notice: string;
  readonly notices: number;
}
/** `key` is always a new one. It is used if something has to be sent for the first time. */
export type Message =
  /** The page opened, somebody came back to it, or some time passed. */
  | { readonly is: "sync" }
  | {
      readonly is: "loaded";
      readonly asked: number;
      readonly me: Me;
      readonly workspace: Workspace;
    }
  | {
      readonly is: "not loaded";
      readonly asked: number;
      readonly failure: Failure;
    }
  | { readonly is: "visit"; readonly page: Page; readonly tab?: string }
  | { readonly is: "open pipeline"; readonly pipeline?: Pipeline }
  | { readonly is: "choose tab"; readonly tab: string }
  | { readonly is: "choose pipeline"; readonly pipeline: Pipeline }
  | { readonly is: "search"; readonly query: string }
  | { readonly is: "open menu" }
  | { readonly is: "close menu" }
  | { readonly is: "press New" }
  | { readonly is: "click elsewhere" }
  | { readonly is: "escape" }
  | { readonly is: "open"; readonly item: Item }
  | { readonly is: "edit"; readonly editing: Editing }
  | { readonly is: "create"; readonly kind: Kind; readonly draft?: Draft }
  | { readonly is: "open import" }
  | { readonly is: "close" }
  | { readonly is: "change form"; readonly choices: Partial<Choices> }
  | { readonly is: "submit"; readonly data: Data; readonly key: string }
  | {
      readonly is: "toggle";
      readonly task: Row<"tasks">;
      readonly key: string;
    }
  | { readonly is: "import"; readonly key: string }
  | {
      readonly is: "saved";
      readonly at: number;
      readonly record: Saved | undefined;
      readonly key: string;
    }
  | { readonly is: "not saved"; readonly at: number; readonly failure: Failure }
  | { readonly is: "ask history" }
  | {
      readonly is: "history";
      readonly from: number;
      readonly changes: readonly Change[];
    }
  | {
      readonly is: "no history";
      readonly from: number;
      readonly failure: Failure;
    }
  | { readonly is: "choose file"; readonly file: File | undefined }
  | {
      readonly is: "file read";
      readonly from: number;
      readonly chosen: number;
      readonly csv: string;
      readonly preview: Preview;
    }
  | {
      readonly is: "file not read";
      readonly from: number;
      readonly chosen: number;
      readonly why: string;
    }
  | { readonly is: "said"; readonly notice: number };

export type Command =
  | { readonly do: "load"; readonly asked: number }
  /** Forgets which organization this tab was for. */
  | { readonly do: "forget organization" }
  /** `at` comes back with the answer. */
  | { readonly do: "send"; readonly call: Call; readonly at: number }
  | {
      readonly do: "read history";
      readonly from: number;
      readonly item: Item;
    }
  | {
      readonly do: "read file";
      readonly from: number;
      readonly chosen: number;
      readonly file: File;
    }
  /** Takes the notice away after a while. */
  | { readonly do: "wait"; readonly notice: number }
  /** Opens the page again. The server sends somebody without a session to the sign-in. */
  | { readonly do: "sign in again" };
