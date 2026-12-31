/**
 * What CRM gives back, for those who read it again: the client from HTTP, the server from its rows. Records are as
 * old as the CRM, and a server may be newer than its client. So a schema here only looks at what everything rests on:
 * who may see a record, and which one it is.
 */
import { Schema } from "effect";
import type {
  Change,
  Context,
  Kind,
  Me,
  Preview,
  Row,
  Settings,
  Workspace,
} from "./model.ts";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isListOf = (value: unknown, fits: (each: unknown) => boolean) =>
  Array.isArray(value) && value.every(fits);
const isText = (value: unknown) => typeof value === "string";
const isMissing = (value: unknown) => value === undefined;

/** A record, with everything that decides who sees it. One that does not fit is not shown to anybody. */
function isRow<K extends Kind>(value: unknown): value is Row<K> {
  if (!isObject(value)) return false;
  const { id, version, createdBy, team, dealIds } = value;
  return (
    isText(id) &&
    typeof version === "number" &&
    isText(createdBy) &&
    (isMissing(value.private) || typeof value.private === "boolean") &&
    [team, dealIds].every((ids) => isMissing(ids) || isListOf(ids, isText))
  );
}
const isChange = (value: unknown): value is Change =>
  isObject(value) && isText(value.id) && isRow(value.record);

export const RowOf = <K extends Kind = Kind>(kind?: K) =>
  Schema.declare((value): value is Row<K> => isRow<K>(value), {
    expected: `a record of ${kind ?? "any kind"}`,
  });
export const ContextOf = <K extends Kind = Kind>(kind?: K) =>
  Schema.declare(
    (value): value is Context<K> =>
      isObject(value) &&
      isRow<K>(value.record) &&
      [value.deals, value.tasks, value.interactions].every((records) =>
        isListOf(records, isRow),
      ),
    { expected: `a record of ${kind ?? "any kind"} and what belongs to it` },
  );
export const ListOf = <K extends Kind = Kind>(kind?: K) =>
  Schema.declare(
    (value): value is { total: number; items: Row<K>[] } =>
      isObject(value) &&
      typeof value.total === "number" &&
      isListOf(value.items, isRow),
    { expected: `a list of ${kind ?? "records"}` },
  );
export const History = Schema.declare(
  (value): value is Change[] => isListOf(value, isChange),
  { expected: "the versions of a record" },
);
export const Imported = Schema.declare(
  (value): value is Preview => isObject(value) && Array.isArray(value.rows),
  { expected: "what an import does" },
);
const isSettings = (value: unknown): value is Settings =>
  isObject(value) && isObject(value.me) && Array.isArray(value.members);
export const SettingsNow = Schema.declare(isSettings, {
  expected: "the member who asks, everybody, and the stages",
});
export const Everything = Schema.declare(
  (value): value is Workspace =>
    isSettings(value) &&
    [...["companies", "people", "deals", "interactions", "tasks"]].every(
      (kind) => isListOf(Reflect.get(value, kind), isRow),
    ),
  { expected: "everything that a member sees" },
);
export const Myself = Schema.declare(
  (value): value is Me =>
    isObject(value) &&
    isText(value.organization) &&
    Array.isArray(value.organizations),
  { expected: "who asks" },
);
