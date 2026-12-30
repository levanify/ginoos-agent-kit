import { api, peopleOf } from "./api.js";
import { warn } from "./dialog.js";
import { $, show } from "./html.js";
import { draw } from "./icons.js";
import { type State, state } from "./state.js";
import { page } from "./views.js";

export const root = $("#root");
let loads = 0;
/** Changes with every load, so that an answer from before the last one can be dropped. */
export const generation = () => loads;

/** With the names of its people who are not among the first of a large directory. */
export async function fetchProject(
  project: string,
  { space, people }: Pick<State, "space" | "people"> = state,
) {
  const [item, more] = await Promise.all([
    api("project", { project }),
    space.directoryPartial ? peopleOf(project) : [],
  ]);
  for (const { id, name } of more) people.set(id, name);
  return item;
}
export async function load(key = state.current) {
  const run = ++loads;
  const next = await api("workspace", {});
  if (run !== loads) return;
  const chosen =
    next.projects.find((p) => p.key === key) ??
    next.projects.find((p) => !p.archived);
  const known = [...next.members, next.actor];
  const people = new Map(known.map(({ id, name }) => [id, name]));
  const item =
    chosen && (await fetchProject(chosen.key, { space: next, people }));
  if (run !== loads) return;
  state.space = next;
  state.people = people;
  state.project = item;
  state.current = item?.key ?? "";
  render();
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
