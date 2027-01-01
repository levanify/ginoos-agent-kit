// The composer: what it holds, and what every event makes of that. It is pure. What has to happen outside comes back
// as commands, and web/run.ts carries them out.
import type { Account, Detail, Draft, FilePart, Submission } from "../src/types.ts";
import { beginning, type ComposeState } from "./beginning.ts";
import { addresses } from "./words.ts";

/** The saved draft that the person saw in full before sending. Only this can be sent. */
export type Reviewed = Detail & { draftId: string };
export type Field = "to" | "cc" | "bcc" | "subject";
/** What the person waits for. Until then nothing else can be asked. */
type Waiting = "close" | "discard" | "review" | "send";
export type Composing = {
  readonly start: ComposeState;
  readonly account: Account;
  /** What the editor holds when it opens. After that the browser keeps the text, until it is saved. */
  readonly first: { readonly html: string; readonly text: string };
  readonly from: string;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly showCc: boolean;
  readonly subject: string;
  readonly files: FilePart[];
  readonly saved: Detail | undefined;
  /** Counts the edits, so that a save knows whether there were more meanwhile. */
  readonly version: number;
  readonly dirty: boolean;
  /** The version on its way to the server. One at a time. */
  readonly saving: number | undefined;
  readonly waiting: Waiting | undefined;
  readonly loading: boolean;
  readonly reviewed: Reviewed | undefined;
  /** One key for one revision, until the provider refuses it: a repeated request never sends twice. */
  readonly intent: { readonly revision: string; readonly key: string };
  readonly status: string;
  readonly error: string;
  /** Why this draft can only go on as a copy. */
  readonly blocked: string;
  /** The latest timer for a save. Older ones mean nothing. */
  readonly timer: number;
};
/** Why a request failed. Without a `code` nobody knows what it did. */
export type Failure = { readonly code: string | undefined; readonly text: string };
export type ComposingMessage =
  | { is: "typed"; field: Field; value: string }
  | { is: "written" }
  | { is: "ccToggled" }
  | { is: "senderChosen"; account: Account; from: string }
  | { is: "attached"; files: readonly File[] }
  | { is: "filesRead"; files: FilePart[] }
  | { is: "filesFailed"; text: string }
  | { is: "fileRemoved"; index: number }
  | { is: "due"; timer: number }
  | { is: "saved"; version: number; detail: Detail }
  | { is: "saveFailed"; failure: Failure }
  | { is: "closed" }
  | { is: "discarded" }
  | { is: "discardDone" }
  | { is: "reviewAsked" }
  | { is: "keyMade"; key: string }
  | { is: "edited" }
  | { is: "sendAsked" }
  /** `key` is a new one, for the case that the provider refused. */
  | { is: "answered"; state: Submission["state"] | "duplicate"; key: string }
  | { is: "failed"; text: string }
  | { is: "copyWanted" };
/** Without the text, which `save` reads from the editor when it runs. */
export type Unwritten = Omit<Draft, "text" | "html">;
export type ComposingCommand =
  | { do: "save"; accountId: string; draft: Unwritten; version: number }
  | { do: "saveLater"; timer: number; wait: number }
  | { do: "discard"; accountId: string; draftId: string; revision: string }
  | { do: "send"; accountId: string; draftId: string; revision: string; key: string }
  | { do: "makeKey" }
  | { do: "readFiles"; files: readonly File[] }
  | { do: "write"; text: string }
  /** The composer is done. The page says `message` and looks for what is new. */
  | { do: "finish"; message: string | undefined };
type Step = readonly [Composing, ...ComposingCommand[]];

export const unclear =
  "It is not clear whether this message was sent. Look in Sent first. If it is not there, save it as a copy and send that.";
const recipients = (v: string) =>
  v
    .split(/[,;]/)
    .map((x) => x.trim())
    .filter(Boolean);

export function opened(start: ComposeState): Composing {
  const { original: m, account } = start,
    { from, to, cc, bcc, subject, files, html, text } = beginning(start),
    editing = !!m?.draftId;
  return {
    ...{ start, account, first: { html, text }, from, subject, files },
    ...{
      to: addresses(to),
      cc: addresses(cc),
      bcc: addresses(bcc),
      showCc: !!(cc.length || bcc.length),
    },
    ...{ saved: editing ? m : undefined, status: editing ? "Saved" : "", error: "", blocked: "" },
    ...{
      version: 0,
      dirty: false,
      saving: undefined,
      waiting: undefined,
      loading: false,
      timer: 0,
    },
    ...{ reviewed: undefined, intent: { revision: "", key: "" } },
  };
}
export const isBusy = (c: Composing) => !!c.waiting || c.loading;
/** The draft as it is now. */
function draftOf(c: Composing): Unwritten {
  const { original: m, kind } = c.start,
    editing = !!m?.draftId,
    { saved: old, from, subject, files } = c;
  return {
    ...{ kind, from, subject, files, draftId: old?.draftId, revision: old?.revision },
    parent: editing ? undefined : m?.id,
    copyOf: editing && !old ? { id: m.id, thread: m.thread, references: m.references } : undefined,
    ...{ to: recipients(c.to), cc: recipients(c.cc), bcc: recipients(c.bcc) },
  };
}
const changed = (c: Composing): Composing => ({
  ...{ ...c, dirty: true, version: c.version + 1, status: "Unsaved", error: "" },
});
const block = (c: Composing, blocked: string): Composing => ({
  ...c,
  blocked,
  reviewed: undefined,
});
const stopped = (c: Composing, error: string): Composing => ({ ...c, waiting: undefined, error });

/** Saves what is not saved yet, and then does what the person waits for. */
function goOn(c: Composing): Step {
  if (c.saving !== undefined) return [c];
  const { saved: d, account } = c;
  if (c.waiting === "discard") {
    if (!d?.draftId || c.blocked) return discarded(c);
    return [c, { do: "discard", accountId: account.id, draftId: d.draftId, revision: d.revision }];
  }
  if (c.waiting === "close" && !c.dirty)
    return [c, { do: "finish", message: d ? "Draft saved" : undefined }];
  if (c.blocked) return [stopped(c, "Check the provider draft before continuing.")];
  if (c.dirty || !d) {
    const save = {
      do: "save",
      accountId: account.id,
      draft: draftOf(c),
      version: c.version,
    } as const;
    return [{ ...c, saving: c.version, status: "Saving…" }, save];
  }
  if (c.waiting !== "review") return [c];
  if (!d.draftId) return [stopped(c, "Save the draft before reviewing it.")];
  if (c.intent.revision !== d.revision) return [c, { do: "makeKey" }];
  return [{ ...c, waiting: undefined, reviewed: { ...d, draftId: d.draftId } }];
}
const goOnWaiting = (c: Composing): Step => (c.waiting ? goOn(c) : [c]);
const discarded = (c: Composing): Step => [
  c,
  { do: "finish", message: c.blocked ? "Local edits discarded" : "Draft discarded" },
];
/** Begins what the person asked for, unless something else still runs. */
const begin = (c: Composing, waiting: Waiting): Step =>
  isBusy(c) ? [c] : goOn({ ...c, waiting, error: "" });

function answered(c: Composing, state: Submission["state"] | "duplicate", key: string): Step {
  if (state === "checking" || state === "duplicate")
    return [block({ ...c, waiting: undefined }, unclear)];
  if (state === "rejected") {
    const again = { ...c, intent: { ...c.intent, key } };
    return [stopped(again, "The message was not sent. Check the account, or try again later.")];
  }
  const real = state === "sent" ? "Message sent" : "Submitted. Check Sent for confirmation.";
  return [c, { do: "finish", message: c.account.demo ? "Sent to demo Sent folder" : real }];
}
function senderChosen(c: Composing, account: Account, from: string): Step {
  if (c.account.id === account.id) return [{ ...changed(c), from }];
  if (c.dirty || c.saved)
    return [{ ...c, error: "Close this draft and start a new message to switch mailboxes." }];
  const text = account.signature ? "\n\n" + account.signature : "";
  return [
    { ...c, account, from },
    { do: "write", text },
  ];
}
function step(c: Composing, message: ComposingMessage): Step {
  switch (message.is) {
    case "typed":
      return [{ ...changed(c), [message.field]: message.value }];
    case "written":
      return [changed(c)];
    case "ccToggled":
      return [{ ...c, showCc: !c.showCc }];
    case "senderChosen":
      return senderChosen(c, message.account, message.from);
    case "attached": {
      const size = [...c.files, ...message.files].reduce((n, f) => n + f.size, 0);
      if (size > 25000000) return [{ ...c, error: "Attachments exceed 25 MB." }];
      return [
        { ...c, loading: true },
        { do: "readFiles", files: message.files },
      ];
    }
    case "filesRead":
      return [{ ...changed(c), loading: false, files: [...c.files, ...message.files] }];
    case "filesFailed":
      return [{ ...c, loading: false, error: message.text }];
    case "fileRemoved":
      return [{ ...changed(c), files: c.files.filter((_, i) => i !== message.index) }];
    case "due":
      return message.timer === c.timer && waitsForSave(c) ? goOn(c) : [c];
    case "saved": {
      const { detail, version } = message;
      const now = { ...c, saving: undefined, saved: detail };
      if (version !== c.version) return goOnWaiting({ ...now, status: "Unsaved" });
      const status = c.account.demo ? "Saved in demo" : "Saved to " + c.account.name;
      return goOnWaiting({ ...now, dirty: false, status, files: detail.files });
    }
    case "saveFailed": {
      const { code, text } = message.failure;
      const now = { ...c, saving: undefined, status: "Unsaved" };
      const isStuck = !code || ["conflict", "draft_unknown", "missing"].includes(code);
      const after = isStuck ? block(now, text) : now;
      // Whoever discards the draft does not mind that it was not saved.
      return c.waiting === "discard" ? goOn(after) : [stopped(after, text)];
    }
    case "closed":
      return c.reviewed ? [{ ...c, reviewed: undefined }] : begin(c, "close");
    case "discarded":
      return begin(c, "discard");
    case "discardDone":
      return discarded(c);
    case "reviewAsked":
      if (isBusy(c)) return [c];
      if (!recipients(c.to + "," + c.cc + "," + c.bcc).length)
        return [{ ...c, error: "Add a recipient." }];
      return begin(c, "review");
    case "keyMade":
      return goOn({ ...c, intent: { revision: c.saved?.revision ?? "", key: message.key } });
    case "edited":
      return [{ ...c, reviewed: undefined }];
    case "sendAsked": {
      if (!c.reviewed || isBusy(c)) return [c];
      const { draftId, revision } = c.reviewed;
      const send = {
        do: "send",
        accountId: c.account.id,
        draftId,
        revision,
        key: c.intent.key,
      } as const;
      return [{ ...c, waiting: "send", error: "" }, send];
    }
    case "answered":
      return answered(c, message.state, message.key);
    case "failed":
      return [stopped(c, message.text)];
    case "copyWanted":
      return [changed({ ...c, saved: undefined, blocked: "" })];
  }
}

const waitsForSave = (c: Composing) =>
  c.dirty && !isBusy(c) && !c.reviewed && !c.blocked && c.saving === undefined;
export function compose(c: Composing, message: ComposingMessage): Step {
  const [next, ...commands] = step(c, message);
  if (next === c || !waitsForSave(next)) return [next, ...commands];
  // Whoever types a long text without a pause gets a save in between. In the other fields each letter waits again.
  if (message.is === "written" && waitsForSave(c) && !c.error) return [next, ...commands];
  const timer = next.timer + 1;
  // After a failure the next try waits, because a provider that refuses is not asked again and again.
  return [
    { ...next, timer },
    ...commands,
    { do: "saveLater", timer, wait: next.error ? 30000 : 1500 },
  ];
}
