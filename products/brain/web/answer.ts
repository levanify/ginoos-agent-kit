/** What is in an answer of the server, where only the one who asked knows what it is. */
export const inside = (answer: unknown, ...names: readonly string[]): unknown =>
  names.reduce<unknown>(
    (at, name) => (typeof at === "object" && at !== null ? Reflect.get(at, name) : undefined),
    answer,
  );
export const numberIn = (answer: unknown, ...names: readonly string[]): number | undefined => {
  const found = inside(answer, ...names);
  return typeof found === "number" ? found : undefined;
};
