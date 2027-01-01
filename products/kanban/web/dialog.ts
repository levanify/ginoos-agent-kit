import { small } from "./controls.ts";
import { $, type Html, html, show } from "./html.ts";
import { draw } from "./icons.ts";
import type { Model } from "./model.ts";
import { dispatch, newId, now, warn } from "./store.ts";

export const root = $("#root");
export const modal = $<HTMLDialogElement>("dialog");
const toast = $("#toast");
let timer = 0;

/** Once for each dialog: at once if the page closed it, or with the event if somebody pressed Escape. */
function closed() {
  const { id } = modal.dataset;
  if (modal.open || !id) return;
  delete modal.dataset.id;
  document.body.append(toast);
  modal.replaceChildren();
  dispatch({ type: "closed", id: Number(id) });
}
modal.onclose = closed;
/** Closes whatever is open. */
export function shut() {
  modal.close();
  closed();
}
/** Closes this dialog, and no other that was opened meanwhile. */
export function close(id: number) {
  if (modal.dataset.id === String(id)) shut();
}

export function say(content: Html, forever = false) {
  show(toast, content);
  // What is behind an open dialog cannot be seen.
  (modal.open ? modal : document.body).append(toast);
  toast.hidden = false;
  clearTimeout(timer);
  if (forever) return;
  timer = window.setTimeout(hush, 5500);
}
export function hush() {
  toast.hidden = true;
}

export interface Opening {
  title: string;
  content: Html;
  /** Without it, there is nothing to save. */
  save?: (form: HTMLFormElement) => void;
  submit?: string | undefined;
  extra?: Html | "" | undefined;
  /** It is about the project that is shown. */
  isAbout?: boolean;
}
/** Nothing takes the place of a form that somebody is filling in. */
export function open(opening: Opening) {
  const { dialog, project } = now();
  if (dialog?.saves) return;
  const { title, content, save, submit = "Save changes", extra } = opening;
  const id = newId();
  modal.dataset.id = String(id);
  show(
    modal,
    html`<form>
      <header>
        <h2>${title}</h2>
        ${small("close", "Close", "X")}
      </header>
      <section>${content}</section>
      ${save && html`<footer>${extra}<button class="primary">${submit}</button></footer>`}
    </form>`,
  );
  const form = $<HTMLFormElement>("form", modal);
  form.onsubmit = (e) => {
    // Without this the browser would load the page again.
    e.preventDefault();
    try {
      save?.(form);
    } catch (error) {
      warn(error);
    }
  };
  draw();
  modal.showModal();
  dispatch({
    type: "opened",
    dialog: {
      id,
      title,
      saves: !!save,
      project: opening.isAbout ? project : undefined,
    },
  });
}

/** Until an answer comes, and as long as it is missing, nobody can type. What was typed stays. */
export function showSaving({ dialog, jobs }: Model) {
  const form = modal.querySelector("form");
  if (!form || !dialog?.saves) return;
  const job = jobs.find(({ id }) => id === dialog.id);
  $("section", form).inert = job !== undefined;
  form
    .querySelector("footer .primary")
    ?.toggleAttribute("disabled", job?.state === "sent");
}
