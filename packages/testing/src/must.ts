/** The value, or a test that fails and says what was missing. In place of `value!`, which says nothing. */
export function must<T>(value: T, what = "a value"): NonNullable<T> {
  if (value === undefined || value === null) throw new Error(`Expected ${what}`);
  return value;
}
