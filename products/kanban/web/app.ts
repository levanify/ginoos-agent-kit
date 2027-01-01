import { select } from "../src/select.js";
import type { Project } from "../src/model.js";
import type { Action } from "./actions.ts";
import { whoAmI } from "./api.ts";
import { btn, taskButton } from "./controls.ts";
import { close, open, shut } from "./dialog.ts";
import {
  click,
  colForm,
  cycleForm,
  filterForm,
  projectForm,
  settingsForm,
  step,
  taskForm,
  viewForm,
} from "./forms.ts";
import { $, append, type Html, html } from "./html.ts";
import { draw } from "./icons.ts";
import { apiIn, react } from "./perform.ts";
import { dispatch, now, onChange, warn } from "./store.ts";
import { card, tabs, today } from "./views.ts";

const orElse = <T>(list: T[], none: string) =>
  list.length ? list : html`<p>${none}</p>`;
const list = (title: string, content: Html) => open({ title, content });
const api = () => apiIn(now().organization);
const isIn = <T extends object>(
  list: T,
  name: string,
): name is string & keyof T => Object.hasOwn(list, name);

/** On a phone, the menu is over the board. */
const showBoard = () => document.body.classList.remove("show");

/** What works without a project. The value is that of the button that was clicked. */
const anywhere = {
  menu: () => document.body.classList.toggle("show"),
  close: shut,
  refresh: () => dispatch({ type: "load" }),
  agents() {
    const { address, key, page } = now().me.connecting;
    list(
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
    shut();
    showBoard();
    dispatch({ type: "project", key });
  },
  async inbox(before: string) {
    const notes = await api()(
      "inbox",
      before ? { before: Number(before) } : {},
    );
    const [latest] = notes,
      oldest = notes.at(-1);
    list(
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
    const { dialog } = now();
    await api()("markRead", { through: Number(through) });
    if (dialog) close(dialog.id);
    dispatch({ type: "load" });
  },
  async mine() {
    const tasks = await api()("search", {
      filter: { assignee: now().space.actor.id, closed: false },
    });
    list(
      "My open tasks",
      html`${orElse(tasks.map(card), "No open tasks assigned to you.")}`,
    );
  },
  archive() {
    const { project, space } = now();
    list(
      "Archive",
      html`<h3>Projects</h3>
        ${space.projects
          .filter((x) => x.archived)
          .map((x) => btn("project", x.name, "Folder", x.key))}
        <h3>Tasks in this project</h3>
        ${project && select(project, { archived: true }, today()).map(card)}`,
    );
  },
  task(id: string) {
    showBoard();
    dispatch({ type: "task", id });
  },
} satisfies Partial<Record<Action, (value: string) => unknown>>;

const inProject: Record<
  Exclude<Action, keyof typeof anywhere>,
  (p: Project, value: string, button: HTMLElement) => unknown
> = {
  tab(_, name) {
    if (isIn(tabs, name)) dispatch({ type: "tab", tab: name });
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
    const events = await api()("history", {
      project: p.key,
      after: Math.max(0, p.revision - 100),
    });
    list(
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
    const filter = { ...p.views.find((x) => x.name === name)?.filter };
    showBoard();
    dispatch({ type: "filter", filter, tab: "List" });
  },
  reset: () => dispatch({ type: "filter", filter: {} }),
  filters: filterForm,
};
async function handle(action: string, value: string, button: HTMLElement) {
  if (isIn(anywhere, action)) await anywhere[action](value);
  else if (!isIn(inProject, action)) throw Error("Unknown action " + action);
  else {
    const { project } = now();
    if (project) await inProject[action](project, value, button);
    else warn("Create a project first");
  }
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
    });
};
document.oninput = (e) => {
  const { target } = e;
  if (target instanceof HTMLInputElement && target.id === "search")
    dispatch({ type: "search", text: target.value });
};
document.onchange = (e) => {
  const { target } = e;
  if (target instanceof HTMLSelectElement && target.id === "org")
    dispatch({ type: "organization", id: target.value });
};

/** Shows what others changed, unless that would disturb what somebody is doing. */
async function refresh() {
  const { dialog, run } = now();
  if (
    dialog ||
    drag ||
    document.hidden ||
    document.activeElement?.tagName === "INPUT"
  )
    return;
  const space = await api()("workspace", {});
  dispatch({ type: "looked", run, space });
}
/** Every 15 seconds, and never two at once: a server that is silent would get more and more of them. */
const watch = () =>
  setTimeout(() => void refresh().catch(warn).finally(watch), 15_000);
onChange(react);
whoAmI().then((me) => {
  dispatch({ type: "started", me });
  if (now().organization) watch();
}, warn);
