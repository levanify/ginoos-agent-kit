/** Saves what somebody changed, and only that, while others work on the same project. */
import type { Edit, Project } from "../src/model.js";
import { api, Refused } from "./api.js";
import { modal, open } from "./dialog.js";
import { $, type Html, html, show } from "./html.js";
import { draw } from "./icons.js";
import { state } from "./state.js";
import { fetchProject, load } from "./workspace.js";

/** A form about something in a project. The names in `Fields` are those of its controls. */
interface Form<Fields extends object> {
  values: Fields;
  content(values: Fields): Html;
  read(form: HTMLFormElement): Fields;
  /** The edits for the fields that were changed. `all` has the other fields as they are now. */
  edits(changed: Partial<Fields>, all: Fields): Edit[];
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
/** Puts what I changed on top of how it is now. A clash is a field that somebody else changed too. */
function merge<Fields extends object>(
  before: Fields,
  mine: Fields,
  now: Fields,
) {
  const all = { ...now };
  const changed: Partial<Fields> = {};
  const clashes: string[] = [];
  for (const name in mine) {
    if (same(mine[name], before[name]) || same(mine[name], now[name])) continue;
    all[name] = changed[name] = mine[name];
    if (!same(before[name], now[name])) clashes.push(name);
  }
  return { all, changed, clashes };
}

/** If somebody else was first, nothing is saved, and it gives the project as it is now. */
async function send(p: Project, edits: Edit[]) {
  if (!edits.length) return undefined;
  try {
    await api("commit", {
      edits,
      project: p.key,
      expectedRevision: p.revision,
      requestId: crypto.randomUUID(),
    });
    return undefined;
  } catch (err) {
    if (!(err instanceof Refused) || err.code !== "conflict") throw err;
    const now = await fetchProject(p.key);
    // Nobody was first: something else is in the way, such as a column that is full.
    if (now.revision === p.revision) throw err;
    return now;
  }
}
async function done() {
  modal.close();
  await load();
}

/** One click, without a form in which to choose. It counts if its task is still where it was seen. */
export async function click(edit: Edit) {
  const { project } = state;
  if (!project) return;
  const seen = (p: Project) => {
    const t = "task" in edit && p.tasks.find(({ id }) => id === edit.task);
    return t ? [t.column, t.archived] : p.archived;
  };
  for (let now: Project | undefined = project; now;) {
    if (!same(seen(now), seen(project))) {
      await done();
      const what = "task" in edit ? edit.task : project.name;
      throw Error(what + " was changed by somebody else. Look at it again.");
    }
    now = await send(now, [edit]);
  }
  await done();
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

/** Opens a form about the project that is shown. `about` is asked again when the project was changed. */
export function edit<Fields extends object>(
  title: string,
  about: (p: Project) => Form<Fields>,
  submit?: string,
  extra?: Html | "",
) {
  if (!state.project) return;
  let start = state.project;
  /** With the values as the form gives them back, for example without spaces around a text. */
  const shown = (p: Project) => {
    const { values, content, read, edits } = about(p);
    const place = document.createElement("form");
    show(place, content(values));
    return { place, content, read, edits, values: read(place) };
  };
  const { content, values } = about(start);
  open(
    title,
    content(values),
    async (data) => {
      const { values: before, read } = shown(start);
      const mine = read($("form", modal));
      for (const name in mine)
        if (data.get("keep " + name) === "theirs") mine[name] = before[name];
      for (let next: Project | undefined = start; next;) {
        const now = shown(next);
        const { all, changed, clashes } = merge(before, mine, now.values);
        if (clashes.length) {
          start = next;
          const section = $("section", modal);
          show(
            section,
            html`<p role="alert">
                Somebody else changed this too. Choose what to keep, and save
                again.
              </p>
              ${clashes.map((name) => choice(inWords(now.place, name), name))}
              ${now.content(all)}`,
          );
          section.scrollTop = 0;
          draw();
          return;
        }
        const isChanged = Object.keys(changed).length > 0;
        next = await send(next, isChanged ? now.edits(changed, all) : []);
      }
      await done();
    },
    submit,
    extra,
  );
}
