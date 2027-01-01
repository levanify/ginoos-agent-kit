import { Result } from "effect";
import type { Column, Edit, Notice, Project, Session, Task } from "./model.js";
import { Conflict, Forbidden, Invalid, Missing, type Refused } from "./refusals.js";

type Checked<T> = Result.Result<T, Refused>;
/** One of the refusals, as a class. */
type Kind<Why> = new (fields: { message: string }) => Why;

const refuse = <Why>(Why: Kind<Why>, message: string) => Result.fail(new Why({ message }));
type Real<T> = Exclude<T, undefined | null | false | "" | 0>;
const isReal = <T>(value: T): value is Real<T> => !!value;
/** Gives the value if there is one, and says no if there is not. */
export const need = <T, Why>(
  value: T,
  Why: Kind<Why>,
  message: string,
): Result.Result<Real<T>, Why> => (isReal(value) ? Result.succeed(value) : refuse(Why, message));

export const defaults: Column[] = [
  { id: "backlog", name: "Backlog", stage: "backlog", limit: null },
  { id: "todo", name: "To do", stage: "todo", limit: null },
  { id: "doing", name: "In progress", stage: "active", limit: null },
  { id: "review", name: "In review", stage: "active", limit: null },
  { id: "done", name: "Done", stage: "done", limit: null },
];
export function emptyProject(key: string, owner: string): Project {
  return {
    key,
    owner,
    name: "",
    description: "",
    archived: false,
    revision: 0,
    columns: structuredClone(defaults),
    tasks: [],
    cycles: [],
    views: [],
  };
}

/** Notes when work on a task began and ended, by the column that it is in. */
function dates(p: Project, t: Task, now: string): Checked<void> {
  const column = p.columns.find((c) => c.id === t.column);
  if (!column) return refuse(Invalid, "Unknown column " + t.column);
  if (column.stage === "active") t.started ??= now;
  if (column.stage === "done") t.completed ??= now;
  else t.completed = null;
  return Result.void;
}
function place(p: Project, t: Task, column: string, before?: string): Checked<void> {
  if (before === t.id) return refuse(Invalid, "Cannot rank relative to itself");
  const i = p.tasks.indexOf(t);
  if (i !== -1) p.tasks.splice(i, 1);
  const pos = before
    ? p.tasks.findIndex((x) => x.id === before && x.column === column && !x.archived)
    : p.tasks.length;
  if (pos < 0) return refuse(Invalid, "Ranking target must be in the destination column");
  t.column = column;
  p.tasks.splice(pos, 0, t);
  return Result.void;
}
/** Callers can pass explicit undefined for an optional property. It means the same as leaving it out. */
function given<T extends object>(fields: T) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- it has the same fields, and TypeScript does not see which are gone
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
}
function put<T>(list: T[], value: T, same: (v: T) => boolean) {
  const index = list.findIndex(same);
  if (index < 0) list.push(value);
  else list[index] = value;
}

const LEFT = "Choose a current member of this organization";
const isMember = (s: Session, id: string) => s.members.some((m) => m.id === id);
/**
 * Changes a private snapshot, and gives the task that it changed. Only the final state of a batch
 * needs to fit work limits, which `validate` checks. After a refusal nobody may use the snapshot.
 */
export const apply = (p: Project, e: Edit, s: Session, now: string): Checked<Task | undefined> =>
  Result.gen(function* () {
    yield* need(!p.archived || e.type === "configure", Conflict, "Restore the project first");
    switch (e.type) {
      case "createProject":
        yield* need(!p.name, Conflict, "Project key already in use");
        p.name = e.name;
        p.description = e.description ?? "";
        return undefined;
      case "configure":
        yield* need(
          s.admin || s.actor.id === p.owner,
          Forbidden,
          "Only the project creator or organization admins can configure it",
        );
        if (e.name) p.name = e.name;
        if (e.description !== undefined) p.description = e.description;
        if (e.archived !== undefined) p.archived = e.archived;
        if (e.columns) {
          yield* need(
            e.columns.some((c) => c.stage !== "backlog"),
            Invalid,
            "Keep at least one board column",
          );
          yield* need(
            new Set(e.columns.map((c) => c.id)).size === e.columns.length,
            Invalid,
            "Duplicate column",
          );
          p.columns = e.columns;
          for (const t of p.tasks) yield* dates(p, t, now);
        }
        return undefined;
      case "saveCycle":
        yield* need(e.cycle.start <= e.cycle.end, Invalid, "Cycle ends before it starts");
        put(p.cycles, e.cycle, (c) => c.id === e.cycle.id);
        return undefined;
      case "saveView":
        put(p.views, e.view, (v) => v.name === e.view.name);
        return undefined;
      case "deleteView":
        p.views = p.views.filter((v) => v.name !== e.name);
        return undefined;
      case "create": {
        const { assignee } = e.fields;
        yield* need(!assignee || isMember(s, assignee), Invalid, LEFT);
        const column = yield* need(
          e.column ?? p.columns[0]?.id,
          Invalid,
          "Keep at least one board column",
        );
        const t: Task = {
          id: p.key + "-" + (p.tasks.length + 1),
          archived: false,
          reporter: s.actor.id,
          created: now,
          updated: now,
          started: null,
          completed: null,
          column,
          description: "",
          kind: "task",
          priority: "none",
          assignee: null,
          start: null,
          due: null,
          estimate: null,
          labels: [],
          checklist: [],
          parent: null,
          blockedBy: [],
          cycle: null,
          links: [],
          comments: [],
          ...given(e.fields),
        };
        yield* place(p, t, column, e.before);
        yield* dates(p, t, now);
        return t;
      }
      // These are about a task that is there.
      case "update":
      case "comment":
      case "move":
      case "archive":
        break;
    }
    if (e.type === "update") {
      const { assignee } = e.fields;
      yield* need(!assignee || isMember(s, assignee), Invalid, LEFT);
    }
    const t = yield* need(
      p.tasks.find(({ id }) => id === e.task),
      Missing,
      "Unknown task " + e.task,
    );
    yield* need(!t.archived || e.type === "archive", Conflict, "Restore the task first");
    switch (e.type) {
      case "update":
        Object.assign(t, given(e.fields));
        break;
      case "move":
        yield* place(p, t, e.column, e.before);
        break;
      case "comment":
        t.comments.push({ author: s.actor, at: now, body: e.body });
        break;
      case "archive":
        t.archived = e.archived;
        break;
    }
    yield* dates(p, t, now);
    t.updated = now;
    return t;
  });

/** Whom a change to a task concerns. `concerned` names all of them before the change is made. */
export function told(e: Edit, t: Task, previous: string | null | undefined) {
  const reason: Notice["reason"] =
    e.type === "comment" ? "comment" : e.type === "move" ? "moved" : "assigned";
  const to =
    reason === "assigned"
      ? [t.assignee === previous ? null : t.assignee]
      : [t.assignee, t.reporter];
  return { reason, to: people(to) };
}
/** Everybody whom these edits can assign or tell. */
export function concerned(p: Project | undefined, edits: readonly Edit[]) {
  return people(
    edits.flatMap((e) => {
      const t = "task" in e && p?.tasks.find(({ id }) => id === e.task);
      return [
        ...("fields" in e ? [e.fields.assignee] : []),
        ...(t ? [t.assignee, t.reporter] : []),
      ];
    }),
  );
}
const people = (ids: (string | null | undefined)[]) => [
  ...new Set(ids.filter((id) => typeof id === "string")),
];

export function validate(p: Project): Checked<void> {
  for (const c of p.columns) {
    const here = p.tasks.filter((t) => !t.archived && t.column === c.id);
    if (c.limit && here.length > c.limit)
      return refuse(Conflict, c.name + " exceeds its work-in-progress limit");
  }
  const tasks = new Map(p.tasks.map((t) => [t.id, t]));
  for (const t of p.tasks) {
    if (t.start && t.due && t.start > t.due) return refuse(Invalid, "Deadline precedes start");
    if (t.cycle && !p.cycles.some((c) => c.id === t.cycle)) return refuse(Invalid, "Unknown cycle");
    if (t.kind === "subtask" && !t.parent) return refuse(Invalid, "Subtasks need a parent");
  }
  // Parent and blocker graphs are independent: a parent may depend on a child.
  for (const edges of [(t: Task) => (t.parent ? [t.parent] : []), (t: Task) => t.blockedBy]) {
    const pending = new Set<string>(),
      visited = new Set<string>();
    /** Gives what is wrong, if anything is. */
    const visit = (id: string): string | undefined => {
      if (visited.has(id)) return undefined;
      const t = tasks.get(id);
      if (!t) return "Unknown linked task " + id;
      if (pending.has(id)) return "Circular task relationship at " + id;
      pending.add(id);
      for (const other of edges(t)) {
        const wrong = visit(other);
        if (wrong) return wrong;
      }
      pending.delete(id);
      visited.add(id);
      return undefined;
    };
    for (const { id } of p.tasks) {
      const wrong = visit(id);
      if (wrong) return refuse(Invalid, wrong);
    }
  }
  return Result.void;
}
