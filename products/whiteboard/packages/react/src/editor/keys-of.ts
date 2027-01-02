/** The names in an object that is written here, so that there can be no others. */
export const keysOf = <Name extends string>(all: Readonly<Record<Name, unknown>>) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `Object.keys` gives plain texts, because an object can have more than its type says
  Object.keys(all) as Name[];
