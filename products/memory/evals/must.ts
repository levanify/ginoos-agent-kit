/**
 * The value, or an end that says what was missing. `@miso-agent-stack/testing` has the same, but `pnpm bench --against` puts
 * these files into an older version of Memory, which does not have that package.
 */
export function must<T>(value: T, what = "a value"): NonNullable<T> {
  if (value === undefined || value === null) throw new Error(`Expected ${what}`);
  return value;
}
