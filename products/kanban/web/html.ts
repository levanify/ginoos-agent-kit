/** Markup that is safe to show. Only `html` makes it, so text of people cannot become markup. */
class Markup {
  readonly #text: string;
  constructor(text: string) {
    this.#text = text;
  }
  toString() {
    return this.#text;
  }
}
export type Html = Markup;
/** `false`, `null` and `undefined` show nothing. */
type Value =
  Html | string | number | false | null | undefined | readonly Value[];

const escaped = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
function shown(value: Value): string {
  if (value === false || value === null || value === undefined) return "";
  if (value instanceof Markup) return value.toString();
  if (typeof value === "object") return value.map(shown).join("");
  return escaped(String(value));
}
/** Escapes every value that is not markup itself. */
export const html = (parts: TemplateStringsArray, ...values: Value[]) =>
  new Markup(
    parts.reduce((text, part, i) => text + shown(values[i - 1]) + part),
  );

export function show(place: Element, content: Html) {
  place.innerHTML = content.toString();
}
export function append(place: Element, content: Html) {
  place.insertAdjacentHTML("beforeend", content.toString());
}

/** An element that is always there. */
export function $<T extends HTMLElement = HTMLElement>(
  query: string,
  place: ParentNode = document,
): T {
  const found = place.querySelector<T>(query);
  if (!found) throw Error("The page has no " + query);
  return found;
}
