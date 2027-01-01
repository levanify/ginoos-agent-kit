/** The lint rule that only Kanban has. `.oxlintrc.json` switches it on. */

interface Node {
  readonly type: string;
  readonly [part: string]: unknown;
}
interface Context {
  readonly report: (problem: { readonly node: Node; readonly message: string }) => void;
}
interface Rule {
  create(context: Context): Readonly<Record<string, (node: Node) => void>>;
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value;
/** `innerHTML` of `place.innerHTML` and of `place["innerHTML"]`. */
const partOf = (node: unknown) => {
  if (!isNode(node) || node.type !== "MemberExpression" || !isNode(node.property)) return "";
  const { name, value } = node.property;
  return String(node.computed ? value : name);
};
const isDocument = (node: unknown) =>
  isNode(node) && (node.name === "document" || partOf(node) === "document");

/** Text of people becomes markup when somebody forgets to escape it, so one file writes markup. */
const markup: Rule = {
  create: ({ report }) => {
    const refuse = (node: Node) =>
      report({
        node,
        message:
          "Use `show` or `append` of web/html.ts with an html`…` template. It escapes the text of people.",
      });
    return {
      AssignmentExpression: (node) => {
        if (/^(inner|outer)HTML$/.test(partOf(node.left))) refuse(node);
      },
      CallExpression: (node) => {
        const name = partOf(node.callee);
        const on = isNode(node.callee) ? node.callee.object : undefined;
        if (name === "insertAdjacentHTML" || (/^write(ln)?$/.test(name) && isDocument(on)))
          refuse(node);
      },
    };
  },
};

/** With code that it refuses and code that it lets through in test/lint.test.ts. */
export default { meta: { name: "kanban" }, rules: { markup } };
