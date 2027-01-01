/** Which tasks a filter finds, and their numbers. The page calculates with it too, so it imports only types. */
import type { Filter, Project, Task } from "./model.js";

/** `today` is a date such as 2026-01-31. */
export function select(p: Project, f: Filter, today: string): Task[] {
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

export function report(p: Project, filter: Filter, today: string) {
  const tasks = select(p, filter, today);
  const done = tasks.filter((t) => t.completed);
  const durations = done.flatMap((t) =>
    t.started && t.completed
      ? [Date.parse(t.completed) - Date.parse(t.started)]
      : [],
  );
  const count = (more: Filter) =>
    select(p, { ...filter, ...more }, today).length;
  return {
    total: tasks.length,
    done: done.length,
    points: tasks.reduce((n, t) => n + (t.estimate ?? 0), 0),
    completedPoints: done.reduce((n, t) => n + (t.estimate ?? 0), 0),
    overdue: filter.overdue === false ? 0 : count({ overdue: true }),
    blocked: filter.blocked === false ? 0 : count({ blocked: true }),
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
export type Report = ReturnType<typeof report>;
