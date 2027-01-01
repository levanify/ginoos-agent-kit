import type { Action } from "./actions.ts";
import { type Html, html } from "./html.ts";
import { type Icon, icon } from "./icons.ts";

/** A button with its name on it. A click goes to the handler of its action in app.ts. */
export const btn = (
  action: Action,
  label: string,
  ico?: Icon,
  value = "",
  cls = "",
) =>
  html`<button
    type="button"
    data-action="${action}"
    data-value="${value}"
    class="${cls}"
  >
    ${ico && icon(ico)}${label}
  </button>`;
/** A button that is only an icon. */
export const small = (action: Action, label: string, ico: Icon, value = "") =>
  html`<button
    type="button"
    title="${label}"
    aria-label="${label}"
    data-action="${action}"
    data-value="${value}"
  >
    ${icon(ico)}
  </button>`;

/** A task in a list. A click opens it. */
export const taskButton = (id: string, content: Html, draggable = false) =>
  html`<button
    type="button"
    class="card"
    draggable="${String(draggable)}"
    data-action="task"
    data-value="${id}"
  >
    ${content}
  </button>`;

export const option = (
  value: string,
  title: string,
  selected?: string | null,
) =>
  html`<option value="${value}" ${value === selected && "selected"}>
    ${title}
  </option>`;
export const options = (
  list: readonly { id: string; name: string }[],
  selected?: string | null,
) => list.map((o) => option(o.id, o.name, selected));
export const choices = (values: readonly string[], selected?: string) =>
  values.map((v) => option(v, v, selected));
export const blank = (text: string) => option("", text);

export const input = (
  name: string,
  title: string,
  value: string | number | null | undefined = "",
  attributes: Html | "" = "",
) =>
  html`<label
    >${title}<input name="${name}" value="${value}" ${attributes}
  /></label>`;
export const dropdown = (name: string, title: string, list: Html[]) =>
  html`<label
    >${title}<select name="${name}">
      ${list}
    </select></label
  >`;
export const area = (name: string, title: string, value = "") =>
  html`<label>${title}<textarea name="${name}">${value}</textarea></label>`;
/** What somebody typed in a field. */
export const read = (form: FormData, name: string) =>
  String(form.get(name) ?? "").trim();
/** What somebody chose from a list. */
export function pick<T extends string>(
  form: FormData,
  name: string,
  values: readonly T[],
): T {
  const found = values.find((value) => value === read(form, name));
  if (!found) throw Error("Choose a " + name);
  return found;
}
