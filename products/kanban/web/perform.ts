/** Does what `update` asks for, and draws the page when the model has changed. */
import { type Api, apiFor } from "./api.ts";
import { close, hush, root, say, showSaving } from "./dialog.ts";
import { ask, taskForm, valuesNow } from "./forms.ts";
import { $, html, show } from "./html.ts";
import { draw } from "./icons.ts";
import type { Command, Model } from "./model.ts";
import { dispatch, failureOf, now, warn } from "./store.ts";
import { page } from "./views.ts";

export const apiIn = (organization: string) => apiFor({ organization, person: now().me.person.id });

/** With those of its people who are not among the first of a large directory. */
const fetchProject = (api: Api, project: string, isPartial: boolean) =>
  Promise.all([api("project", { project }), isPartial ? api("people", { project }) : []]);

async function load(command: Extract<Command, { type: "load" }>) {
  const { run, key, organization, task } = command;
  const api = apiIn(organization);
  const space = await api("workspace", {});
  if (run !== now().run) return;
  const chosen =
    space.projects.find((p) => p.key === key) ?? space.projects.find((p) => !p.archived);
  const [project, more] = chosen
    ? await fetchProject(api, chosen.key, space.directoryPartial)
    : [undefined, []];
  const people = [...space.members, space.actor, ...more];
  dispatch({ type: "loaded", run, key, space, project, people, task });
}
async function send(command: Extract<Command, { type: "send" }>) {
  const { job, organization, change } = command;
  try {
    await apiIn(organization)("commit", change);
  } catch (reason) {
    const error = failureOf(reason);
    return dispatch(error.code ? { type: "refused", job, error } : { type: "lost", job });
  }
  dispatch({ type: "saved", job });
}
async function look(command: Extract<Command, { type: "look" }>) {
  const { job, isPartial } = command;
  const { id, organization, change, work } = job;
  try {
    const api = apiIn(organization);
    const [project, people] = await fetchProject(api, change.project, isPartial);
    dispatch({
      ...{ type: "changed", job: id, project, people },
      now: work.type === "form" ? valuesNow(work.draft, project) : undefined,
      requestId: crypto.randomUUID(),
    });
  } catch (error) {
    dispatch({ type: "refused", job: id, error: failureOf(error) });
  }
}

function perform(command: Command) {
  switch (command.type) {
    case "load":
      return load(command).catch(warn);
    case "send":
      return send(command);
    case "look":
      return look(command);
    case "openTask": {
      const { project } = now();
      const found = project?.tasks.find(({ id }) => id === command.id);
      return project && taskForm(project, found);
    }
    case "ask":
      return ask(command);
    case "close":
      return close(command.dialog);
    case "warn":
      return say(html`${command.text}`);
    case "signIn":
      return say(
        html`Your session has ended.
          <a href="/" target="_blank">Sign in again as ${command.name}</a>, then come back and save.`,
        true,
      );
    case "hush":
      return hush();
    case "reload":
      return location.reload();
  }
}

/** The dialog, what is saved and what was asked for are not part of the page behind it. */
const PAGE = [
  "stage",
  "ended",
  "organization",
  "space",
  "project",
  "people",
  "tab",
  "filter",
] as const satisfies readonly (keyof Model)[];
export function react(before: Model, commands: readonly Command[]) {
  const model = now();
  if (PAGE.some((name) => model[name] !== before[name])) render(model);
  // Nobody waits for it. What a command waits for tells the model itself how it went.
  for (const command of commands) void perform(command);
  showSaving(now());
}
function render(model: Model) {
  const typing = document.activeElement?.id === "search";
  const at = typing ? $<HTMLInputElement>("#search").selectionStart : null;
  show(root, page(model));
  draw();
  if (!typing || !model.project) return;
  const search = $<HTMLInputElement>("#search");
  search.focus();
  search.setSelectionRange(at, at);
}
