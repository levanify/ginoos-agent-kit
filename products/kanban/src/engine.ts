import {
  defaults,
  filters,
  requireThat as check,
  type Task,
  type Edit,
  type Project,
  type Session,
  type Filter,
} from "./model.js";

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
function getTask(p: Project, id: string) {
  const task = p.tasks.find((t) => t.id === id);
  check(task, "Unknown task " + id, "missing");
  return task;
}
function status(p: Project, t: Task) {
  const col = p.columns.find((c) => c.id === t.column);
  check(col, "Unknown column " + t.column);
  return col.stage;
}
function dates(p: Project, t: Task, now: string) {
  const stage = status(p, t);
  if (stage === "active") t.started ??= now;
  if (stage === "done") t.completed ??= now;
  else t.completed = null;
}
function place(p: Project, t: Task, column: string, before?: string) {
  check(before !== t.id, "Cannot rank relative to itself");
  const i = p.tasks.indexOf(t);
  if (i !== -1) p.tasks.splice(i, 1);
  const pos = before
    ? p.tasks.findIndex(
        (x) => x.id === before && x.column === column && !x.archived,
      )
    : p.tasks.length;
  check(pos >= 0, "Ranking target must be in the destination column");
  t.column = column;
  p.tasks.splice(pos, 0, t);
}
function put<T>(list: T[], value: T, same: (v: T) => boolean) {
  const index = list.findIndex(same);
  if (index < 0) list.push(value);
  else list[index] = value;
}
// Mutate a private transaction snapshot. Only the final state of a batch needs to fit WIP limits.
export function apply(p: Project, e: Edit, s: Session, now: string) {
  check(
    !p.archived || e.type === "configure",
    "Restore the project first",
    "conflict",
  );
  switch (e.type) {
    case "createProject":
      check(!p.name, "Project key already in use", "conflict");
      p.name = e.name;
      p.description = e.description ?? "";
      return;
    case "configure":
      check(
        s.admin || s.actor.id === p.owner,
        "Only the project creator or organization admins can configure it",
        "forbidden",
      );
      if (e.name) p.name = e.name;
      if (e.description !== undefined) p.description = e.description;
      if (e.archived !== undefined) p.archived = e.archived;
      if (e.columns) {
        check(
          e.columns.some((c) => c.stage !== "backlog"),
          "Keep at least one board column",
        );
        check(
          new Set(e.columns.map((c) => c.id)).size === e.columns.length,
          "Duplicate column",
        );
        p.columns = e.columns;
        for (const t of p.tasks) dates(p, t, now);
      }
      return;
    case "saveCycle":
      check(e.cycle.start <= e.cycle.end, "Cycle ends before it starts");
      put(p.cycles, e.cycle, (c) => c.id === e.cycle.id);
      return;
    case "saveView":
      put(p.views, e.view, (v) => v.name === e.view.name);
      return;
    case "deleteView":
      p.views = p.views.filter((v) => v.name !== e.name);
      return;
  }
  let t: Task;
  if (e.type === "create" || e.type === "update") {
    // JS callers can pass explicit undefined for optional properties. Treat it
    // as omission so that defaults and existing values survive serialization.
    for (const field of Object.keys(e.fields) as (keyof typeof e.fields)[]) {
      if (e.fields[field] === undefined) delete e.fields[field];
    }
    const person = e.fields.assignee;
    check(
      !person || s.members.some((m) => m.id === person),
      "Choose a current member of this organization",
    );
  }
  if (e.type === "create") {
    t = {
      id: p.key + "-" + (p.tasks.length + 1),
      archived: false,
      reporter: s.actor.id,
      created: now,
      updated: now,
      started: null,
      completed: null,
      column: e.column ?? p.columns[0].id,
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
      ...e.fields,
    };
    place(p, t, t.column, e.before);
  } else {
    t = getTask(p, e.task);
    check(
      !t.archived || e.type === "archive",
      "Restore the task first",
      "conflict",
    );
    switch (e.type) {
      case "update":
        Object.assign(t, e.fields);
        break;
      case "move":
        place(p, t, e.column, e.before);
        break;
      case "comment":
        t.comments.push({ author: s.actor, at: now, body: e.body });
        break;
      case "archive":
        t.archived = e.archived;
        break;
    }
  }
  dates(p, t, now);
  t.updated = now;
  return t.id;
}

export function validate(p: Project) {
  for (const c of p.columns) {
    check(
      !c.limit ||
        p.tasks.filter((t) => !t.archived && t.column === c.id).length <=
          c.limit,
      c.name + " exceeds its work-in-progress limit",
      "conflict",
    );
  }
  const tasks = new Map(p.tasks.map((t) => [t.id, t]));
  for (const t of p.tasks) {
    check(!t.start || !t.due || t.start <= t.due, "Deadline precedes start");
    check(!t.cycle || p.cycles.some((c) => c.id === t.cycle), "Unknown cycle");
    check(t.kind !== "subtask" || t.parent, "Subtasks need a parent");
  }
  // Parent and blocker graphs are independent: a parent may depend on a child.
  for (const edges of [
    (t: Task) => (t.parent ? [t.parent] : []),
    (t: Task) => t.blockedBy,
  ]) {
    const pending = new Set<string>(),
      visited = new Set<string>();
    function visit(id: string) {
      if (visited.has(id)) return;
      const t = tasks.get(id);
      check(t, "Unknown linked task " + id);
      check(!pending.has(id), "Circular task relationship at " + id);
      pending.add(id);
      for (const other of edges(t)) visit(other);
      pending.delete(id);
      visited.add(id);
    }
    for (const t of p.tasks) visit(t.id);
  }
}

export function select(
  p: Project,
  filter: Filter = {},
  today = new Date().toISOString().slice(0, 10),
) {
  const f = filters.parse(filter);
  const closed = new Set(
    p.columns
      .filter((c) => ["done", "canceled"].includes(c.stage))
      .map((c) => c.id),
  );
  const open = new Set(
    p.tasks
      .filter((t) => !closed.has(t.column) && !t.archived)
      .map((t) => t.id),
  );
  return p.tasks.filter((t) => {
    if (t.archived !== (f.archived ?? false)) return false;
    for (const k of [
      "column",
      "kind",
      "priority",
      "assignee",
      "cycle",
      "parent",
    ] as const)
      if (f[k] !== undefined && t[k] !== f[k]) return false;
    if (f.label && !t.labels.includes(f.label)) return false;
    if (f.dueBy && (!t.due || t.due > f.dueBy)) return false;
    if (f.closed !== undefined && closed.has(t.column) !== f.closed)
      return false;
    if (
      f.blocked !== undefined &&
      t.blockedBy.some((b) => open.has(b)) !== f.blocked
    )
      return false;
    if (
      f.overdue !== undefined &&
      (!!t.due && t.due < today && open.has(t.id)) !== f.overdue
    )
      return false;
    return (
      !f.text ||
      [t.id, t.title, t.description, ...t.labels]
        .join(" ")
        .toLowerCase()
        .includes(f.text.toLowerCase())
    );
  });
}
export function report(p: Project, filter: Filter = {}) {
  const tasks = select(p, filter);
  const done = tasks.filter((t) => t.completed);
  const durations = done.flatMap((t) =>
    t.started ? [Date.parse(t.completed!) - Date.parse(t.started)] : [],
  );
  return {
    total: tasks.length,
    done: done.length,
    points: tasks.reduce((n, t) => n + (t.estimate ?? 0), 0),
    completedPoints: done.reduce((n, t) => n + (t.estimate ?? 0), 0),
    overdue:
      filter.overdue === false
        ? 0
        : select(p, { ...filter, overdue: true }).length,
    blocked:
      filter.blocked === false
        ? 0
        : select(p, { ...filter, blocked: true }).length,
    averageCycleHours: durations.length
      ? durations.reduce((a, b) => a + b, 0) / durations.length / 3600000
      : null,
    columns: p.columns.map((c) => ({
      id: c.id,
      count: tasks.filter((t) => t.column === c.id).length,
      limit: c.limit,
    })),
  };
}
