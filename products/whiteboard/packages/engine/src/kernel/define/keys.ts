/** What the types of TypeScript cannot say about the names in an object. Here alone it is claimed. */

/** The names of an object that is written out in the code or was read by a schema, so that it has no others. */
export const keysOf = <T extends object>(all: T): readonly Extract<keyof T, string>[] =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an object can have more names than its type says, and these have not
  Object.keys(all) as Extract<keyof T, string>[];
/** One value for each of these names. */
export const byName = <Name extends string, T>(
  names: readonly Name[],
  value: (name: Name) => T,
): Readonly<Record<Name, T>> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each name gets its value here
  Object.fromEntries(names.map((name) => [name, value(name)])) as Record<Name, T>;
/** The same object without the parts that do not hold. */
export const picked = <T extends object>(
  all: T,
  holds: (part: T[Extract<keyof T, string>], name: Extract<keyof T, string>) => boolean,
): Partial<T> => {
  const parts: Partial<T> = {};
  for (const name of keysOf(all)) if (holds(all[name], name)) parts[name] = all[name];
  return parts;
};
