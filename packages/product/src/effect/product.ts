/** A product: its actions, and how it speaks. Every door is made from it. */
import { Cause, Clock, Context, Effect, Exit, Result } from "effect";
import type { KitTool } from "../contract.ts";
import type { About, Action, Part, Reply, WrongInput } from "./action.ts";
import {
  Invalid,
  isRefusal,
  NotAllowed,
  type Refusal,
  type Respond,
  sayRefusal,
  TooLarge,
} from "./errors.ts";
import { type Problem, problemText } from "./explain.ts";
import { inputJsonSchema } from "./json-schema.ts";
import { logDefect } from "./logs.ts";

/** `unconfirmed`: a write broke off, and part of it may be saved. */
export type Outcome = "ok" | "denied" | "refused" | "failed" | "unconfirmed";
/** What Agent Access hears of one call. */
export interface Done {
  readonly action: string;
  readonly outcome: Outcome;
  readonly trace: string | null;
  readonly item: string | undefined;
  readonly ms: number;
}
/** Who came in through a door. Agent Access gives it. */
export interface Entered<S> {
  readonly scopes: readonly string[];
  /** What the call works with, among them the caller. */
  readonly services: Context.Context<S>;
  /** Hears of each call. Only for agents. The answer waits for it, so it sends later. */
  readonly record?: ((done: Done) => Effect.Effect<void>) | undefined;
}

export interface Tool {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly inputSchema: { readonly type: "object"; readonly [key: string]: unknown };
  readonly outputSchema?: Readonly<Record<string, unknown>>;
  readonly annotations: Readonly<Record<string, unknown>>;
  readonly execution?: Readonly<Record<string, unknown>>;
  readonly _meta?: Readonly<Record<string, unknown>>;
}
export interface ToolResult {
  readonly content: readonly Part[];
  readonly structuredContent?: Readonly<Record<string, unknown>>;
  readonly isError?: true;
  readonly _meta?: Readonly<Record<string, unknown>>;
}
export interface Resource {
  readonly uri: string;
  readonly name: string;
  readonly mimeType?: string;
  readonly [key: string]: unknown;
}

/** A page that a chat app shows, as `resources/list` and `resources/read` give it. */
export interface Panel {
  readonly resource: Resource;
  readonly contents: { readonly uri: string; readonly [key: string]: unknown };
}

/** How a product says no. Each one keeps the form that its callers know. */
export interface Refusals {
  /** Wrong input. */
  readonly invalid: (problems: readonly Problem[]) => Refusal;
  /** The connection lacks the scope. */
  readonly scope: (action: About) => Refusal;
  readonly tooLarge: Refusal;
  /** The body is no JSON object. */
  readonly notJson: Refusal;
  /**
   * What the outside hears of a mistake of ours. The log has the rest, with a short reference: write `{reference}` into
   * the message or into `next`, and whoever asks about it can quote it.
   */
  readonly broken: Refusal;
  /** Left out: a protocol error. */
  readonly unknownTool?: (name: string) => Refusal;
  /** The body of an HTTP answer. */
  readonly json: (refusal: Refusal) => object;
  readonly tool: (refusal: Refusal, action?: About) => ToolResult;
}
/** A change that broke off can be saved all the same, or a part of it. A server that stopped says `stopped`. */
const isInDoubt = ({ status, code }: { status: number; code?: string }, action?: About) =>
  action?.scope === "write" && (status === 500 || code === "stopped");
/**
 * `Refused (code): message`. Only the request was wrong at 400 and 409, so a panel keeps what it shows. With the action,
 * it also marks a change of which nobody knows whether it was done.
 */
export const refusedTool = (refusal: Refusal, action?: About): ToolResult => {
  const { status } = refusal;
  const isRequest = status === 400 || status === 409;
  return {
    isError: true,
    content: [{ type: "text", text: `Refused (${refusal.code}): ${sayRefusal(refusal)}` }],
    ...(isRequest && { _meta: { kit: { refused: "request" } } }),
    ...(isInDoubt(refusal, action) && { _meta: { kit: { unconfirmed: true } } }),
  };
};
export const usualRefusals: Refusals = {
  invalid: (problems) => new Invalid({ message: problemText(problems) }),
  scope: ({ scope }) =>
    new NotAllowed({
      message: `This connection needs ${scope} access.`,
      next: "Connect it again to allow it.",
    }),
  tooLarge: new TooLarge({ message: "This is too long." }),
  notJson: new Invalid({ message: "Send a JSON object." }),
  broken: {
    _tag: "Broken",
    status: 500,
    code: "internal",
    message: "Something went wrong here, and it is not known whether anything was saved.",
    next: "Look at what is there before you try again. If you ask somebody about this, quote {reference}.",
  },
  json: (refusal) => ({ error: { code: refusal.code, message: sayRefusal(refusal) } }),
  tool: refusedTool,
};

/** A value, or an effect that works it out from who calls. */
export type Told<A, R, E = never> = A | Effect.Effect<A, E, R>;
export const told = <A, R, E = never>(value: Told<A, R, E>): Effect.Effect<A, E, R> =>
  Effect.isEffect(value) ? value : Effect.succeed(value);

type Params = Readonly<Record<string, unknown>>;
type AnyAction = Action<unknown>;
/** What a definition says about itself, beyond its actions. Each `R…` is what that part needs. */
export interface ProductAbout<
  Actions extends readonly AnyAction[] = readonly AnyAction[],
  RTitle = unknown,
  RInstructions = unknown,
  RResources = unknown,
  RPrompts = unknown,
  RMethods = unknown,
  ROffers = unknown,
> {
  /** As MCP says it, such as `agent-notes`. */
  readonly name: string;
  readonly title?: Told<string, RTitle>;
  readonly version: string;
  readonly instructions?: Told<string, RInstructions>;
  readonly actions: Actions;
  /** From `panelPage`, or a page of your own. Actions with `opensPanel` open it. Who has none of them does not find it. */
  readonly panel?: Panel;
  /** More than the panel. `read` gets every address that is not the panel's. */
  readonly resources?: {
    readonly list: Told<readonly Resource[], RResources>;
    readonly read: (
      uri: string,
    ) => Effect.Effect<{ readonly contents: readonly object[] }, Refusal, RResources>;
    readonly templates?: readonly object[];
  };
  readonly prompts?: {
    readonly list: Told<readonly object[], RPrompts>;
    readonly get: (name: string, input: Params) => Effect.Effect<object, Refusal, RPrompts>;
  };
  /** Methods of MCP beyond these, such as those of an extension, and what the server says that it can. */
  readonly methods?: Readonly<
    Record<string, (params: Params) => Effect.Effect<object, Refusal, RMethods>>
  >;
  readonly capabilities?: Params;
  readonly refusals?: Partial<Refusals>;
  /**
   * Whether this caller finds the tool in the list. Left out: whether the connection has the scope. If it cannot be
   * found out, the refusal is the answer to the whole list.
   */
  readonly offers?: (
    action: AnyAction,
    scopes: readonly string[],
  ) => Told<boolean, ROffers, Refusal>;
  /** Whether this caller may call it at all. Left out: whether the connection has the scope. */
  readonly allows?: (action: AnyAction, scopes: readonly string[]) => boolean;
  /** The ID of what a call was about, from what was asked and answered. Never what somebody wrote. */
  readonly item?: (given: unknown, data: unknown) => string | undefined;
  /**
   * What Agent Access hears of a refusal with this status. Left out: `failed` from 500 on, else `refused`.
   * Without an action it was a route that is none.
   */
  readonly outcomeOf?: (status: number, action?: AnyAction) => Outcome;
  /** The last word on how a tool looks: a prefix, or fields that only this product has. */
  readonly tool?: (made: Tool, action: AnyAction) => Tool;
  /** The last word on the result of a tool. */
  readonly result?: (made: ToolResult, reply: Reply<unknown>, action: AnyAction) => ToolResult;
}
export interface Product<R, Name extends string = string> extends Omit<
  ProductAbout<readonly Action<R, Name>[], R, R, R, R, R, R>,
  "tool" | "refusals"
> {
  readonly refusals: Refusals;
  /** Each action with its tool, except those that are only for HTTP. */
  readonly tools: readonly { readonly tool: Tool; readonly action: Action<R> }[];
  readonly allows: NonNullable<ProductAbout["allows"]>;
}
type NeedOf<One> = One extends Action<infer R> ? R : never;
type NameOf<One> = One extends Action<unknown, infer Name> ? Name : never;
const has = ({ scope }: About, scopes: readonly string[]) => scopes.includes(scope);

export function product<
  const Actions extends readonly AnyAction[],
  RTitle = never,
  RInstructions = never,
  RResources = never,
  RPrompts = never,
  RMethods = never,
  ROffers = never,
>(
  about: ProductAbout<Actions, RTitle, RInstructions, RResources, RPrompts, RMethods, ROffers>,
): Product<
  NeedOf<Actions[number]> | RTitle | RInstructions | RResources | RPrompts | RMethods | ROffers,
  NameOf<Actions[number]>
> {
  type One = Action<NeedOf<Actions[number]>, NameOf<Actions[number]>>;
  const { tool: dress, ...rest } = about;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- an action needs what `NeedOf` reads from its type
  const actions = rest.actions as readonly AnyAction[] as readonly One[];
  const names = new Set<string>();
  let tools: readonly { readonly tool: Tool; readonly action: One }[] | undefined;
  for (const { name } of actions) {
    if (names.has(name)) throw new Error(`Two actions are called ${name}.`);
    names.add(name);
  }
  return {
    ...rest,
    actions,
    refusals: { ...usualRefusals, ...about.refusals },
    allows: about.allows ?? has,
    get tools() {
      tools ??= actions
        .filter((action) => action.tool !== false)
        .map((action) => {
          const made = toolOf(action, rest.panel);
          return { action, tool: dress?.(made, action) ?? made };
        });
      return tools;
    },
  };
}

function toolOf(action: Action<unknown>, panel: Panel | undefined): Tool {
  const { name, title, description, scope, kit, answer } = action;
  const ui = {
    ...(action.opensPanel && panel && { resourceUri: panel.resource.uri }),
    ...(action.hidden && { visibility: ["app"] }),
  };
  const contract: KitTool | undefined = kit === false ? undefined : { v: 1, scope, ...kit };
  const _meta = {
    ...(contract && { kit: contract }),
    ...(Object.keys(ui).length && { ui }),
  };
  return {
    name,
    ...(title !== undefined && { title }),
    description,
    inputSchema: { ...action.inputSchema, type: "object" },
    ...(action.announced && { outputSchema: inputJsonSchema(answer) }),
    annotations: {
      readOnlyHint: scope === "read",
      destructiveHint: action.destructive ?? false,
      ...(action.idempotent !== undefined && { idempotentHint: action.idempotent }),
      openWorldHint: false,
    },
    ...(Object.keys(_meta).length && { _meta }),
  };
}

const Subject = Context.Reference<{ id?: string } | undefined>(
  "@miso-agent-stack/product/Subject",
  {
    defaultValue: () => undefined,
  },
);
/** For the report of this call: the ID of what it is about, once `run` knows it. It counts also if the call then fails. */
export const isAbout = (id: string): Effect.Effect<void> =>
  Effect.map(Subject, (subject) => {
    if (subject) subject.id = id;
  });

/**
 * Runs an action for whoever came in, and tells Agent Access when an agent did it, however it ended. Every door
 * calls this. A failure is a refusal that can be said as it is.
 */
export const perform = Effect.fnUntraced(function* <R, S>(
  product: Product<R>,
  action: Action<R>,
  entered: Entered<S>,
  given: unknown,
  trace: string | null,
): Effect.fn.Return<Reply<unknown>, Refusal, Exclude<R, S>> {
  const { refusals, allows, item } = product;
  const started = yield* Clock.currentTimeNanos;
  const work: Effect.Effect<Reply<unknown>, Refusal | WrongInput, R> = allows(
    action,
    entered.scopes,
  )
    ? action.run(given)
    : Effect.fail(refusals.scope(action));
  const subject: { id?: string } = {};
  const exit = yield* Effect.exit(
    Effect.provideContext(work, entered.services).pipe(Effect.provideService(Subject, subject)),
  );
  const result = yield* resultOf(exit, refusals, action.name, trace);
  // The panel looks for news by itself. That is nothing that the agent did.
  if (!(action.hidden && action.scope === "read")) {
    const reply = Result.isSuccess(result) ? result.success : undefined;
    const about = reply?.extras.item ?? subject.id ?? item?.(given, reply?.data);
    const status = Result.isFailure(result) ? result.failure.status : 200;
    const named = { action: action.name, trace, item: about };
    yield* report(product, entered, started, status, named, action);
  }
  return yield* Effect.fromResult(result);
});
type Named = Pick<Done, "action" | "trace" | "item">;
const report = Effect.fnUntraced(function* (
  { outcomeOf = usualOutcome }: Pick<Product<never>, "outcomeOf">,
  { record }: Pick<Entered<never>, "record">,
  started: bigint,
  status: number,
  named: Named,
  action?: AnyAction,
) {
  if (!record) return;
  const ms = Number((yield* Clock.currentTimeNanos) - started) / 1e6;
  yield* record({ ...named, outcome: status < 400 ? "ok" : outcomeOf(status, action), ms });
});
const usualOutcome = (status: number): Outcome => (status >= 500 ? "failed" : "refused");
/** For a route that is no action, such as an upload: Agent Access hears of it in the same way. */
export const recorded = Effect.fnUntraced(function* <R, S, E extends Refusal | Respond, RWork>(
  product: Product<R>,
  entered: Entered<S>,
  named: Named,
  work: Effect.Effect<Response, E, RWork>,
): Effect.fn.Return<Response, E, Exclude<RWork, S>> {
  const started = yield* Clock.currentTimeNanos;
  const exit = yield* Effect.exit(Effect.provideContext(work, entered.services));
  const error = failureOf(exit);
  const response = Exit.isSuccess(exit)
    ? exit.value
    : isRespond(error)
      ? error.response
      : undefined;
  const status = response?.status ?? (isRefusal(error) ? error.status : 500);
  yield* report(product, entered, started, status, named);
  return yield* exit;
});

const failureOf = <E>(exit: Exit.Exit<unknown, E>): E | undefined => {
  if (Exit.isSuccess(exit)) return undefined;
  const found = Cause.findErrorOption(exit.cause);
  return found._tag === "Some" ? found.value : undefined;
};
const resultOf = Effect.fnUntraced(function* <A>(
  exit: Exit.Exit<A, Refusal | WrongInput>,
  refusals: Refusals,
  name: string,
  trace: string | null,
): Effect.fn.Return<Result.Result<A, Refusal>> {
  if (Exit.isSuccess(exit)) return Result.succeed(exit.value);
  const error = failureOf(exit);
  // A refusal may have a field `problems` of its own.
  if (error && isRefusal(error)) return Result.fail(error);
  if (error) return Result.fail(refusals.invalid(error.problems));
  // The server stops, or who asked went away. That is no mistake of ours.
  if (Cause.hasInterruptsOnly(exit.cause)) return Result.fail(quoting(refusals.broken, undefined));
  const reference = yield* logDefect(name, exit.cause, trace);
  return Result.fail(quoting(refusals.broken, reference));
});

const PLACE = / ?[^.]*\{reference\}[^.]*\.?/;
/** Puts the reference where the words of the product have a place for it. Words without one stay the same object. */
function quoting(broken: Refusal, reference: string | undefined): Refusal {
  const { message, next } = broken;
  if (!PLACE.test(message) && !PLACE.test(next ?? "")) return broken;
  const say = (text: string) =>
    reference === undefined
      ? text.replace(PLACE, "").trim()
      : text.replaceAll("{reference}", reference);
  // Still of the class that the product gave it.
  const own = Object.getOwnPropertyDescriptors({
    ...{ message: say(message) || "That was stopped.", reference },
    ...(next !== undefined && { next: say(next) }),
  });
  const all = { ...Object.getOwnPropertyDescriptors(broken), ...own };
  const quoted: unknown = Object.create(Reflect.getPrototypeOf(broken), all);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- it has the class and all fields of `broken`
  return quoted as Refusal;
}

export const isRespond = (error: unknown): error is Respond =>
  typeof error === "object" && error !== null && "_tag" in error && error._tag === "Respond";
/** Turns whatever a handler ended with into what the outside may know. */
export const outside = (
  cause: Cause.Cause<unknown>,
  { broken }: Refusals,
  where: string,
  trace: string | null,
): Effect.Effect<Refusal | Respond> => {
  const error = Cause.findErrorOption(cause);
  if (error._tag === "Some" && (isRespond(error.value) || isRefusal(error.value)))
    return Effect.succeed(error.value);
  // Who asked went away. That is no mistake of ours, and nobody reads the answer.
  if (Cause.hasInterruptsOnly(cause)) return Effect.succeed(quoting(broken, undefined));
  return Effect.map(logDefect(where, cause, trace), (reference) => quoting(broken, reference));
};
