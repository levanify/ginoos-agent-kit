// What can go wrong so that somebody can do something about it. Each is made here, by a function without a text to fill
// in: these sentences reach the browser and the database, so a variable could carry mail, an address or a token there.
import { Schema } from "effect";

type Brand = { readonly brand: unique symbol };
/** `message` is all that a person reads. `next` is the part of it that says what to do. */
const said = {
  code: Schema.String,
  status: Schema.Int,
  message: Schema.String,
  next: Schema.optionalKey(Schema.String),
};
/** It is not there, or not for this person. Both get the same answer. */
class Missing extends Schema.TaggedError<Missing, Brand>()("Missing", said) {}
/** The provider wants a pause. The account keeps how long. */
class Throttled extends Schema.TaggedError<Throttled, Brand>()("Throttled", said) {}
/** The provider lets us in no more, until the person connects the account again. */
class AccessEnded extends Schema.TaggedError<AccessEnded, Brand>()("AccessEnded", said) {}
/** Somebody changed it meanwhile. */
class Conflict extends Schema.TaggedError<Conflict, Brand>()("Conflict", said) {}
/** A write at the provider ended without a clear answer, so it may have happened. */
class Unclear extends Schema.TaggedError<Unclear, Brand>()("Unclear", said) {}
/** The provider answered, and not with what was asked. */
class ProviderFailed extends Schema.TaggedError<ProviderFailed, Brand>()("ProviderFailed", said) {}
/** What was asked is not possible as it was asked. */
class Refused extends Schema.TaggedError<Refused, Brand>()("Refused", said) {}
/**
 * No answer. `connected` is false when there was never a connection, so that nothing can have arrived. `reason` is a
 * code of the network for logs. The error itself stays out, because it can name the address that was asked.
 */
export class Unreachable extends Schema.TaggedError<Unreachable, Brand>()("Unreachable", {
  connected: Schema.Boolean,
  reason: Schema.String,
}) {}
/** What kind of error it was, for our logs. Its own words stay out, because they can quote a mail. */
export const kindOf = (error: unknown) => (error instanceof Error ? error.name : "unknown");
/** The library for the format of mails gave up on this one. */
export class MimeFailed extends Schema.TaggedError<MimeFailed, Brand>()("MimeFailed", {
  doing: Schema.Literals(["read", "write"]),
  reason: Schema.String,
}) {}
/** Somebody sent something else than JSON, or left in the middle of it. */
export class NotJson extends Schema.TaggedError<NotJson, Brand>()("NotJson", {
  reason: Schema.String,
}) {}
/** An answer of our own broke off before it was sent. */
export class AnswerBroke extends Schema.TaggedError<AnswerBroke, Brand>()("AnswerBroke", {
  reason: Schema.String,
}) {}
export type { AccessEnded, Conflict, Missing, ProviderFailed, Refused, Throttled, Unclear };
/** All that the provider side of an account can fail with. */
export type RemoteFailure =
  | AccessEnded
  | Conflict
  | MimeFailed
  | Missing
  | NotJson
  | ProviderFailed
  | Refused
  | Throttled
  | Unreachable;

const say = (code: string, status: number, what: string, next?: string) => ({
  code,
  status,
  message: [what, next].filter(Boolean).join(" "),
  ...(next && { next }),
});
export const missing = () => new Missing(say("missing", 404, "This item is unavailable."));
export const goneThere = (status: 404 | 410) =>
  new Missing(say("missing", status, "No longer available from this account."));
export const accessEnded = () =>
  new AccessEnded(say("auth", 401, "", "Reconnect this account to continue."));
export const throttled = () =>
  new Throttled(say("throttled", 429, "Provider limit reached.", "Retry later."));
export const coolingDown = () =>
  new Throttled(say("throttled", 429, "", "Retry after the provider cooldown."));

export const draftChanged = () =>
  new Conflict(
    say(
      "conflict",
      409,
      "The draft changed elsewhere. Your edits are still here.",
      "Check the provider before saving a copy.",
    ),
  );
export const changedThere = () =>
  new Conflict(say("conflict", 409, "Changed elsewhere.", "Refresh before editing."));
export const movedThere = () =>
  new Conflict(say("conflict", 409, "Message moved elsewhere. Undo skipped."));
export const keyUsed = () =>
  new Conflict(say("conflict", 409, "This key was already used for another message."));
export const mailboxBusy = () =>
  new Conflict(
    say("busy", 409, "This mailbox is busy with something else.", "Try again in a moment."),
  );
export const sentBefore = () =>
  new Conflict(say("duplicate", 409, "Already submitted.", "Check Sent before trying again."));
export const saveUnclear = () =>
  new Unclear(
    say("draft_unknown", 409, "Save could not be confirmed.", "Check Drafts before retrying."),
  );

export const signInFailed = () =>
  new ProviderFailed(say("provider", 503, "Authorization service temporarily unavailable."));
export const unknownAnswer = () =>
  new ProviderFailed(
    say("provider", 502, "The provider sent an answer that Agent Mail does not know."),
  );
export const providerFailed = (status: number) =>
  new ProviderFailed(say("provider", status, "The provider could not complete this action."));
export const uploadCut = () =>
  new ProviderFailed(
    say("upload", 400, "Upload interrupted.", "Reopen the provider draft before continuing."),
  );

const refused = (code: string, what: string, next?: string, status = 400) =>
  new Refused(say(code, status, what, next));
export const wrongPlace = () => refused("cursor", "Invalid provider continuation.");
export const searchChanged = () => refused("cursor", "The search changed.", "Start again.");
export const wrongUpload = () => refused("upload", "Unrecognized upload destination.");
export const wrongSender = () => refused("sender", "", "Select a verified sender on this account.");
export const unverified = () => refused("sender", "Unverified sender.");
export const noOriginal = () => refused("parent", "", "Select the original message.");
export const noRecipient = () => refused("recipient", "", "Add a recipient.");
export const isDraft = () => refused("draft", "", "Discard the draft from its editor.");
export const otherMailbox = () => refused("identity", "", "Reconnect the original mailbox.");
export const notSetUp = () =>
  refused("setup", "", "Configure this provider on the mail server first.");
export const wrongFile = () => refused("file", "Invalid attachment.");
export const filesTooLarge = () => refused("size", "Attachments exceed 25 MB.");
export const mimeTooLarge = () => refused("size", "Encoded message is too large for Gmail.");
export const useLabels = () => refused("unsupported", "", "Use labels with Gmail.");
export const editInOutlook = () =>
  refused(
    "unsupported",
    "This draft has an embedded item or a cloud reference.",
    "Edit it in Outlook.",
  );
export const forwardInOutlook = () =>
  refused(
    "unsupported",
    "This message has an attached item or a cloud file.",
    "Forward it in Outlook.",
  );
export const chooseOrganization = () =>
  refused("organization", "", "Choose the organization that this mailbox is for.");
export const otherOrganization = () =>
  refused("organization", "You are not in this organization.", undefined, 403);
export const notTheClient = () => refused("origin", "", "Use the mail client.", 403);
export const signedOut = () => refused("login", "", "Sign in again.", 401);
export const tooLarge = () => refused("size", "Message is too large.", undefined, 413);
/** `field` is a name of our own schemas, such as `to.0`, and never what stood there. */
export const invalid = (field: string) =>
  refused("invalid", "", "Check " + field + " and try again.");

const isSaid = Schema.is(
  Schema.Union([Missing, Throttled, AccessEnded, Conflict, Unclear, ProviderFailed, Refused]),
);
export type Said =
  | Missing
  | Throttled
  | AccessEnded
  | Conflict
  | Unclear
  | ProviderFailed
  | Refused;
/** What somebody can be told, or nothing when it is only for our logs: no network, no database, or a bug. */
export const saidIn = (failure: unknown): Said | undefined =>
  isSaid(failure) ? failure : undefined;
