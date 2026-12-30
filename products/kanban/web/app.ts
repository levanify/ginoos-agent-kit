import { select } from "../src/engine.js";
import type { Project } from "../src/model.js";
import type { Action } from "./actions.js";
import { api, whoAmI } from "./api.js";
import { btn, taskButton } from "./controls.js";
import { close, modal, open, opened, root, warn } from "./dialog.js";
import { click } from "./editing.js";
import {
  colForm,
  cycleForm,
  filterForm,
  projectForm,
  settingsForm,
  step,
  taskForm,
  viewForm,
} from "./forms.js";
import { $, append, html } from "./html.js";
import { draw } from "./icons.js";
import { state, type Tab, tabs } from "./state.js";
import { card } from "./views.js";
import { generation, load, render, switchTo } from "./workspace.js";

const orElse = <T>(list: T[], none: string) =>
  list.length ? list : html`<p>${none}</p>`;
const isIn = <T extends object>(
  list: T,
  name: string,
): name is string & keyof T => Object.hasOwn(list, name);

/** What works without a project. The value is that of the button that was clicked. */
const anywhere = {
  menu: () => document.body.classList.toggle("show"),
  close: () => modal.close(),
  refresh: () => load(),
  agents() {
    const { address, key, page } = state.me.connecting;
    open(
      "Connect agent",
      html`<p>Use this Streamable HTTP MCP address in your agent.</p>
        <code>${address}</code>${
          key &&
          html`<p>Keep this authorization header private.</p>
            <code>Authorization: Bearer ${key}</code>`
        }${page && html`<a href="${page}">Manage connections</a>`}`,
    );
  },
  new: projectForm,
  project(key: string) {
    modal.close();
    return switchTo(key);
  },
  async inbox(before: string) {
    const notes = await api("inbox", before ? { before: Number(before) } : {});
    const [latest] = notes,
      oldest = notes.at(-1);
    open(
      "Inbox",
      html`${latest && notes.some((n) => !n.seen) && btn("seen", "Mark all read", "SquareCheckBig", String(latest.id))}${orElse(
        notes.map((n) =>
          taskButton(
            n.task,
            html`<span
                >${!n.seen && "● "}${n.author.name} · ${n.reason} ·
                ${n.at.slice(0, 10)}</span
              ><b>${n.task} ${n.title}</b>`,
          ),
        ),
        "No notifications.",
      )}${oldest && notes.length === 100 && btn("inbox", "Older", "History", String(oldest.id))}`,
    );
  },
  async seen(through: string) {
    const form = opened();
    await api("markRead", { through: Number(through) });
    close(form);
    await load();
  },
  async mine() {
    const tasks = await api("search", {
      filter: { assignee: state.space.actor.id, closed: false },
    });
    open(
      "My open tasks",
      html`${orElse(tasks.map(card), "No open tasks assigned to you.")}`,
    );
  },
  archive() {
    const { project, space } = state;
    open(
      "Archive",
      html`<h3>Projects</h3>
        ${space.projects
          .filter((x) => x.archived)
          .map((x) => btn("project", x.name, "Folder", x.key))}
        <h3>Tasks in this project</h3>
        ${project && select(project, { archived: true }).map(card)}`,
    );
  },
  async task(id: string) {
    const [key = ""] = id.split("-");
    document.body.classList.remove("show");
    if (key !== state.current) await switchTo(key);
    const { project } = state;
    if (project)
      taskForm(
        project,
        project.tasks.find((t) => t.id === id),
      );
  },
} satisfies Partial<Record<Action, (value: string) => unknown>>;

const inProject: Record<
  Exclude<Action, keyof typeof anywhere>,
  (p: Project, value: string, button: HTMLElement) => unknown
> = {
  tab(_, name) {
    if (isIn(tabs, name)) goTo(name);
  },
  add: (p, column) => taskForm(p, undefined, column),
  hideTask: (_, task) => click({ type: "archive", task, archived: true }),
  step() {
    append($("#steps"), step());
    draw();
    $("#steps header:last-child input:nth-child(2)").focus();
  },
  remove: (_p, _value, button) => button.closest("header")?.remove(),
  up(_p, _value, button) {
    const row = button.closest("header");
    if (row) row.previousElementSibling?.before(row);
  },
  addCol() {
    append(
      $("#columns"),
      colForm({
        id: crypto.randomUUID(),
        name: "New column",
        stage: "active",
        limit: null,
      }),
    );
    draw();
  },
  settings: settingsForm,
  hideProject: () => click({ type: "configure", archived: true }),
  restoreProject: () => click({ type: "configure", archived: false }),
  async activity(p) {
    const events = await api("history", {
      project: p.key,
      after: Math.max(0, p.revision - 100),
    });
    open(
      p.name + " · Activity",
      html`${events
        .reverse()
        .map(
          (e) =>
            html`<article>
              <strong>${e.author.name} ${e.author.agent?.name}</strong> ·
              ${new Date(e.at).toLocaleString()}${e.edits.map(({ action, task }) => html`<p>${action.type} ${task} ${"fields" in action && action.fields.title}</p>`)}
            </article>`,
        )}`,
    );
  },
  cycle: cycleForm,
  saveView: viewForm,
  view(p, name) {
    state.filter = { ...p.views.find((x) => x.name === name)?.filter };
    document.body.classList.remove("show");
    goTo("List");
  },
  reset() {
    state.filter = {};
    render();
  },
  filters: filterForm,
};
function goTo(tab: Tab) {
  state.tab = tab;
  render();
}
async function handle(action: string, value: string, button: HTMLElement) {
  if (isIn(anywhere, action)) await anywhere[action](value);
  else if (!isIn(inProject, action)) throw Error("Unknown action " + action);
  else if (!state.project) warn("Create a project first");
  else await inProject[action](state.project, value, button);
}

const closest = (e: Event, query: string) =>
  e.target instanceof Element ? e.target.closest<HTMLElement>(query) : null;
document.onclick = (e) => {
  const el = closest(e, "[data-action]");
  const { action, value = "" } = el?.dataset ?? {};
  if (el && action) handle(action, value, el).catch(warn);
};

/** The task that is being dragged. */
let drag = "";
function unmark() {
  for (const el of document.querySelectorAll(".over"))
    el.classList.remove("over");
}
document.ondragstart = (e) => {
  const task = closest(e, ".card")?.dataset.value;
  if (!task) return;
  drag = task;
  e.dataTransfer?.setData("text/plain", drag);
};
document.ondragover = (e) => {
  const lane = closest(e, "[data-column]");
  unmark();
  if (lane && drag) {
    e.preventDefault();
    lane.classList.add("over");
  }
};
document.ondragend = () => {
  drag = "";
  unmark();
};
document.ondrop = (e) => {
  const column = closest(e, "[data-column]")?.dataset.column;
  if (!column || !drag) return;
  e.preventDefault();
  const before = closest(e, ".card")?.dataset.value;
  if (before !== drag)
    click({
      type: "move",
      task: drag,
      column,
      ...(before ? { before } : {}),
    }).catch(warn);
};

/** Shows what others changed, unless that would disturb what somebody is doing. */
async function refresh() {
  const busy = () =>
    modal.open ||
    drag ||
    document.hidden ||
    document.activeElement?.tagName === "INPUT";
  if (busy()) return;
  const run = generation();
  const next = await api("workspace", {});
  if (
    run === generation() &&
    !modal.open &&
    JSON.stringify(next) !== JSON.stringify(state.space)
  )
    await load();
}
async function start() {
  state.me = await whoAmI();
  const [first] = state.me.organizations;
  if (!first) {
    root.textContent = "Join an organization in Agent Access to start.";
    return;
  }
  state.organization = first.id;
  await load();
  setInterval(() => refresh().catch(warn), 15000);
}
start().catch((e) => {
  root.textContent = "Could not open this workspace.";
  warn(e);
});
