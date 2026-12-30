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
};
export type Kind = keyof typeof schemas;
export const kinds = Object.keys(schemas) as Kind[];
export type Input<K extends Kind> = z.infer<(typeof schemas)[K]>;
export type Meta = {
  id: string;
  version: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};
export type Row<K extends Kind> = Omit<Input<K>, "followUp"> &
  Meta & { followUpId?: string };
export type Member = { id: string; name: string; role: "editor" | "viewer" };
export type Workspace = { [K in Kind]: Row<K>[] } & {
  me: Member;
  members: Member[];
  pipelines: typeof templates;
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
export type Filter = {
  q?: string;
  related?: string;
  offset?: number;
  limit?: number;
  ownerId?: string;
  status?: string;
  dueThrough?: string;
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
