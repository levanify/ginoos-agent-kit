/** What makes a test slow, or true by luck. */
import {
  above,
  at,
  below,
  callOf,
  type Context,
  isFunction,
  type Node,
  nodesAt,
  partOf,
  type Rule,
} from "./tree.ts";

const VI = new Set(["vi"]);
/**
 * Where the tests move the time by themselves, so that nothing waits for the computer or measures it: the test that
 * calls `vi.useFakeTimers`, or all that stand beside its `beforeEach`. `part` is what has to be moved there.
 */
const clockOf = (context: Context, part: "Date" | "setTimeout") => {
  const { sourceCode } = context;
  const around = (node: Node, word: RegExp) =>
    [...above(node)].find(
      (each) =>
        each.type === "CallExpression" &&
        word.test(sourceCode.getText(nodesAt(each, "callee")[0])) &&
        nodesAt(each, "arguments").some(isFunction),
    );
  const moves = (call: Node) => {
    const chosen = nodesAt(call, "arguments", "0", "properties").find(
      (each) => at(each, "key", "name") === "toFake",
    );
    const names = nodesAt(chosen, "value", "elements").map((each) => at(each, "value"));
    return !chosen || names.includes(part);
  };
  const places = /\bvi\.useFakeTimers\(/.test(sourceCode.getText())
    ? [...below(sourceCode.ast)]
        .filter((node) => callOf(node, VI) === "useFakeTimers" && moves(node))
        .map(
          (node) => around(node, /^(test|it)\b/) ?? around(node, /^describe\b/) ?? sourceCode.ast,
        )
    : [];
  // A helper beside the tests belongs to those that have a clock, as long as any has.
  return (node: Node) =>
    places.length > 0 &&
    (!around(node, /^(test|it|describe)\b/) ||
      [...above(node)].some((each) => places.includes(each)));
};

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
/** The only call of a function that does nothing else. */
const onlyCall = (node: Node | undefined) => {
  const body = nodesAt(node, "body")[0];
  const lines = nodesAt(body, "body");
  return body?.type === "BlockStatement" && lines.length === 1
    ? nodesAt(lines[0], "expression")[0]
    : body;
};
/** `new Promise((done) => setTimeout(done, 200))`, also with `() => done("late")`. What only rejects is a deadline. */
const isPause = (node: Node) => {
  const handler = nodesAt(node, "arguments")[0];
  const done = at(handler, "params", "0", "name");
  const call = onlyCall(handler);
  const later = nodesAt(call, "arguments")[0];
  return (
    at(node, "callee", "name") === "Promise" &&
    at(call, "callee", "name") === "setTimeout" &&
    done !== undefined &&
    (at(later, "name") === done || at(onlyCall(later), "callee", "name") === done)
  );
};
export const noRealWait: Rule = {
  create: (context) => {
    const names = pauses(nodesAt(context.sourceCode.ast, "body"));
    const isMoved = clockOf(context, "setTimeout");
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
        if (isPause(node) && !isMoved(node)) judge(node);
      },
    };
  },
};

/** `while (Date.now() - began < 5000)` looks again until it is late. */
const isInLoopTest = (node: Node) =>
  [node, ...above(node)].some(
    (each) => each.parent && isLoop(each.parent) && at(each.parent, "test") === each,
  );
const isNow = (node: unknown) =>
  at(node, "type") === "CallExpression" &&
  partOf(at(node, "callee"), new Set(["Date", "performance"])) === "now";
export const noRealClock: Rule = {
  create: (context) => {
    const isMoved = clockOf(context, "Date");
    return {
      BinaryExpression: (node) => {
        const isMeasured = isNow(at(node, "left")) || isNow(at(node, "right"));
        const isEval = /(^|\/)evals\//.test(context.filename);
        if (
          at(node, "operator") === "-" &&
          isMeasured &&
          !isEval &&
          !isInLoopTest(node) &&
          !isMoved(node)
        )
          context.report({
            node,
            message:
              "This measures the computer that the test runs on. Move the time with `TestClock`, and ask what was done, not how long it took. To end a test that hangs, give it a `timeout`.",
          });
      },
    };
  },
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
