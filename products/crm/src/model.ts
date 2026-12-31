/** What a record is, in one place for the page, HTTP, OpenAPI, the tools and the client. */
import {
  email,
  int,
  isoDate,
  isoDateTimeOffset,
  record,
  trimmed,
  uuid,
  withDefault,
} from "@agent-kit/product/effect/schema";
import { Schema, SchemaTransformation } from "effect";

const text = (longest: number) =>
  trimmed.check(Schema.isMaxCodePoints(longest));
const Name = trimmed.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(240),
);
const Line = text(500);
const Note = text(16_000);
const { mutable, optional, NullOr } = Schema;
const Ids = mutable(Schema.Array(uuid)).check(Schema.isMaxLength(100));

export const channels = [
  "Meeting",
  "Call",
  "Email",
  "Introduction",
  "Note",
] as const;
/** Pass or loss: a deal cannot get there without a reason. */
export const lost = ["Passed", "Lost", "Declined"];
export const templates = {
  Sales: ["Discovery", "Qualified", "Proposal", "Negotiation", "Won", "Lost"],
  Investment: [
    "Sourced",
    "Screening",
    "Diligence",
    "Committee",
    "Invested",
    "Passed",
  ],
  Fundraising: [
    "Target",
    "Contacted",
    "Meeting",
    "Diligence",
    "Soft circle",
    "Signed",
    "Declined",
  ],
};
export const closed = [
  "Won",
  "Lost",
  "Invested",
  "Passed",
  "Signed",
  "Declined",
];

const base = {
  name: Name,
  notes: optional(Note),
  tags: optional(mutable(Schema.Array(Name)).check(Schema.isMaxLength(50))),
  archived: optional(Schema.Boolean),
  ownerId: optional(uuid),
  fields: optional(
    record(
      Schema.String.check(Schema.isPattern(/^[a-zA-Z][\w -]{0,63}$/)),
      Schema.Union([Line, Schema.Finite, Schema.Boolean]),
    ),
  ),
};
const links = {
  personIds: optional(Ids),
  companyIds: optional(Ids),
  dealIds: optional(Ids),
  private: optional(Schema.Boolean),
};
const isTimeZone = (timeZone: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
};
/** What a task is without its links. A follow-up gets those of its interaction. */
const work = {
  name: Name,
  notes: optional(Note),
  ownerId: optional(uuid),
  due: isoDate,
  timeZone: optional(
    Schema.String.check(
      Schema.isMaxCodePoints(80),
      Schema.makeFilter<string>(isTimeZone, { message: "Invalid time zone" }),
    ),
  ),
  status: optional(Schema.Literals(["Open", "Waiting", "Done"])),
  priority: optional(Schema.Literals(["Normal", "High"])),
  snoozeUntil: optional(NullOr(isoDate)),
};
export const kinds = [
  "companies",
  "people",
  "deals",
  "interactions",
  "tasks",
] as const;
export type Kind = (typeof kinds)[number];
export const isKind = (text: string): text is Kind =>
  kinds.some((kind) => kind === text);

const company = {
  ...base,
  domain: optional(Line),
  sector: optional(Line),
};
const person = {
  ...base,
  email: optional(NullOr(email.check(Schema.isMaxCodePoints(320)))),
  phone: optional(Line),
  companyId: optional(NullOr(uuid)),
  title: optional(Line),
};
const deal = {
  ...base,
  companyId: uuid,
  pipeline: Schema.Literals(["Sales", "Investment", "Fundraising"]),
  stage: Name,
  amount: optional(int.check(Schema.isGreaterThanOrEqualTo(0))).annotate({
    description: "Minor units, e.g. cents",
  }),
  currency: optional(
    Schema.Literals(["USD", "EUR", "GBP", "CAD", "AUD", "CHF"]),
  ),
  probability: optional(
    Schema.Finite.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(100),
    ),
  ),
  closeDate: optional(NullOr(isoDate)),
  reason: optional(Line),
  source: optional(Line),
  roles: optional(
    mutable(Schema.Array(Schema.Struct({ personId: uuid, role: Name }))).check(
      Schema.isMaxLength(100),
    ),
  ),
  team: optional(Ids).annotate({
    description: "Omit to share. Empty array means creator only.",
  }),
};
const interaction = {
  ...links,
  name: Name,
  notes: optional(Note),
  channel: Schema.Literals(channels),
  occurredAt: isoDateTimeOffset,
  direction: optional(Schema.Literals(["Inbound", "Outbound", "Internal"])),
};
const task = { ...links, ...work, interactionId: optional(uuid) };

/** What creates a record of each kind. */
export const Creates = {
  companies: Schema.Struct(company),
  people: Schema.Struct(person),
  deals: Schema.Struct(deal),
  interactions: Schema.Struct({
    ...interaction,
    // A nested task shares its parent's audience, including the public
    // followUpId. Use a separate linked task for a narrower audience.
    followUp: optional(Schema.Struct(work)).annotate({
      description:
        "Create together with this interaction. Links are inherited.",
    }),
  }),
  tasks: Schema.Struct(task),
} as const satisfies Record<Kind, Schema.Top>;

/** What edits one. Some of these fields are fixed after creation, which src/rights.ts checks. */
export const Edits = {
  companies: Schema.Struct({ ...company, name: optional(Name) }),
  people: Schema.Struct({ ...person, name: optional(Name) }),
  deals: Schema.Struct({
    ...deal,
    name: optional(Name),
    companyId: optional(uuid),
    pipeline: optional(deal.pipeline),
    stage: optional(Name),
  }),
  interactions: Schema.Struct({
    ...interaction,
    name: optional(Name),
    channel: optional(interaction.channel),
    occurredAt: optional(isoDateTimeOffset),
  }),
  tasks: Schema.Struct({
    ...task,
    name: optional(Name),
    due: optional(isoDate),
  }),
} as const satisfies Record<Kind, Schema.Top>;

/** A number, also when it comes as text from the address of a request. */
const numeric = Schema.Unknown.pipe(
  Schema.decodeTo(
    int,
    SchemaTransformation.transform({
      decode: (value: unknown) => Number(value),
      encode: (value): unknown => value,
    }),
  ),
);
/** Which records of a kind to list. */
export const Filters = Schema.Struct({
  limit: numeric
    .check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(500))
    .pipe(withDefault(100)),
  offset: numeric.check(Schema.isGreaterThanOrEqualTo(0)).pipe(withDefault(0)),
  q: Schema.String.pipe(withDefault("")),
  related: optional(uuid),
  ownerId: optional(uuid),
  status: optional(Schema.String),
  dueThrough: optional(isoDate),
});

/** What the types of this package always said: plain data that a program may build step by step. */
type Plain<T> = T extends string | number | boolean | null | undefined
  ? T
  : { -readonly [Key in keyof T]: Plain<T[Key]> };

export type Filter = Partial<Plain<typeof Filters.Type>>;
export type Pipeline = keyof typeof templates;
export type Input<K extends Kind> = Plain<(typeof Creates)[K]["Type"]>;
export type Changes<K extends Kind> = Plain<(typeof Edits)[K]["Type"]>;
export type Meta = {
  id: string;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  followUpId?: string;
};
type ByKind = { [K in Kind]: Omit<Input<K>, "followUp"> & Meta };
export type Row<K extends Kind> = ByKind[K];

/** What records of any kind point to. */
export interface Links {
  companyId?: string | null | undefined;
  interactionId?: string | undefined;
  personIds?: string[] | undefined;
  companyIds?: string[] | undefined;
  dealIds?: string[] | undefined;
  roles?: { personId: string }[] | undefined;
}
export type Member = {
  id: string;
  name: string;
  role: "editor" | "viewer";
  /** Set for somebody who left. They own what they owned, and get nothing new. */
  former?: true;
};
export type Settings = {
  me: Member;
  members: Member[];
  pipelines: typeof templates;
};
export type Workspace = { [K in Kind]: Row<K>[] } & Settings;
export type Context<K extends Kind> = {
  record: Row<K>;
  company: Row<"companies"> | null;
  deals: Row<"deals">[];
  tasks: Row<"tasks">[];
  interactions: Row<"interactions">[];
};
export type Change = {
  kind: Kind;
  id: string;
  version: number;
  actor: string;
  via: string;
  at: string;
  record: Row<Kind>;
};
export type Preview = {
  rows: { name: string; email: string; company: string; result: string }[];
  added: number;
};
/** Who asks, and the organizations they can switch to with the X-Organization header. */
export type Me = {
  organization: string;
  organizations: { id: string; name: string }[];
};
