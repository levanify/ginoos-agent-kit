import {
  type Column,
  type Edit,
  filters,
  type Project,
  type Task,
} from "../src/model.js";
import { api } from "./api.js";
import {
  area,
  blank,
  btn,
  choices,
  dropdown,
  input,
  option,
  options,
  pick,
  read,
  small,
} from "./controls.js";
import { modal, open } from "./dialog.js";
import { $, html } from "./html.js";
import { state } from "./state.js";
import { nameOf } from "./views.js";
import { commit, render, switchTo } from "./workspace.js";

const priorities = [
  "none",
  "low",
  "medium",
  "high",
  "urgent",
] as const satisfies readonly Task["priority"][];
const kinds = [
  "task",
  "story",
  "bug",
  "epic",
  "improvement",
  "subtask",
] as const satisfies readonly Task["kind"][];
const stages = [
  "backlog",
  "todo",
  "active",
  "done",
  "canceled",
] as const satisfies readonly Column["stage"][];

export const step = (title = "", done = false) =>
  html`<header>
    <input type="checkbox" aria-label="Completed" ${done && "checked"} /><input
      placeholder="Checklist item"
      value="${title}"
    />${small("remove", "Remove", "X")}
  </header>`;
const list = (text: string, between: RegExp) =>
  text
    .split(between)
    .map((x) => x.trim())
    .filter(Boolean);

export function taskForm(p: Project, t?: Task, column?: string) {
  const archived = t?.archived;
  const peers = p.tasks
    .filter((x) => x !== t)
    .map((x) => ({ id: x.id, name: x.id + " " + x.title }));
  const stage = state.tab === "Backlog" ? "backlog" : "todo";
  const initial =
    column ||
    t?.column ||
    p.columns.find((c) => c.stage === stage)?.id ||
    p.columns[0]?.id;
  const { members } = state.space;
  const left = t?.assignee && !members.some((m) => m.id === t.assignee);
  open(
    t?.id || "New task",
    html`<fieldset ${archived && "disabled"}>
      ${input("title", "Title", t?.title, html`required autofocus maxlength="240"`)}
      ${area("description", "Description", t?.description)}
      <div class="grid">
        ${dropdown("column", "Status", options(p.columns, initial))}
        ${dropdown("assignee", "Assignee", [
          blank("Unassigned"),
          ...options(members, t?.assignee),
          ...(left
            ? [option(t.assignee ?? "", "Former member", t.assignee)]
            : []),
        ])}
        ${dropdown("priority", "Priority", choices(priorities, t?.priority))}
        ${dropdown("kind", "Type", choices(kinds, t?.kind))}
        ${input("start", "Start date", t?.start, html`type="date"`)}${input("due", "Deadline", t?.due, html`type="date"`)}
        ${input("labels", "Labels (comma separated)", t?.labels.join(", "))}
        ${dropdown("cycle", "Cycle", [blank("No cycle"), ...options(p.cycles, t?.cycle)])}
      </div>
      <details
        ${(t?.parent || t?.blockedBy.length || t?.links.length || t?.estimate) && "open"}
      >
        <summary>Planning and links</summary>
        <div class="grid">
          ${dropdown("parent", "Parent", [blank("None"), ...options(peers, t?.parent)])}
          ${input("estimate", "Estimate (points)", t?.estimate, html`type="number" min="0" step="any"`)}
        </div>
        ${input("blockedBy", "Blocked by (comma-separated task IDs)", t?.blockedBy.join(", "))}
        ${area("links", "Attachments (one HTTP or HTTPS link per line)", t?.links.join("\n"))}
        ${t?.links.map((link) => html`<a rel="noreferrer" target="_blank" href="${link}">${link}</a>`)}
      </details>
      <header>
        <b>Checklist</b>${small("step", "Add checklist item", "Plus")}
      </header>
      <div id="steps">${t?.checklist.map((x) => step(x.title, x.done))}</div>
      ${t && html`<p>Reported by ${nameOf(t.reporter)} · ${t.created.slice(0, 10)}</p>`}
      ${t?.comments.map(
        (c) =>
          html`<article>
            <b>${c.author.name}</b> ${c.author.agent?.name} ·
            ${c.at.slice(0, 10)}
            <p>${c.body}</p>
          </article>`,
      )}
      ${area("comment", "Comment")}
    </fieldset>`,
    async (form) => {
      if (archived)
        return commit([{ type: "archive", task: t.id, archived: false }]);
      const val = (name: string) => read(form, name);
      const assignee = val("assignee") || null;
      const fields = {
        title: val("title"),
        kind: pick(form, "kind", kinds),
        description: val("description"),
        priority: pick(form, "priority", priorities),
        // Somebody who left keeps an old task, but cannot be assigned again.
        ...(t?.assignee === assignee ? {} : { assignee }),
        labels: list(val("labels"), /[,\n]/),
        start: val("start") || null,
        due: val("due") || null,
        estimate: val("estimate") ? Number(val("estimate")) : null,
        cycle: val("cycle") || null,
        parent: val("parent") || null,
        blockedBy: list(val("blockedBy"), /[,\n]/),
        links: list(val("links"), /\n/),
        checklist: Array.from(
          document.querySelectorAll("#steps header"),
          (row) => ({
            done: $<HTMLInputElement>("[type=checkbox]", row).checked,
            title: $<HTMLInputElement>("[placeholder]", row).value,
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

export const colForm = (c: Column) =>
  html`<header data-id="${c.id}">
    <input required aria-label="Column name" value="${c.name}" /><select
      aria-label="Stage"
    >
      ${choices(stages, c.stage)}</select
    ><input
      aria-label="WIP limit"
      type="number"
      min="1"
      placeholder="Limit"
      value="${c.limit}"
    />${small("up", "Move left", "ChevronUp")}${small("remove", "Remove column", "X")}
  </header>`;
export const settingsForm = (p: Project) =>
  open(
    "Project settings",
    html`${input("name", "Name", p.name, html`required`)}${area("description", "Description", p.description)}
      <header>
        <b>Workflow and work limits</b>${small("addCol", "New column", "Plus")}
      </header>
      <p>
        Move tasks out before removing a column. An empty limit means unlimited
        work.
      </p>
      <div id="columns">${p.columns.map(colForm)}</div>`,
    async (form) => {
      const columns = Array.from(
        document.querySelectorAll<HTMLElement>("#columns header"),
        (row) => {
          const stage = $<HTMLSelectElement>("select", row).value;
          return {
            id: row.dataset.id ?? "",
            name: $<HTMLInputElement>("[aria-label='Column name']", row).value,
            limit:
              Number($<HTMLInputElement>("[type=number]", row).value) || null,
            stage: stages.find((x) => x === stage) ?? "active",
          };
        },
      );
      if (!columns.some((c) => c.stage !== "backlog"))
        throw Error("Keep at least one board column.");
      await commit([
        {
          type: "configure",
          columns,
          name: read(form, "name"),
          description: read(form, "description"),
        },
      ]);
    },
    "Save changes",
    btn("hideProject", "Archive", "Archive"),
  );

export const projectForm = () =>
  open(
    "New project",
    html`${input("name", "Project name", "", html`required autofocus`)}${input(
      "key",
      "Key · up to 12 letters or digits, starting with a letter",
      "",
      html`required pattern="[A-Za-z][A-Za-z0-9]{0,11}"`,
    )}${area("description", "Description")}`,
    async (form) => {
      const key = read(form, "key").toUpperCase();
      await api("commit", {
        project: key,
        expectedRevision: 0,
        edits: [
          {
            type: "createProject",
            name: read(form, "name"),
            description: read(form, "description"),
          },
        ],
      });
      modal.close();
      await switchTo(key);
    },
    "Create project",
  );

export function cycleForm(p: Project, id: string) {
  const c = p.cycles.find((x) => x.id === id);
  open(
    "Cycle",
    html`${input("name", "Name", c?.name, html`required`)}${input("start", "Starts", c?.start, html`required type="date"`)}${input("end", "Ends", c?.end, html`required type="date"`)}`,
    (form) =>
      commit([
        {
          type: "saveCycle",
          cycle: {
            id: id || crypto.randomUUID(),
            name: read(form, "name"),
            start: read(form, "start"),
            end: read(form, "end"),
          },
        },
      ]),
  );
}
export const viewForm = () =>
  open(
    "Save shared view",
    input("name", "View name", "", html`required autofocus`),
    (form) =>
      commit([
        {
          type: "saveView",
          view: { name: read(form, "name"), filter: state.filter },
        },
      ]),
  );

/** Stands for tasks without an assignee, because an empty choice means anyone. */
const NOBODY = "~";
export function filterForm(p: Project) {
  const { filter, space } = state;
  open(
    "Filter tasks",
    html`<div class="grid">
        ${dropdown("assignee", "Assignee", [
          blank("Anyone"),
          option(NOBODY, "Unassigned", filter.assignee === null ? NOBODY : ""),
          ...options(space.members, filter.assignee),
        ])}
        ${dropdown("priority", "Priority", [blank("Any"), ...choices(priorities, filter.priority)])}
        ${dropdown("kind", "Type", [blank("Any"), ...choices(kinds, filter.kind)])}
        ${dropdown("cycle", "Cycle", [blank("Any"), ...options(p.cycles, filter.cycle)])}
        ${input("label", "Label", filter.label)}${input("dueBy", "Due by", filter.dueBy, html`type="date"`)}
      </div>
      <header>
        <input
          type="checkbox"
          name="overdue"
          id="late"
          ${filter.overdue && "checked"}
        /><label for="late">Overdue</label
        ><input
          type="checkbox"
          id="blocked"
          name="blocked"
          ${filter.blocked && "checked"}
        /><label for="blocked">Blocked</label>
      </header>`,
    async (form) => {
      const chosen = ["priority", "kind", "cycle", "label", "dueBy"]
        .map((name) => [name, read(form, name)])
        .filter(([, value]) => value);
      const assignee = read(form, "assignee");
      state.filter = filters.parse({
        ...(state.filter.text ? { text: state.filter.text } : {}),
        ...Object.fromEntries(chosen),
        ...(assignee && { assignee: assignee === NOBODY ? null : assignee }),
        ...(form.has("overdue") && { overdue: true }),
        ...(form.has("blocked") && { blocked: true }),
      });
      modal.close();
      render();
    },
    "Apply filters",
  );
}
