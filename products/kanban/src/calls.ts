/** What goes into each action and what comes out of it. The page takes its types from here too. */
import { int, nothing, withDefault } from "@agent-kit/product/effect";
import { Schema, Struct } from "effect";
import { change, event, filters, key, notice, project, task } from "./model.js";

const words = (most: number) =>
  Schema.optional(Schema.String.check(Schema.isMaxCodePoints(most)));
const place = int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(withDefault(0));
const number = int.check(Schema.isGreaterThan(0));
const next = Schema.optionalKey(int);
const list = <S extends Schema.Constraint>(item: S) =>
  Schema.mutable(Schema.Array(item));

const person = Schema.Struct({ id: Schema.String, name: Schema.String });
const listed = Schema.Struct({
  key,
  name: Schema.String,
  archived: Schema.Boolean,
  revision: int,
});
/** Without what can be long, because an agent reads everything that it gets. */
const found = task.mapFields(
  Struct.omit(["description", "comments", "checklist", "links", "references"]),
);

export const calls = {
  projects: {
    input: { text: words(200), after: place },
    answer: Schema.Struct({ projects: list(listed), next }),
  },
  task: {
    input: {
      project: key,
      task: Schema.String.check(
        Schema.isMinCodePoints(1),
        Schema.isMaxCodePoints(160),
      ),
    },
    answer: Schema.Struct({ project: key, revision: int, task }),
  },
  workspace: {
    input: nothing,
    answer: Schema.Struct({
      organization: Schema.String,
      delegated: Schema.Boolean,
      trace: Schema.optionalKey(Schema.String),
      actor: event.fields.author,
      admin: Schema.Boolean,
      write: Schema.Boolean,
      members: list(person),
      directoryPartial: Schema.Boolean,
      projects: list(listed),
      unread: int,
    }),
  },
  members: {
    input: { text: words(160), after: place },
    answer: Schema.Struct({
      members: list(person),
      partial: Schema.Boolean,
      next,
    }),
  },
  inbox: {
    input: { before: Schema.optional(number) },
    answer: list(notice),
  },
  markRead: {
    input: { through: number },
    answer: Schema.Struct({ updated: int }),
  },
  project: { input: { project: key }, answer: project },
  search: {
    input: { project: Schema.optional(key), filter: Schema.optional(filters) },
    answer: list(found),
  },
  metrics: {
    input: { project: key, filter: Schema.optional(filters) },
    answer: Schema.Struct({
      total: int,
      done: int,
      points: Schema.Finite,
      completedPoints: Schema.Finite,
      overdue: int,
      blocked: int,
      averageCycleHours: Schema.NullOr(Schema.Finite),
      columns: list(
        Schema.Struct({
          id: Schema.String,
          count: int,
          limit: Schema.NullOr(int),
        }),
      ),
    }),
  },
  history: {
    input: {
      project: key,
      after: Schema.optional(int),
      limit: Schema.optional(int),
    },
    answer: list(event),
  },
  commit: { input: change, answer: event },
  /** For the page. Those who have or reported a task of a project, and are members now. */
  people: { input: { project: key }, answer: list(person) },
};
export type Calls = typeof calls;
/** As a caller sends it. */
export type Sent<Name extends keyof Calls> =
  Calls[Name]["input"] extends infer Input
    ? Input extends Schema.Constraint
      ? Input["Encoded"]
      : Input extends Schema.Struct.Fields
        ? Schema.Struct<Input>["Encoded"]
        : never
    : never;
export type Answer<Name extends keyof Calls> = Calls[Name]["answer"]["Type"];

/** What the page asks for first. */
export type Me = {
  person: { id: string; name: string };
  organizations: { id: string; name: string }[];
  /** `page` is where a person allows agents. `key` is there when one person has all of this. */
  connecting: { address: string; page: string | null; key: string | null };
};
