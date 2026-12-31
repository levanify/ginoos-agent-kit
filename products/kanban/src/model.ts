import { z } from "zod";

export const id = z.string().trim().min(1).max(160);
export const key = z.string().regex(/^[A-Z][A-Z0-9]{0,11}$/);
const title = z.string().trim().min(1).max(240);
const date = z.iso.date();
const kinds = z.enum([
  "task",
  "bug",
  "story",
  "epic",
  "improvement",
  "subtask",
]);
const priorities = z.enum(["none", "low", "medium", "high", "urgent"]);
const column = z.strictObject({
  id,
  name: title,
  stage: z.enum(["backlog", "todo", "active", "done", "canceled"]),
  limit: z.int().positive().nullable(),
});
export type Column = z.infer<typeof column>;
export const defaults: Column[] = [
  { id: "backlog", name: "Backlog", stage: "backlog", limit: null },
  { id: "todo", name: "To do", stage: "todo", limit: null },
  { id: "doing", name: "In progress", stage: "active", limit: null },
  { id: "review", name: "In review", stage: "active", limit: null },
  { id: "done", name: "Done", stage: "done", limit: null },
];
const cycle = z.strictObject({ id, name: title, start: date, end: date });
const checklist = z
  .array(z.strictObject({ title, done: z.boolean() }))
  .max(200);
/** Also in an own network, such as http://wiki/page. The page makes a link of it, so never another protocol. */
const link = z
  .url({ protocol: /^https?$/, error: "Use an http or https link" })
  .max(2048);
const unique = (v: string[]) => new Set(v).size === v.length;
const fields = z.strictObject({
  title,
  description: z.string().max(30000),
  kind: kinds,
  priority: priorities,
  assignee: id.nullable(),
  due: date.nullable(),
  start: date.nullable(),
  estimate: z.number().nonnegative().max(100000).nullable(),
  labels: z.array(id).max(40).refine(unique),
  checklist,
  parent: id.nullable(),
  blockedBy: z.array(id).max(100).refine(unique),
  cycle: id.nullable(),
  references: z
    .array(z.string().regex(/^kitref[.]v1[.][A-Za-z0-9_-]{32,4096}$/))
    .max(20)
    .optional(),
  links: z.array(link).max(40),
});
export const filters = z
  .strictObject({
    text: z.string().max(300),
    column: id,
    kind: kinds,
    priority: priorities,
    assignee: id.nullable(),
    label: id,
    cycle: id.nullable(),
    parent: id.nullable(),
    blocked: z.boolean(),
    overdue: z.boolean(),
    archived: z.boolean(),
    dueBy: date,
    closed: z.boolean(),
  })
  .partial();
const view = z.strictObject({ name: title, filter: filters });
export const edit = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("createProject"),
    name: title,
    description: z.string().max(4000).optional(),
  }),
  z.strictObject({
    type: z.literal("configure"),
    name: title.optional(),
    description: z.string().max(4000).optional(),
    columns: z.array(column).min(1).max(60).optional(),
    archived: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal("saveCycle"), cycle }),
  z.strictObject({ type: z.literal("saveView"), view }),
  z.strictObject({ type: z.literal("deleteView"), name: title }),
  z.strictObject({
    type: z.literal("create"),
    fields: fields.partial().required({ title: true }),
    column: id.optional(),
    before: id.optional(),
  }),
  z.strictObject({
    type: z.literal("update"),
    task: id,
    fields: fields.partial(),
  }),
  z.strictObject({
    type: z.literal("move"),
    task: id,
    column: id,
    before: id.optional(),
  }),
  z.strictObject({
    type: z.literal("archive"),
    task: id,
    archived: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("comment"),
    task: id,
    body: z.string().trim().min(1).max(10000),
  }),
]);
export const change = z.strictObject({
  project: key,
  expectedRevision: z.int().nonnegative().optional(),
  requestId: id.optional(),
  edits: z.array(edit).min(1).max(100),
});
export type Edit = z.infer<typeof edit>;
export type Change = z.infer<typeof change>;
export type Filter = z.infer<typeof filters>;
export type Author = {
  id: string;
  name: string;
  agent?: { name: string; id: string };
};
export type Session = {
  delegated?: boolean;
  trace?: string;
  directoryPartial?: boolean;
  organization: string;
  actor: Author;
  admin: boolean;
  write: boolean;
  members: { id: string; name: string }[];
  /**
   * For a host that looks up only some people: the IDs that it looked for, members or not. A change that by now
   * concerns somebody else is then refused with `conflict`, so that nobody is left out.
   */
  asked?: string[];
};
export interface Task extends z.infer<typeof fields> {
  id: string;
  column: string;
  archived: boolean;
  reporter: string;
  created: string;
  updated: string;
  started: string | null;
  completed: string | null;
  comments: { author: Author; body: string; at: string }[];
}
export interface Project {
  key: string;
  name: string;
  description: string;
  owner: string;
  archived: boolean;
  revision: number;
  columns: Column[];
  tasks: Task[];
  cycles: z.infer<typeof cycle>[];
  views: z.infer<typeof view>[];
}
export interface Event {
  revision: number;
  author: Author;
  at: string;
  edits: { action: Edit; task?: string }[];
}
export class KanbanError extends Error {
  constructor(
    public code: "invalid" | "missing" | "conflict" | "forbidden",
    message: string,
  ) {
    super(message);
  }
}
export function requireThat(
  ok: unknown,
  message: string,
  code: KanbanError["code"] = "invalid",
): asserts ok {
  if (!ok) throw new KanbanError(code, message);
}
