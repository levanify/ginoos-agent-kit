import type { Input, Thing, World } from "@miso-agent-stack/testing/failures";
/** What the actions are tried with: a small tea shop for each, and how to look at what became of it. */
import { expect } from "vitest";
import { numberOf } from "./far.ts";

const edits = [
  {
    ...{ edit: "addTable", id: "t_teas", name: "Teas" },
    fields: [
      { id: "f_name", name: "Name", kind: "text" },
      { id: "f_left", name: "Left", kind: "number" },
      { id: "f_photo", name: "Photo", kind: "files" },
      { id: "f_sum", name: "Summary", kind: "text", ai: { prompt: "Sum up {Name}", when: "hand" } },
    ],
  },
  {
    ...{ edit: "addRecords", table: "Teas" },
    records: [
      { id: "r_sencha", values: { Name: "Sencha", Left: 3 } },
      { id: "r_assam", values: { Name: "Assam", Left: 5 } },
    ],
  },
  {
    ...{ edit: "addForm", id: "m_ask", table: "Teas", name: "Ask", open: true },
    questions: [{ field: "Name" }],
  },
  {
    ...{ edit: "addWorkflow", id: "w_count", table: "Teas", name: "Count", when: "pressed" },
    steps: [{ kind: "add", table: "Teas", values: { Name: "Counted" } }],
  },
  {
    ...{ edit: "addWorkflow", id: "w_hook", table: "Teas", name: "Delivery", when: "webhook" },
    steps: [{ kind: "add", table: "Teas", values: { Name: "{hook.name}" } }],
  },
];
/** A base with a bit of everything. `id` makes the IDs of changes, so that each shop has its own. */
export async function shop({ call }: World): Promise<Thing> {
  const { base } = await call("create_base", { title: "Tea shop" }),
    { revision } = await call("edit_base", { base, revision: 0, says: "Set up", edits });
  return { base, revision };
}
/** The shop, and one more edit in it. */
export async function edited(world: World, ...more: readonly Input[]): Promise<Thing> {
  const { base, revision } = await shop(world),
    change = await world.call("edit_base", { base, revision, says: "More", edits: more });
  return { base, ...change };
}
/**
 * A shop whose history somebody has looked at. The first look works out what of its changes is where, and keeps that. It
 * is no change of the base, so the ones after it are tried.
 */
export async function lookedBack(world: World): Promise<Thing> {
  const made = await shop(world);
  await world.call("read_trash", { base: made.base });
  return made;
}
export const teas = ({ base }: Thing) => ({ base, table: "Teas" });
export const sencha = (thing: Thing) => ({ ...teas(thing), record: "r_sencha" });
/** As an action names it that only takes IDs. */
export const leaf = ({ base }: Thing) => ({ base, table: "t_teas", record: "r_sencha" });

/** How many records have this name. */
export async function named({ call }: World, thing: Thing, name: string): Promise<number> {
  const { records } = await call("read_records", { ...teas(thing), fields: ["Name"] });
  return records.filter(({ values }: Thing) => values.Name === name).length;
}
/** What a page sends, as whoever owns the base. */
export async function atPage(
  { origin, more: { owner = "" } }: World,
  method: string,
  path: string,
  body?: Input,
) {
  const answer = await fetch(origin + path, {
    method,
    headers: { cookie: owner, origin, "content-type": "application/json" },
    ...(body && { body: JSON.stringify(body) }),
  });
  const said = await answer.text();
  expect(answer.status, `${method} ${path}\n${said}`).toBe(200);
  return JSON.parse(said);
}

/** Another end of a link for each text, far from today. */
export const endOf = (text: string) =>
  new Date(Date.UTC(2099, 0, 1) + numberOf(text) * 1000).toISOString();
