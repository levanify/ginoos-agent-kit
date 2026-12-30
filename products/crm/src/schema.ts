import { z } from "zod";

const name = z.string().trim().min(1).max(240);
const line = z.string().trim().max(500);
const note = z.string().trim().max(16000);
const id = z.uuid();
const ids = z.array(id).max(100);
const date = z.iso.date();
const time = z.iso.datetime({ offset: true });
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
  name,
  notes: note.optional(),
  tags: z.array(name).max(50).optional(),
  archived: z.boolean().optional(),
  ownerId: id.optional(),
  fields: z
    .record(
      z.string().regex(/^[a-zA-Z][\w -]{0,63}$/),
      z.union([line, z.number(), z.boolean()]),
    )
    .optional(),
};
const links = {
  personIds: ids.optional(),
  companyIds: ids.optional(),
  dealIds: ids.optional(),
  private: z.boolean().optional(),
};
const task = z.strictObject({
  ...links,
  name,
  notes: note.optional(),
  ownerId: id.optional(),
  due: date,
  timeZone: z
    .string()
    .max(80)
    .refine((v) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }, "Invalid time zone")
    .optional(),
  status: z.enum(["Open", "Waiting", "Done"]).optional(),
  priority: z.enum(["Normal", "High"]).optional(),
  snoozeUntil: date.nullable().optional(),
  interactionId: id.optional(),
});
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

/** What creates a record of each kind. */
export const schemas = {
  companies: z.strictObject({
    ...base,
    domain: line.optional(),
    sector: line.optional(),
  }),
  people: z.strictObject({
    ...base,
    email: z.email().max(320).nullable().optional(),
    phone: line.optional(),
    companyId: id.nullable().optional(),
    title: line.optional(),
  }),
  deals: z.strictObject({
    ...base,
    companyId: id,
    pipeline: z.enum(["Sales", "Investment", "Fundraising"]),
    stage: name,
    amount: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe("Minor units, e.g. cents"),
    currency: z.enum(["USD", "EUR", "GBP", "CAD", "AUD", "CHF"]).optional(),
    probability: z.number().min(0).max(100).optional(),
    closeDate: date.nullable().optional(),
    reason: line.optional(),
    source: line.optional(),
    roles: z
      .array(z.strictObject({ personId: id, role: name }))
      .max(100)
      .optional(),
    team: ids
      .optional()
      .describe("Omit to share. Empty array means creator only."),
  }),
  interactions: z.strictObject({
    ...links,
    name,
    notes: note.optional(),
    channel: z.enum(channels),
    occurredAt: time,
    direction: z.enum(["Inbound", "Outbound", "Internal"]).optional(),
    // A nested task shares its parent's audience, including the public
    // followUpId. Use a separate linked task for a narrower audience.
    followUp: task
      .omit({
        personIds: true,
        companyIds: true,
        dealIds: true,
        private: true,
        interactionId: true,
      })
      .optional()
      .describe("Create together with this interaction. Links are inherited."),
  }),
  tasks: task,
} satisfies Record<Kind, z.ZodObject>;

/** What edits one. Some of these fields are fixed after creation, which records.ts checks. */
export const changes = {
  companies: schemas.companies.partial(),
  people: schemas.people.partial(),
  deals: schemas.deals.partial(),
  interactions: schemas.interactions.omit({ followUp: true }).partial(),
  tasks: schemas.tasks.partial(),
} satisfies Record<Kind, z.ZodObject>;

/** Which records of a kind to list. Numbers may come as text, from the address of a request. */
export const filters = z.strictObject({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().nonnegative().default(0),
  q: z.string().default(""),
  related: z.uuid().optional(),
  ownerId: z.uuid().optional(),
  status: z.string().optional(),
  dueThrough: z.iso.date().optional(),
});
export type Filter = Partial<z.output<typeof filters>>;

export type Pipeline = keyof typeof templates;
export type Input<K extends Kind> = z.infer<(typeof schemas)[K]>;
export type Changes<K extends Kind> = z.infer<(typeof changes)[K]>;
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
export const linksOf = (record: Links): string[] =>
  [
    record.companyId,
    record.interactionId,
    ...(record.personIds ?? []),
    ...(record.companyIds ?? []),
    ...(record.dealIds ?? []),
    ...(record.roles ?? []).map((role) => role.personId),
  ].filter((id) => typeof id === "string");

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
export function day(offset = 0, zone?: string) {
  const local = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  return new Date(Date.parse(local) + 86400000 * offset)
    .toISOString()
    .slice(0, 10);
}
export function openTasks(tasks: Row<"tasks">[]) {
  return tasks
    .filter(
      (t) =>
        t.status !== "Done" &&
        (!t.snoozeUntil || t.snoozeUntil <= day(0, t.timeZone)),
    )
    .sort(
      (a, b) =>
        a.due.localeCompare(b.due) ||
        Number(b.priority === "High") - Number(a.priority === "High"),
    );
}

/** Letters that Unicode does not take apart, as people type them on another keyboard. */
const LETTERS: Record<string, string> = {
  ...{ ß: "ss", æ: "ae", œ: "oe", þ: "th" },
  ...{ ø: "o", ł: "l", đ: "d", ð: "d", ħ: "h", ς: "σ" },
};
const LETTER = new RegExp(`[${Object.keys(LETTERS).join("")}]`, "g");
/** The accents of Latin, Greek and Cyrillic, and the vowel points of Hebrew and Arabic. */
const MARKS =
  /[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u064b-\u065f\u0670]/g;
/**
 * The form in which texts are compared in a search: without case, accents and other ways to write the same.
 * Marks that make another letter stay, as in Japanese, Korean and Hindi.
 */
export const fold = (text: string) =>
  text
    .normalize("NFKD")
    // Some letters are only the same through their capitals, such as ı and i.
    .toUpperCase()
    .normalize("NFKD")
    .replace(MARKS, "")
    .toLowerCase()
    .replace(LETTER, (letter) => LETTERS[letter] ?? letter)
    .normalize("NFC");
