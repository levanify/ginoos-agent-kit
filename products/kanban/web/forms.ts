import {
  type Column,
  type Edit,
  filters,
  type Project,
  type Task,
} from "../src/model.js";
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
import { close, open } from "./dialog.js";
import { click, edit } from "./editing.js";
import { $, html } from "./html.js";
import { state } from "./state.js";
import { nameOf } from "./views.js";
import { load, render, switchTo } from "./workspace.js";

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
const everybody = () =>
  Array.from(state.people, ([id, name]) => ({ id, name }));
const list = (text: string, between: RegExp) =>
  text
    .split(between)
    .map((x) => x.trim())
    .filter(Boolean);

/** A label with a comma in it stays whole. */
function labelsIn(text: string, known: string[]) {
  const whole = known.filter((x) => x.includes(",") && text.includes(x));
  const rest = whole.reduce((left, x) => left.replace(x, ""), text);
  return [...new Set([...whole, ...list(rest, /[,\n]/)])];
}
const stepsIn = (form: HTMLFormElement) =>
  Array.from(form.querySelectorAll("#steps header"), (row) => ({
    done: $<HTMLInputElement>("[type=checkbox]", row).checked,
    title: $<HTMLInputElement>("[placeholder]", row).value,
  }));

/** What the form about a task shows. Without an ID it is a new one. */
function taskIn(p: Project, id?: string, column?: string) {
  const t = p.tasks.find((x) => x.id === id);
  const stage = state.tab === "Backlog" ? "backlog" : "todo";
  const first = p.columns.find((c) => c.stage === stage) ?? p.columns[0];
  const values = {
    title: t?.title ?? "",
    description: t?.description ?? "",
    // The button above the board names no column.
    column: t?.column ?? (column || first?.id || ""),
    assignee: t?.assignee ?? null,
    priority: t?.priority ?? "none",
    kind: t?.kind ?? "task",
    start: t?.start ?? null,
    due: t?.due ?? null,
    labels: t?.labels ?? [],
    cycle: t?.cycle ?? null,
    parent: t?.parent ?? null,
    estimate: t?.estimate ?? null,
    blockedBy: t?.blockedBy ?? [],
    links: t?.links ?? [],
    checklist: t?.checklist ?? [],
    comment: "",
  };
  type Fields = typeof values;
  const others = p.tasks
    .filter((x) => x !== t)
    .map((x) => ({ id: x.id, name: x.id + " " + x.title }));
  return {
    values,
    content: (v: Fields) =>
      html`${input("title", "Title", v.title, html`required autofocus maxlength="240"`)}
        ${area("description", "Description", v.description)}
        <div class="grid">
          ${dropdown("column", "Status", options(p.columns, v.column))}
          ${dropdown("assignee", "Assignee", [
            blank("Unassigned"),
            ...options(everybody(), v.assignee),
            // Somebody who left keeps an old task, but cannot be assigned again.
            ...(v.assignee && !state.people.has(v.assignee)
              ? [option(v.assignee, nameOf(v.assignee), v.assignee)]
              : []),
          ])}
          ${dropdown("priority", "Priority", choices(priorities, v.priority))}
          ${dropdown("kind", "Type", choices(kinds, v.kind))}
          ${input("start", "Start date", v.start, html`type="date"`)}${input("due", "Deadline", v.due, html`type="date"`)}
          ${input("labels", "Labels (comma separated)", v.labels.join(", "))}
          ${dropdown("cycle", "Cycle", [blank("No cycle"), ...options(p.cycles, v.cycle)])}
        </div>
        <details
          ${(v.parent || v.blockedBy.length || v.links.length || v.estimate) && "open"}
        >
          <summary>Planning and links</summary>
          <div class="grid">
            ${dropdown("parent", "Parent", [blank("None"), ...options(others, v.parent)])}
            ${input("estimate", "Estimate (points)", v.estimate, html`type="number" min="0" step="any"`)}
          </div>
          ${input("blockedBy", "Blocked by (comma-separated task IDs)", v.blockedBy.join(", "))}
          ${area("links", "Attachments (one HTTP or HTTPS link per line)", v.links.join("\n"))}
          ${v.links.map((link) => html`<a rel="noreferrer" target="_blank" href="${link}">${link}</a>`)}
        </details>
        <header>
          <b>Checklist</b>${small("step", "Add checklist item", "Plus")}
        </header>
        <div id="steps" data-list="checklist" aria-label="Checklist">
          ${v.checklist.map((x) => step(x.title, x.done))}
        </div>
        ${t && html`<p>Reported by ${nameOf(t.reporter)} · ${t.created.slice(0, 10)}</p>`}
        ${t?.comments.map(
          (c) =>
            html`<article>
              <b>${c.author.name}</b> ${c.author.agent?.name} ·
              ${c.at.slice(0, 10)}
              <p>${c.body}</p>
            </article>`,
        )}
        ${area("comment", "Comment", v.comment)}`,
    read(from: HTMLFormElement): Fields {
      const form = new FormData(from);
      const val = (name: keyof Fields) => read(form, name);
      return {
        title: val("title"),
        description: val("description"),
        column: val("column"),
        assignee: val("assignee") || null,
        priority: pick(form, "priority", priorities),
        kind: pick(form, "kind", kinds),
        start: val("start") || null,
        due: val("due") || null,
        labels: labelsIn(val("labels"), values.labels),
        cycle: val("cycle") || null,
        parent: val("parent") || null,
        estimate: val("estimate") ? Number(val("estimate")) : null,
        blockedBy: list(val("blockedBy"), /[,\n]/),
        links: list(val("links"), /\n/),
        checklist: stepsIn(from),
        comment: val("comment"),
      };
    },
    edits(changed: Partial<Fields>, all: Fields): Edit[] {
      const { column, comment, ...fields } = changed;
      const { column: _, comment: __, ...every } = all;
      const task = t?.id ?? p.key + "-" + (p.tasks.length + 1);
      const edits: Edit[] = [];
      if (!t) edits.push({ type: "create", column: all.column, fields: every });
      else {
        if (Object.keys(fields).length)
          edits.push({ type: "update", task, fields });
        if (column) edits.push({ type: "move", task, column });
      }
      if (comment) edits.push({ type: "comment", task, body: comment });
      return edits;
    },
  };
}
export function taskForm(p: Project, t?: Task, column?: string) {
  if (t?.archived) {
    const { content, values } = taskIn(p, t.id);
    return open(
      t.id,
      html`<fieldset disabled>${content(values)}</fieldset>`,
      () => click({ type: "archive", task: t.id, archived: false }),
      "Restore task",
    );
  }
  return edit(
    t?.id ?? "New task",
    (now) => taskIn(now, t?.id, column),
    t ? "Save changes" : "Create task",
    t && btn("hideTask", "Archive", "Archive", t.id),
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
const columnsIn = (form: HTMLFormElement) =>
  Array.from(
    form.querySelectorAll<HTMLElement>("#columns header"),
    (row): Column => {
      const stage = $<HTMLSelectElement>("select", row).value;
      return {
        id: row.dataset.id ?? "",
        name: $<HTMLInputElement>("[aria-label='Column name']", row).value,
        limit: Number($<HTMLInputElement>("[type=number]", row).value) || null,
        stage: stages.find((x) => x === stage) ?? "active",
      };
    },
  );
export const settingsForm = () =>
  edit<Pick<Project, "name" | "description" | "columns">>(
    "Project settings",
    ({ name, description, columns }) => ({
      values: { name, description, columns },
      content: (v) =>
        html`${input("name", "Name", v.name, html`required`)}${area("description", "Description", v.description)}
          <header>
            <b>Workflow and work limits</b
            >${small("addCol", "New column", "Plus")}
          </header>
          <p>
            Move tasks out before removing a column. An empty limit means
            unlimited work.
          </p>
          <div
            id="columns"
            data-list="columns"
            aria-label="Workflow and work limits"
          >
            ${v.columns.map(colForm)}
          </div>`,
      read(from) {
        const form = new FormData(from);
        return {
          name: read(form, "name"),
          description: read(form, "description"),
          columns: columnsIn(from),
        };
      },
      edits(changed, all) {
        if (!all.columns.some((c) => c.stage !== "backlog"))
          throw Error("Keep at least one board column.");
        return [{ type: "configure", ...changed }];
      },
    }),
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
    async (form, to) => {
      const data = new FormData(form);
      const key = read(data, "key").toUpperCase();
      const change = to.unanswered() ?? {
        project: key,
        expectedRevision: 0,
        requestId: crypto.randomUUID(),
        edits: [
          {
            type: "createProject" as const,
            name: read(data, "name"),
            description: read(data, "description"),
          },
        ],
      };
      await to.commit(change);
      // Whoever closed the form does something else by now.
      if (!form.isConnected) return load();
      close(form);
      await switchTo(key);
    },
    "Create project",
  );

export function cycleForm(_: Project, chosen: string) {
  const id = chosen || crypto.randomUUID();
  edit<{ name: string; start: string; end: string }>("Cycle", (p) => {
    const c = p.cycles.find((x) => x.id === id);
    return {
      values: {
        name: c?.name ?? "",
        start: c?.start ?? "",
        end: c?.end ?? "",
      },
      content: (v) =>
        html`${input("name", "Name", v.name, html`required`)}${input("start", "Starts", v.start, html`required type="date"`)}${input("end", "Ends", v.end, html`required type="date"`)}`,
      read(from) {
        const form = new FormData(from);
        return {
          name: read(form, "name"),
          start: read(form, "start"),
          end: read(form, "end"),
        };
      },
      edits: (_, all) => [{ type: "saveCycle", cycle: { id, ...all } }],
    };
  });
}
export const viewForm = () =>
  edit("Save shared view", () => ({
    values: { name: "" },
    content: ({ name }) =>
      input("name", "View name", name, html`required autofocus`),
    read: (from) => ({ name: read(new FormData(from), "name") }),
    edits: (_, { name }) => [
      { type: "saveView", view: { name, filter: state.filter } },
    ],
  }));

/** Stands for tasks without an assignee, because an empty choice means anyone. */
const NOBODY = "~";
export function filterForm(p: Project) {
  const { filter } = state;
  open(
    "Filter tasks",
    html`<div class="grid">
        ${dropdown("assignee", "Assignee", [
          blank("Anyone"),
          option(NOBODY, "Unassigned", filter.assignee === null ? NOBODY : ""),
          ...options(everybody(), filter.assignee),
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
      const data = new FormData(form);
      const chosen = ["priority", "kind", "cycle", "label", "dueBy"]
        .map((name) => [name, read(data, name)])
        .filter(([, value]) => value);
      const assignee = read(data, "assignee");
      state.filter = filters.parse({
        ...(state.filter.text ? { text: state.filter.text } : {}),
        ...Object.fromEntries(chosen),
        ...(assignee && { assignee: assignee === NOBODY ? null : assignee }),
        ...(data.has("overdue") && { overdue: true }),
        ...(data.has("blocked") && { blocked: true }),
      });
      close(form);
      render();
    },
    "Apply filters",
  );
}
