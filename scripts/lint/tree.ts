/** What the rules of this folder need of the syntax tree that oxlint gives them. */
export interface Node {
  readonly type: string;
  readonly parent?: Node | null;
  readonly [part: string]: unknown;
}
interface Definition {
  readonly type: string;
  readonly name: Node;
  readonly node: Node;
}
interface Scope {
  readonly set: ReadonlyMap<string, { readonly defs: readonly Definition[] }>;
  readonly upper: Scope | null;
}
export interface Context {
  readonly filename: string;
  readonly options: readonly unknown[];
  readonly sourceCode: {
    readonly ast: Node;
    /** Of the whole file without a node. */
    getText(node?: Node): string;
    getScope(node: Node): Scope;
  };
  report(problem: { readonly node: Node; readonly message: string }): void;
}
export type Visitor = Readonly<Record<string, (node: Node) => void>>;
export interface Rule {
  readonly meta?: { readonly schema: readonly unknown[] };
  create(context: Context): Visitor;
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null;
export const isNode = (value: unknown): value is Node =>
  isObject(value) && typeof value.type === "string";
/** What stands at a path below a node, such as `at(call, "callee", "name")`. */
export const at = (from: unknown, ...path: readonly string[]): unknown =>
  path.reduce<unknown>((value, key) => (isObject(value) ? value[key] : undefined), from);
export const nodesAt = (from: unknown, ...path: readonly string[]): readonly Node[] =>
  [at(from, ...path)].flat().filter(isNode);
export const isFunction = (node: Node) =>
  /^(ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/.test(node.type);

/** Every node below this one, and the node itself. */
export function* below(node: Node): Generator<Node> {
  yield node;
  for (const key of Object.keys(node))
    if (key !== "parent") for (const next of nodesAt(node, key)) yield* below(next);
}
export function* above(node: Node): Generator<Node> {
  for (let next = node.parent; next; next = next.parent) yield next;
}

/** The names that a file has for modules of Effect, such as `Effect` or `Fx`. */
export const namesOf = ({ sourceCode }: Context, ...modules: readonly string[]) => {
  const names = new Set(modules);
  for (const line of nodesAt(sourceCode.ast, "body"))
    if (line.type === "ImportDeclaration") {
      const from = String(at(line, "source", "value"));
      for (const each of nodesAt(line, "specifiers")) {
        const whole = each.type === "ImportNamespaceSpecifier" ? from.replace(/^effect\//, "") : "";
        const one = from === "effect" ? at(each, "imported", "name") : whole;
        if (modules.includes(String(one))) names.add(String(at(each, "local", "name")));
      }
    }
  return names;
};
/** `orDie` of `Effect.orDie`, if the word before the dot is one of these. */
export const partOf = (node: unknown, names: ReadonlySet<string>): string | undefined =>
  at(node, "type") === "MemberExpression" &&
  at(node, "computed") === false &&
  at(node, "object", "type") === "Identifier" &&
  names.has(String(at(node, "object", "name")))
    ? String(at(node, "property", "name"))
    : undefined;
/** `retry` of a call `Effect.retry(...)`. */
export const callOf = (node: unknown, names: ReadonlySet<string>) =>
  at(node, "type") === "CallExpression" ? partOf(at(node, "callee"), names) : undefined;

/** What a name of this file was made from. Nothing for what comes in from outside. */
export const madeFrom = ({ sourceCode }: Context, name: Node): Node | undefined => {
  for (let scope: Scope | null = sourceCode.getScope(name); scope; scope = scope.upper) {
    const found = scope.set.get(String(name.name));
    if (!found) continue;
    const made = found.defs[0];
    return made?.type === "FunctionName" ? made.node : nodesAt(made, "node", "init")[0];
  }
  return undefined;
};
/** What a function says about the type of a value that it is given: `db: Database["Service"]`. */
export const typeOf = ({ sourceCode }: Context, name: Node): Node | undefined => {
  for (let scope: Scope | null = sourceCode.getScope(name); scope; scope = scope.upper) {
    const found = scope.set.get(String(name.name))?.defs[0];
    if (found) return nodesAt(found.name, "typeAnnotation")[0];
  }
  return undefined;
};
/** A node with all that it is made of in this file, each once. */
export const withParts = (context: Context, node: Node): readonly Node[] => {
  const seen = new Set<Node>();
  const add = (next: Node) => {
    if (seen.has(next)) return;
    seen.add(next);
    for (const each of below(next))
      if (each.type === "Identifier") {
        const made = madeFrom(context, each);
        if (made) add(made);
      }
  };
  add(node);
  return [...seen];
};
/** What an Effect function works on: the steps of the pipe before it, or its first argument. */
export const worksOn = (node: Node): readonly Node[] => {
  const { parent } = node;
  const steps = nodesAt(parent, "arguments");
  if (at(parent, "callee", "property", "name") === "pipe" && steps.includes(node))
    return [...nodesAt(parent, "callee", "object"), ...steps.slice(0, steps.indexOf(node))];
  return nodesAt(node, "arguments").slice(0, 1);
};
/** The steps of the same pipe that come after it. */
export const stepsAfter = (node: Node): readonly Node[] => {
  const steps = nodesAt(node.parent, "arguments");
  return at(node.parent, "callee", "property", "name") === "pipe" && steps.includes(node)
    ? steps.slice(steps.indexOf(node) + 1)
    : [];
};
