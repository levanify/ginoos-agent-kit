// What the server takes from others: every field of every request, and what is refused.
import { Result, Schema, type SchemaIssue, SchemaTransformation } from "effect";
import { invalid, type Refused } from "./failures.ts";

/** A line break could add a header or a path segment to a request to a provider. */
const line = Schema.String.check(
  Schema.makeFilter((s: string) => !["\r", "\n", "\0"].some((c) => s.includes(c)), {
    expected: "text on one line",
  }),
);
const id = line.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(1024),
  Schema.makeFilter((s: string) => s !== "." && s !== "..", { expected: "an ID" }),
);
const single = line.check(Schema.isMaxLength(998));
const email = single.check(
  Schema.isPattern(
    /^(?:[A-Za-z0-9_'+-]+\.)*[A-Za-z0-9_'+-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/,
  ),
);
const text = (most: number) => Schema.String.check(Schema.isMaxLength(most));
const list = <S extends Schema.Constraint>(of: S, most: number) =>
  Schema.mutable(Schema.Array(of)).check(Schema.isMaxLength(most));
const whole = (least: number, most: number) =>
  Schema.Int.check(Schema.isBetween({ minimum: least, maximum: most }));

export const AccountId = Schema.String.pipe(Schema.brand("AccountId"));
export type AccountId = typeof AccountId.Type;
/** Names a message at its provider. In Outlook a draft has the same ID as its message, and in Gmail it does not. */
export const MessageId = Schema.String.pipe(Schema.brand("MessageId"));
export type MessageId = typeof MessageId.Type;
export const DraftId = Schema.String.pipe(Schema.brand("DraftId"));
export type DraftId = typeof DraftId.Type;
/** Chosen by who sends, once for each message, so that the same send can be asked about and never happens twice. */
export const SendKey = Schema.String.pipe(Schema.brand("SendKey"));
export type SendKey = typeof SendKey.Type;
const givenAccount = id.pipe(Schema.brand("AccountId")),
  givenMessage = id.pipe(Schema.brand("MessageId")),
  givenDraft = id.pipe(Schema.brand("DraftId")),
  givenKey = id.pipe(Schema.brand("SendKey"));

export const mediaType = /^[\w.+-]+\/[\w.+-]+$/;
const File = Schema.Struct({
  name: id,
  type: single.check(Schema.isPattern(mediaType)),
  size: whole(0, 25000000),
  data: Schema.String,
  remoteId: Schema.optionalKey(id),
  cid: Schema.optionalKey(id),
});
export const Provider = Schema.Literals(["gmail", "outlook"]);
export const Draft = Schema.Struct({
  draftId: Schema.optionalKey(givenDraft),
  revision: Schema.optionalKey(id),
  parent: Schema.optionalKey(givenMessage),
  copyOf: Schema.optionalKey(
    Schema.Struct({ id, thread: id, references: Schema.optionalKey(list(single, 1000)) }),
  ),
  kind: Schema.Literals(["new", "reply", "replyAll", "forward"]),
  from: email,
  to: list(email, 100),
  cc: list(email, 100),
  bcc: list(email, 100),
  text: text(1000000),
  html: Schema.optionalKey(text(2000000)),
  subject: single,
  files: list(File, 100),
});
export type Draft = typeof Draft.Type;
export const Action = Schema.Union([
  Schema.Struct({ type: Schema.Literal("undo"), folder: Schema.Literals(["trash", "archive"]) }),
  Schema.Struct({ type: Schema.Literals(["read", "star"]), value: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literals(["archive", "restore", "trash"]) }),
  Schema.Struct({ type: Schema.Literal("move"), id }),
  Schema.Struct({ type: Schema.Literal("tag"), id, value: Schema.Boolean }),
]);
export type Action = typeof Action.Type;
export const Connect = Schema.Struct({
  provider: Provider,
  accountId: Schema.optionalKey(AccountId),
  organization: Schema.optionalKey(Schema.String),
});
export const Find = Schema.Struct({
  term: Schema.String.pipe(
    Schema.decodeTo(
      Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
      SchemaTransformation.trim(),
    ),
  ),
  accountId: Schema.optionalKey(AccountId),
});
export const Search = Schema.Struct({
  accountId: Schema.optionalKey(givenAccount),
  folder: Schema.optionalKey(
    Schema.Literals([
      "all",
      "starred",
      "inbox",
      "drafts",
      "sent",
      "archive",
      "trash",
      "junk",
      "other",
    ]),
  ),
  tag: Schema.optionalKey(id),
  q: Schema.optionalKey(single),
  from: Schema.optionalKey(single),
  to: Schema.optionalKey(single),
  subject: Schema.optionalKey(single),
  after: Schema.optionalKey(Schema.Finite),
  before: Schema.optionalKey(Schema.Finite),
  unread: Schema.optionalKey(Schema.Boolean),
  files: Schema.optionalKey(Schema.Boolean),
  limit: Schema.optionalKey(whole(1, 100)),
  cursor: Schema.optionalKey(text(20000)),
});
export type Search = typeof Search.Type;
export const Settings = Schema.Struct({
  name: single.check(Schema.isMinLength(1)),
  signature: text(5000),
});
export const Open = Schema.Struct({ messageId: givenMessage });
export const Thread = Schema.Struct({ thread: id });
export const Version = Schema.Struct({ draftId: givenDraft, revision: id });
export const Send = Schema.Struct({ draftId: givenDraft, revision: id, key: givenKey });
export const Status = Schema.Struct({ key: givenKey });
export const Update = Schema.Struct({
  ids: list(givenMessage, 100).check(Schema.isMinLength(1)),
  action: Action,
});
/** What Outlook says when mail came. */
export const GraphEvents = Schema.Struct({
  value: list(
    Schema.Struct({
      subscriptionId: Schema.String,
      clientState: Schema.String,
      lifecycleEvent: Schema.optionalKey(Schema.String),
    }),
    500,
  ),
});
/** What Google says when mail came. `data` holds a `GmailEvent`. */
export const PubSub = Schema.Struct({
  subscription: Schema.String,
  message: Schema.Struct({ data: Schema.String }),
});
export const GmailEvent = Schema.Struct({ emailAddress: Schema.String });

/** Whether only a limit of ours refuses it, and not its shape. Then it is clear which member of a union was meant. */
const isLimit = (issue: SchemaIssue.Issue): boolean => {
  switch (issue._tag) {
    case "Filter":
      return true;
    case "Pointer":
    case "Encoding":
      return isLimit(issue.issue);
    case "Composite":
    case "AnyOf":
      return issue.issues.length > 0 && issue.issues.every(isLimit);
    default:
      return false;
  }
};
/** The first field that is wrong, such as `to.0`. Empty when it is the input itself, or a field that nobody knows. */
const fieldOf = (issue: SchemaIssue.Issue): readonly string[] => {
  switch (issue._tag) {
    case "Pointer":
      return issue.issue._tag === "UnexpectedKey"
        ? []
        : [...issue.path.map(String), ...fieldOf(issue.issue)];
    case "Encoding":
    case "Filter":
      return fieldOf(issue.issue);
    case "Composite":
      return issue.issues[0] ? fieldOf(issue.issues[0]) : [];
    case "AnyOf": {
      const meant = issue.issues.filter(isLimit);
      return meant.length === 1 && meant[0] ? fieldOf(meant[0]) : [];
    }
    default:
      return [];
  }
};
/** Takes an input, or says which field is wrong. Fields that nobody knows are left out, unless they are refused. */
export const take = <A>(
  schema: Schema.ConstraintDecoder<A>,
  unknownFields: "ignore" | "error" = "ignore",
) => {
  const decode = Schema.decodeUnknownResult(schema, {
    errors: "all",
    onExcessProperty: unknownFields,
  });
  return (input: unknown): Result.Result<A, Refused> =>
    Result.mapError(decode(input), ({ issue }) => invalid(fieldOf(issue).join(".") || "the input"));
};
