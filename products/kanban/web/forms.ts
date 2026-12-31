import type { Column, Edit, Filter, Project, Task } from "../src/model.js";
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
} from "./controls.ts";
import { modal, open } from "./dialog.ts";
import { valuesOf } from "./drafts.ts";
import { $, type Html, html, show } from "./html.ts";
import { draw } from "./icons.ts";
import type { Abouts, Command, Draft, Fields, FormName } from "./model.ts";
import { dispatch, newId, now } from "./store.ts";
import { nameOf } from "./views.ts";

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
  Array.from(now().people, ([id, name]) => ({ id, name }));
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

/** The project that a form is about, with what it shows and how that is read from it. */
type Form<Name extends FormName> = (
  about: Abouts[Name],
  p: Project,
) => {
  content(values: Fields[Name]): Html;
  read(form: HTMLFormElement): Fields[Name];
};
const task: Form<"task"> = ({ id }, p) => {
  const t = p.tasks.find((x) => x.id === id);
  const others = p.tasks
    .filter((x) => x !== t)
    .map((x) => ({ id: x.id, name: x.id + " " + x.title }));
  return {
    content: (v) =>
      html`${input("title", "Title", v.title, html`required autofocus maxlength="240"`)}
        ${area("description", "Description", v.description)}
        <div class="grid">
          ${dropdown("column", "Status", options(p.columns, v.column))}
          ${dropdown("assignee", "Assignee", [
            blank("Unassigned"),
            ...options(everybody(), v.assignee),
            // Somebody who left keeps an old task, but cannot be assigned again.
            ...(v.assignee && !now().people.has(v.assignee)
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
    read(from) {
      const form = new FormData(from);
      const val = (name: keyof Fields["task"]) => read(form, name);
      return {
        title: val("title"),
        description: val("description"),
        column: val("column"),
        assignee: val("assignee") || null,
        priority: pick(form, "priority", priorities),
        kind: pick(form, "kind", kinds),
        start: val("start") || null,
        due: val("due") || null,
        labels: labelsIn(val("labels"), t?.labels ?? []),
        cycle: val("cycle") || null,
        parent: val("parent") || null,
        estimate: val("estimate") ? Number(val("estimate")) : null,
        blockedBy: list(val("blockedBy"), /[,\n]/),
        links: list(val("links"), /\n/),
        checklist: stepsIn(from),
        comment: val("comment"),
      };
    },
  };
};
export function taskForm(p: Project, t?: Task, column = "") {
  if (t?.archived) {
    const about = { id: t.id, column };
    const { content } = task(about, p);
    return open({
      title: t.id,
      content: html`<fieldset disabled>
        ${content(valuesOf.task(p, about))}
      </fieldset>`,
      save: () => click({ type: "archive", task: t.id, archived: false }),
      submit: "Restore task",
    });
  }
  const stage = now().tab === "Backlog" ? "backlog" : "todo";
  const first = p.columns.find((c) => c.stage === stage) ?? p.columns[0];
  // The button above the board names no column.
  const about = { id: t?.id, column: column || first?.id || "" };
  edit(
    { form: "task", about },
    {
      title: t?.id ?? "New task",
      submit: t ? "Save changes" : "Create task",
      extra: t && btn("hideTask", "Archive", "Archive", t.id),
    },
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
const settings: Form<"settings"> = () => ({
  content: (v) =>
    html`${input("name", "Name", v.name, html`required`)}${area("description", "Description", v.description)}
      <header>
        <b>Workflow and work limits</b>${small("addCol", "New column", "Plus")}
      </header>
      <p>
        Move tasks out before removing a column. An empty limit means unlimited
        work.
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
});
export const settingsForm = () =>
  edit(
    { form: "settings", about: null },
    {
      title: "Project settings",
      extra: btn("hideProject", "Archive", "Archive"),
    },
  );

const cycle: Form<"cycle"> = () => ({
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
});
export const cycleForm = (_: Project, chosen: string) =>
  edit(
    { form: "cycle", about: { id: chosen || crypto.randomUUID() } },
    { title: "Cycle" },
  );

const view: Form<"view"> = () => ({
  content: ({ name }) =>
    input("name", "View name", name, html`required autofocus`),
  read: (from) => ({ name: read(new FormData(from), "name") }),
});
export const viewForm = () =>
  edit(
    { form: "view", about: { filter: now().filter } },
    { title: "Save shared view" },
  );

const forms: { [Name in FormName]: Form<Name> } = {
  task,
  settings,
  cycle,
  view,
};
const drafts: {
  [Name in FormName]: (
    about: Abouts[Name],
    before: Fields[Name],
    mine: Fields[Name],
  ) => Draft;
} = {
  task: (about, before, mine) => ({ form: "task", about, before, mine }),
  settings: (about, before, mine) => ({
    form: "settings",
    about,
    before,
    mine,
  }),
  cycle: (about, before, mine) => ({ form: "cycle", about, before, mine }),
  view: (about, before, mine) => ({ form: "view", about, before, mine }),
};
type Subject<Name extends FormName> = { form: Name; about: Abouts[Name] };
/** The form as it would show this project now, with the values as it gives them back, for example without spaces around a text. */
function shown<Name extends FormName>(
  { form, about }: Subject<Name>,
  p: Project,
) {
  const { content, read } = forms[form](about, p);
  const place = document.createElement("form");
  show(place, content(valuesOf[form](p, about)));
  return { place, content, read, values: read(place) };
}
export const valuesNow = <Name extends FormName>(
  subject: Subject<Name>,
  p: Project,
) => shown(subject, p).values;

/** One click, without a form in which to choose. */
export const click = (edit: Edit) =>
  dispatch({
    type: "click",
    id: newId(),
    edit,
    requestId: crypto.randomUUID(),
  });

/** Opens a form about the project that is shown. */
function edit<Name extends FormName>(
  subject: Subject<Name>,
  words: { title: string; submit?: string; extra?: Html | "" | undefined },
) {
  const { project } = now();
  if (!project) return;
  const { content } = forms[subject.form](subject.about, project);
  open({
    ...words,
    content: content(valuesOf[subject.form](project, subject.about)),
    isAbout: true,
    save(form) {
      const start = now().dialog?.project;
      if (!start) return;
      const { values: before, read } = shown(subject, start);
      const mine = read(form);
      const data = new FormData(form);
      for (const name in mine)
        if (data.get("keep " + name) === "theirs") mine[name] = before[name];
      const draft = drafts[subject.form](subject.about, before, mine);
      dispatch({ type: "submit", draft, requestId: crypto.randomUUID() });
    },
  });
}

/** What a field is called and what is in it, in the words of the form. */
function inWords(form: HTMLFormElement, name: string) {
  const words = (
    el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  ) =>
    "selectedOptions" in el
      ? el.selectedOptions[0]?.text.trim()
      : el.type === "checkbox"
        ? "checked" in el && el.checked && "✓"
        : el.value;
  const list = form.querySelector<HTMLElement>(`[data-list="${name}"]`);
  if (list)
    return {
      label: list.ariaLabel ?? name,
      text: Array.from(list.children, (row) =>
        Array.from(row.querySelectorAll<HTMLInputElement>("input, select"))
          .map(words)
          .filter(Boolean)
          .join(" "),
      ).join(", "),
    };
  const field = $<HTMLInputElement>(`[name="${name}"]`, form);
  return {
    label: field.closest("label")?.firstChild?.textContent?.trim(),
    text: words(field),
  };
}
const choice = ({ label, text }: ReturnType<typeof inWords>, name: string) =>
  html`<fieldset class="clash">
    <legend>${label}</legend>
    <label
      ><input type="radio" name="keep ${name}" value="mine" checked />Mine, as
      it is in the form</label
    >
    <label
      ><input type="radio" name="keep ${name}" value="theirs" />Theirs:
      ${text || "empty"}</label
    >
  </fieldset>`;

/** Somebody else changed the same. Shows both, and keeps what was typed. */
export function ask({
  draft,
  project,
  clashes,
  all,
}: Extract<Command, { type: "ask" }>) {
  const { place, content } = shown(draft, project);
  const section = $("section", modal);
  show(
    section,
    html`<p role="alert">
        Somebody else changed this too. Choose what to keep, and save again.
      </p>
      ${clashes.map((name) => choice(inWords(place, name), name))}
      ${content(all)}`,
  );
  section.scrollTop = 0;
  draw();
}

export const projectForm = () =>
  open({
    title: "New project",
    submit: "Create project",
    content: html`${input("name", "Project name", "", html`required autofocus`)}${input(
      "key",
      "Key · up to 12 letters or digits, starting with a letter",
      "",
      html`required pattern="[A-Za-z][A-Za-z0-9]{0,11}"`,
    )}${area("description", "Description")}`,
    save(form) {
      const data = new FormData(form);
      const [name, description] = [
        read(data, "name"),
        read(data, "description"),
      ];
      dispatch({
        type: "create",
        change: {
          project: read(data, "key").toUpperCase(),
          expectedRevision: 0,
          requestId: crypto.randomUUID(),
          edits: [{ type: "createProject", name, description }],
        },
      });
    },
  });

/** Stands for tasks without an assignee, because an empty choice means anyone. */
const NOBODY = "~";
export function filterForm(p: Project) {
  const { filter } = now();
  open({
    title: "Filter tasks",
    submit: "Apply filters",
    content: html`<div class="grid">
        ${dropdown("assignee", "Assignee", [
          blank("Anyone"),
          option(NOBODY, "Unassigned", filter.assignee === null ? NOBODY : ""),
          ...options(everybody(), filter.assignee),
        ])}
        ${dropdown("priority", "Priority", [blank("Any"), ...choices(priorities, filter.priority)])}
        ${dropdown("kind", "Type", [blank("Any"), ...choices(kinds, filter.kind)])}
        ${dropdown("cycle", "Cycle", [blank("Any"), ...options(p.cycles, filter.cycle)])}
        ${input("label", "Label", filter.label, html`maxlength="160"`)}${input("dueBy", "Due by", filter.dueBy, html`type="date"`)}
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
    save(form) {
      const data = new FormData(form);
      const chosen = (name: string) => read(data, name);
      const [assignee, cycle, label, dueBy] = [
        chosen("assignee"),
        chosen("cycle"),
        chosen("label"),
        chosen("dueBy"),
      ];
      const priority = priorities.find((x) => x === chosen("priority"));
      const kind = kinds.find((x) => x === chosen("kind"));
      const next: Filter = {
        ...(filter.text ? { text: filter.text } : {}),
        ...(priority && { priority }),
        ...(kind && { kind }),
        ...(cycle && { cycle }),
        ...(label && { label }),
        ...(dueBy && { dueBy }),
        ...(assignee && { assignee: assignee === NOBODY ? null : assignee }),
        ...(data.has("overdue") && { overdue: true }),
        ...(data.has("blocked") && { blocked: true }),
      };
      modal.close();
      dispatch({ type: "filter", filter: next });
    },
  });
}
