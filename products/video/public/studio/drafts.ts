/**
 * What somebody typed and what is not saved yet, for each film. An answer of the server never writes over it. Only
 * saving it takes it away, or the person.
 */
export type Value = string | number;
export const drafts = {
  title: new Map<string, string>(),
  note: new Map<string, string>(),
  /** The changed properties of the selected clip. */
  clip: new Map<string, Record<string, Value>>(),
};
/** `sent` was saved. If somebody typed on since, the draft stays. */
export function settle<Typed>(draft: Map<string, Typed>, film: string, sent: Typed) {
  if (draft.get(film) === sent) draft.delete(film);
}
export const unsaved = () => Object.values(drafts).some(({ size }) => size > 0);
