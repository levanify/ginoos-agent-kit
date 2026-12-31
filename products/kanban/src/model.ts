import { int, isoDate, oneOf, trimmed, urlOf } from "@agent-kit/product/effect";
import { Schema, Struct } from "effect";

/** Hosts could always change what they got, so the public types stay so. */
type Open<T> = { -readonly [Name in keyof T]: T[Name] };

const text = (least: number, most: number) =>
  trimmed.check(Schema.isMinCodePoints(least), Schema.isMaxCodePoints(most));
const words = (most: number) =>
  Schema.String.check(Schema.isMaxCodePoints(most));
const list = <S extends Schema.Constraint>(item: S) =>
  Schema.mutable(Schema.Array(item));
/** Each only once. */
const once = Schema.makeFilter(
  (all: readonly string[]) => new Set(all).size === all.length,
);

export const id = text(1, 160);
export const key = Schema.String.check(
  Schema.isPattern(/^[A-Z][A-Z0-9]{0,11}$/),
);
const title = text(1, 240);
const kinds = Schema.Literals([
  "task",
  "bug",
  "story",
  "epic",
  "improvement",
  "subtask",
]);
const priorities = Schema.Literals(["none", "low", "medium", "high", "urgent"]);
const column = Schema.Struct({
  id,
  name: title,
  stage: Schema.Literals(["backlog", "todo", "active", "done", "canceled"]),
  limit: Schema.NullOr(int.check(Schema.isGreaterThan(0))),
});
export type Column = Open<typeof column.Type>;
const cycle = Schema.Struct({ id, name: title, start: isoDate, end: isoDate });
export type Cycle = Open<typeof cycle.Type>;
const step = Schema.Struct({ title, done: Schema.Boolean });
const NO_LINK = { message: "Use an http or https link" };
/** Also in an own network, such as http://wiki/page. The page makes a link of it, so never another protocol. */
const link = urlOf(/^https?$/)
  .annotate(NO_LINK)
  .check(Schema.isMaxCodePoints(2048, NO_LINK));

const fields = Schema.Struct({
  title,
  description: words(30000),
  kind: kinds,
  priority: priorities,
  assignee: Schema.NullOr(id),
  due: Schema.NullOr(isoDate),
  start: Schema.NullOr(isoDate),
  estimate: Schema.NullOr(
    Schema.Finite.check(
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(100000),
    ),
  ),
  labels: list(id).check(Schema.isMaxLength(40), once),
  checklist: list(step).check(Schema.isMaxLength(200)),
  parent: Schema.NullOr(id),
  blockedBy: list(id).check(Schema.isMaxLength(100), once),
  cycle: Schema.NullOr(id),
  references: list(
    Schema.String.check(
      Schema.isPattern(/^kitref[.]v1[.][A-Za-z0-9_-]{32,4096}$/),
    ),
  ).check(Schema.isMaxLength(20)),
  links: list(link).check(Schema.isMaxLength(40)),
});
const some = fields.mapFields(Struct.map(Schema.optional));
export const filters = Schema.Struct({
  text: words(300),
  column: id,
  kind: kinds,
  priority: priorities,
  assignee: Schema.NullOr(id),
  label: id,
  cycle: Schema.NullOr(id),
  parent: Schema.NullOr(id),
  blocked: Schema.Boolean,
  overdue: Schema.Boolean,
  archived: Schema.Boolean,
  dueBy: isoDate,
  closed: Schema.Boolean,
}).mapFields(Struct.map(Schema.optional));
export type Filter = Open<typeof filters.Type>;
const view = Schema.Struct({ name: title, filter: filters });
export type View = Open<typeof view.Type>;

export const edit = oneOf("type", [
  Schema.Struct({
    type: Schema.Literal("createProject"),
    name: title,
    description: Schema.optional(words(4000)),
  }),
  Schema.Struct({
    type: Schema.Literal("configure"),
    name: Schema.optional(title),
    description: Schema.optional(words(4000)),
    columns: Schema.optional(
      list(column).check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    ),
    archived: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("saveCycle"), cycle }),
  Schema.Struct({ type: Schema.Literal("saveView"), view }),
  Schema.Struct({ type: Schema.Literal("deleteView"), name: title }),
  Schema.Struct({
    type: Schema.Literal("create"),
    fields: some.mapFields(Struct.assign({ title })),
    column: Schema.optional(id),
    before: Schema.optional(id),
  }),
  Schema.Struct({ type: Schema.Literal("update"), task: id, fields: some }),
  Schema.Struct({
    type: Schema.Literal("move"),
    task: id,
    column: id,
    before: Schema.optional(id),
  }),
  Schema.Struct({
    type: Schema.Literal("archive"),
    task: id,
    archived: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("comment"),
    task: id,
    body: text(1, 10000),
  }),
]);
export const change = Schema.Struct({
  project: key,
  expectedRevision: Schema.optional(
    int.check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  requestId: Schema.optional(id),
  edits: list(edit).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
});
type Each<T> = T extends unknown ? Open<T> : never;
export type Edit = Each<typeof edit.Type>;
export type Change = Open<typeof change.Type>;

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
const author = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  agent: Schema.optionalKey(
    Schema.Struct({ id: Schema.String, name: Schema.String }),
  ),
});
const { references, ...always } = fields.fields;
export const task = Schema.Struct({
  id: Schema.String,
  archived: Schema.Boolean,
  reporter: Schema.String,
  created: Schema.String,
  updated: Schema.String,
  started: Schema.NullOr(Schema.String),
  completed: Schema.NullOr(Schema.String),
  column: Schema.String,
  ...always,
  /** Only there if somebody gave some. */
  references: Schema.optional(references),
  comments: list(
    Schema.Struct({ author, body: Schema.String, at: Schema.String }),
  ),
});
export type Task = Open<typeof task.Type>;
export const project = Schema.Struct({
  key,
  name: Schema.String,
  description: Schema.String,
  owner: Schema.String,
  archived: Schema.Boolean,
  revision: int,
  columns: list(column),
  tasks: list(task),
  cycles: list(cycle),
  views: list(view),
});
export interface Project extends Omit<
  Open<typeof project.Type>,
  "columns" | "tasks" | "cycles" | "views"
> {
  columns: Column[];
  tasks: Task[];
  cycles: Cycle[];
  views: View[];
}
/** One change, as the history keeps it. */
export const event = Schema.Struct({
  revision: int,
  author,
  at: Schema.String,
  edits: list(
    Schema.Struct({ action: edit, task: Schema.optionalKey(Schema.String) }),
  ),
});
export interface Event {
  revision: number;
  author: Author;
  at: string;
  edits: { action: Edit; task?: string }[];
}
export const notice = Schema.Struct({
  id: int,
  seen: Schema.Boolean,
  task: Schema.String,
  title: Schema.String,
  author,
  at: Schema.String,
  /** Why somebody is told of it. */
  reason: Schema.Literals(["comment", "moved", "assigned"]),
});
export type Notice = Omit<Open<typeof notice.Type>, "author"> & {
  author: Author;
};
