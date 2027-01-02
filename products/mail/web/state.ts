// The page as one value, and what every event makes of it. It is pure. What has to happen outside comes back as
// commands, and web/run.ts carries them out and says with a message how it went.
import type {
  Action,
  Detail,
  Draft,
  Message,
  Overview,
  Page,
  Provider,
  Query,
  Submission,
} from "../src/types.ts";
import {
  type Composing,
  type ComposingCommand,
  type ComposingMessage,
  compose,
  opened,
} from "./composing.ts";

export type Dialog = "" | "accounts" | "keys" | "filters" | "organize";
export type Model = {
  readonly info: Overview;
  /** Undefined while it loads. */
  readonly page: Page | undefined;
  readonly q: Query;
  /** The pages before this one. */
  readonly back: readonly Query[];
  /** What stands in the search field. */
  readonly term: string;
  /** Whether the providers searched the bodies, instead of the server its summaries. */
  readonly remote: boolean;
  readonly selected: string;
  readonly checked: readonly string[];
  /** The opened message: the selected one or another of its thread. Undefined while it loads. */
  readonly detail: Detail | undefined;
  readonly thread: readonly Message[];
  /** On a small screen, whether the message covers the list, and whether the navigation is open. */
  readonly reading: boolean;
  readonly nav: boolean;
  readonly syncing: boolean;
  readonly dialog: Dialog;
  readonly accounts: { readonly error: string; readonly organization: string | undefined };
  readonly composing: Composing | undefined;
  readonly undo:
    | { readonly label: string; readonly items: Message[]; readonly folder: "trash" | "archive" }
    | undefined;
  readonly notice: string;
  readonly problem: string;
  /** Each counts one kind of request, so that an answer to an older one changes nothing. */
  readonly turns: {
    readonly load: number;
    readonly open: number;
    readonly notice: number;
    readonly composer: number;
  };
};
export type Event =
  | { is: "started" }
  | { is: "ticked" }
  | { is: "navigated"; q: Query }
  | { is: "termTyped"; term: string }
  | { is: "bodiesWanted"; remote: boolean }
  | { is: "turned"; to: "next" | "previous" }
  | { is: "loaded"; turn: number; info: Overview; page: Page }
  | { is: "loadFailed"; turn: number; text: string }
  | { is: "picked"; message: Message }
  | { is: "checked"; keys: readonly string[] }
  | { is: "opened"; turn: number; detail: Detail }
  | { is: "threadKnown"; turn: number; thread: readonly Message[] }
  | { is: "openFailed"; turn: number; text: string }
  | { is: "otherWanted"; message: Message }
  | { is: "otherOpened"; selected: string; detail: Detail }
  | { is: "changeWanted"; action: Action; items?: Message[] }
  | { is: "changed"; action: Action; items: Message[]; results: { id: string; error?: string }[] }
  | { is: "undoWanted" }
  | { is: "syncWanted" }
  | { is: "synced"; isComplete: boolean }
  | { is: "statusWanted"; accountId: string; submission: string }
  | { is: "statusKnown"; state: Submission["state"] }
  | { is: "failed"; text: string }
  /** A key that `keys` knows, on the page or in the list of them. */
  | { is: "pressed"; key: string }
  | { is: "composeWanted"; kind: Draft["kind"]; draft?: Detail }
  | { is: "composing"; composer: number; message: ComposingMessage }
  | { is: "navShown"; nav: boolean }
  | { is: "listShown" }
  | { is: "dialogShown"; dialog: Dialog }
  | { is: "problemClosed" }
  | { is: "noticeClosed" }
  | { is: "noticeEnded"; turn: number }
  | { is: "organizationChosen"; organization: string }
  | { is: "connectWanted"; provider: Provider; accountId?: string }
  | { is: "settingsWanted"; accountId: string; name: string; signature: string }
  | { is: "disconnectWanted"; accountId: string }
  | { is: "accountChanged" }
  | { is: "accountFailed"; text: string };
export type Command =
  | { do: "load"; turn: number; q: Query; remote: boolean }
  | { do: "open" | "openThread"; turn: number; message: Message }
  | { do: "openOther"; selected: string; message: Message }
  | { do: "change"; action: Action; items: Message[] }
  | { do: "sync"; accountIds: readonly string[] }
  | { do: "status"; accountId: string; submission: string }
  | { do: "endNotice"; turn: number }
  | { do: "show"; row: number }
  | { do: "focusSearch" }
  | {
      do: "connect";
      provider: Provider;
      accountId: string | undefined;
      organization: string | undefined;
    }
  | { do: "settings"; accountId: string; name: string; signature: string }
  | { do: "disconnect"; accountId: string }
  | { do: "composing"; composer: number; command: ComposingCommand };
type Step = readonly [Model, ...Command[]];

/** Message ids are unique only within an account. */
export const key = (m: Pick<Message, "accountId" | "id">) => m.accountId + ":" + m.id;
const noAccounts = { error: "", organization: undefined };
/** `search` is the end of the address, where the server says how a connection went. */
export const begin = (search: string): Model => ({
  ...{ info: { accounts: [], counts: {}, providers: [], demo: false }, page: undefined },
  ...{ q: { folder: "inbox" }, back: [], term: "", remote: false, selected: "", checked: [] },
  ...{ detail: undefined, thread: [], reading: false, nav: false, syncing: false, dialog: "" },
  ...{ accounts: noAccounts, composing: undefined, undo: undefined, problem: "" },
  notice: !search
    ? ""
    : search.includes("failed")
      ? "Could not connect. Check consent and try again."
      : "Connected. Fetching your mail…",
  turns: { load: 0, open: 0, notice: 0, composer: 0 },
});

/** What the page shows of the model, worked out from it. */
export function viewOf(model: Model) {
  const { info, q, page, selected, checked } = model,
    rows = page?.items ?? [],
    index = rows.findIndex((m) => key(m) === selected),
    current = rows[index];
  return {
    ...{ rows, index, current },
    /** The account of the message that is open. */
    account: info.accounts.find((a) => a.id === current?.accountId),
    /** The account that the list shows alone. */
    active: info.accounts.find((a) => a.id === q.accountId),
    /** What a button for messages is about. */
    targets: checked.length
      ? rows.filter((m) => checked.includes(key(m)))
      : current
        ? [current]
        : [],
  };
}
const reload = (model: Model): Model => ({
  ...{ ...model, turns: { ...model.turns, load: model.turns.load + 1 } },
});
const navigated = (model: Model, q: Query): Model => ({
  ...reload(model),
  ...{ q, term: q.q ?? "", remote: false, nav: false, reading: false, selected: "", checked: [] },
  ...{ page: undefined, back: [], problem: "" },
});
function loaded(model: Model, info: Overview, page: Page): Model {
  const keys = page.items.map(key);
  const selected = keys.includes(model.selected) ? model.selected : (keys[0] ?? "");
  return { ...model, info, page, selected, checked: model.checked.filter((k) => keys.includes(k)) };
}
function picked(model: Model, message: Message): Step {
  const row = viewOf(model).rows.findIndex((m) => key(m) === key(message));
  return [
    { ...model, selected: key(message), reading: true, problem: "" },
    { do: "show", row },
  ];
}
function changed(
  model: Model,
  { action, items, results }: Extract<Event, { is: "changed" }>,
): Model {
  const errors = results.filter((r) => r.error),
    about = items.map(key),
    failed = items.filter((m) => errors.some((e) => e.id === m.id)).map(key),
    // What was checked in the meantime is for the next change.
    checked = [...model.checked.filter((k) => !about.includes(k)), ...failed],
    now: Model = { ...reload(model), checked, dialog: "" };
  if (errors[0]) return { ...now, problem: errors.length + " failed. " + errors[0].error };
  const done = { ...now, problem: "" };
  const count = items.length + (items.length > 1 ? " messages" : " message");
  if (
    (action.type === "archive" || action.type === "trash") &&
    items.every((m) => m.folder === "inbox")
  ) {
    const label = (action.type === "archive" ? "Archived " : "Moved to trash · ") + count;
    return { ...done, undo: { label, items, folder: action.type }, notice: label };
  }
  return items.length > 1 ? { ...done, notice: "Updated " + count } : done;
}
const change = (model: Model, action: Action, items: Message[]): Step =>
  items.length ? [model, { do: "change", action, items }] : [model];

function compositionOf(model: Model, kind: Draft["kind"], draft?: Detail): Model {
  const original = kind === "new" ? draft : model.detail,
    { account, active } = viewOf(model);
  if (kind !== "new" && original?.draftId) return model;
  if (kind === "forward" && original?.omitted) {
    const problem =
      "This message has an attachment that cannot be forwarded from here. Forward it in Outlook.";
    return { ...model, problem };
  }
  const { turns } = model;
  const open = (start: Parameters<typeof opened>[0]): Model => ({
    ...{ ...model, composing: opened(start), turns: { ...turns, composer: turns.composer + 1 } },
  });
  if (original)
    return account && original.accountId === account.id ? open({ kind, account, original }) : model;
  if (kind !== "new") return model;
  const from = active ?? model.info.accounts[0];
  return from ? open({ kind, account: from }) : withDialog(model, "accounts");
}
const withDialog = (model: Model, dialog: Dialog): Model => ({
  ...model,
  dialog,
  accounts: noAccounts,
});

const stepped = (model: Model, by: number): Step => {
  const { rows, index } = viewOf(model),
    next = rows[index + by];
  return next ? picked(model, next) : [model];
};
/** What can be done from the keyboard. */
export const keys: Readonly<Record<string, (model: Model) => Step>> = {
  "/": (model) => [model, { do: "focusSearch" }],
  "?": (model) => [withDialog(model, "keys")],
  c: (model) => [compositionOf(model, "new")],
  j: (model) => stepped(model, 1),
  k: (model) => stepped(model, -1),
  e: (model) => change(model, { type: "archive" }, viewOf(model).targets),
  r: (model) => [compositionOf(model, "reply")],
  a: (model) => [compositionOf(model, "replyAll")],
  f: (model) => [compositionOf(model, "forward")],
  Escape: (model) => [{ ...model, nav: false, reading: false, checked: [] }],
};
function composing(model: Model, { composer, message }: Extract<Event, { is: "composing" }>): Step {
  if (!model.composing || composer !== model.turns.composer) return [model];
  const [next, ...commands] = compose(model.composing, message);
  const done = commands.find((c) => c.do === "finish");
  if (done)
    return [{ ...reload(model), composing: undefined, notice: done.message ?? model.notice }];
  return [
    { ...model, composing: next },
    ...commands.map((command) => ({ do: "composing", composer, command }) as const),
  ];
}
function step(model: Model, event: Event): Step {
  const { turns } = model;
  switch (event.is) {
    case "started":
      return [reload(model)];
    case "ticked":
      return [model.remote ? model : reload(model)];
    case "navigated":
      return [navigated(model, event.q)];
    case "termTyped":
      return [{ ...model, term: event.term }];
    case "bodiesWanted":
      return [
        {
          ...reload(model),
          remote: event.remote,
          ...(event.remote && { page: undefined, checked: [] }),
        },
      ];
    case "turned": {
      const { back, q, page } = model;
      if (event.to === "next")
        return [{ ...reload(model), back: [...back, q], q: { ...q, cursor: page?.next } }];
      const last = back.at(-1);
      return [last ? { ...reload(model), q: last, back: back.slice(0, -1) } : model];
    }
    case "loaded":
      return [event.turn === turns.load ? loaded(model, event.info, event.page) : model];
    case "loadFailed":
      return [event.turn === turns.load ? { ...model, problem: event.text } : model];
    case "picked":
      return picked(model, event.message);
    case "checked":
      return [{ ...model, checked: event.keys }];
    case "opened":
      return [event.turn === turns.open ? { ...model, detail: event.detail } : model];
    case "threadKnown":
      return [event.turn === turns.open ? { ...model, thread: event.thread } : model];
    case "openFailed":
      return [event.turn === turns.open ? { ...model, problem: event.text } : model];
    case "otherWanted":
      return [model, { do: "openOther", selected: model.selected, message: event.message }];
    case "otherOpened":
      return [event.selected === model.selected ? { ...model, detail: event.detail } : model];
    case "changeWanted":
      return change(model, event.action, event.items ?? viewOf(model).targets);
    case "changed":
      return [changed(model, event)];
    case "undoWanted": {
      const { undo } = model;
      if (!undo) return [model];
      const rest = { ...model, notice: "", undo: undefined };
      return change(rest, { type: "undo", folder: undo.folder }, undo.items);
    }
    case "syncWanted": {
      const { active } = viewOf(model);
      const accountIds = (active ? [active] : model.info.accounts).map((a) => a.id);
      return [
        { ...model, syncing: true, problem: "" },
        { do: "sync", accountIds },
      ];
    }
    case "synced": {
      const done = { ...reload(model), syncing: false };
      if (event.isComplete) return [{ ...done, notice: "Mail refreshed" }];
      return [{ ...done, problem: "Some accounts could not sync. Check account settings." }];
    }
    case "statusWanted":
      return [model, { do: "status", accountId: event.accountId, submission: event.submission }];
    case "statusKnown": {
      const unknown = "Still unconfirmed. Check the provider before sending again.";
      return [{ ...reload(model), notice: event.state === "sent" ? "Sent copy found" : unknown }];
    }
    case "failed":
      return [{ ...model, problem: event.text }];
    case "pressed":
      return keys[event.key]?.(model) ?? [model];
    case "composeWanted":
      return [compositionOf(model, event.kind, event.draft)];
    case "composing":
      return composing(model, event);
    case "navShown":
      return [{ ...model, nav: event.nav }];
    case "listShown":
      return [{ ...model, reading: false }];
    case "dialogShown":
      return [withDialog(model, event.dialog)];
    case "problemClosed":
      return [{ ...model, problem: "" }];
    case "noticeClosed":
      return [{ ...model, notice: "" }];
    case "noticeEnded":
      return [event.turn === turns.notice ? { ...model, notice: "" } : model];
    case "organizationChosen":
      return [{ ...model, accounts: { ...model.accounts, organization: event.organization } }];
    case "connectWanted": {
      const { provider, accountId } = event,
        organizations = model.info.organizations ?? [];
      const chosen = model.accounts.organization ?? organizations[0]?.id;
      const organization = accountId || organizations.length < 2 ? undefined : chosen;
      return [model, { do: "connect", provider, accountId, organization }];
    }
    case "settingsWanted": {
      const { accountId, name, signature } = event;
      return [model, { do: "settings", accountId, name, signature }];
    }
    case "disconnectWanted":
      return [model, { do: "disconnect", accountId: event.accountId }];
    case "accountChanged":
      return [{ ...navigated(model, { folder: "inbox" }), dialog: "" }];
    case "accountFailed":
      return [{ ...model, accounts: { ...model.accounts, error: event.text } }];
  }
}
/** What follows from a change of the model by itself, whatever the event was. */
export function update(model: Model, event: Event): Step {
  const [next, ...commands] = step(model, event);
  const { turns, q, remote, notice } = next;
  let now = next;
  if (turns.load !== model.turns.load) commands.push({ do: "load", turn: turns.load, q, remote });
  const { current: old } = viewOf(model),
    { current } = viewOf(next);
  if (key(old ?? nothing) !== key(current ?? nothing) || old?.revision !== current?.revision) {
    const open = turns.open + 1;
    now = { ...now, detail: undefined, thread: [], turns: { ...now.turns, open } };
    if (current)
      for (const what of ["open", "openThread"] as const)
        commands.push({ do: what, turn: open, message: current });
  }
  if (notice && (notice !== model.notice || event.is === "started")) {
    const turn = turns.notice + 1;
    now = { ...now, turns: { ...now.turns, notice: turn } };
    commands.push({ do: "endNotice", turn });
  }
  return [now, ...commands];
}
const nothing = { accountId: "", id: "" };
