export type Attributes = Readonly<Record<string, string>>;
export type Node = Element | string;
export interface Element {
  readonly name: string;
  readonly attributes: Attributes;
  readonly children: readonly Node[];
}

export const element = (
  name: string,
  attributes: Readonly<Record<string, string | number | boolean | undefined>> = {},
  children: readonly (Node | undefined)[] = [],
): Element => {
  const said: Record<string, string> = {};
  for (const key in attributes) {
    const value = attributes[key];
    if (value !== undefined)
      said[key] = value === true ? "1" : value === false ? "0" : String(value);
  }
  return { name, attributes: said, children: children.filter((c) => c !== undefined) };
};
export const isElement = (node: Node) => typeof node !== "string";
export const localName = (name: string): string => name.slice(name.indexOf(":") + 1);
export const elementsOf = (parent: Element): readonly Element[] =>
  parent.children.filter(isElement);
export function child(parent: Element | undefined, name: string): Element | undefined {
  if (parent !== undefined)
    for (const c of parent.children) if (typeof c !== "string" && c.name === name) return c;
  return undefined;
}
export const childrenOf = (parent: Element | undefined, name: string): readonly Element[] =>
  parent === undefined ? [] : elementsOf(parent).filter((c) => c.name === name);
export const at = (parent: Element | undefined, ...path: readonly string[]): Element | undefined =>
  path.reduce<Element | undefined>((here, name) => child(here, name), parent);
export const textOf = (parent: Element | undefined): string =>
  parent === undefined
    ? ""
    : parent.children.map((c) => (typeof c === "string" ? c : textOf(c))).join("");
export const attribute = (parent: Element | undefined, name: string): string | undefined =>
  parent?.attributes[name];
export function numberAt(parent: Element | undefined, name: string): number | undefined {
  const text = parent?.attributes[name];
  if (text === undefined || text === "") return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}
export function flagAt(parent: Element | undefined, name: string): boolean | undefined {
  const text = parent?.attributes[name];
  return text === undefined ? undefined : text === "1" || text === "true" || text === "on";
}

export const withAttributes = (
  e: Element,
  changes: Readonly<Record<string, string | number | boolean | undefined>>,
): Element => {
  const kept = Object.entries(e.attributes).filter(([key]) => !(key in changes));
  const order = new Map(Object.keys(e.attributes).map((key, i) => [key, i]));
  const added = Object.entries(element("x", changes).attributes);
  return {
    ...e,
    attributes: Object.fromEntries(
      [...kept, ...added].sort(([a], [b]) => (order.get(a) ?? 999) - (order.get(b) ?? 999)),
    ),
  };
};

export function mapElements(e: Element, change: (inside: Element) => Element): Element {
  const next = change(e),
    children = next.children.map((c) => (typeof c === "string" ? c : mapElements(c, change)));
  return children.some((c, i) => c !== next.children[i]) ? { ...next, children } : next;
}
export function* everyElement(e: Element): Generator<Element> {
  const waiting = [e];
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    yield next;
    for (let i = next.children.length - 1; i >= 0; i--) {
      const c = next.children[i];
      if (c !== undefined && typeof c !== "string") waiting.push(c);
    }
  }
}
