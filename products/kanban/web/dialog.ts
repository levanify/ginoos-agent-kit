import { small } from "./controls.js";
import { $, type Html, html, show } from "./html.js";
import { draw } from "./icons.js";
import { state } from "./state.js";

export const modal = $<HTMLDialogElement>("dialog");
const toast = $("#toast");
let timer = 0;

modal.onclose = () => {
  document.body.append(toast);
  modal.replaceChildren();
};
export function warn(err: unknown) {
  toast.textContent = err instanceof Error ? err.message : String(err);
  // What is behind an open dialog cannot be seen.
  (modal.open ? modal : document.body).append(toast);
  toast.hidden = false;
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    toast.hidden = true;
  }, 5500);
}
export function open(
  title: string,
  content: Html,
  save?: (form: FormData) => Promise<void>,
  submit = "Save changes",
  extra: Html | "" = "",
) {
  state.editing = state.project;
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
  if (save)
    form.onsubmit = async (e) => {
      e.preventDefault();
      const button = e.submitter;
      button?.toggleAttribute("disabled", true);
      try {
        await save(new FormData(form));
      } catch (err) {
        warn(err);
      } finally {
        button?.toggleAttribute("disabled", false);
      }
    };
  draw();
  modal.showModal();
}
