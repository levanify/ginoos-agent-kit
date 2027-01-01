import { Schema } from "effect";
import { type Refusal, refuse } from "./refusal.ts";

export type Json =
  | string
  | number
  | boolean
  | null
  | readonly Json[]
  | { readonly [key: string]: Json };
type Branch = { readonly [key: string]: Json };

/** One step of a change: what was at a place in the base, and what is there now. Null is nothing. */
export const put = Schema.Struct({ at: Schema.String, before: Schema.Json, after: Schema.Json });
export interface Put {
  readonly at: string;
  readonly before: Json;
  readonly after: Json;
}

/** `Array.isArray` forgets what is in a list that nobody may change. This does not. */
export const isMany = <Value>(value: Value): value is Extract<Value, readonly unknown[]> =>
  Array.isArray(value);
/** Anything of a base as the tree that it is saved as. What is not there is null. */
export const treeOf = (part: unknown): Json =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- all of a base comes from schemas of JSON, and the types cannot say so
  (part ?? null) as Json;
export const isBranch = (value: Json | undefined): value is Branch =>
  typeof value === "object" && value !== null && !isMany(value);
/** What stands below something, by its name. Nothing for a text, a number or a list. */
export const partsIn = (value: Json | undefined): Branch => (isBranch(value) ? value : {});
/** What was sent or kept, as one text. A list becomes its parts with commas between them. */
export const asWords = (value: Json): string =>
  isMany(value)
    ? value.map((one) => (one === null ? "" : asWords(one))).join(",")
    : isBranch(value)
      ? ""
      : String(value);
/** The texts of a list, and nothing for anything else. */
export const textsIn = (value: Json | undefined): readonly string[] =>
  isMany(value) ? value.filter((one) => typeof one === "string") : [];
export function same(a: Json | undefined, b: Json | undefined): boolean {
  if (a === b) return true;
  if (isMany(a))
    return isMany(b) && a.length === b.length && a.every((item, at) => same(item, b[at]));
  if (!isBranch(a) || !isBranch(b)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
  );
}
export function valueAt(root: object | Json, at: string): Json {
  let value: Json | undefined = treeOf(root);
  for (const key of at.split("/"))
    value = isBranch(value) && Object.hasOwn(value, key) ? value[key] : undefined;
  return value ?? null;
}

/**
 * The tree with these steps made, all or none. The tree given stays as it was and shares what did not
 * change, so anybody who still holds it sees the old state.
 */
export function apply<Tree extends object>(root: Tree, puts: readonly Put[]): Tree | Refusal {
  const copies = new WeakMap<object, Record<string, Json>>();
  const copied = (value: Json | undefined): Record<string, Json> | undefined => {
    if (!isBranch(value)) return undefined;
    const own = copies.get(value);
    if (own !== undefined) return own;
    const copy = { ...value };
    copies.set(copy, copy);
    return copy;
  };
  const next = copied(treeOf(root)) ?? {};
  for (const { at, before, after } of puts) {
    const keys = at.split("/"),
      last = keys.pop() ?? "";
    let place = next;
    for (const key of keys) {
      const below = Object.hasOwn(place, key) ? copied(place[key]) : undefined;
      if (below === undefined)
        return refuse("changed_since", "What this belongs to is no longer there");
      place[key] = below;
      place = below;
    }
    if (!same(Object.hasOwn(place, last) ? place[last] : null, before))
      return refuse("changed_since", "This was changed in the meantime. Look at it again first");
    if (after === null) delete place[last];
    else place[last] = after;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- whoever makes the steps knows what can stand in this tree
  return next as Tree;
}
export const inverse = (puts: readonly Put[]): readonly Put[] =>
  puts.map(({ at, before, after }) => ({ at, before: after, after: before })).reverse();

/** When a record was last changed, by whom, and what AI wrote. It follows the other values, so nobody clashes over it. */
const isStamp = (at: string): boolean =>
  /^tables\/[^/]+\/records\/[^/]+\/(changed|stamps|ai)$/.test(at);
/** The steps without the notes of a last change that a later change has replaced. */
export function withoutOldStamps(root: object, puts: readonly Put[]): readonly Put[] {
  const last = new Map(
    puts.flatMap(({ at, after }) => (isStamp(at) ? [[at, after] as const] : [])),
  );
  return puts.filter(({ at }) => !isStamp(at) || same(valueAt(root, at), last.get(at)));
}

/** Whether two changes touch the same thing, or one touches what the other is part of. */
export function meet(mine: readonly Put[], theirs: readonly Put[]): boolean {
  const exact = new Set(theirs.map(({ at }) => at)),
    above = new Set<string>();
  for (const { at } of theirs)
    for (let end = at.lastIndexOf("/"); end > 0; end = at.lastIndexOf("/", end - 1))
      above.add(at.slice(0, end));
  return mine.some(({ at }) => {
    if (isStamp(at)) return false;
    if (exact.has(at) || above.has(at)) return true;
    for (let end = at.lastIndexOf("/"); end > 0; end = at.lastIndexOf("/", end - 1))
      if (exact.has(at.slice(0, end))) return true;
    return false;
  });
}
