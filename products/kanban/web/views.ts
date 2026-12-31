import { report, select } from "../src/select.js";
import type { Column, Project, Task } from "../src/model.js";
import { btn, options, small, taskButton } from "./controls.ts";
import { type Html, html } from "./html.ts";
import { type Icon, icon } from "./icons.ts";
import type { Found, Model, Tab } from "./model.ts";
import { now } from "./store.ts";

export const tabs = {
  Board: "Columns3",
  List: "List",
  Backlog: "Inbox",
  Schedule: "CalendarDays",
  Cycles: "RefreshCw",
  Insights: "ChartNoAxesColumn",
} as const satisfies Record<Tab, Icon>;

export const nameOf = (id: string) => now().people.get(id) ?? "Former member";
/** Such as 2026-01-31, as the board counts days. */
export const today = () => new Date().toISOString().slice(0, 10);
const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
const avatar = (id: string | null) =>
  id
    ? html`<span class="avatar" title="${nameOf(id)}"
        >${initials(nameOf(id))}</span
      >`
    : html`<span class="avatar empty" title="Unassigned"
        >${icon("UserRound")}</span
      >`;
function label(text: string) {
  const color = ["blue", "green", "gold", "purple", "rose"][
    Array.from(text).reduce((a, c) => a + c.charCodeAt(0), 0) % 5
  ];
  return html`<span class="tag ${color}">${text}</span>`;
}
const priorityIcons = {
  urgent: "ChevronsUp",
  high: "ChevronUp",
  medium: "Equal",
  low: "ChevronDown",
  none: "Minus",
} as const;
/** A search leaves out the checklist and the comments. */
type Shown = Found & Partial<Pick<Task, "checklist" | "comments">>;
export function card(t: Shown) {
  const late = t.due && !t.completed && t.due < today();
  const date =
    t.due &&
    new Date(t.due + "T00:00:00").toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  const { checklist: steps = [], comments = [] } = t;
  return taskButton(
    t.id,
    html`<span class="meta"
        ><span class="priority ${t.priority}" title="${t.priority} priority"
          >${icon(priorityIcons[t.priority])}</span
        >${t.id} ${t.kind !== "task" && t.kind}<span class="push"></span
        >${t.labels.map(label)}</span
      >
      <strong>${t.title}</strong>
      <span class="details"
        >${date && html`<span class="${late && "late"}">${icon("CalendarDays")}${date}</span>`}
        ${steps.length > 0 && html`<span>${icon("SquareCheckBig")}${steps.filter((x) => x.done).length}/${steps.length}</span>`}
        ${comments.length > 0 && html`<span>${icon("MessageSquare")}${comments.length}</span>`}
        ${t.blockedBy.length > 0 && icon("Link")}<span class="push"></span
        >${avatar(t.assignee)}</span
      >`,
    !t.archived && !now().project?.archived,
  );
}
const stageIcons = {
  active: "CircleDot",
  todo: "CircleDashed",
  backlog: "Inbox",
  done: "CircleCheck",
  canceled: "X",
} as const;
function lane(p: Project, c: Column, tasks: Task[]) {
  const review = c.id === "review";
  const count = p.tasks.filter((t) => !t.archived && c.id === t.column).length;
  return html`<section class="lane" data-column="${c.id}">
    <header class="${review ? "review" : c.stage}">
      ${icon(review ? "Clock3" : stageIcons[c.stage])}<b>${c.name}</b
      ><em>${tasks.length}${c.limit && " / " + c.limit}</em
      ><span class="push"></span>${small("add", "Add task", "Plus", c.id)}
    </header>
    ${tasks.map(card)}${btn("add", "Add task", "Plus", c.id, "ghost")}
    ${c.limit && count >= c.limit && html`<small>Work limit reached</small>`}
  </section>`;
}
const orElse = (list: Html[], none: string) =>
  list.length ? list : html`<article>${none}</article>`;

const board = (p: Project, tasks: Task[]) =>
  html`<div class="board">
    ${p.columns
      .filter((c) => c.stage !== "backlog")
      .map((c) =>
        lane(
          p,
          c,
          tasks.filter((t) => t.column === c.id),
        ),
      )}
  </div>`;
function schedule(p: Project, tasks: Task[]) {
  const deadlines = new Map<string, Task[]>();
  for (const task of tasks) {
    const stage = p.columns.find((c) => c.id === task.column)?.stage;
    if (!task.due || task.completed || stage === "canceled") continue;
    deadlines.set(task.due, [...(deadlines.get(task.due) ?? []), task]);
  }
  const days = [...deadlines]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([day, list]) =>
        html`<header><b>${day}</b></header>
          ${list.map(card)}`,
    );
  return html`<div class="rows">
    ${orElse(days, "No upcoming deadlines.")}
  </div>`;
}
function insights(p: Project) {
  const r = report(p, now().filter, today());
  const totals = {
    "Total tasks": r.total,
    Done: r.done,
    Overdue: r.overdue,
    Blocked: r.blocked,
    "Points completed": r.completedPoints + " / " + r.points,
    "Avg. cycle hours": r.averageCycleHours?.toFixed(1) ?? "—",
  };
  return html`<div class="summary">
      ${Object.entries(totals).map(
        ([name, value]) =>
          html`<article>
            ${name}
            <h1>${value}</h1>
          </article>`,
      )}
    </div>
    ${r.columns.map(
      (c, i) =>
        html`<article>
          ${p.columns[i]?.name} · ${c.count} tasks
          <progress value="${c.count}" max="${r.total || 1}"></progress>
        </article>`,
    )}`;
}
const cycles = (p: Project, tasks: Task[]) =>
  html`${btn("cycle", "New cycle", "Plus", "", "outline")}${p.cycles.map(
    (c) => {
      const list = tasks.filter((t) => t.cycle === c.id);
      return html`<article>
        <header>
          <b>${c.name}</b> ${c.start} – ${c.end}<span class="push"></span
          >${list.filter((t) => t.completed).length} / ${list.length} complete
          ${small("cycle", "Edit cycle", "Settings", c.id)}
        </header>
        <div class="rows">${list.map(card)}</div>
      </article>`;
    },
  )}`;
function rows(p: Project, tasks: Task[], backlog: boolean) {
  const sections = p.columns
    .filter((c) => !backlog || c.stage === "backlog")
    .flatMap((c) => {
      const list = tasks.filter((t) => t.column === c.id);
      return list.length || backlog
        ? html`<section data-column="${c.id}">
            <header>
              <b>${c.name}</b>${list.length}
              ${small("add", "Add task", "Plus", c.id)}
            </header>
            ${list.map(card)}
          </section>`
        : [];
    });
  return html`<div class="rows">
    ${orElse(sections, "No matching tasks.")}
  </div>`;
}
function content(p: Project, tasks: Task[]) {
  const { tab } = now();
  switch (tab) {
    case "Board":
      return board(p, tasks);
    case "Schedule":
      return schedule(p, tasks);
    case "Insights":
      return insights(p);
    case "Cycles":
      return cycles(p, tasks);
    case "List":
    case "Backlog":
      return rows(p, tasks, tab === "Backlog");
  }
}

function sidebar(p: Project | undefined) {
  const { me, organization, space, current } = now();
  return html`<aside>
    <div class="brand">
      <span class="logo"><i></i><i></i><i></i></span>Agent Kanban
    </div>
    <select aria-label="Organization" id="org">
      ${options(me.organizations, organization)}
    </select>
    ${btn("inbox", "Inbox" + (space.unread ? " · " + space.unread : ""), "Bell")}${btn("mine", "My tasks", "UserRoundCheck")}${btn("activity", "Activity", "History")}
    <header>
      Projects<span class="push"></span>${small("new", "New project", "Plus")}
    </header>
    ${space.projects
      .filter((x) => !x.archived)
      .map((x) =>
        btn(
          "project",
          x.name,
          "Folder",
          x.key,
          current === x.key ? "selected" : "",
        ),
      )}
    ${
      p &&
      p.views.length > 0 &&
      html`<header>Saved views</header>
        ${p.views.map((v) => btn("view", v.name, "SlidersHorizontal", v.name))}`
    }
    <span class="push"></span
    >${btn("archive", "Archive", "Archive")}${btn("agents", "Connect agent", "Bot")}
    <footer>
      ${avatar(space.actor.id)}${space.actor.name}<span class="push"></span>
      <form method="post" action="/access/signout">
        <button title="Sign out">${icon("LogOut")}</button>
      </form>
    </footer>
  </aside>`;
}
function work(p: Project) {
  const { tab, filter } = now();
  const tasks = select(p, filter, today());
  const onBoard = tasks.filter(
    (t) => p.columns.find((c) => c.id === t.column)?.stage !== "backlog",
  );
  return html`<div class="heading">
      <header>
        <span class="mark">${icon("SquareKanban")}</span>
        <h1>${p.name}${p.archived && " · Archived"}</h1>
        ${small("settings", "Project settings", "Settings")}<span
          class="push"
        ></span
        >${p.archived ? btn("restoreProject", "Restore project", "RefreshCw", "", "primary") : btn("add", "New task", "Plus", "", "primary")}
      </header>
      <nav>
        ${Object.entries(tabs).map(([name, ico]) =>
          btn("tab", name, ico, name, name === tab ? "active" : ""),
        )}
      </nav>
    </div>
    <section class="work">
      <header class="tools">
        <label class="search"
          >${icon("Search")}<input
            id="search"
            placeholder="Search tasks"
            value="${filter.text}"
        /></label>
        ${btn("filters", "Filter", "SlidersHorizontal", "", "outline")}${Object.keys(filter).length > 0 && [btn("reset", "Clear", "X"), small("saveView", "Save view", "Save")]}
        <span class="push"></span
        ><span class="muted"
          >${tab === "Board" ? onBoard.length + " on board" : tasks.length + " tasks"}</span
        >
      </header>
      <div id="content">${content(p, tasks)}</div>
    </section>`;
}
const welcome = () =>
  html`<section class="emptyState">
    ${icon("SquareKanban")}
    <h1>Start your first project</h1>
    <p>Organize work into tasks and invite your team through Agent Access.</p>
    ${btn("new", "New project", "Plus", "", "primary")}
  </section>`;

/** Everything but the dialog. */
export function page({ stage, ended, project: p }: Model) {
  // Whoever is here after the session ended may not see this workspace.
  if (ended || stage === "blank") return html``;
  if (stage === "starting") return html`Loading projects…`;
  if (stage === "nowhere")
    return html`Join an organization in Agent Access to start.`;
  if (stage === "failed") return html`Could not open this workspace.`;
  return html`${sidebar(p)}
    <main>
      <div class="top">
        ${small("menu", "Toggle navigation", "Menu")}Projects
        ${icon("ChevronDown")} <b>${p?.name || "Workspace"}</b
        ><span class="push"></span>${small("refresh", "Refresh", "RefreshCw")}
      </div>
      ${p ? work(p) : welcome()}
    </main>`;
}
