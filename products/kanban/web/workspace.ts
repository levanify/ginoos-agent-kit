import type { Edit } from "../src/model.js";
import { api } from "./api.js";
import { modal, warn } from "./dialog.js";
import { $, show } from "./html.js";
import { draw } from "./icons.js";
import { state } from "./state.js";
import { page } from "./views.js";

export const root = $("#root");
let loads = 0;
/** Changes with every load, so that an answer from before the last one can be dropped. */
export const generation = () => loads;

export async function load(key = state.current) {
  const run = ++loads;
  const next = await api("workspace", {});
  if (run !== loads) return;
  const chosen =
    next.projects.find((p) => p.key === key) ??
    next.projects.find((p) => !p.archived);
  const item = chosen
    ? await api("project", { project: chosen.key })
    : undefined;
  if (run !== loads) return;
  state.space = next;
  state.project = item;
  state.current = item?.key ?? "";
  render();
}
export async function commit(edits: Edit[], key = state.current) {
  const snapshot = modal.open ? state.editing : state.project;
  await api("commit", {
    edits,
    project: key,
    expectedRevision: snapshot?.key === key ? snapshot.revision : 0,
    requestId: crypto.randomUUID(),
  });
  modal.close();
  await load(key);
}
export function switchTo(key: string) {
  state.tab = "Board";
  state.filter = {};
  document.body.classList.remove("show");
  return load(key);
}

export function render() {
  show(root, page());
  draw();
  const organization = $<HTMLSelectElement>("#org");
  organization.onchange = () => {
    state.organization = organization.value;
    state.filter = {};
    state.tab = "Board";
    root.replaceChildren();
    load("").catch(warn);
  };
  if (!state.project) return;
  const search = $<HTMLInputElement>("#search");
  search.oninput = () => {
    if (search.value) state.filter.text = search.value;
    else delete state.filter.text;
    const at = search.selectionStart;
    render();
    const again = $<HTMLInputElement>("#search");
    again.focus();
    again.setSelectionRange(at, at);
  };
}
