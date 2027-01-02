/**
 * Everything that somebody can do. The tools of agents, the routes of HTTP and OpenAPI are made from it. A tool and
 * its route share what they do. They differ in what they take, and both are released: a tool gets everything
 * in one object and checks it first, and a route gets a record as the body, and says whether a key was used before it
 * says that the body is wrong.
 */
import { action, reply } from "@miso-agent-stack/product/effect";
import { int, isoDate, nothing, uuid } from "@miso-agent-stack/product/effect/schema";
import { Effect, Result, Schema } from "effect";
import { ContextOf, Everything, History, Imported, ListOf, RowOf, SettingsNow } from "./answers.ts";
import { Crm } from "./crm.ts";
import {
  AccessAway,
  Forbidden,
  Invalid,
  KeyReused,
  KeyWithdrawn,
  NotFound,
  NotJson,
  SignedOut,
  Stale,
  Unauthorized,
  TooLarge,
} from "./errors.ts";
import { Sheet } from "./import.ts";
import { Creates, Edits, type Kind, kinds } from "./model.ts";

const shut = [Unauthorized, SignedOut, Forbidden, AccessAway] as const;
const saving = [...shut, Invalid, NotFound, KeyReused, KeyWithdrawn] as const;
const { optional } = Schema;

/** What creates and what edits a record of each kind. */
export const creates = {
  companies: "create_company",
  people: "create_person",
  deals: "create_deal",
  interactions: "log_interaction",
  tasks: "create_task",
} as const satisfies Record<Kind, string>;
export const updates = {
  companies: "update_company",
  people: "update_person",
  deals: "update_deal",
  interactions: "update_interaction",
  tasks: "update_task",
} as const satisfies Record<Kind, string>;
const nouns = {
  companies: "company",
  people: "person",
  tasks: "task",
  deals: "deal",
  interactions: "interaction",
} as const satisfies Record<Kind, string>;

const kind = Schema.Literals(kinds);
const key = Schema.String.check(Schema.isMinCodePoints(1), Schema.isMaxCodePoints(160)).annotate({
  description: "Unique intent key. Reuse only for an identical retry.",
});
const reads = {
  scope: "read",
  idempotent: true,
  kit: { actionVersion: 1, retry: "read" },
} as const;
const writes = {
  scope: "write",
  idempotent: true,
  destructive: true,
  kit: { actionVersion: 1, retry: "key" },
} as const;
const positive = int.check(Schema.isGreaterThan(0));

const get = Effect.fn("get")(function* (kind: Kind, id: string) {
  const crm = yield* Crm;
  const record = yield* crm.get(kind, id);
  // The record view reads from the result which record to ask for again.
  return reply(record, { structured: { value: record, lookup: { kind, id } } });
});
const getContext = Effect.fn("get_context")(function* (kind: Kind, id: string) {
  return yield* (yield* Crm).context(kind, id);
});
const history = Effect.fn("history")(function* (kind: Kind, id: string) {
  return yield* (yield* Crm).history(kind, id);
});
const search = Effect.fn("search")(function* (kind: Kind, filter: unknown) {
  return yield* (yield* Crm).list(kind, filter);
});

const toolsOf = <K extends Kind>(kind: K) =>
  [
    action({
      ...writes,
      name: creates[kind],
      description: `Create a ${nouns[kind]}${
        kind === "interactions"
          ? " with an optional atomic followUp."
          : " in the current workspace."
      }`,
      input: { key, data: Creates[kind] },
      answer: RowOf(kind),
      errors: saving,
      run: Effect.fn("create")(function* ({ key, data }) {
        return yield* (yield* Crm).create(kind, data, key);
      }),
    }),
    action({
      ...writes,
      name: updates[kind],
      description:
        "Edit only the requested fields. Use the latest version. Visibility, pipeline and linked deals are fixed.",
      input: { key, id: uuid, version: positive, changes: Edits[kind] },
      answer: RowOf(kind),
      errors: [...saving, Stale],
      run: Effect.fn("update")(function* ({ key, id, version, changes }) {
        const crm = yield* Crm;
        return yield* crm.update(kind, id, { version, changes }, key);
      }),
    }),
  ] as const;
/** tests/contract.test.ts holds what agents see of each one. */
export const tools = [
  action({
    ...reads,
    name: "search",
    description:
      "List one collection, or search it for words from the name, company, email or notes, in any order and without accents. Use related for a linked record ID.",
    input: {
      kind,
      q: optional(Schema.String),
      related: optional(uuid),
      limit: optional(int.check(Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(100))),
      offset: optional(int.check(Schema.isGreaterThanOrEqualTo(0))),
      ownerId: optional(uuid),
    },
    answer: ListOf(),
    errors: [...shut, Invalid],
    run: ({ kind, ...filter }) => search(kind, filter),
  }),
  action({
    ...reads,
    kit: { ...reads.kit, reference: ["kind", "id"] },
    name: "get",
    description: "Read a single current record including its version.",
    opensPanel: true,
    input: { kind, id: uuid },
    answer: RowOf(),
    errors: [...shut, NotFound],
    run: ({ kind, id }) => get(kind, id),
  }),
  action({
    ...reads,
    name: "get_context",
    description:
      "Prepare a brief for a person, company or deal. Returns the record, current employer, linked deals, outstanding tasks and latest ten direct interactions.",
    input: { kind, id: uuid },
    answer: ContextOf(),
    errors: [...shut, NotFound],
    run: ({ kind, id }) => getContext(kind, id),
  }),
  action({
    ...reads,
    name: "history",
    description: "Inspect edits and earlier versions.",
    input: { kind, id: uuid },
    answer: History,
    errors: [...shut, NotFound],
    run: ({ kind, id }) => history(kind, id),
  }),
  action({
    ...reads,
    name: "settings",
    description: "Get identity, workspace members and valid stages.",
    input: nothing,
    answer: SettingsNow,
    errors: shut,
    run: () => Effect.flatMap(Crm, (crm) => crm.settings),
  }),
  action({
    ...reads,
    name: "follow_ups",
    description: "List actionable, unsnoozed tasks by due date. Defaults to your tasks.",
    input: {
      ownerId: optional(uuid),
      dueThrough: optional(isoDate),
      personId: optional(uuid),
    },
    answer: Schema.Array(RowOf("tasks")),
    errors: shut,
    run: (input) => Effect.flatMap(Crm, (crm) => crm.followUps(input)),
  }),
  ...toolsOf("companies"),
  ...toolsOf("people"),
  ...toolsOf("deals"),
  ...toolsOf("interactions"),
  ...toolsOf("tasks"),
] as const;

/** The body of a request, or why it cannot be read. */
export type Sent = Result.Result<unknown, Invalid | NotJson | TooLarge>;
const sent = Schema.declare((value): value is Sent => Result.isResult(value));
/** What a route that writes takes. The body is checked where the record is saved. */
const written = { key: optional(Schema.String), data: sent };
const overHttp = { tool: false } as const;
const one = { ...overHttp, scope: "read" } as const;
const either = { kind, id: Schema.String };
const saved = [...saving, NotJson, TooLarge] as const;

const routesOf = <K extends Kind>(kind: K) =>
  [
    action({
      ...overHttp,
      scope: "write",
      name: creates[kind],
      path: `/${kind}`,
      description: `Create in ${kind}`,
      input: written,
      answer: RowOf(kind),
      errors: saved,
      run: Effect.fn("create")(function* ({ key, data }) {
        const crm = yield* Crm;
        const sent = yield* Effect.fromResult(data);
        return yield* crm.create(kind, sent, key);
      }),
    }),
    action({
      ...overHttp,
      scope: "write",
      method: "PATCH",
      name: updates[kind],
      path: `/${kind}/:id`,
      description: "Apply versioned changes",
      input: { ...written, id: Schema.String },
      answer: RowOf(kind),
      errors: [...saved, Stale],
      run: Effect.fn("update")(function* ({ id, key, data }) {
        const crm = yield* Crm;
        const sent = yield* Effect.fromResult(data);
        return yield* crm.update(kind, id, sent, key);
      }),
    }),
  ] as const;
/** Below /v1. */
export const routes = [
  action({
    ...one,
    name: "workspace",
    path: "/workspace",
    description: "All visible records, identity, stages and members",
    input: nothing,
    answer: Everything,
    errors: shut,
    run: () => Effect.flatMap(Crm, (crm) => crm.workspace),
  }),
  action({
    ...overHttp,
    scope: "write",
    name: "import_people",
    path: "/import",
    description: "Preview or import people from CSV",
    input: written,
    answer: Imported,
    errors: saved,
    run: Effect.fn("import_people")(function* ({ key, data }) {
      const crm = yield* Crm;
      const sent = yield* Effect.fromResult(data);
      return yield* crm.importPeople(sent, key);
    }),
  }),
  action({
    ...one,
    name: "search",
    path: "/:kind",
    description: "List",
    input: { kind, filter: Schema.Unknown },
    answer: ListOf(),
    errors: [...shut, Invalid],
    run: ({ kind, filter }) => search(kind, filter),
  }),
  action({
    ...one,
    name: "get",
    path: "/:kind/:id",
    description: "Current record",
    input: either,
    answer: RowOf(),
    errors: [...shut, NotFound],
    run: ({ kind, id }) => get(kind, id),
  }),
  action({
    ...one,
    name: "get_context",
    path: "/:kind/:id/context",
    description: "Linked pursuits, open tasks and ten recent interactions",
    input: either,
    answer: ContextOf(),
    errors: [...shut, NotFound],
    run: ({ kind, id }) => getContext(kind, id),
  }),
  action({
    ...one,
    name: "history",
    path: "/:kind/:id/history",
    description: "Earlier revisions, latest first",
    input: either,
    answer: History,
    errors: [...shut, NotFound],
    run: ({ kind, id }) => history(kind, id),
  }),
  ...routesOf("companies"),
  ...routesOf("people"),
  ...routesOf("deals"),
  ...routesOf("interactions"),
  ...routesOf("tasks"),
] as const;

/** What the body of a route has to be, for OpenAPI. src/records.ts and src/import.ts check it. */
export const bodyOf = (name: string): Schema.Constraint | undefined => {
  if (name === "import_people") return Sheet;
  for (const kind of kinds) {
    if (name === creates[kind]) return Creates[kind];
    if (name === updates[kind]) return Schema.Struct({ version: positive, changes: Edits[kind] });
  }
  return undefined;
};
export type ToolName = (typeof tools)[number]["name"];
