/** The lint rules that only Mail has. `.oxlintrc.json` says for which files each holds. */

interface Node {
  readonly type: string;
  readonly [part: string]: unknown;
}
interface Context {
  readonly sourceCode: { getText(node: Node): string };
  report(problem: { readonly node: Node; readonly message: string }): void;
}
type Rule = { create(context: Context): Readonly<Record<string, (node: Node) => void>> };

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value;
/** `count` of `page.count()` and of `page?.["count"]()`. */
const partOf = (node: unknown) => {
  if (!isNode(node) || node.type !== "MemberExpression" || !isNode(node.property)) return "";
  const { name, value } = node.property;
  return String(node.computed ? value : name);
};

/** The one text that may be put together. `field` is a name of our own schemas. */
const CHECK = '"Check " + field + " and try again."';
const fixedTexts: Rule = {
  create: ({ sourceCode, report }) => {
    const refuse = (node: Node) =>
      report({
        node,
        message:
          "Give a failure a fixed text. It reaches the browser and the database, so a variable could carry mail, an address or a token there.",
      });
    return {
      TemplateLiteral: refuse,
      BinaryExpression: (node) => {
        // `"Check " + field` is the left half of it, and the linter asks for each half by itself.
        const text = sourceCode.getText(node);
        const isHalf = isNode(node.parent) && sourceCode.getText(node.parent) === CHECK;
        if (node.operator === "+" && text !== CHECK && !isHalf) refuse(node);
      },
    };
  },
};

const htmlSinks: Rule = {
  create: ({ report }) => {
    const refuse = (node: Node) =>
      report({
        node,
        message:
          "Show mail with `<Letter>`. HTML of a stranger goes on the page in one place, after `safe` on the server.",
      });
    return {
      AssignmentExpression: (node) => {
        if (/^(innerHTML|outerHTML)$/.test(partOf(node.left))) refuse(node);
      },
      CallExpression: (node) => {
        const name = partOf(node.callee);
        const isDocument =
          isNode(node.callee) &&
          isNode(node.callee.object) &&
          /(^|\.)document$/.test(String(node.callee.object.name ?? partOf(node.callee.object)));
        if (name === "insertAdjacentHTML" || (isDocument && /^write(ln)?$/.test(name)))
          refuse(node);
      },
    };
  },
};

const LOOKS_ONCE = /^(count|innerText|textContent|inputValue|isVisible)$/;
const waiting: Rule = {
  create: ({ report }) => ({
    CallExpression: (node) => {
      const name = partOf(node.callee);
      const isEmpty = Array.isArray(node.arguments) && !node.arguments.length;
      if ((isEmpty && LOOKS_ONCE.test(name)) || name === "waitForTimeout")
        report({
          node,
          message:
            "This looks once and races the page. Use `await expect(locator).toHaveCount(n)`, `toContainText`, `toHaveValue` or `toBeVisible`, which wait.",
        });
    },
  }),
};

/** Each with code that it refuses and code that it lets through in tests/lint.test.ts. */
export default {
  meta: { name: "mail" },
  rules: { "fixed-texts": fixedTexts, "html-sinks": htmlSinks, waiting },
};
