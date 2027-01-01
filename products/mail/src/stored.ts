// The shapes that are sealed and stored. Rows of every earlier version have them, and an older version can still read
// what this one writes. So a new field has to be optional, and fields that nobody here knows are kept. The first
// versions stored what a provider said without a look at it, so a field can be missing, null or something else.
import { Effect, Option, Redacted, Schema, SchemaTransformation } from "effect";
import { AccountId, DraftId, MessageId, Provider, SendKey } from "./inputs.ts";
import type * as Shown from "./types.ts";

const list = <S extends Schema.Constraint>(of: S) => Schema.mutable(Schema.Array(of));
/** What cannot be read is not there. */
const maybe = <S extends Schema.Constraint>(of: S) =>
  Schema.optional(Schema.catchDecoding<S>(() => Effect.succeedNone)(of));
/** What cannot be read, or is not there, is this instead. One odd message must not close the whole mailbox. */
const or = <S extends Schema.Constraint>(of: S, otherwise: () => S["Type"]) => {
  const read = Schema.catchDecoding<S>(() => Effect.sync(() => Option.some(otherwise())))(of);
  return Schema.withDecodingDefaultTypeKey<typeof read>(Effect.sync(otherwise))(read);
};
const words = or(Schema.String, () => "");
const number = or(Schema.Finite, () => 0);
const yes = or(Schema.Boolean, () => false);
const record = <S extends Schema.Constraint>(of: S) =>
  Schema.Record(Schema.String, Schema.mutableKey(of));
const more = [Schema.Record(Schema.String, Schema.Unknown)] as const;

export const Folder = Schema.Literals([
  "inbox",
  "archive",
  "sent",
  "trash",
  "drafts",
  "junk",
  "other",
]);
const Address = Schema.Struct({ email: words, name: maybe(Schema.String) });
const Collection = Schema.Struct({
  id: Schema.String,
  name: words,
  kind: Schema.Literals(["label", "folder", "category"]),
});
const Secret = Schema.RedactedFromValue(Schema.String);
/** The access that a provider gave. `subject` is its own name for the mailbox. */
export const Grant = Schema.Struct({
  access: or(Secret, () => Redacted.make("")),
  refresh: or(Secret, () => Redacted.make("")),
  expires: number,
  subject: words,
});
export type Grant = typeof Grant.Type;
/** A subscription for notifications. */
const Watch = Schema.Struct({ id: Schema.String, renew: number, secret: maybe(Secret) });
export const Local = Schema.StructWithRest(
  Schema.Struct({
    id: AccountId,
    owner: Schema.String,
    provider: Provider,
    email: words,
    name: words,
    signature: words,
    demo: Schema.Boolean,
    grant: maybe(Grant),
    watch: maybe(Watch),
    checkpoints: or(record(Schema.String), () => ({})),
    folders: or(record(Folder), () => ({})),
    collections: or(list(Collection), () => []),
    aliases: or(list(Schema.String), () => []),
    synced: number,
    error: maybe(Schema.String),
    partial: maybe(Schema.Boolean),
    missed: maybe(list(MessageId)),
    pushError: maybe(Schema.Boolean),
    backoff: maybe(Schema.Finite),
  }),
  more,
);
/** An account as the server knows it. Only who has claimed it may change this copy, and nobody else has it. */
export type Local = {
  readonly id: AccountId;
  readonly owner: string;
  /** The organization that it was connected for. Null when it belongs to the person alone. */
  readonly organization: string | null;
  readonly provider: "gmail" | "outlook";
  readonly demo: boolean;
  email: string;
  name: string;
  signature: string;
  grant?: Grant | undefined;
  watch?: typeof Watch.Type | undefined;
  /** Where the next sync goes on, in the words of the provider. */
  checkpoints: Record<string, string>;
  /** What each folder of Outlook is for us. */
  folders: Record<string, typeof Folder.Type>;
  collections: (typeof Collection.Type)[];
  aliases: string[];
  synced: number;
  error?: string | undefined;
  partial?: boolean | undefined;
  /** The messages that the provider could not give, those tried last at the end. */
  missed?: MessageId[] | undefined;
  pushError?: boolean | undefined;
  backoff?: number | undefined;
};

const addresses = or(list(Address), () => []);
const isText = Schema.is(Schema.String);
/** Without the empty places that the first version left where Outlook named no folder. */
const tags = or(
  list(Schema.Unknown).pipe(
    Schema.decodeTo(
      list(Schema.String),
      SchemaTransformation.transform({
        decode: (all: readonly unknown[]) => all.filter(isText),
        encode: (all: readonly string[]): unknown[] => [...all],
      }),
    ),
  ),
  () => [],
);
/** A live account keeps only the summary of a message, and a sample account all of it. */
export const Message = Schema.StructWithRest(
  Schema.Struct({
    accountId: AccountId,
    id: MessageId,
    thread: words,
    revision: words,
    date: number,
    from: or(Address, () => ({ email: "" })),
    to: addresses,
    cc: addresses,
    bcc: addresses,
    replyTo: addresses,
    subject: words,
    preview: words,
    folder: or(Folder, (): typeof Folder.Type => "other"),
    unread: yes,
    starred: yes,
    tags,
    hasFiles: yes,
    draftId: maybe(DraftId),
    internetId: maybe(Schema.String),
    references: maybe(list(Schema.String)),
    text: maybe(Schema.String),
    html: maybe(Schema.String),
    files: maybe(
      list(
        Schema.Struct({
          name: Schema.String,
          type: Schema.String,
          size: Schema.Finite,
          data: Schema.String,
          cid: maybe(Schema.String),
          remoteId: maybe(Schema.String),
        }),
      ),
    ),
    omitted: maybe(list(Schema.String)),
  }),
  more,
);
type Ids = {
  readonly id: MessageId;
  readonly accountId: AccountId;
  readonly draftId?: DraftId | undefined;
};
export type Summary = Omit<Shown.Message, keyof Ids> & Ids;
export type Detail = Omit<Shown.Detail, keyof Ids> & Ids;
type Body = "text" | "html" | "files";
/** What is stored of a message. Only a sample account has the body. */
export type Kept = Omit<Detail, Body> & { readonly [Name in Body]?: Detail[Name] | undefined };

/**
 * One send. `checking` until its end is known: a server that stops in the middle of it leaves this behind, and nothing
 * sends again by itself.
 */
export const Submission = Schema.StructWithRest(
  Schema.Struct({
    id: SendKey,
    draftId: DraftId,
    revision: Schema.String,
    state: Schema.Literals(["checking", "submitted", "sent", "rejected"]),
    at: maybe(Schema.Finite),
    subject: maybe(Schema.String),
    messageId: maybe(MessageId),
  }),
  more,
);
type SentIds = {
  readonly id: SendKey;
  readonly draftId: DraftId;
  readonly messageId?: MessageId | undefined;
};
export type Submission = Omit<Shown.Submission, keyof SentIds> & SentIds;

/** A sign-in at a provider that has begun. */
export const Connecting = Schema.Struct({
  owner: Schema.String,
  verifier: Secret,
  browser: Schema.String,
  provider: Provider,
  expires: Schema.Finite,
  accountId: maybe(AccountId),
  organization: Schema.NullOr(Schema.String),
});
export type Connecting = typeof Connecting.Type;
/** Where a search goes on. The browser keeps it, so it says whose search it was. */
export const Cursor = Schema.Struct({
  owner: Schema.String,
  params: Schema.Unknown,
  after: Schema.String,
});
