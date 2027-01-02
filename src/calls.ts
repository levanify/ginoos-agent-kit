/** What an agent can do through Kit: find the tools and panels of all products, call them, and read them. */
import { createHash } from "node:crypto";
import type { KitProduct, Outcome } from "@agent-access/client/effect";
import { People } from "@agent-access/client/effect";
import type { Contract } from "@miso-agent-stack/product";
import { explain, Invalid, problemText, reading } from "@miso-agent-stack/product/effect";
import { Cause, Clock, Effect, Exit, Predicate, Schema } from "effect";
import { home, homeTool, homeView, panel, recent } from "./home.ts";
import {
  type Entry,
  NOT_SHARED,
  type NotShared,
  notShared,
  type ToolResult,
  type Unanswered,
  unanswered,
  Visit,
} from "./model.ts";
import { Links } from "./references.ts";
import { Sessions } from "./session.ts";
import { about, publicTools, route, routeView } from "./tools.ts";

const list = (words: readonly string[]) => new Intl.ListFormat("en").format(words);
const failure = (text: string, unconfirmed = false): ToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
  ...(unconfirmed && { _meta: { kit: { unconfirmed } } }),
});
const denied = (reason: string) => unanswered("denied", reason);

const inputOf = <A>(schema: Schema.ConstraintDecoder<A>, onExcessProperty: "error" | "ignore") => {
  const decode = Schema.decodeUnknownEffect(schema);
  return (given: unknown) =>
    Effect.mapError(
      decode(given, { ...reading, onExcessProperty }),
      (error) => new Invalid({ message: problemText(explain(error)) }),
    );
};
const Arguments = Schema.Record(Schema.String, Schema.Unknown);
// What MCP asks can have more fields in a newer version. What a tool takes cannot.
const callIn = inputOf(
  Schema.Struct({ name: Schema.String, arguments: Schema.optionalKey(Arguments) }),
  "ignore",
);
const readIn = inputOf(Schema.Struct({ uri: Schema.String }), "ignore");
const queryIn = inputOf(
  Schema.Struct({ query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))) }),
  "error",
);
/** For what ended without an answer and without an error that we know. */
const brokenOff = (cause: Cause.Cause<unknown>) =>
  Cause.hasInterruptsOnly(cause) ? "AbortError" : "defect";

/** Tells the operator how something ended that is no call of a tool. */
const observed = Effect.fnUntraced(function* <A, E extends Unanswered | NotShared | Invalid, R>(
  event: Entry["event"],
  work: Effect.Effect<A, E, R>,
  isPartial: (answer: A) => boolean = () => false,
) {
  const { note, who } = yield* Visit;
  const connection = who.agent.id;
  const began = yield* Clock.currentTimeMillis;
  return yield* Effect.onExit(
    work,
    Effect.fnUntraced(function* (exit) {
      const ms = (yield* Clock.currentTimeMillis) - began;
      const told = Exit.isSuccess(exit)
        ? { outcome: "ok" as const, partial: isPartial(exit.value) }
        : whyOf(exit);
      yield* note({ event, connection, ms, ...told });
    }),
  );
});
const whyOf = (exit: Exit.Failure<unknown, Unanswered | NotShared | Invalid>) => {
  const error = Exit.findErrorOption(exit);
  if (error._tag === "None")
    return { outcome: "unconfirmed" as const, reason: brokenOff(exit.cause) };
  switch (error.value._tag) {
    case "Unanswered":
      return { outcome: error.value.outcome, reason: error.value.reason };
    case "NotShared":
      return { outcome: "denied" as const };
    case "Invalid":
      return { outcome: "refused" as const, reason: "wrong input" };
  }
};

export const listTools = Effect.gen(function* () {
  const visit = yield* Visit;
  const links = yield* Links;
  const { items, absent, stale } = yield* (yield* Sessions)
    .of(visit)
    .collect((service) =>
      Effect.map(service.tools, (tools) => publicTools(service.product, tools)),
    );
  const degraded = [...new Set([...absent, ...stale])];
  // The only place where a model reads that something is missing.
  const first = degraded.length
    ? {
        ...homeTool,
        description: `${homeTool.description} Not answering when this list was made: ${list(degraded)}. Some tools may be missing or cached. Check availability before acting.`,
      }
    : homeTool;
  const tools = [first, ...links.tools, ...items];
  const policy = tools
    .map((t) => [t.name, t.annotations, t._meta?.kit, t._meta?.ui, t.inputSchema] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  const capabilities = createHash("sha256")
    .update(
      JSON.stringify([visit.organization, visit.who.agent.id, policy], (key, value: unknown) =>
        (key === "description" || key === "title") && typeof value === "string" ? undefined : value,
      ),
    )
    .digest("hex");
  const partial = degraded.length > 0;
  return { tools, _meta: { partial, ...(!partial && { capabilities }) } };
}).pipe((work) => observed("tools/list", work, ({ _meta }) => _meta.partial));

export const listResources = Effect.gen(function* () {
  const visit = yield* Visit;
  const session = (yield* Sessions).of(visit);
  const { items, absent } = yield* session.collect((service) => service.resources);
  return { resources: [home, ...items], _meta: { partial: absent.length > 0 } };
}).pipe((work) => observed("resources/list", work, ({ _meta }) => _meta.partial));

export const readResource = Effect.fn("readResource")(function* (given: unknown) {
  const { uri } = yield* readIn(given);
  const work = Effect.gen(function* () {
    if (uri === home.uri) return { contents: [homeView] };
    const target = routeView(uri);
    const visit = yield* Visit;
    const session = (yield* Sessions).of(visit);
    const service = target && (yield* session.connect(target.handle));
    const contents = service && (yield* service.read(uri, target.uri));
    if (!contents) return yield* notShared();
    return { contents: contents.map(panel) };
  });
  return yield* observed("resources/read", work);
});

const openHome = Effect.fnUntraced(function* (args: unknown) {
  const visit = yield* Visit;
  const work = Effect.gen(function* () {
    const { query = "" } = yield* queryIn(args);
    const summary = yield* recent((yield* Sessions).of(visit), visit, query);
    return {
      content: [{ type: "text", text: JSON.stringify(summary) }],
      structuredContent: summary,
    };
  });
  return yield* observed("home", work, ({ structuredContent }) => structuredContent.partial);
});

/** What is known of one call until now. */
interface Progress {
  product?: KitProduct;
  /** Only a name that a product knows. Another one is something that a model wrote. */
  tool?: string;
  /** Set when the product may have got it. */
  sent?: Pick<Contract, "reads" | "retry">;
  /** A panel looks for news every few seconds. No agent did that. */
  isRefresh?: boolean;
}
type Noted = (outcome: Outcome, reason?: string) => Effect.Effect<void>;
/** Tells the operator and the admins how a call ended, once. */
const noting = Effect.fnUntraced(function* (progress: Progress) {
  const { note, who, trace } = yield* Visit;
  const people = yield* People;
  const began = yield* Clock.currentTimeMillis;
  let isNoted = false;
  const noted: Noted = Effect.fnUntraced(function* (outcome, reason) {
    if (isNoted) return;
    isNoted = true;
    const { product, tool, sent, isRefresh } = progress;
    const ms = (yield* Clock.currentTimeMillis) - began;
    yield* note({
      event: "tool",
      dispatched: sent !== undefined,
      ...(product && about(product)),
      ...(tool !== undefined && { tool }),
      connection: who.agent.id,
      outcome,
      ...(reason && { reason }),
      ms,
    });
    if (product && tool !== undefined && !isRefresh)
      yield* people.record(who, { action: tool, product: product.handle, outcome, trace, ms });
  });
  return noted;
});
/** Nothing was changed when nothing was sent, or when it only reads. */
const outcomeOf = (outcome: Unanswered["outcome"], { sent }: Progress): Outcome =>
  outcome === "unconfirmed" && (!sent || sent.reads) ? "failed" : outcome;

export const callTool = Effect.fn("callTool")(function* (given: unknown) {
  const { name, arguments: args = {} } = yield* callIn(given);
  if (name === homeTool.name) return yield* openHome(args);
  const links = yield* Links;
  const progress: Progress = {};
  const noted = yield* noting(progress);
  const isLink = links.tools.some((tool) => tool.name === name);
  const work = isLink
    ? followLink(name, args, progress, noted)
    : forward(name, args, progress, noted);
  // Whoever asked went away. A write may have happened all the same.
  return yield* Effect.onError(work, (cause) =>
    noted(outcomeOf("unconfirmed", progress), brokenOff(cause)),
  );
});

const followLink = Effect.fnUntraced(function* (
  name: string,
  args: object,
  progress: Progress,
  noted: Noted,
) {
  const visit = yield* Visit;
  const { issue, resolve } = yield* Links;
  const session = (yield* Sessions).of(visit);
  const use = name === "kit_reference" ? issue : resolve;
  let isDown = false;
  const result = yield* use(session, visit.organization, args, (product, tool) => {
    progress.product = product;
    progress.tool = tool;
    progress.sent = { reads: true, retry: "read" };
  }).pipe(
    Effect.catchTag("Unanswered", ({ outcome }) => {
      isDown = outcome === "unconfirmed";
      return Effect.undefined;
    }),
  );
  yield* noted(result ? "ok" : isDown ? "failed" : "denied", name);
  return result ?? failure(NOT_SHARED);
});

const forward = Effect.fnUntraced(function* (
  name: string,
  args: object,
  progress: Progress,
  noted: Noted,
) {
  const visit = yield* Visit;
  const session = (yield* Sessions).of(visit);
  const work = Effect.gen(function* () {
    const target = route(name);
    if (!target) return yield* denied("no such tool");
    const service = yield* session.connect(target.handle);
    if (!service) return yield* denied("no grant");
    progress.product = service.product;
    const found = yield* service.find(target.tool);
    if (!found || (target.plain && !found.panel)) return yield* denied("no such tool");
    progress.tool = target.tool;
    progress.isRefresh = !found.model && found.reads;
    if (!found.allowed) {
      yield* noted("denied", "no scope");
      return failure(
        `This connection has no permission to ${found.scope} here. The person can allow it by connecting again.`,
      );
    }
    const lacking = found.requires.filter((key) => !Object.hasOwn(args, key));
    if (lacking.length) {
      yield* noted("refused", "lacks arguments");
      return failure(`Read the current state first, then call this again with ${list(lacking)}.`);
    }
    progress.sent = found;
    const result = yield* service.call(target.tool, args);
    if (result.isError) yield* noted(isInDoubt(result) ? "unconfirmed" : "refused", codeOf(result));
    else yield* noted("ok");
    return result;
  });
  return yield* Effect.catchTag(
    work,
    "Unanswered",
    Effect.fnUntraced(function* ({ outcome, reason, message }) {
      yield* noted(outcomeOf(outcome, progress), reason);
      if (outcome === "denied") return yield* notShared();
      return outcome === "refused" ? failure(message) : failure(inDoubt(progress), true);
    }),
  );
});
/** What a model reads when a product did not answer. */
function inDoubt({ product, sent }: Progress): string {
  const its = product?.name ?? "the product";
  if (!sent)
    return `Kit could not reach ${its} just now, so this call did nothing. Try it again in a moment. The other products are not affected.`;
  if (sent.reads)
    return `${its} did not answer. This call only reads, so it is safe to try it again in a moment. The other products are not affected.`;
  return `${its} did not confirm this, so nobody knows yet whether it was done. ${sent.retry === "key" ? "Only replay the very same call with its original operation key." : "Check the current state and history before deciding whether to try again. Repeating the very same call could duplicate the write."}`;
}
const isInDoubt = ({ _meta }: ToolResult) => {
  const kit = _meta?.kit;
  return Predicate.isObject(kit) && "unconfirmed" in kit && Boolean(kit.unconfirmed);
};
/** The code at the front of a refusal, as products write it: "invalid: …" or "Refused (invalid): …". Never its words. */
function codeOf({ content }: ToolResult) {
  const [first] = content;
  if (first?.type !== "text") return undefined;
  const found = /^(?:[A-Z][a-z]+ \(([a-z_]{1,40})\)|([a-z_]{1,40})): /.exec(first.text);
  return found?.[1] ?? found?.[2];
}
