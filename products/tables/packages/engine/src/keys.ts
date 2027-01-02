/** The names of something whose type says all that it has. */
export const keysOf = <Of extends object>(of: Of): readonly (keyof Of & string)[] =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Object.keys` cannot say so, as a value may have more than its type. These are tables in the code
  Object.keys(of) as (keyof Of & string)[];
/** Whether something has this name itself, so names such as "constructor" are not found. */
export const isKeyOf = <Of extends object>(of: Of, name: PropertyKey): name is keyof Of =>
  Object.hasOwn(of, name);
/** The same names with something made of each value. */
export const eachOf = <Of extends object, Made>(
  of: Of,
  make: (value: Of[keyof Of]) => Made,
): { readonly [Name in keyof Of]: Made } =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- it has the names of what was given, which `Object.fromEntries` forgets
  Object.fromEntries(keysOf(of).map((name) => [name, make(of[name])])) as {
    readonly [Name in keyof Of]: Made;
  };
/** What is left of something without the parts that have these names. */
export const withoutParts = (of: object, names: readonly string[]): object =>
  Object.fromEntries(Object.entries(of).filter(([name]) => !names.includes(name)));
/** Each name with its value, where `Object.entries` forgets which names there are. */
export const entriesOf = <Of extends object>(
  of: Of,
): readonly (readonly [keyof Of & string, Of[keyof Of]])[] =>
  keysOf(of).map((name) => [name, of[name]] as const);
/** The same thing with this part set, or without it. */
export function withPart<Whole extends object, Name extends keyof Whole>(
  whole: Whole,
  name: Name,
  value: Whole[Name] | undefined,
): Whole {
  const { [name]: _was, ...rest } = whole;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a part that may be undefined may also be left out, in everything this is used for
  return (value === undefined ? rest : { ...rest, [name]: value }) as Whole;
}
