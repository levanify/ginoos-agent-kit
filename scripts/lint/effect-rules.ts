/** What the type check lets through in code on Effect, and old habits. `docs/effect.md` shows the right way. */
import {
  above,
  at,
  below,
  type Context,
  callOf,
  isFunction,
  madeFrom,
  type Node,
  namesOf,
  nodesAt,
  partOf,
  type Rule,
  stepsAfter,
  typeOf,
  withParts,
  worksOn,
} from "./tree.ts";

const GUIDE = "See docs/effect.md of miso-agent-stack.";
/** A rule about single functions of Effect. `isBad` can look closer at a use. */
const functions = (
  names: RegExp,
  message: string,
  isBad: (node: Node, context: Context, effect: ReadonlySet<string>) => boolean = () => true,
): Rule => ({
  create: (context) => {
    const effect = namesOf(context, "Effect");
    return {
      MemberExpression: (node) => {
        if (names.test(partOf(node, effect) ?? "") && isBad(node, context, effect))
          context.report({ node, message: `${message} ${GUIDE}` });
      },
    };
  },
});

const CATCHES =
  /^(catch\w*|orElse\w*|match\w*|tapError\w*|tapCause|unwrapReason|onError|mapError)$/;
/** The call of Effect that handles an error with this, as a function or as the handler itself. */
const handledBy = (node: Node, effect: ReadonlySet<string>): Node | undefined => {
  let from = node;
  let isHandler = true;
  for (const next of above(node)) {
    if (CATCHES.test(callOf(next, effect) ?? "") && from !== at(next, "callee"))
      return isHandler ? next : undefined;
    // In `Effect.catchTag(work, ...)` the work itself is no handler.
    isHandler = isFunction(next) || next.type === "ObjectExpression";
    if (next.type === "Property") isHandler = true;
    from = next;
  }
  return undefined;
};
const isDie = (name: string | undefined) => /^(die|dieSync|dieMessage)$/.test(name ?? "");
/** `(error) => Effect.die(error)`, wherever it is used later. */
const handsOn = (node: Node) => {
  const call = node.parent;
  const handler = call?.parent;
  const given = at(call, "arguments", "0", "name");
  return (
    handler?.type === "ArrowFunctionExpression" &&
    at(handler, "body") === call &&
    given !== undefined &&
    given === at(handler, "params", "0", "name")
  );
};
const IS_DATABASE = /database|sqlerror/i;
/** Whether what is caught is an error of the database, by its name or by what the name was made from. */
const isOfDatabase = (handler: Node, context: Context) =>
  nodesAt(handler, "arguments")
    .filter((each) => !isFunction(each) && callOf(each, new Set(["Effect"])) === undefined)
    .flatMap((each) => withParts(context, each))
    .some((each) => IS_DATABASE.test(context.sourceCode.getText(each)));
/**
 * `Effect.die(Cause.squash(done.cause))`, also with names between, where `done` came from the database. Whoever takes
 * such an error apart first and knows `DatabaseUnavailable` may end with a crash, because only the bugs are left then.
 */
const diesOfDatabase = (node: Node, context: Context) => {
  const [given] = nodesAt(node.parent, "arguments");
  const error = given?.type === "Identifier" ? madeFrom(context, given) : given;
  if (!error || callOf(error, namesOf(context, "Cause")) !== "squash") return false;
  const isIn = (from: Node, wanted: RegExp) =>
    withParts(context, from)
      .flatMap((part) => [...below(part)])
      .filter((each) => each.type === "Identifier")
      .flatMap((each) => [each, ...nodesAt(typeOf(context, each))])
      .some((each) => wanted.test(context.sourceCode.getText(each)));
  const around = [...above(node)].find(isFunction) ?? context.sourceCode.ast;
  return isIn(error, IS_DATABASE) && !isIn(around, /^Database(Unavailable|Busy)$/);
};

const dies = (wanted: "database" | "other", message: string): Rule => ({
  create: (context) => {
    const effect = namesOf(context, "Effect");
    const modules = namesOf(context, "Effect", "Layer", "Stream", "Sink", "Channel", "Micro");
    return {
      MemberExpression: (node) => {
        const name = partOf(node, effect);
        const handler = isDie(name) ? handledBy(node, effect) : undefined;
        const isCrash =
          handler !== undefined ||
          (isDie(name) && handsOn(node)) ||
          /^orDie/.test(partOf(node, modules) ?? "");
        const isHidden = !isCrash && wanted === "database" && isDie(name);
        if (isHidden && diesOfDatabase(node, context))
          context.report({ node, message: `${message} ${GUIDE}` });
        if (!isCrash) return;
        const kind = handler && isOfDatabase(handler, context) ? "database" : "other";
        if (kind === wanted) context.report({ node, message: `${message} ${GUIDE}` });
      },
    };
  },
});

export const noOrDie = dies(
  "other",
  "An expected error becomes a crash here. Handle it with `Effect.catchTag`, or let the caller see it in the type. If it can only be a bug of ours, say why in a comment: `oxlint-disable-next-line kit/no-or-die -- why`.",
);
export const noDatabaseDie = dies(
  "database",
  'A database that is busy for a moment looks like a bug of ours here, and nobody hears "try again". Leave the error in the type: an action answers it by itself. There is no exception.',
);
export const noDetachedWork = functions(
  /^forkDetach$/,
  "Nobody stops this work or sees its error. Use `Effect.forkScoped` in the layer of a service, or a job if it must survive a restart.",
);
const isLogged = (node: Node) =>
  nodesAt(node.parent, "arguments").some(
    (each) =>
      each.type === "ObjectExpression" &&
      nodesAt(each, "properties").some((one) => at(one, "key", "name") === "log"),
  );
export const noCatchAll = functions(
  /^(catch|catchEager|catchCause|catchDefect|orElseSucceed|option|ignore|ignoreCause)$/,
  'This hides every error, also those that come later. Name the one you mean: `Effect.catchTag("NoteNotFound", ...)`. To drop the error of a clean-up, write `Effect.ignore({ log: true })`, and for one round of a loop `Effect.ignoreCause({ log: true })`.',
  (node) => !(/^ignore/.test(String(at(node, "property", "name"))) && isLogged(node)),
);
const isCall = (node: Node) => node.parent?.type === "CallExpression";
export const noEffectPromise = functions(
  /^promise$/,
  "A rejected promise becomes a crash here. For a library use `Effect.tryPromise({ try, catch })` with an error of your own. Old code of ours is moved, or called in the runtime file.",
);

const RUN = /^run(Promise|PromiseExit|Fork|Callback)$/;
export const noRun: Rule = {
  create: (context) => {
    const effect = namesOf(context, "Effect");
    const runtime = namesOf(context, "ManagedRuntime");
    const message = `Return the Effect. It is run in one file of each package, the one of kind \`runtime\` or \`start\`. ${GUIDE}`;
    return {
      MemberExpression: (node) => {
        const isOwn = /^run(Promise|Sync|Fork|Callback)/.test(partOf(node, effect) ?? "");
        const isOfRuntime = RUN.test(String(at(node, "property", "name"))) && isCall(node);
        if (isOwn || isOfRuntime || partOf(node, runtime) === "make")
          context.report({ node, message });
      },
    };
  },
};

export const fullEffectNames: Rule = {
  create: (context) => {
    const effect = namesOf(context, "Effect");
    const isEffect = (node: unknown) =>
      at(node, "type") === "Identifier" && effect.has(String(at(node, "name")));
    const refuse = (node: Node) =>
      context.report({
        node,
        message: `Write \`Effect.name\` in full, so that people and checks see what is used. ${GUIDE}`,
      });
    return {
      VariableDeclarator: (node) => {
        if (at(node, "id", "type") === "ObjectPattern" && isEffect(at(node, "init"))) refuse(node);
      },
      MemberExpression: (node) => {
        if (isEffect(at(node, "object")) && (at(node, "computed") || at(node, "optional")))
          refuse(node);
      },
      ImportDeclaration: (node) => {
        if (
          at(node, "source", "value") === "effect/Effect" &&
          nodesAt(node, "specifiers").some((each) => each.type === "ImportSpecifier")
        )
          refuse(node);
      },
    };
  },
};

const ERRORS = new Set(["Error", "TypeError", "RangeError", "AggregateError"]);
const isError = (node: unknown) =>
  at(node, "type") === "NewExpression" && ERRORS.has(String(at(node, "callee", "name")));
export const noThrow: Rule = {
  create: (context) => {
    const effect = namesOf(context, "Effect");
    const refuse = (node: Node) =>
      context.report({
        node,
        message: `Write \`return yield* new NoteNotFound({ ... })\`, a Schema.TaggedError with a status and \`next\`. For a bug of ours: \`Effect.die(new Error("what broke"))\`. ${GUIDE}`,
      });
    return {
      ThrowStatement: refuse,
      NewExpression: (node) => {
        const isSaid = [...above(node)].slice(0, 2).some((each) => isDie(callOf(each, effect)));
        if (isError(node) && !isSaid && node.parent?.type !== "ThrowStatement") refuse(node);
      },
    };
  },
};
export const noThrowInRules: Rule = {
  create: (context) => ({
    ThrowStatement: (node) => {
      const thrown = at(node, "argument");
      if (at(thrown, "type") === "NewExpression" && !isError(thrown))
        context.report({
          node,
          message: `A rule returns what can go wrong: \`Result.fail(new NotANote({ ... }))\`. \`throw new Error()\` is only for a bug. ${GUIDE}`,
        });
    },
  }),
};

const isName = (node: unknown, names: RegExp) =>
  names.test(String(at(node, "typeName", "name") ?? at(node, "callee", "name")));
export const noPromiseLock: Rule = {
  create: (context) => {
    const check = (node: Node) => {
      const inside = nodesAt(node, "typeArguments");
      if (
        isName(node, /^(Map|WeakMap|Set|WeakSet|Record)$/) &&
        inside.some((each) =>
          [...below(each)].some(
            (one) => one.type === "TSTypeReference" && isName(one, /^Promise(Like)?$/),
          ),
        )
      )
        context.report({
          node,
          message: `For one change at a time use the \`lock\` of a transaction or \`makeLanes\` of @miso-agent-stack/product, for something that is loaded once \`Cache\`, for something that is shared and closed \`RcMap\`, and for work that must end before the program does \`FiberSet\`. ${GUIDE}`,
        });
    };
    return { NewExpression: check, TSTypeReference: check };
  },
};

/** `Result.try({ try: (): unknown => JSON.parse(text), catch })`, which says where the mistake is. */
const isTried = (node: Node) => {
  const arrow = node.parent?.parent;
  const call = arrow?.parent?.parent?.parent;
  return (
    arrow?.type === "ArrowFunctionExpression" &&
    at(arrow, "returnType", "typeAnnotation", "type") === "TSUnknownKeyword" &&
    callOf(call, new Set(["Result"])) === "try"
  );
};
export const noJsonParse: Rule = {
  create: (context) => ({
    MemberExpression: (node) => {
      if (partOf(node, new Set(["JSON"])) === "parse" && !isTried(node))
        context.report({
          node,
          message: `Decode it: \`Schema.decodeUnknownEffect(Schema.fromJsonString(Note))\`, or \`decodeUnknownResult\` in a rule. If a person has to read where the mistake is: \`Result.try({ try: (): unknown => JSON.parse(text), catch })\`, and decode that. ${GUIDE}`,
        });
    },
  }),
};

export const noClockInRules: Rule = {
  create: (context) => {
    const refuse = (node: Node) =>
      context.report({
        node,
        message: `A rule has no clock. Take the time as a value from the service, which reads \`Clock\` or \`DateTime.now\`. ${GUIDE}`,
      });
    return {
      MemberExpression: (node) => {
        if (partOf(node, new Set(["Date", "performance"])) === "now") refuse(node);
      },
      NewExpression: (node) => {
        if (at(node, "callee", "name") === "Date" && !nodesAt(node, "arguments").length)
          refuse(node);
      },
    };
  },
};

const ENDLESS = new Set(["forever", "spaced", "fixed", "windowed", "exponential", "fibonacci"]);
const GUARDS = /^(catchCause|catchDefect|ignoreCause|exit|sandbox)$/;
/** Whether something in these parts of the code is true. */
const some = (context: Context, nodes: readonly Node[], test: (node: Node) => boolean) =>
  nodes.some((node) => withParts(context, node).some((part) => [...below(part)].some(test)));
const has = (names: readonly string[]) => (node: Node) =>
  node.type === "Property" && names.includes(String(at(node, "key", "name")));

export const noDyingLoop: Rule = {
  create: (context) => {
    const effect = namesOf(context, "Effect");
    const schedule = namesOf(context, "Schedule");
    const isEndless = (node: Node) =>
      some(context, [node], (each) => ENDLESS.has(partOf(each, schedule) ?? "")) &&
      !some(context, [node], has(["times", "until", "while"])) &&
      !some(context, [node], (each) => STOPS.test(partOf(each, schedule) ?? ""));
    const isGuarded = (each: Node) => GUARDS.test(partOf(each, effect) ?? "");
    const judge = (node: Node, work: readonly Node[]) => {
      if (!some(context, work, isGuarded))
        context.report({
          node,
          message: `An unexpected error ends this loop for good, and nobody hears of it. Log what goes wrong in one round, and go on: \`round.pipe(Effect.ignoreCause({ log: true }), Effect.repeat(...))\`. ${GUIDE}`,
        });
    };
    return {
      MemberExpression: (node) => {
        if (partOf(node, effect) !== "forever") return;
        const isCalled =
          node.parent?.type === "CallExpression" && at(node.parent, "callee") === node;
        const loop = isCalled && node.parent ? node.parent : node;
        judge(loop, worksOn(loop));
      },
      CallExpression: (node) => {
        if (!/^(repeat|schedule)$/.test(callOf(node, effect) ?? "")) return;
        const given = nodesAt(node, "arguments");
        const when = given.at(-1);
        if (when && isEndless(when)) judge(node, worksOn(node));
      },
    };
  },
};

const STOPS = /^(upTo|take|recurs|during|duration|both|max|while|andThen)$/;
export const noEndlessRetry: Rule = {
  create: (context) => {
    const effect = namesOf(context, "Effect");
    const schedule = namesOf(context, "Schedule");
    return {
      CallExpression: (node) => {
        if (callOf(node, effect) !== "retry") return;
        const policy = nodesAt(node, "arguments").at(-1);
        // What comes in from another file is judged there.
        if (!policy || (policy.type === "Identifier" && withParts(context, policy).length === 1))
          return;
        const stops =
          some(context, [policy], has(["times"])) ||
          some(context, [policy], (each) => STOPS.test(partOf(each, schedule) ?? "")) ||
          stepsAfter(node).some((each) => /^timeout/.test(callOf(each, effect) ?? ""));
        if (!stops)
          context.report({
            node,
            message: `This never gives up. Say how often: \`Effect.retry({ times: 4, schedule })\`, or how long: \`Schedule.upTo\`, or a later \`Effect.timeout\`. ${GUIDE}`,
          });
      },
    };
  },
};

const REPLACES = /^(mapError|catch|catchCause|orElse)$/;
const TRIES = /^(try|tryPromise)$/;
/** What a function gives back at once. */
const given = (handler: Node): readonly Node[] =>
  nodesAt(handler, "body").flatMap((body) => {
    if (body.type !== "BlockStatement") return [body];
    const last = nodesAt(body, "body").at(-1);
    return last?.type === "ReturnStatement" ? nodesAt(last, "argument") : [];
  });
export const keepCause: Rule = {
  create: (context) => {
    const effect = namesOf(context, "Effect");
    const judge = (handler: Node | undefined) => {
      if (!handler || !isFunction(handler) || nodesAt(handler, "params").length) return;
      const made = given(handler).map((each) =>
        callOf(each, effect) === "fail" ? (nodesAt(each, "arguments")[0] ?? each) : each,
      );
      for (const node of made)
        if (node.type === "NewExpression")
          context.report({
            node,
            message: `The first error is lost here, and the log says only that something failed. Take it and keep it: \`(cause) => new Unavailable({ ..., cause })\`, or log it before with \`Effect.tapError\`. ${GUIDE}`,
          });
    };
    return {
      CallExpression: (node) => {
        const name = callOf(node, effect) ?? "";
        const last = nodesAt(node, "arguments").at(-1);
        const before = worksOn(node).at(-1);
        if (REPLACES.test(name) && !/^tap(Error|Cause)/.test(callOf(before, effect) ?? ""))
          judge(last);
        if (TRIES.test(name))
          for (const each of nodesAt(last, "properties"))
            if (at(each, "key", "name") === "catch") judge(nodesAt(each, "value")[0]);
      },
    };
  },
};
