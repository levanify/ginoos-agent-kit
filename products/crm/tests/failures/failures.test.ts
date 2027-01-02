/** What goes wrong with every server one day. `tried` says how CRM is tried, and what is left out and why. */
import assert from "node:assert/strict";
import { Database } from "@miso-agent-stack/database/effect";
import { testDatabase } from "@miso-agent-stack/database/testing";
import {
  type Changes,
  FAILURES,
  failureTests,
  type Input,
  type Losing,
  type Thing,
  type Tried,
  type World,
} from "@miso-agent-stack/testing/failures";
import { Effect, Layer } from "effect";
import { describe, test } from "vitest";
import { MIGRATIONS } from "../../src/migrations.ts";
import type { Change, Kind, Row } from "../../src/model.ts";

/** How many steps the database of the last release has run: see the released ones in tests/migrations.test.ts. */
const RELEASED = 1;
const names: Record<Kind, string> = {
  companies: "company",
  people: "person",
  deals: "deal",
  interactions: "interaction",
  tasks: "task",
};
const creates = (kind: Kind) =>
  kind === "interactions" ? "crm_log_interaction" : `crm_create_${names[kind]}`;

/** What a record of each kind needs beside its name. A deal needs a company too. */
const needs: Record<Kind, Input> = {
  ...{ companies: {}, people: {}, tasks: { due: "2026-05-04" } },
  deals: { pipeline: "Sales", stage: "Discovery" },
  interactions: { channel: "Call", occurredAt: "2026-05-04T10:00:00Z" },
};
const aCompany = async (world: World): Promise<Thing> => ({
  companyId: (await made(world, "companies")).id,
});
const made = async (world: World, kind: Kind): Promise<Thing> => {
  const linked = kind === "deals" ? await aCompany(world) : {};
  const data = { name: "One", ...needs[kind], ...linked };
  const key = crypto.randomUUID();
  const { value } = await world.call(creates(kind), { key, data });
  return { kind, id: value.id, version: value.version };
};
const create = (kind: Kind): Changes => ({
  ...(kind === "deals" && { on: aCompany }),
  input: (linked, text) => ({
    key: text,
    data: { ...needs[kind], ...linked, name: text },
  }),
  async happened({ call }, _, text) {
    const { value } = await call("crm_search", { kind, q: text });
    return value.items.filter(({ name }: Row<Kind>) => name === text).length;
  },
});
const update = (kind: Kind): Changes => ({
  on: (world) => made(world, kind),
  input: ({ id, version }, text) => ({
    ...{ key: text, id, version },
    changes: { name: text },
  }),
  async happened({ call }, { id }, text) {
    const { value } = await call("crm_history", { kind, id });
    const changes: Change[] = value;
    return changes.filter(({ record }) => record.name === text).length;
  },
  behind: ["stale"],
});
const aPerson = {
  on: (world: World) => made(world, "people"),
  input: ({ kind, id }: Thing) => ({ kind, id }),
};

const tried: Tried = {
  program: new URL("program.ts", import.meta.url),
  database: testDatabase,
  actions: {
    crm_search: { input: () => ({ kind: "people" }) },
    crm_settings: {
      input: () => ({}),
      remembers: "The list of everybody counts for a minute.",
    },
    crm_follow_ups: { input: () => ({}) },
    crm_get: aPerson,
    crm_get_context: aPerson,
    crm_history: aPerson,
    crm_create_company: create("companies"),
    crm_create_person: create("people"),
    crm_create_deal: create("deals"),
    crm_create_task: create("tasks"),
    crm_log_interaction: create("interactions"),
    crm_update_company: update("companies"),
    crm_update_person: update("people"),
    crm_update_deal: update("deals"),
    crm_update_interaction: update("interactions"),
    crm_update_task: update("tasks"),
  },
  firstUse: {
    why: "A person becomes a member with their first request.",
    async by({ call, callers: { able, elsewhere, losing } }) {
      for (const who of [able, elsewhere, losing]) await call("crm_settings", {}, who);
    },
  },
  losing: {
    // After `restore` they are a member again with their next request.
    give: ({ call, callers }) => call("crm_settings", {}, callers.losing),
    take: ({ tell }) => tell("leave"),
    restore: ({ tell }) => tell("come"),
    underWay: "Agent Access says who is a member, and is asked once per request.",
  },
  programs: "CRM starts no other programs.",
  queue: "CRM does everything while somebody waits for it.",
  released: (url) =>
    Effect.runPromise(
      Effect.scoped(
        Layer.build(
          Database.layer({
            ...{ url, name: "crm" },
            migrations: MIGRATIONS.slice(0, RELEASED),
          }),
        ),
      ),
    ),
};
/** CRM itself hears of it meanwhile, when somebody wants to give them a task. Then it looks again when it saves. */
const known: Losing = {
  give: ({ call, callers }) => call("crm_settings", {}, callers.losing),
  async take({ ask, call, callers, tell }) {
    const { value } = await call("crm_settings", {}, callers.losing);
    await tell("leave");
    const data = { name: "One", due: "2026-05-04", ownerId: value.me.id };
    const answer = await ask("crm_create_task", { key: crypto.randomUUID(), data });
    assert(!answer.ok);
  },
  restore: ({ tell }) => tell("come"),
};
// Each has a server and a database of its own, and mostly waits.
describe("what goes wrong one day", { concurrent: true }, () => {
  for (const { name, options, run } of failureTests(tried)) test(name, options, run);
  // CI runs the list in parts, and this one is in only one of them.
  for (const { name, options, run } of failureTests({ ...tried, losing: known }))
    if (name === FAILURES.refuse) test(`${name}, and CRM has heard of it`, options, run);
});
