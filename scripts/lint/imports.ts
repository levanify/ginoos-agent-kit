/** What code of one kind may not take from outside. The kind comes from the map in standard.json. */
import { at, type Node, nodesAt, type Rule } from "./tree.ts";

const GUIDE = "See docs/effect.md of miso-agent-stack.";
const OLD_LIBRARIES =
  /^(zod|hono|@hono\/[\w-]+|@modelcontextprotocol\/(sdk|server|node|hono|express))(\/|$)/;
const DRAWS = /^hono\/(jsx|html|css)(\/|$)/;
const UNSTABLE =
  /^@effect\/|^effect\/(ai|chat|cli|cluster|crypto|devtools|eventlog|graphql|http|http-api|jose|net|observability|persistence|process|protobuf|reactivity|rpc|schema|socket|sql|testing|ui|workers|workflow)(\/|$)/;
const PLATFORM = /^@effect\/platform-(node|bun)(\/|$)/;
/** What a process needs to start. */
const PROCESS = /(^|\/)(Node|Bun)(Runtime|Services)$/;
const OUTSIDE =
  /^(node:)?(fs|child_process|cluster|dgram|dns|http|http2|https|net|readline|sqlite|timers|tls|worker_threads)(\/|$)|^(pg|postgres|@electric-sql\/pglite)(\/|$)|^bun:sqlite$/;
/** The modules of Effect that do something, and are not data. */
const RUNS =
  /^(Effect|Layer|LayerMap|Context|ManagedRuntime|Runtime|Scope|Fiber\w*|Stream|Sink|Channel|Schedule|Queue|PubSub|Deferred|Ref|SubscriptionRef|SynchronizedRef|Semaphore|Latch|Cache|ScopedCache|RcMap|RcRef|Pool|Clock|Random|Console|Config|ConfigProvider|Logger|Tracer|Metric)$/;
/** Kinds that talk to nobody themselves. */
const CORE: Readonly<Record<string, string>> = {
  rules: "This is a rule: a plain function that gets values and returns values.",
  data: "Data types use nothing else of the product.",
  actions: "An action calls services.",
  pages: "A page runs in a browser.",
  views: "A view only draws what it is given.",
};
const OPEN = new Set(["start", "runtime"]);

export interface About {
  /** Empty for a file without a line in the map. */
  readonly kind: string;
  /** The one edge file of a product that may not use `@miso-agent-stack/product`. */
  readonly isOwnEdge?: boolean;
  /** The shared packages wrap the unstable parts of Effect for everyone. */
  readonly isShared?: boolean;
}
/** What is wrong with one import, in words. */
export const wrongWith = (
  { kind, isOwnEdge = false, isShared = false }: About,
  wanted: string,
  names: readonly string[],
): readonly string[] => {
  const found: string[] = [];
  const inCode = !OPEN.has(kind) && kind !== "pages" && kind !== "views";
  if (OLD_LIBRARIES.test(wanted) && !(kind === "views" && DRAWS.test(wanted)))
    found.push(
      `Do not use ${wanted}. Schemas are \`Schema\` of effect, and tools and routes are made from an \`action\` of @miso-agent-stack/product.`,
    );
  const isForPages =
    kind === "pages" && /^(effect\/reactivity|@effect\/atom-react)(\/|$)/.test(wanted);
  const isForEdge = isOwnEdge && /^(effect\/http|@effect\/platform-node)(\/|$)/.test(wanted);
  const isForStart =
    OPEN.has(kind) &&
    PLATFORM.test(wanted) &&
    (PROCESS.test(wanted) || (names.length > 0 && names.every((name) => PROCESS.test(name))));
  if (UNSTABLE.test(wanted) && !isShared && !isForPages && !isForEdge && !isForStart)
    found.push(
      `${wanted} is unstable, and only the shared packages use it. Take what you need from @miso-agent-stack/product, @miso-agent-stack/database or @agent-access/client. If it is missing there, add it there.`,
    );
  const why = CORE[kind];
  const isStore =
    /^@miso-agent-stack\/database(\/|$)/.test(wanted) &&
    names.some((name) => /^(Database|Files|Jobs|openDatabase)$/.test(name));
  if (why && (OUTSIDE.test(wanted) || isStore))
    found.push(`${why} ${wanted} belongs in a service. AGENTS.md says where they are.`);
  const parts = [wanted.replace(/^effect\/?/, ""), ...names];
  const isRun =
    /^@effect\//.test(wanted) ||
    (/^effect(\/|$)/.test(wanted) && parts.some((name) => RUNS.test(name)));
  if (kind === "rules" && isRun)
    found.push(
      "A rule is a plain function without Effect. Take only `Schema`, `Result` and other data from it. Return the value, or a `Result` if something can go wrong.",
    );
  if (inCode && /^@miso-agent-stack\/product\/effect/.test(wanted) && names.includes("bridge"))
    found.push("Return the Effect. Only the file of kind `runtime` has a `bridge` to promises.");
  if (kind !== "settings" && /^(node:)?process$/.test(wanted) && names.includes("env"))
    found.push("Read it with `Config` in the file of kind `settings`.");
  return found;
};

export const imports: Rule = {
  meta: {
    schema: [
      {
        type: "object",
        properties: {
          kind: { type: "string" },
          isOwnEdge: { type: "boolean" },
          isShared: { type: "boolean" },
        },
        additionalProperties: false,
      },
    ],
  },
  create: (context) => {
    const given = context.options[0];
    const about = {
      kind: String(at(given, "kind") ?? ""),
      isOwnEdge: at(given, "isOwnEdge") === true,
      isShared: at(given, "isShared") === true,
    };
    const judge = (node: Node) => {
      const wanted = at(node, "source", "value");
      if (typeof wanted !== "string") return;
      const names = nodesAt(node, "specifiers").map((each) =>
        String(at(each, "imported", "name") ?? at(each, "local", "name")),
      );
      for (const message of wrongWith(about, wanted, names))
        context.report({ node, message: `${message} ${GUIDE}` });
    };
    return {
      ImportDeclaration: judge,
      ExportNamedDeclaration: judge,
      ExportAllDeclaration: judge,
      ImportExpression: judge,
    };
  },
};
