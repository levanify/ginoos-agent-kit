import type { Notice } from "../src/index.js";
import {
  createIcons,
  Plus,
  Bell,
  Columns3,
  List,
  Archive,
  Inbox,
  ChartNoAxesColumn,
  CalendarDays,
  MessageSquare,
  Settings,
  Search,
  SlidersHorizontal,
  CircleDashed,
  CircleDot,
  CircleCheck,
  Clock3,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Equal,
  Minus,
  SquareCheckBig,
  History,
  Bot,
  LogOut,
  X,
  Menu,
  UserRound,
  Folder,
  RefreshCw,
  Save,
  Link,
  UserRoundCheck,
  SquareKanban,
} from "lucide";
import type {
  Project,
  Task,
  Edit,
  Session,
  Filter,
  Event as Entry,
  Column,
} from "../src/model.js";
import { select, report } from "../src/engine.js";
const icons = {
  Plus,
  Bell,
  Columns3,
  List,
  Archive,
  Inbox,
  ChartNoAxesColumn,
  CalendarDays,
  MessageSquare,
  Settings,
  Search,
  SlidersHorizontal,
  CircleDashed,
  CircleDot,
  CircleCheck,
  Clock3,
  ChevronDown,
  ChevronUp,
  ChevronsUp,
  Equal,
  Minus,
  SquareCheckBig,
  History,
  Bot,
  LogOut,
  X,
  Menu,
  UserRound,
  Folder,
  RefreshCw,
  Save,
  Link,
  UserRoundCheck,
  SquareKanban,
};
const $ = <T extends HTMLElement = HTMLElement>(q: string) =>
  document.querySelector<T>(q)!;
const root = $("#root"),
  modal = $<HTMLDialogElement>("dialog");
const icon = (name: keyof typeof icons) => `<i data-lucide="${name}"></i>`;
function draw() {
  createIcons({ icons });
}
const esc = (s: unknown) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const btn = (
  action: string,
  label: string,
  ico?: keyof typeof icons,
  value = "",
  cls = "",
) =>
  `<button type="button" data-action="${action}" data-value="${esc(value)}" class="${cls}">${ico ? icon(ico) : ""}${esc(label)}</button>`;
const small = (a: string, label: string, i: keyof typeof icons, v = "") =>
  `<button type="button" title="${label}" aria-label="${label}" data-action="${a}" data-value="${esc(v)}">${icon(i)}</button>`;
const option = (v: string, title: string, selected?: string | null) =>
  `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(title)}</option>`;
const options = (
  list: { id: string; name: string }[],
  selected?: string | null,
) => list.map((o) => option(o.id, o.name, selected)).join("");
const choices = (values: string[], selected?: string) =>
  values.map((v) => option(v, v, selected)).join("");
const priorities = ["none", "low", "medium", "high", "urgent"],
  kinds = ["task", "story", "bug", "epic", "improvement", "subtask"];
type Space = Session & {
  unread: number;
  projects: Pick<Project, "key" | "name" | "revision" | "archived">[];
};
type Me = {
  organizations: { name: string; id: string }[];
  connecting: { page: string | null; key: string | null; address: string };
};
let space: Space,
  me: Me,
  org = "",
  project: Project | undefined,
  tab = "Board",
  filter: Filter = {},
  drag = "",
  current = "",
  timer = 0;
const tabs = {
  Board: "Columns3",
  List: "List",
  Backlog: "Inbox",
  Schedule: "CalendarDays",
  Cycles: "RefreshCw",
  Insights: "ChartNoAxesColumn",
} as const;
function warn(err: unknown) {
  const toast = $("#toast");
  toast.textContent = err instanceof Error ? err.message : String(err);
  if (modal.open) modal.append(toast);
  else document.body.append(toast);
  toast.hidden = false;
  clearTimeout(timer);
  timer = window.setTimeout(() => (toast.hidden = true), 5500);
}
modal.onclose = () => {
  document.body.append($("#toast"));
  modal.innerHTML = "";
};
async function api<T>(name: string, body: unknown = {}): Promise<T> {
  const r = await fetch("/api/" + name, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(org ? { "x-organization": org } : {}),
    },
    body: JSON.stringify(body),
  });
  if (r.status === 401) location.reload();
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => null))?.message ||
        "Cannot access this workspace",
    );
  return r.json();
}
let generation = 0;
async function load(key = current) {
  const run = ++generation;
  const next = await api<Space>("workspace");
  if (run !== generation) return;
  const chosen =
    next.projects.find((p) => p.key === key) ??
    next.projects.find((p) => !p.archived);
  const item = chosen
    ? await api<Project>("project", { project: chosen.key })
    : undefined;
  if (run !== generation) return;
  space = next;
  project = item;
  current = item?.key ?? "";
  render();
}
async function commit(edits: Edit[], key = current) {
  const snapshot = modal.open ? editing : project;
  await api("commit", {
    edits,
    project: key,
    expectedRevision: snapshot?.key === key ? snapshot.revision : 0,
    requestId: crypto.randomUUID(),
  });
  modal.close();
  await load(key);
}
let editing: Project | undefined;
function open(
  title: string,
  content: string,
  save?: (d: FormData) => Promise<void>,
  submit = "Save changes",
  extra = "",
) {
  editing = project;
  modal.innerHTML = `<form><header><h2>${esc(title)}</h2>${small("close", "Close", "X")}</header><section>${content}</section>${save ? `<footer>${extra}<button class="primary">${submit}</button></footer>` : ""}</form>`;
  if (save)
    modal.querySelector("form")!.onsubmit = async (e) => {
      e.preventDefault();
      const button = (e as SubmitEvent).submitter as HTMLButtonElement | null;
      if (button) button.disabled = true;
      try {
        await save(new FormData(e.target as HTMLFormElement));
      } catch (err) {
        warn(err);
      } finally {
        if (button) button.disabled = false;
      }
    };
  draw();
  modal.showModal();
}
const nameOf = (id: string) =>
  space.members.find((m) => m.id === id)?.name ?? "Former member";
const initials = (name: string) =>
  esc(
    name
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase(),
  );
function avatar(id: string | null) {
  return id
    ? `<span class="avatar" title="${esc(nameOf(id))}">${initials(nameOf(id))}</span>`
    : `<span class="avatar empty" title="Unassigned">${icon("UserRound")}</span>`;
}
function label(text: string) {
  const color = ["blue", "green", "gold", "purple", "rose"][
    Array.from(text).reduce((a, c) => a + c.charCodeAt(0), 0) % 5
  ];
  return `<span class="tag ${color}">${esc(text)}</span>`;
}
function card(t: Task) {
  const priorities = {
    urgent: "ChevronsUp",
    high: "ChevronUp",
    medium: "Equal",
    low: "ChevronDown",
    none: "Minus",
  } as const;
  const late =
    t.due && !t.completed && t.due < new Date().toISOString().slice(0, 10);
  const date = t.due
    ? new Date(t.due + "T00:00:00").toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      })
    : "";
  return `<button class="card" draggable="${!t.archived && !project?.archived}" data-action="task" data-value="${t.id}">
 <span class="meta"><span class="priority ${t.priority}" title="${t.priority} priority">${icon(priorities[t.priority])}</span>${t.id} ${t.kind !== "task" ? esc(t.kind) : ""}<span class="push"></span>${t.labels.map(label).join("")}</span>
 <strong>${esc(t.title)}</strong>
 <span class="details">${date ? `<span class="${late ? "late" : ""}">${icon("CalendarDays")}${date}</span>` : ""}
 ${t.checklist.length ? `<span>${icon("SquareCheckBig")}${t.checklist.filter((x) => x.done).length}/${t.checklist.length}</span>` : ""}
 ${t.comments.length ? `<span>${icon("MessageSquare")}${t.comments.length}</span>` : ""}
 ${t.blockedBy.length ? icon("Link") : ""}<span class="push"></span>${avatar(t.assignee)}</span></button>`;
}
function lane(c: Column, tasks: Task[]) {
  const stages = {
    active: "CircleDot",
    todo: "CircleDashed",
    backlog: "Inbox",
    done: "CircleCheck",
    canceled: "X",
  } as const;
  const count = project!.tasks.filter(
    (t) => !t.archived && c.id === t.column,
  ).length;
  return `<section class="lane" data-column="${esc(c.id)}"><header class="${c.id === "review" ? "review" : c.stage}">${icon(c.id === "review" ? "Clock3" : stages[c.stage])}<b>${esc(c.name)}</b><em>${tasks.length}${c.limit ? " / " + c.limit : ""}</em><span class="push"></span>${small("add", "Add task", "Plus", c.id)}</header>
 ${tasks.map(card).join("")}${btn("add", "Add task", "Plus", c.id, "ghost")}
 ${c.limit && count >= c.limit ? "<small>Work limit reached</small>" : ""}</section>`;
}
function content(p: Project) {
  const tasks = select(p, filter);
  if (tab === "Schedule") {
    const deadlines = new Map<string, Task[]>();
    for (const task of tasks
      .filter(
        (t) =>
          t.due &&
          !t.completed &&
          p.columns.find((c) => c.id === t.column)?.stage !== "canceled",
      )
      .sort((a, b) => a.due!.localeCompare(b.due!))) {
      const date = task.due!;
      if (!deadlines.has(date)) deadlines.set(date, []);
      deadlines.get(date)!.push(task);
    }
    return (
      '<div class="rows">' +
      (Array.from(
        deadlines,
        ([day, list]) =>
          "<header><b>" + esc(day) + "</b></header>" + list.map(card).join(""),
      ).join("") || "<article>No upcoming deadlines.</article>") +
      "</div>"
    );
  }
  if (tab === "Board")
    return `<div class="board">${p.columns
      .filter((c) => c.stage !== "backlog")
      .map((c) =>
        lane(
          c,
          tasks.filter((t) => t.column === c.id),
        ),
      )
      .join("")}</div>`;
  if (tab === "Insights") {
    const r = report(p, filter);
    return `<div class="summary">${Object.entries({
      "Total tasks": r.total,
      Done: r.done,
      Overdue: r.overdue,
      Blocked: r.blocked,
      "Points completed": r.completedPoints + " / " + r.points,
      "Avg. cycle hours": r.averageCycleHours?.toFixed(1) ?? "—",
    })
      .map(([k, v]) => `<article>${k}<h1>${v}</h1></article>`)
      .join(
        "",
      )}</div>${r.columns.map((c, i) => `<article>${esc(p.columns[i].name)} · ${c.count} tasks <progress value="${c.count}" max="${r.total || 1}"></progress></article>`).join("")}`;
  }
  if (tab === "Cycles")
    return (
      btn("cycle", "New cycle", "Plus", "", "outline") +
      p.cycles
        .map((c) => {
          const list = tasks.filter((t) => t.cycle === c.id);
          return `<article><header><b>${esc(c.name)}</b> ${esc(c.start)} – ${esc(c.end)}<span class="push"></span>${list.filter((t) => t.completed).length} / ${list.length} complete ${small("cycle", "Edit cycle", "Settings", c.id)}</header><div class="rows">${list.map(card).join("")}</div></article>`;
        })
        .join("")
    );
  return `<div class="rows">${
    p.columns
      .filter((c) => tab !== "Backlog" || c.stage === "backlog")
      .map((c) => {
        const list = tasks.filter((t) => t.column === c.id);
        return list.length || tab === "Backlog"
          ? `<section data-column="${esc(c.id)}"><header><b>${esc(c.name)}</b>${list.length} ${small("add", "Add task", "Plus", c.id)}</header>${list.map(card).join("")}</section>`
          : "";
      })
      .join("") || "<article>No matching tasks.</article>"
  }</div>`;
}
function render() {
  const p = project;
  root.innerHTML = `<aside><div class="brand"><span class="logo"><i></i><i></i><i></i></span>Agent Kanban</div>
 <select aria-label="Organization" id="org">${options(me.organizations, org)}</select>
 ${btn("inbox", "Inbox" + (space.unread ? " · " + space.unread : ""), "Bell")}${btn("mine", "My tasks", "UserRoundCheck")}${btn("activity", "Activity", "History")}
 <header>Projects<span class="push"></span>${small("new", "New project", "Plus")}</header>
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
   )
   .join("")}
 ${p?.views.length ? "<header>Saved views</header>" + p.views.map((v) => btn("view", v.name, "SlidersHorizontal", v.name)).join("") : ""}
 <span class="push"></span>${btn("archive", "Archive", "Archive")}${btn("agents", "Connect agent", "Bot")}
 <footer>${avatar(space.actor.id)}${esc(space.actor.name)}<span class="push"></span><form method="post" action="/access/signout"><button title="Sign out">${icon("LogOut")}</button></form></footer></aside>
 <main><div class="top">${small("menu", "Toggle navigation", "Menu")}Projects ${icon("ChevronDown")} <b>${esc(p?.name || "Workspace")}</b><span class="push"></span>${small("refresh", "Refresh", "RefreshCw")}</div>
 ${
   p
     ? `<div class="heading"><header><span class="mark">${icon("SquareKanban")}</span><h1>${esc(p.name)}${p.archived ? " · Archived" : ""}</h1>${small("settings", "Project settings", "Settings")}<span class="push"></span>${p.archived ? btn("restoreProject", "Restore project", "RefreshCw", "", "primary") : btn("add", "New task", "Plus", "", "primary")}</header>
 <nav>${Object.entries(tabs)
   .map(([name, i]) => btn("tab", name, i, name, name === tab ? "active" : ""))
   .join("")}</nav></div>
 <section class="work"><header class="tools"><label class="search">${icon("Search")}<input id="search" placeholder="Search tasks" value="${esc(filter.text)}"></label>
 ${btn("filters", "Filter", "SlidersHorizontal", "", "outline")}${Object.keys(filter).length ? btn("reset", "Clear", "X") + small("saveView", "Save view", "Save") : ""}
 <span class="push"></span><span class="muted">${select(p, filter).length} tasks</span></header>
 <div id="content">${content(p)}</div></section>`
     : `<section class="emptyState">${icon("SquareKanban")}<h1>Start your first project</h1><p>Organize work into tasks and invite your team through Agent Access.</p>${btn("new", "New project", "Plus", "", "primary")}</section>`
 }</main>`;
  draw();
  $("#org").onchange = (evt) => {
    org = (evt.target as HTMLSelectElement).value;
    filter = {};
    tab = "Board";
    root.innerHTML = "";
    load("").catch(warn);
  };
  if (!p) return;
  const boardCount = select(p, filter).filter(
    (t) => p.columns.find((c) => c.id === t.column)?.stage !== "backlog",
  ).length;
  if (tab === "Board")
    $(".tools .muted").textContent = boardCount + " on board";
  $("#search").oninput = (e) => {
    const input = e.target as HTMLInputElement;
    filter.text = input.value;
    if (!input.value) delete filter.text;
    const pos = input.selectionStart;
    render();
    const search = $<HTMLInputElement>("#search");
    search.focus();
    search.setSelectionRange(pos, pos);
  };
}
const read = (d: FormData, k: string) => String(d.get(k) ?? "").trim();
const input = (k: string, title: string, value: unknown = "", attrs = "") =>
  `<label>${title}<input name="${k}" value="${esc(value)}" ${attrs}></label>`;
const dropdown = (k: string, title: string, opts: string) =>
  `<label>${title}<select name="${k}">${opts}</select></label>`;
const blank = (text: string) => option("", text);
const area = (k: string, title: string, value?: string) =>
  `<label>${title}<textarea name="${k}">${esc(value)}</textarea></label>`;
const step = (title = "", done = false) =>
  `<header><input type="checkbox" aria-label="Completed" ${done ? "checked" : ""}><input placeholder="Checklist item" value="${esc(title)}">${small("remove", "Remove", "X")}</header>`;
function taskForm(p: Project, t?: Task, column?: string) {
  const archived = t?.archived;
  const peers = p.tasks
    .filter((x) => x !== t)
    .map((x) => ({ id: x.id, name: x.id + " " + x.title }));
  const initial =
    column ||
    t?.column ||
    p.columns.find((c) => c.stage === (tab === "Backlog" ? "backlog" : "todo"))
      ?.id ||
    p.columns[0].id;
  const memberOptions =
    options(space.members, t?.assignee) +
    (t?.assignee && !space.members.some((m) => m.id === t.assignee)
      ? option(t.assignee, "Former member", t.assignee)
      : "");
  open(
    t?.id || "New task",
    `<fieldset ${archived ? "disabled" : ""}>
 ${input("title", "Title", t?.title, 'required autofocus maxlength="240"')}
 ${area("description", "Description", t?.description)}
 <div class="grid">
 ${dropdown("column", "Status", options(p.columns, initial))}
 ${dropdown("assignee", "Assignee", blank("Unassigned") + memberOptions)}
 ${dropdown("priority", "Priority", choices(priorities, t?.priority))}
 ${dropdown("kind", "Type", choices(kinds, t?.kind))}
 ${input("start", "Start date", t?.start, 'type="date"')}${input("due", "Deadline", t?.due, 'type="date"')}
 ${input("labels", "Labels (comma separated)", t?.labels.join(", "))}
 ${dropdown("cycle", "Cycle", blank("No cycle") + options(p.cycles, t?.cycle))}
 </div><details ${t?.parent || t?.blockedBy.length || t?.links.length || t?.estimate ? "open" : ""}><summary>Planning and links</summary>
 <div class="grid">${dropdown("parent", "Parent", blank("None") + options(peers, t?.parent))}
 ${input("estimate", "Estimate (points)", t?.estimate, 'type="number" min="0" step="any"')}</div>
 ${input("blockedBy", "Blocked by (comma-separated task IDs)", t?.blockedBy.join(", "))}
 ${area("links", "Attachments (one HTTP or HTTPS link per line)", t?.links.join("\n"))}
 ${t?.links.map((link) => `<a rel="noreferrer" target="_blank" href="${esc(link)}">${esc(link)}</a>`).join("") || ""}</details>
 <header><b>Checklist</b>${small("step", "Add checklist item", "Plus")}</header><div id="steps">${t?.checklist.map((x) => step(x.title, x.done)).join("") || ""}</div>
 ${t ? `<p>Reported by ${esc(nameOf(t.reporter))} · ${esc(t.created.slice(0, 10))}</p>` : ""}
 ${t?.comments.map((c) => `<article><b>${esc(c.author.name)}</b> ${esc(c.author.agent?.name)} · ${esc(c.at.slice(0, 10))}<p>${esc(c.body)}</p></article>`).join("") || ""}
 ${area("comment", "Comment")}</fieldset>`,
    async (d) => {
      if (archived)
        return commit([{ type: "archive", task: t.id, archived: false }]);
      const val = (k: string) => read(d, k);
      const split = (k: string) =>
        val(k)
          .split(/[,\n]/)
          .map((x) => x.trim())
          .filter(Boolean);
      const fields = {
        title: val("title"),
        kind: val("kind") as Task["kind"],
        description: val("description"),
        priority: val("priority") as Task["priority"],
        ...(t && t.assignee === (val("assignee") || null)
          ? {}
          : { assignee: val("assignee") || null }),
        labels: split("labels"),
        start: val("start") || null,
        due: val("due") || null,
        estimate: val("estimate") ? Number(val("estimate")) : null,
        cycle: val("cycle") || null,
        parent: val("parent") || null,
        blockedBy: split("blockedBy"),
        links: val("links")
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean),
        checklist: Array.from(
          document.querySelectorAll("#steps header"),
          (row) => ({
            done: row.querySelector("input")!.checked,
            title: row.querySelectorAll("input")[1].value,
          }),
        ),
      };
      const edits: Edit[] = t
        ? [{ type: "update", task: t.id, fields }]
        : [{ type: "create", column: val("column"), fields }];
      if (t && val("column") !== t.column)
        edits.push({ type: "move", task: t.id, column: val("column") });
      if (val("comment"))
        edits.push({
          type: "comment",
          task: t?.id ?? p.key + "-" + (p.tasks.length + 1),
          body: val("comment"),
        });
      await commit(edits);
    },
    archived ? "Restore task" : t ? "Save changes" : "Create task",
    t && !archived ? btn("hideTask", "Archive", "Archive", t.id) : "",
  );
}
function colForm(c: Column) {
  return `<header data-id="${esc(c.id)}"><input required aria-label="Column name" value="${esc(c.name)}"><select aria-label="Stage">${choices(["backlog", "todo", "active", "done", "canceled"], c.stage)}</select><input aria-label="WIP limit" type="number" min="1" placeholder="Limit" value="${esc(c.limit)}">${small("up", "Move left", "ChevronUp")}${small("remove", "Remove column", "X")}</header>`;
}
async function handle(action: string, v: string, el: HTMLElement) {
  const p = project;
  const switchTo = (key: string) => {
    tab = "Board";
    filter = {};
    document.body.classList.remove("show");
    return load(key);
  };
  switch (action) {
    case "menu":
      document.body.classList.toggle("show");
      return;
    case "close":
      modal.close();
      return;
    case "refresh":
      return load();
    case "agents":
      return open(
        "Connect agent",
        `<p>Use this Streamable HTTP MCP address in your agent.</p><code>${esc(me.connecting.address)}</code>${me.connecting.key ? `<p>Keep this authorization header private.</p><code>Authorization: Bearer ${esc(me.connecting.key)}</code>` : ""}${me.connecting.page ? `<a href="${esc(me.connecting.page)}">Manage connections</a>` : ""}`,
      );
    case "new":
      return open(
        "New project",
        input("name", "Project name", "", "required autofocus") +
          input(
            "key",
            "Key · up to 12 letters or digits, starting with a letter",
            "",
            'required pattern="[A-Za-z][A-Za-z0-9]{0,11}"',
          ) +
          area("description", "Description"),
        async (d) => {
          const key = read(d, "key").toUpperCase();
          await api("commit", {
            project: key,
            expectedRevision: 0,
            edits: [
              {
                type: "createProject",
                name: read(d, "name"),
                description: read(d, "description"),
              },
            ],
          });
          modal.close();
          await switchTo(key);
        },
        "Create project",
      );
    case "project":
      modal.close();
      return switchTo(v);
    case "inbox": {
      const notes = await api<Notice[]>(
        "inbox",
        v ? { before: Number(v) } : {},
      );
      return open(
        "Inbox",
        (notes.some((n) => !n.seen)
          ? btn("seen", "Mark all read", "SquareCheckBig", String(notes[0].id))
          : "") +
          (notes
            .map(
              (n) =>
                `<button class="card" data-action="task" data-value="${esc(n.task)}"><span>${n.seen ? "" : "● "}${esc(n.author.name)} · ${esc(n.reason)} · ${esc(n.at.slice(0, 10))}</span><b>${esc(n.task)} ${esc(n.title)}</b></button>`,
            )
            .join("") || "<p>No notifications.</p>") +
          (notes.length === 100
            ? btn("inbox", "Older", "History", String(notes.at(-1)!.id))
            : ""),
      );
    }
    case "seen":
      await api("markRead", { through: Number(v) });
      modal.close();
      return load();
    case "mine": {
      const tasks = await api<Task[]>("search", {
        filter: { assignee: space.actor.id, closed: false },
      });
      return open(
        "My open tasks",
        tasks.map(card).join("") || "<p>No open tasks assigned to you.</p>",
      );
    }
    case "archive":
      return open(
        "Archive",
        "<h3>Projects</h3>" +
          space.projects
            .filter((x) => x.archived)
            .map((x) => btn("project", x.name, "Folder", x.key))
            .join("") +
          "<h3>Tasks in this project</h3>" +
          (p ? select(p, { archived: true }).map(card).join("") : ""),
      );
    case "task": {
      const key = v.split("-")[0];
      document.body.classList.remove("show");
      if (key !== current) await switchTo(key);
      if (project)
        taskForm(
          project,
          project.tasks.find((t) => t.id === v),
        );
      return;
    }
  }
  if (!p) return warn("Create a project first");
  switch (action) {
    case "tab":
      tab = v;
      break;
    case "add":
      return taskForm(p, undefined, v);
    case "hideTask":
      return commit([{ type: "archive", task: v, archived: true }]);
    case "step":
      $("#steps").insertAdjacentHTML("beforeend", step());
      draw();
      $("#steps header:last-child input:nth-child(2)").focus();
      return;
    case "remove":
      el.closest("header")!.remove();
      return;
    case "up": {
      const row = el.closest("header")!;
      row.previousElementSibling?.before(row);
      return;
    }
    case "addCol":
      $("#columns").insertAdjacentHTML(
        "beforeend",
        colForm({
          id: crypto.randomUUID(),
          name: "New column",
          stage: "active",
          limit: null,
        }),
      );
      draw();
      return;
    case "settings":
      return open(
        "Project settings",
        input("name", "Name", p.name, "required") +
          area("description", "Description", p.description) +
          `<header><b>Workflow and work limits</b>${small("addCol", "New column", "Plus")}</header><p>Move tasks out before removing a column. An empty limit means unlimited work.</p><div id="columns">${p.columns.map(colForm).join("")}</div>`,
        async (d) => {
          const columns = Array.from(
            document.querySelectorAll<HTMLElement>("#columns header"),
            (row) => {
              const [name, limit] = row.querySelectorAll("input");
              return {
                id: row.dataset.id!,
                name: name.value,
                limit: Number(limit.value) || null,
                stage: row.querySelector("select")!.value as Column["stage"],
              };
            },
          );
          if (!columns.some((c) => c.stage !== "backlog"))
            throw Error("Keep at least one board column.");
          await commit([
            {
              type: "configure",
              columns,
              name: read(d, "name"),
              description: read(d, "description"),
            },
          ]);
        },
        "Save changes",
        btn("hideProject", "Archive", "Archive"),
      );
    case "hideProject":
    case "restoreProject":
      return commit([
        { type: "configure", archived: action === "hideProject" },
      ]);
    case "activity": {
      const events = await api<Entry[]>("history", {
        project: p.key,
        after: Math.max(0, p.revision - 100),
      });
      return open(
        p.name + " · Activity",
        events
          .reverse()
          .map(
            (e) =>
              `<article><strong>${esc(e.author.name)} ${esc(e.author.agent?.name)}</strong> · ${new Date(e.at).toLocaleString()}${e.edits.map((x) => `<p>${esc(x.action.type)} ${esc(x.task)} ${esc("fields" in x.action ? x.action.fields.title : "")}</p>`).join("")}</article>`,
          )
          .join(""),
      );
    }
    case "cycle": {
      const c = p.cycles.find((x) => x.id === v);
      return open(
        "Cycle",
        input("name", "Name", c?.name, "required") +
          input("start", "Starts", c?.start, 'required type="date"') +
          input("end", "Ends", c?.end, 'required type="date"'),
        (d) =>
          commit([
            {
              type: "saveCycle",
              cycle: {
                id: v || crypto.randomUUID(),
                name: read(d, "name"),
                start: read(d, "start"),
                end: read(d, "end"),
              },
            },
          ]),
      );
    }
    case "saveView":
      return open(
        "Save shared view",
        input("name", "View name", "", "required autofocus"),
        (d) =>
          commit([
            { type: "saveView", view: { name: read(d, "name"), filter } },
          ]),
      );
    case "view":
      filter = { ...p.views.find((x) => x.name === v)!.filter };
      tab = "List";
      document.body.classList.remove("show");
      break;
    case "reset":
      filter = {};
      break;
    case "filters":
      return open(
        "Filter tasks",
        `<div class="grid">
 ${dropdown("assignee", "Assignee", blank("Anyone") + option("~", "Unassigned", filter.assignee === null ? "~" : "") + options(space.members, filter.assignee))}
 ${dropdown("priority", "Priority", blank("Any") + choices(priorities, filter.priority))}
 ${dropdown("kind", "Type", blank("Any") + choices(kinds, filter.kind))}
 ${dropdown("cycle", "Cycle", blank("Any") + options(p.cycles, filter.cycle))}
 ${input("label", "Label", filter.label)}${input("dueBy", "Due by", filter.dueBy, 'type="date"')}</div>
 <header><input type="checkbox" name="overdue" id="late" ${filter.overdue ? "checked" : ""}><label for="late">Overdue</label><input type="checkbox" id="blocked" name="blocked" ${filter.blocked ? "checked" : ""}><label for="blocked">Blocked</label></header>`,
        async (d) => {
          filter = filter.text ? { text: filter.text } : {};
          for (const k of [
            "assignee",
            "priority",
            "kind",
            "cycle",
            "label",
            "dueBy",
          ])
            if (read(d, k)) Object.assign(filter, { [k]: read(d, k) });
          if (filter.assignee === "~") filter.assignee = null;
          if (d.has("overdue")) filter.overdue = true;
          if (d.has("blocked")) filter.blocked = true;
          modal.close();
          render();
        },
        "Apply filters",
      );
  }
  render();
}
document.onclick = (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
  if (el) handle(el.dataset.action!, el.dataset.value!, el).catch(warn);
};
document.ondragstart = (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>(".card");
  if (el) {
    drag = el.dataset.value!;
    e.dataTransfer?.setData("text/plain", drag);
  }
};
document.ondragover = (e) => {
  const lane = (e.target as HTMLElement).closest<HTMLElement>("[data-column]");
  document.querySelectorAll(".over").forEach((x) => x.classList.remove("over"));
  if (lane && drag) {
    e.preventDefault();
    lane.classList.add("over");
  }
};
document.ondragend = () => {
  drag = "";
  document.querySelectorAll(".over").forEach((x) => x.classList.remove("over"));
};
document.ondrop = (e) => {
  const el = e.target as HTMLElement;
  const column = el.closest<HTMLElement>("[data-column]")?.dataset.column;
  if (!column || !drag) return;
  e.preventDefault();
  const before = el.closest<HTMLElement>(".card")?.dataset.value;
  if (before !== drag)
    commit([{ type: "move", task: drag, column, before }]).catch(warn);
};
async function start() {
  me = await api<Me>("me");
  org = me.organizations[0]?.id;
  if (!org) {
    root.textContent = "Join an organization in Agent Access to start.";
    return;
  }
  await load();
  setInterval(async () => {
    if (
      modal.open ||
      drag ||
      document.hidden ||
      document.activeElement?.tagName === "INPUT"
    )
      return;
    const run = generation;
    try {
      const next = await api<Space>("workspace");
      if (
        run === generation &&
        !modal.open &&
        JSON.stringify(next) !== JSON.stringify(space)
      )
        await load();
    } catch (err) {
      warn(err);
    }
  }, 15000);
}
start().catch((e) => {
  root.textContent = "Could not open this workspace.";
  warn(e);
});
