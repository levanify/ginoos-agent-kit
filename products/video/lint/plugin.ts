/** The lint rule that only Video has. `.oxlintrc.json` says for which files it holds. */

interface Node {
  readonly type: string;
  readonly [part: string]: unknown;
}
interface Context {
  report(problem: { readonly node: Node; readonly message: string }): void;
}
type Rule = { create(context: Context): Readonly<Record<string, (node: Node) => void>> };

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value;

/** `partialDeepStrictEqual` passes when a list has more in it, so a search that finds too much stays unseen. */
const exactLists: Rule = {
  create: (context) => ({
    Identifier: (node) => {
      if (node.name !== "partialDeepStrictEqual") return;
      const message = "Use `has` of tests/support.ts. It also compares how long a list is.";
      // An import under the same name is two nodes at one place.
      if (!isNode(node.parent) || node.parent.type !== "ImportSpecifier")
        context.report({ node, message });
    },
  }),
};

export const rules = { "exact-lists": exactLists };
export default { meta: { name: "video" }, rules };
