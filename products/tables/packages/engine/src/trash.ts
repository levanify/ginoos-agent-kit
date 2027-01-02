import { linked, nameOf } from "./cells.ts";
import type { Done } from "./change.ts";
import { recallField } from "./edits/access.ts";
import { freeName } from "./edits/copies.ts";
import { last, Puts } from "./edits/edit.ts";
import { repeated, tooManyLinks } from "./edits/limits.ts";
import { mostRecords } from "./edits/records.ts";
import { mostTables } from "./edits/tables.ts";
import { fitting } from "./edits/templates.ts";
import { isKeyOf } from "./keys.ts";
import {
  type Base,
  type Field,
  fieldsOf,
  inOrder,
  isWorkedOut,
  recordsOf,
  type Table,
  type Value,
} from "./model.ts";
import { isRefusal, type Refusal, refuse } from "./refusal.ts";
import { savedAs } from "./saved.ts";
import { syncedProblem } from "./synced.ts";
import { apply, inverse, isMany, type Json, type Put, valueAt } from "./tree.ts";

const inTrash = /^tables\/[^/]+(?:\/(?:records|fields|views)\/[^/]+)?$/;
const parentOf = (place: string): string => place.split("/").slice(0, 2).join("/");
const tableOf = (place: string): string => place.split("/")[1] ?? "";
const partOf = (place: string): string | undefined => place.split("/")[2];

/** What was at a place before a change that took it away, with everything the same change did inside it. */
export function wasAt(puts: readonly Put[], place: string): Json {
  const end = puts.findLastIndex(({ at, after }) => at === place && after === null),
    gone = puts[end];
  if (gone === undefined) return null;
  const inside = puts.slice(0, end).filter(({ at }) => at === place || at.startsWith(`${place}/`));
  const back = apply(
    { it: gone.before },
    inverse(inside).map((put) => ({ ...put, at: `it${put.at.slice(place.length)}` })),
  );
  return isRefusal(back) ? gone.before : back.it;
}
/**
 * The places of the tables, records, fields and views that a change took away. What only went along is left
 * out: whatever is inside a deleted table, and the other end of a deleted link.
 */
export function goneIn(puts: readonly Put[]): readonly string[] {
  const first = new Map<string, Put>(),
    final = new Map<string, Put>();
  for (const put of puts) {
    if (!inTrash.test(put.at)) continue;
    if (!first.has(put.at)) first.set(put.at, put);
    final.set(put.at, put);
  }
  const places = [...first.keys()].filter(
    (place) => first.get(place)?.before !== null && final.get(place)?.after === null,
  );
  const gone = new Set(places);
  for (const place of places) {
    const parent = parentOf(place);
    if (place === parent) continue;
    if (gone.has(parent) || first.get(parent)?.before === null) gone.delete(place);
    else if (partOf(place) === "fields") {
      const field = savedAs<"field">(final.get(place)?.before);
      if (field?.kind !== "link") continue;
      const mirror = `tables/${field.table}/fields/${field.mirror}`;
      if (gone.has(`tables/${field.table}`)) gone.delete(place);
      else if (gone.has(mirror) && places.indexOf(mirror) < places.indexOf(place))
        gone.delete(place);
    }
  }
  return [...gone];
}

/** Something in the trash: its place, and the steps of the change that took it away. */
export interface Gone {
  readonly place: string;
  readonly puts: readonly Put[];
}
export const trashKinds = {
  tables: "table",
  records: "record",
  fields: "field",
  views: "view",
} as const;
export interface InTrash {
  readonly kind: (typeof trashKinds)[keyof typeof trashKinds];
  readonly name: string;
  /** The table it was in. */
  readonly table?: string;
}
/** What to call something in the trash. Its table may be in the trash too, and is given then. */
export function trashName(
  base: Base,
  { place, puts }: Gone,
  table = base.tables[tableOf(place)],
): InTrash {
  const part = partOf(place) ?? "tables",
    was = wasAt(puts, place);
  const kind = isKeyOf(trashKinds, part) ? trashKinds[part] : "table";
  const row = part === "records" ? savedAs<"record">(was) : null;
  if (row === null) {
    const name = valueAt(was, "name");
    return {
      kind,
      name: typeof name === "string" ? name : "Unnamed",
      ...(part === "tables" ? {} : { table: table?.name ?? "a deleted table" }),
    };
  }
  const of = table === undefined ? undefined : { ...table, records: { [row.id]: row } };
  return {
    kind,
    name: of === undefined ? "Unnamed" : nameOf({ ...base }, of, row.id),
    table: table?.name ?? "a deleted table",
  };
}

const isThere = (base: Base, place: string): boolean => valueAt(base, place) !== null;
/** What a change took away under one heading, such as the comments of a record. */
const goneUnder = (puts: readonly Put[], heading: string): readonly Json[] =>
  puts.flatMap(({ at, before, after }) =>
    at.startsWith(`${heading}/`) && after === null && before !== null ? [before] : [],
  );
const many = (count: number, what: string): string => `${count} ${what}${count === 1 ? "" : "s"}`;

interface Back {
  readonly puts: Puts;
  /** Says what could not come back. */
  readonly miss: (what: string) => void;
}
const nothingLeft = () => refuse("not_there", "Nothing of it is left to bring back");
function tableBack({ puts, miss }: Back, { place, puts: deleted }: Gone): Refusal | undefined {
  const { base } = puts,
    was = savedAs<"table">(wasAt(deleted, place)),
    tables = inOrder(base.tables);
  if (was === null) return nothingLeft();
  if (tables.length >= mostTables)
    return refuse("too_large", `A base holds at most ${mostTables} tables`);
  const name = freeName(tables, was.name),
    fields: Record<string, Field> = {},
    added = new Map<string, Field[]>();
  for (const field of Object.values(was.fields)) {
    if (field.kind !== "link" || field.table === was.id) {
      fields[field.id] = field;
      continue;
    }
    const target = base.tables[field.table],
      at = `tables/${field.table}/fields/${field.mirror}`,
      mirror = savedAs<"field">(wasAt(deleted, at));
    if (target === undefined || mirror === null || isThere(base, at)) {
      miss(`The link ${field.name} of ${name}, because the table it led to is gone`);
      continue;
    }
    const others = added.get(target.id) ?? [...fieldsOf(target)],
      other = fieldBack(mirror, others);
    added.set(target.id, [...others, other]);
    puts.set(at, other);
    recallField(puts, deleted, target.id, mirror.id);
    fields[field.id] = field;
  }
  puts.set(place, { ...was, name, fields });
  for (const gone of goneUnder(deleted, "forms")) {
    const form = savedAs<"form">(gone);
    if (form?.table === was.id && base.forms[form.id] === undefined)
      puts.set(`forms/${form.id}`, form);
  }
  for (const gone of goneUnder(deleted, "workflows")) {
    const workflow = savedAs<"workflow">(gone);
    if (workflow?.table === was.id && base.workflows[workflow.id] === undefined)
      puts.set(`workflows/${workflow.id}`, workflow);
  }
  for (const gone of goneUnder(deleted, "comments")) {
    const comment = savedAs<"comment">(gone);
    if (comment?.table === was.id && was.records[comment.record] !== undefined)
      puts.set(`comments/${comment.id}`, comment);
  }
  return undefined;
}
/** A field where it was, but not before the field that names the records, and under a name that is free. */
function fieldBack(field: Field, others: readonly Field[]): Field {
  const isFirst = field.order <= (others[0]?.order ?? Number.NEGATIVE_INFINITY);
  return {
    ...field,
    name: freeName(others, field.name),
    order: isFirst ? last(others) : field.order,
  };
}
function oneFieldBack(
  { puts, miss }: Back,
  { place, puts: deleted }: Gone,
  table: Table,
): Refusal | undefined {
  const { base } = puts,
    was = savedAs<"field">(wasAt(deleted, place));
  if (was === null) return nothingLeft();
  const field = fieldBack(was, fieldsOf(table));
  puts.set(place, field);
  if (field.kind === "link") {
    const at = `tables/${field.table}/fields/${field.mirror}`,
      mirror = savedAs<"field">(wasAt(deleted, at)),
      target = base.tables[field.table];
    if (target === undefined || mirror === null)
      return refuse(
        "not_there",
        `The table that ${field.name} led to is gone. Bring that back first`,
      );
    puts.set(
      at,
      fieldBack(mirror, target.id === table.id ? [...fieldsOf(table), field] : fieldsOf(target)),
    );
    recallField(puts, deleted, target.id, mirror.id);
  }
  recallField(puts, deleted, table.id, field.id);
  if (
    (field.kind === "rollup" || field.kind === "lookup") &&
    table.fields[field.link] === undefined
  )
    miss(`What ${field.name} shows, because its link is gone`);
  if (field.kind === "match" && field.pairs.some(({ here }) => table.fields[here] === undefined))
    miss(`What ${field.name} shows, because a field that it compares is gone`);
  return undefined;
}
function recordsBack(
  { puts, miss }: Back,
  items: readonly Gone[],
  table: Table,
): Refusal | undefined {
  const rows = recordsOf(table),
    numbers = new Set(rows.map(({ number }) => number));
  if (rows.length + items.length > mostRecords)
    return refuse("too_large", `A table holds at most ${mostRecords} records`);
  let most = rows.reduce((most, { number }) => Math.max(most, number), 0);
  const comments = new Set<readonly Put[]>();
  for (const { place, puts: deleted } of items) {
    const was = savedAs<"record">(wasAt(deleted, place));
    if (was === null) return nothingLeft();
    const values: Record<string, Value> = {},
      lost: string[] = [];
    for (const [id, value] of Object.entries(was.values)) {
      const field = table.fields[id];
      // Values of a deleted field stay out of sight until it comes back, as they do in every other record.
      if (field === undefined || field.kind === "link" || isWorkedOut(field)) {
        values[id] = value;
        continue;
      }
      const now = fitting(puts.base, table, { [id]: value })[0]?.[1];
      if (now !== undefined) values[id] = now;
      if (now === undefined || (isMany(value) && isMany(now) && now.length < value.length))
        lost.push(field.name);
    }
    const number = numbers.has(was.number) ? most + 1 : was.number;
    numbers.add(number);
    most = Math.max(most, number);
    puts.set(place, { ...was, number, values });
    if (lost.length > 0) {
      const { name } = trashName(puts.base, { place, puts: deleted }, table);
      miss(`${lost.join(" and ")} of ${name}, because the field has changed since then`);
    }
    comments.add(deleted);
  }
  const back = new Set(items.map(({ place }) => place));
  for (const deleted of comments)
    for (const gone of goneUnder(deleted, "comments")) {
      const comment = savedAs<"comment">(gone);
      if (comment !== null && back.has(`tables/${comment.table}/records/${comment.record}`))
        puts.set(`comments/${comment.id}`, comment);
    }
  return undefined;
}

export interface BroughtBack extends Done {
  /** What could not come back, in words. */
  readonly missing: readonly string[];
}
/** Puts things from the trash back where they were, all in one step. The newest deletion comes first. */
export function broughtBack(base: Base, items: readonly Gone[]): BroughtBack | Refusal {
  const all: Put[] = [],
    missing: string[] = [];
  let now = base;
  const step = (work: (back: Back) => Refusal | undefined): Refusal | undefined => {
    const puts = new Puts(now),
      no = work({ puts, miss: (what) => missing.push(what) });
    if (no !== undefined) return no;
    const next = apply(now, puts.done());
    if (isRefusal(next)) return next;
    all.push(...puts.done());
    now = next;
    return undefined;
  };
  const there = items.find(({ place }) => isThere(base, place));
  if (there !== undefined)
    return refuse(
      "invalid",
      `${trashName(base, there).name} is not in the trash. Somebody brought it back`,
    );
  const of = (part: string | undefined) => items.filter(({ place }) => partOf(place) === part);
  const home = (item: Gone): Table | Refusal =>
    now.tables[tableOf(item.place)] ??
    refuse(
      "not_there",
      `The table of ${trashName(now, item).name} is deleted too. Bring that back first`,
    );
  for (const item of of(undefined)) {
    const no = step((back) => tableBack(back, item));
    if (no !== undefined) return no;
  }
  for (const item of of("fields")) {
    const table = home(item);
    if (isRefusal(table)) return table;
    // The other end of a link that was brought back a moment ago.
    if (isThere(now, item.place)) continue;
    const no = step((back) => oneFieldBack(back, item, table));
    if (no !== undefined) return no;
  }
  for (const item of of("views")) {
    const table = home(item);
    if (isRefusal(table)) return table;
    const no = step(({ puts }) => {
      puts.set(item.place, wasAt(item.puts, item.place));
      return undefined;
    });
    if (no !== undefined) return no;
  }
  const byTable = Map.groupBy(of("records"), ({ place }) => parentOf(place));
  for (const some of byTable.values()) {
    const [one] = some,
      table = one === undefined ? undefined : home(one);
    if (isRefusal(table)) return table;
    const no = table === undefined ? undefined : step((back) => recordsBack(back, some, table));
    if (no !== undefined) return no;
  }
  // Looked at in the end, because one item may be what another one links to.
  for (const table of Object.values(now.tables))
    for (const field of Object.values(table.fields)) {
      if (field.kind !== "link" || !field.holds) continue;
      const rows = isThere(base, `tables/${table.id}`)
        ? of("records").flatMap(({ place }) =>
            tableOf(place) === table.id
              ? (now.tables[table.id]?.records[place.split("/")[3] ?? ""] ?? [])
              : [],
          )
        : recordsOf(table);
      for (const row of rows) {
        const wanted = row.values[field.id],
          count = Array.isArray(wanted) ? wanted.length - linked(now, field, row).length : 0;
        if (count > 0)
          missing.push(
            `${many(count, "record")} that ${nameOf(now, table, row.id)} linked to in ${field.name}`,
          );
      }
    }
  // What came back can meet what was written since then.
  return (
    syncedProblem(base, all) ??
    repeated(now, all) ??
    tooManyLinks(now, all) ?? { base: now, puts: all, missing }
  );
}
