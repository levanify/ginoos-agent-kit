/** What makes a test slow, or true by luck. */
import {
  above,
  at,
  type Context,
  isFunction,
  type Node,
  nodesAt,
  partOf,
  type Rule,
} from "./tree.ts";

/** The tests of this file move the time by themselves, so nothing here waits for the computer or measures it. */
const hasOwnClock = (context: Context) =>
  /\bvi\.useFakeTimers\(/.test(context.sourceCode.getText());

const isLoop = (node: Node) => /^(While|DoWhile|For)Statement$/.test(node.type);
/** Whether a loop around it looks again and again, and ends when it sees something. */
const isLooking = (node: Node) => {
  for (const each of above(node)) {
    if (isLoop(each)) return true;
    // `new Promise((done) => setTimeout(done, 5))` in a loop is one wait.
    if (isFunction(each) && each.parent?.type !== "NewExpression") return false;
  }
  return false;
};
/** The names of `setTimeout` from `node:timers/promises`. */
const pauses = (body: readonly Node[]) =>
  new Set(
    body
      .filter((line) => /^(node:)?timers\/promises$/.test(String(at(line, "source", "value"))))
      .flatMap((line) => nodesAt(line, "specifiers"))
      .filter((each) => at(each, "imported", "name") === "setTimeout")
      .map((each) => String(at(each, "local", "name"))),
  );
/** `new Promise((done) => setTimeout(done, 200))` */
const isPause = (node: Node) => {
  const handler = nodesAt(node, "arguments")[0];
  const body = nodesAt(handler, "body")[0];
  const call = nodesAt(body, "body")[0] ? at(body, "body", "0", "expression") : body;
  return (
    at(node, "callee", "name") === "Promise" &&
    at(call, "callee", "name") === "setTimeout" &&
    at(call, "arguments", "0", "name") === at(handler, "params", "0", "name")
  );
};
export const noRealWait: Rule = {
  create: (context) => {
    const names = pauses(nodesAt(context.sourceCode.ast, "body"));
    const judge = (node: Node) => {
      if (!isLooking(node))
        context.report({
          node,
          message:
            "This waits for a time, so the test is slow, and fails on a busy computer. Wait for what has to happen: an event, a `Deferred`, or a loop that looks until it is there. For time that goes by, use `TestClock.adjust`.",
        });
    };
    return {
      CallExpression: (node) => {
        if (names.has(String(at(node, "callee", "name")))) judge(node);
      },
      NewExpression: (node) => {
        if (isPause(node) && !hasOwnClock(context)) judge(node);
      },
    };
  },
};

const isNow = (node: unknown) =>
  at(node, "type") === "CallExpression" &&
  partOf(at(node, "callee"), new Set(["Date", "performance"])) === "now";
export const noRealClock: Rule = {
  create: (context) => ({
    BinaryExpression: (node) => {
      const isMeasured = isNow(at(node, "left")) || isNow(at(node, "right"));
      const isEval = /(^|\/)evals\//.test(context.filename);
      if (at(node, "operator") === "-" && isMeasured && !isEval && !hasOwnClock(context))
        context.report({
          node,
          message:
            "This measures the computer that the test runs on. Move the time with `TestClock`, and ask what was done, not how long it took. To end a test that hangs, give it a `timeout`.",
        });
    },
  }),
};

export const noReplacedModules: Rule = {
  create: (context) => ({
    CallExpression: (node) => {
      const name = String(at(node, "callee", "property", "name"));
      const from = nodesAt(node, "callee", "object")[0];
      const isMocked =
        (name === "module" && /\bmock$/.test(from ? context.sourceCode.getText(from) : "")) ||
        (/^(do)?mock$/i.test(name) && /^(vi|jest)$/.test(String(at(from, "name"))));
      if (isMocked)
        context.report({
          node,
          message:
            "A test with a module put in place of another says nothing about the real one. Give the service a layer of its own for tests with `Layer.succeed`, or start a small server that answers like the other system.",
        });
    },
  }),
};
