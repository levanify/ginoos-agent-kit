/** What each form shows of a project, and which edits come from it. */
import type { Edit, Project } from "../src/model.js";
import type { Abouts, Draft, Fields, FormName } from "./model.ts";

type Values = {
  [Name in FormName]: (p: Project, about: Abouts[Name]) => Fields[Name];
};
export const valuesOf: Values = {
  task(p, { id, column }) {
    const t = p.tasks.find((x) => x.id === id);
    return {
      title: t?.title ?? "",
      description: t?.description ?? "",
      column: t?.column ?? column,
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
  },
  settings: ({ name, description, columns }) => ({
    name,
    description,
    columns,
  }),
  cycle(p, { id }) {
    const c = p.cycles.find((x) => x.id === id);
    return { name: c?.name ?? "", start: c?.start ?? "", end: c?.end ?? "" };
  },
  view: () => ({ name: "" }),
};

/** A text says why it cannot be saved. */
type Edits = {
  [Name in FormName]: (
    p: Project,
    about: Abouts[Name],
    changed: Partial<Fields[Name]>,
    all: Fields[Name],
  ) => Edit[] | string;
};
const editsOf: Edits = {
  task(p, { id }, changed, all) {
    const { column, comment, ...fields } = changed;
    const { column: _, comment: __, ...every } = all;
    const task = id ?? p.key + "-" + (p.tasks.length + 1);
    const edits: Edit[] = [];
    if (!id) edits.push({ type: "create", column: all.column, fields: every });
    else {
      if (Object.keys(fields).length)
        edits.push({ type: "update", task, fields });
      if (column) edits.push({ type: "move", task, column });
    }
    if (comment) edits.push({ type: "comment", task, body: comment });
    return edits;
  },
  settings(_, __, changed, all) {
    if (!all.columns.some((c) => c.stage !== "backlog"))
      return "Keep at least one board column.";
    return [{ type: "configure", ...changed }];
  },
  cycle: (_, { id }, __, all) => [{ type: "saveCycle", cycle: { id, ...all } }],
  view: (_, { filter }, __, { name }) => [
    { type: "saveView", view: { name, filter } },
  ],
};

export const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
/** Puts what I changed on top of how it is now. A clash is a field that somebody else changed too. */
function merge<Values extends object>(
  before: Values,
  mine: Values,
  now: Values,
) {
  const all = { ...now };
  const changed: Partial<Values> = {};
  const clashes: string[] = [];
  for (const name in mine) {
    if (same(mine[name], before[name]) || same(mine[name], now[name])) continue;
    all[name] = changed[name] = mine[name];
    if (!same(before[name], now[name])) clashes.push(name);
  }
  return { all, changed, clashes };
}
/** What to save, if nothing clashes. No edits: all of it is there already. */
export function plan<Name extends FormName>(
  { form, about, before, mine }: Draft<Name>,
  project: Project,
  now: Fields[Name],
): { all: Fields[Name]; clashes: string[]; edits: Edit[] | string } {
  const { all, changed, clashes } = merge(before, mine, now);
  const isChanged = Object.keys(changed).length > 0;
  const edits = isChanged ? editsOf[form](project, about, changed, all) : [];
  return { all, clashes, edits };
}
