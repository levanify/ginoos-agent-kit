import { closed, type Row, type Workspace } from "../src/model.ts";
import { day, openTasks } from "../src/today.ts";

/** The numbers that the start page, the reports and the menu agree on. */
export function outlook(w: Workspace) {
  const tasks = openTasks(w.tasks.filter((task) => task.ownerId === w.me.id));
  const deals = w.deals.filter(
    (deal) => !deal.archived && !closed.includes(deal.stage),
  );
  return {
    tasks,
    due: tasks.filter((task) => task.due <= day(0, task.timeZone)),
    deals,
    withoutNextStep: deals.filter(
      (deal) =>
        !w.tasks.some(
          (task) => task.status !== "Done" && task.dealIds?.includes(deal.id),
        ),
    ),
    interactions: [...w.interactions].sort(
      (a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt),
    ),
  };
}
export type Outlook = ReturnType<typeof outlook>;

/** The follow-ups behind a tab of their page. */
export function tasksOf(
  tab: string,
  w: Workspace,
  { tasks, due }: Outlook,
): Row<"tasks">[] {
  if (tab === "Team") return w.tasks;
  if (tab === "Open") return tasks;
  if (tab === "Due") return due;
  return w.tasks.filter(
    (task) => task.ownerId === w.me.id && task.status === tab,
  );
}
