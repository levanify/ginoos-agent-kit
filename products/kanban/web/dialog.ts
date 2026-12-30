import { Refused } from "./api.js";
import { small } from "./controls.js";
import { $, type Html, html, show } from "./html.js";
import { draw } from "./icons.js";
import { type Sender, sender } from "./sender.js";
import { state } from "./state.js";

export const root = $("#root");
export const modal = $<HTMLDialogElement>("dialog");
const toast = $("#toast");
let timer = 0;
/** Somebody is filling in the form that is open. Nothing else takes its place. */
let filling = false;
export const isFilling = () => modal.open && filling;

modal.onclose = () => {
  // Another one can be open by now.
  if (modal.open) return;
  document.body.append(toast);
  modal.replaceChildren();
  if (state.ended) location.reload();
};
/** The form that is open. Ask before an `await`, because another one can be open after it. */
export const opened = () => modal.querySelector("form");
/** Closes this form, and no other that was opened meanwhile. */
export function close(form: HTMLFormElement | null) {
  if (form?.isConnected) modal.close();
}

export function warn(err: unknown) {
  if (state.ended) {
    // Whoever is here now may not see this workspace. A form keeps what was typed in it.
    root.replaceChildren();
    if (!isFilling()) return location.reload();
  }
  const isOut = err instanceof Refused && err.code === "signedOut";
  show(
    toast,
    isOut
      ? html`${err.message}
          <a href="/" target="_blank"
            >Sign in again as ${state.me.person.name}</a
          >, then come back and save.`
      : html`${err instanceof Error ? err.message : String(err)}`,
  );
  // What is behind an open dialog cannot be seen.
  (modal.open ? modal : document.body).append(toast);
  toast.hidden = false;
  clearTimeout(timer);
  if (isOut) return;
  timer = window.setTimeout(() => {
    toast.hidden = true;
  }, 5500);
}
export function open(
  title: string,
  content: Html,
  /** It closes the form itself. Until it ends, and as long as an answer is missing, nobody can type. */
  save?: (form: HTMLFormElement, to: Sender) => Promise<void>,
  submit = "Save changes",
  extra: Html | "" = "",
) {
  if (isFilling()) return;
  filling = !!save;
  const to = sender();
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
  form.onsubmit = async (e) => {
    // Without this the browser would load the page again.
    e.preventDefault();
    if (!save) return;
    const button = e.submitter;
    const section = $("section", form);
    toast.hidden = true;
    button?.toggleAttribute("disabled", true);
    section.inert = true;
    try {
      await save(form, to);
    } catch (err) {
      const isClosed = !form.isConnected && err instanceof Error;
      warn(isClosed && !state.ended ? Error(title + ": " + err.message) : err);
    } finally {
      button?.toggleAttribute("disabled", false);
      section.inert = !!to.unanswered();
    }
  };
  draw();
  modal.showModal();
}
