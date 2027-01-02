/**
 * MCP without sessions: every message stands on its own, so any instance of a server can answer it. Effect's own
 * server keeps a session in memory for each protocol before 2026-07-28, and Miso Agent Stack and many clients call
 * without one. Over HTTP and over standard input it is the same code.
 */
import { type Cause, Effect, Exit, Schema } from "effect";
import type { Action, Reply } from "./action.ts";
import type { Refusal } from "./errors.ts";
import { isRecord } from "./fields.ts";
import {
  type Entered,
  isRespond,
  outside,
  type Product,
  perform,
  type ToolResult,
  told,
} from "./product.ts";
import { IfCut } from "./underway.ts";

type Json = Readonly<Record<string, unknown>>;
type Id = string | number;

/** Newest first. Clients of these begin with `initialize`. */
const EARLIER = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05", "2024-10-07"] as const;
/** Its requests say by themselves what a client can. */
const NEWEST = "2026-07-28";
const VERSION = "io.modelcontextprotocol/protocolVersion";
const CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const SERVER = "io.modelcontextprotocol/serverInfo";

const PARSE = -32700;
const INVALID_REQUEST = -32600;
const NO_METHOD = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL = -32603;
const TRANSPORT = -32000;
const HEADERS_DISAGREE = -32020;
const UNSUPPORTED = -32022;

/** An error of the protocol, and not an answer of a tool. */
class Wrong extends Schema.TaggedError<Wrong, { readonly brand: unique symbol }>()("Wrong", {
  code: Schema.Finite,
  message: Schema.String,
  data: Schema.optionalKey(Schema.Unknown),
}) {}

interface Message {
  readonly method: string;
  readonly params: Json;
  /** A message without one wants no answer. */
  readonly id: Id | undefined;
}
const isId = (value: unknown): value is Id =>
  typeof value === "string" || Number.isSafeInteger(value);
/** Nothing for what is no request, such as an answer that nobody asked for. */
function messageOf(value: unknown): Message | "ignored" | "wrong" {
  if (!isRecord(value) || value.jsonrpc !== "2.0") return "wrong";
  if (!("method" in value)) return "result" in value || "error" in value ? "ignored" : "wrong";
  const { method, params = {}, id } = value;
  if (typeof method !== "string" || !isRecord(params)) return "wrong";
  if (id !== undefined && !isId(id)) return "wrong";
  return { method, params, id };
}
const metaOf = ({ params }: Message): Json => (isRecord(params._meta) ? params._meta : {});

/** Everything that one message needs. */
interface Asked<R, S> {
  readonly product: Product<R>;
  readonly entered: Entered<S>;
  readonly trace: string | null;
}

const serverInfo = Effect.fnUntraced(function* <R>({ name, title, version }: Product<R>) {
  return { name, ...(title !== undefined && { title: yield* told(title) }), version };
});
const abilities = <R>({ tools, panel, resources, prompts, capabilities }: Product<R>) => ({
  ...(tools.length && { tools: {} }),
  ...((panel || resources) && { resources: {} }),
  ...(prompts && { prompts: {} }),
  ...capabilities,
});
const introduction = Effect.fnUntraced(function* <R>(product: Product<R>) {
  const { instructions } = product;
  return {
    capabilities: abilities(product),
    ...(instructions !== undefined && { instructions: yield* told(instructions) }),
  };
});

function resultOf<R>(product: Product<R>, action: Action<R>, reply: Reply<unknown>): ToolResult {
  const { data, extras } = reply;
  const { items, writable, meta, content, structured = data } = extras;
  const { kit, ...others } = meta ?? {};
  const forKit = {
    ...(items && { items }),
    ...(writable !== undefined && { writable }),
    ...(isRecord(kit) && kit),
  };
  const _meta = { ...(Object.keys(forKit).length && { kit: forKit }), ...others };
  const made: ToolResult = {
    ...(isRecord(structured) && { structuredContent: { ...structured } }),
    content: content ?? [{ type: "text", text: JSON.stringify(data) }],
    ...(Object.keys(_meta).length && { _meta }),
  };
  return product.result?.(made, reply, action) ?? made;
}

/** The tools that this caller finds. */
const offeredTo = <R, S>({
  product,
  entered: { scopes },
}: Pick<Asked<R, S>, "product" | "entered">) =>
  Effect.filter(product.tools, ({ action }) =>
    told<boolean, R, Refusal>(product.offers?.(action, scopes) ?? scopes.includes(action.scope)),
  );

/** What a method answers. Lists of a server do not change while it runs, and belong to who asked. */
const answerTo = Effect.fnUntraced(function* <R, S>(
  { product, entered, trace }: Asked<R, S>,
  { method, params }: Message,
  isNewest: boolean,
): Effect.fn.Return<Json, Wrong | Refusal, R> {
  const { panel, resources, prompts, refusals, tools } = product;
  const textOf = (field: string) => {
    const text = params[field];
    if (typeof text === "string") return Effect.succeed(text);
    return new Wrong({
      code: INVALID_PARAMS,
      message: `Invalid ${method} request: params.${field} must be a string`,
    });
  };
  const kept = isNewest ? { ttlMs: 0, cacheScope: "private" } : {};
  // Every object has things such as `toString`, and those are no methods.
  const own = Object.hasOwn(product.methods ?? {}, method) && product.methods?.[method];
  if (own) return { ...kept, ...(yield* own(params)) };
  switch (method) {
    case "initialize": {
      if (isNewest) break;
      const asked = yield* textOf("protocolVersion");
      const protocolVersion = EARLIER.find((each) => each === asked) ?? EARLIER[0];
      const about = yield* introduction(product);
      return { protocolVersion, serverInfo: yield* serverInfo(product), ...about };
    }
    case "server/discover": {
      if (!isNewest) break;
      return { supportedVersions: [NEWEST], ...(yield* introduction(product)), ...kept };
    }
    case "ping":
      if (isNewest) break;
      return {};
    case "tools/list": {
      const offered = yield* offeredTo({ product, entered });
      return { tools: offered.map(({ tool }) => tool), ...kept };
    }
    case "tools/call": {
      const name = yield* textOf("name");
      const found = tools.find(({ tool }) => tool.name === name);
      if (!found) {
        if (refusals.unknownTool) return { ...refusals.tool(refusals.unknownTool(name)) };
        return yield* new Wrong({ code: INVALID_PARAMS, message: "There is no such tool." });
      }
      const { action } = found;
      return yield* perform(product, action, entered, params.arguments ?? {}, trace).pipe(
        Effect.match({
          onSuccess: (reply): Json => ({ ...resultOf(product, action, reply) }),
          onFailure: (refusal): Json => ({ ...refusals.tool(refusal, action) }),
        }),
        // `perform` gave it who calls already.
        (work) => work as Effect.Effect<Json, never, R>,
      );
    }
    case "resources/list": {
      if (!panel && !resources) break;
      const more = resources ? yield* told(resources.list) : [];
      const isOpened =
        panel && (yield* offeredTo({ product, entered })).some(({ action }) => action.opensPanel);
      return { resources: [...(isOpened ? [panel.resource] : []), ...more], ...kept };
    }
    case "resources/templates/list": {
      if (!panel && !resources) break;
      return { resourceTemplates: resources?.templates ?? [], ...kept };
    }
    case "resources/read": {
      if (!panel && !resources) break;
      const uri = yield* textOf("uri");
      if (uri === panel?.resource.uri) return { contents: [panel.contents], ...kept };
      if (resources) return { ...(yield* resources.read(uri)), ...kept };
      return yield* new Wrong({ code: INVALID_PARAMS, message: "There is no such resource." });
    }
    case "prompts/list":
      if (!prompts) break;
      return { prompts: yield* told(prompts.list), ...kept };
    case "prompts/get": {
      if (!prompts) break;
      const input = isRecord(params.arguments) ? params.arguments : {};
      const name = yield* textOf("name");
      return { ...(yield* prompts.get(name, input)) };
    }
  }
  return yield* new Wrong({ code: NO_METHOD, message: "Method not found" });
});

type Answered = { readonly status: number; readonly body: Json };
const failed = (id: Id | null, code: number, message: string, data?: unknown): Json => ({
  jsonrpc: "2.0",
  id,
  error: { code, message, ...(data !== undefined && { data }) },
});

const whyNot = Effect.fnUntraced(function* (
  cause: Cause.Cause<Wrong | Refusal>,
  { refusals }: Product<never>,
  { id = null, method }: { readonly id?: Id | null | undefined; readonly method: string },
  trace: string | null,
): Effect.fn.Return<Answered> {
  const error = Exit.findErrorOption(Exit.failCause(cause));
  if (error._tag === "Some" && Schema.is(Wrong)(error.value)) {
    const { code, message, data } = error.value;
    return { status: code === NO_METHOD ? 404 : 200, body: failed(id, code, message, data) };
  }
  const refusal = yield* outside(cause, refusals, method, trace);
  if (isRespond(refusal)) return { status: 200, body: failed(id, INTERNAL, "Internal error") };
  const code = refusal.status < 500 ? INVALID_PARAMS : INTERNAL;
  const { message, reference } = refusal;
  return { status: 200, body: failed(id, code, message, reference && { reference }) };
});

/** Answers one message, or nothing if it wants none. */
const respond = Effect.fnUntraced(function* <R, S>(
  asked: Asked<R, S>,
  message: Message,
  isNewest: boolean,
): Effect.fn.Return<Answered | undefined, never, Exclude<R, S>> {
  const { product, entered } = asked;
  const { id } = message;
  if (id === undefined) return undefined;
  const work = answerTo(asked, message, isNewest).pipe(
    Effect.flatMap(
      Effect.fnUntraced(function* (result) {
        if (!isNewest) return result;
        const _meta = {
          ...(isRecord(result._meta) && result._meta),
          [SERVER]: yield* serverInfo(product),
        };
        return { ...result, resultType: "complete", _meta };
      }),
    ),
    Effect.exit,
  );
  const exit = yield* Effect.provideContext(work, entered.services);
  if (Exit.isSuccess(exit))
    return { status: 200, body: { jsonrpc: "2.0", id, result: exit.value } };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- it reads only which refusals there are
  return yield* whyNot(exit.cause, product as unknown as Product<never>, message, asked.trace);
});

/** From now on a request that is cut has an answer for each ID in it. The messages themselves are not kept. */
const knowIds = Effect.fnUntraced(function* <R>(
  { refusals, tools }: Product<R>,
  messages: readonly Message[],
  isNewest: boolean,
) {
  const ifCut = yield* IfCut;
  const calls = messages.flatMap(({ id, method, params: { name } }) =>
    id === undefined
      ? []
      : [{ id, call: method === "tools/call" && tools.find(({ tool }) => tool.name === name) }],
  );
  if (!ifCut || !calls.length) return;
  ifCut.answer = (no) => {
    const bodies = calls.map(({ id, call }) => {
      if (!call) return failed(id, INTERNAL, no.message);
      const result = {
        ...refusals.tool(no, call.action),
        ...(isNewest && { resultType: "complete" }),
      };
      return { jsonrpc: "2.0", id, result };
    });
    return Response.json(bodies.length === 1 ? bodies[0] : bodies);
  };
});

const NAMED: Readonly<Record<string, string>> = {
  "tools/call": "name",
  "prompts/get": "name",
  "resources/read": "uri",
};
/** Clients write names that a header cannot hold as `=?base64?...?=`. */
function fromHeader(value: string | null): string | undefined {
  if (value === null) return undefined;
  const coded = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(value)?.[1];
  if (coded === undefined) return value;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(atob(coded), (sign) => sign.charCodeAt(0)),
    );
  } catch {
    return undefined;
  }
}
/** What proxies read in the headers has to be what the message says. */
function disagreement(headers: Headers, message: Message): Answered | undefined {
  const { method, params, id = null } = message;
  const wrong = (code: number, text: string, data?: unknown) => ({
    status: 400,
    body: failed(id, code, text, data),
  });
  const said = headers.get("mcp-protocol-version");
  const meta = metaOf(message);
  const claimed = meta[VERSION];
  const disagree = (what: string) =>
    wrong(HEADERS_DISAGREE, `Bad Request: the request headers and body disagree: ${what}`);
  if (typeof claimed !== "string") {
    if (id === null) return undefined;
    return wrong(INVALID_PARAMS, `Invalid params: ${VERSION} is missing in _meta`);
  }
  if (said !== claimed) return disagree("the MCP-Protocol-Version header");
  if (claimed !== NEWEST)
    return wrong(UNSUPPORTED, `Unsupported protocol version: ${claimed}`, {
      ...{ supported: [NEWEST], requested: claimed },
    });
  if (id !== null && !isRecord(meta[CAPABILITIES]))
    return wrong(INVALID_PARAMS, `Invalid _meta envelope: ${CAPABILITIES}: missing`);
  if (headers.get("mcp-method") !== method) return disagree("the Mcp-Method header");
  const field = Object.hasOwn(NAMED, method) ? NAMED[method] : undefined;
  if (field !== undefined && fromHeader(headers.get("mcp-name")) !== params[field])
    return disagree("the Mcp-Name header");
  return undefined;
}

/** Whoever sent something that is no message still finds their question by its ID, if it has one that can be read. */
const idIn = (body: unknown): Id | null => {
  const id = isRecord(body) ? body.id : null;
  return isId(id) ? id : null;
};
const transport = (status: number, code: number, message: string, headers?: HeadersInit) =>
  Response.json(failed(null, code, message), { status, ...(headers && { headers }) });
const accepts = (headers: Headers, type: string) =>
  (headers.get("accept") ?? "").toLowerCase().includes(type);

/** Answers one request of an agent that `text` came with. */
export const answerMcp = Effect.fnUntraced(function* <R, S>(
  asked: Asked<R, S>,
  { method, headers }: Request,
  text: Effect.Effect<string, Refusal>,
): Effect.fn.Return<Response, Refusal, Exclude<R, S>> {
  if (method !== "POST") return transport(405, TRANSPORT, "Method not allowed.", { allow: "POST" });
  if (!accepts(headers, "application/json") || !accepts(headers, "text/event-stream"))
    return transport(
      ...([406, TRANSPORT] as const),
      "Not Acceptable: Client must accept both application/json and text/event-stream",
    );
  const [type = ""] = (headers.get("content-type") ?? "").split(";");
  if (type.trim().toLowerCase() !== "application/json")
    return transport(
      ...([415, TRANSPORT] as const),
      "Unsupported Media Type: Content-Type must be application/json",
    );
  const said = yield* text;
  const body = parsed(said);
  if (body === undefined) return transport(400, PARSE, "Parse error: Invalid JSON");
  const version = headers.get("mcp-protocol-version");
  if (Array.isArray(body)) return yield* answerBatch(asked, body, version);
  const message = messageOf(body);
  if (message === "ignored") return new Response(null, { status: 202 });
  if (message === "wrong") {
    const why = "Bad Request: the request body is not a valid JSON-RPC message";
    return Response.json(failed(idIn(body), INVALID_REQUEST, why), { status: 400 });
  }
  const isNewest = version === NEWEST || VERSION in metaOf(message);
  if (!isNewest) {
    const wrong = message.method === "initialize" ? undefined : unknownVersion(version);
    if (wrong) return wrong;
  }
  const wrong = isNewest ? disagreement(headers, message) : undefined;
  yield* knowIds(asked.product, [message], isNewest);
  const answer = wrong ?? (yield* respond(asked, message, isNewest));
  if (!answer) return new Response(null, { status: 202 });
  // Earlier clients read the error in the body.
  return Response.json(answer.body, { status: isNewest ? answer.status : 200 });
});
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
function unknownVersion(version: string | null): Response | undefined {
  if (version === null || EARLIER.some((each) => each === version)) return undefined;
  const supported = `(supported versions: ${EARLIER.join(", ")})`;
  const message = `Bad Request: Unsupported protocol version: ${version} ${supported}`;
  return transport(400, TRANSPORT, message);
}
const LONGEST_BATCH = 100;
/** Clients of 2025-03-26 and before may send several messages at once. */
const answerBatch = Effect.fnUntraced(function* <R, S>(
  asked: Asked<R, S>,
  batch: readonly unknown[],
  version: string | null,
): Effect.fn.Return<Response, never, Exclude<R, S>> {
  if (batch.length > LONGEST_BATCH)
    return transport(
      ...([400, INVALID_REQUEST] as const),
      `Invalid Request: Batch must not exceed ${LONGEST_BATCH} messages`,
    );
  const messages = batch.map(messageOf);
  if (!batch.length) return transport(400, INVALID_REQUEST, "Bad Request: empty JSON-RPC batch");
  if (messages.includes("wrong"))
    return transport(400, PARSE, "Parse error: Invalid JSON-RPC message");
  const real = messages.filter((each) => typeof each === "object");
  if (version === NEWEST || real.some((each) => VERSION in metaOf(each)))
    return transport(
      ...([400, INVALID_REQUEST] as const),
      `Bad Request: JSON-RPC batches may not contain requests for protocol revision ${NEWEST} or later`,
    );
  const wrong = unknownVersion(version);
  if (wrong) return wrong;
  yield* knowIds(asked.product, real, false);
  const answers = yield* Effect.forEach(real, (each) => respond(asked, each, false), {
    concurrency: 4,
  });
  const bodies = answers.flatMap((each) => (each ? [each.body] : []));
  if (!bodies.length) return new Response(null, { status: 202 });
  return Response.json(bodies.length === 1 ? bodies[0] : bodies);
});

/** Answers one line of standard input. Nothing for a line that wants no answer. */
export const answerLine = Effect.fnUntraced(function* <R, S>(
  asked: Asked<R, S>,
  line: string,
): Effect.fn.Return<string | undefined, never, Exclude<R, S>> {
  const body = parsed(line);
  if (body === undefined) return JSON.stringify(failed(null, PARSE, "Parse error: Invalid JSON"));
  const message = messageOf(body);
  if (message === "ignored") return undefined;
  if (message === "wrong")
    return JSON.stringify(failed(idIn(body), INVALID_REQUEST, "Invalid Request"));
  const claimed = metaOf(message)[VERSION];
  if (claimed !== undefined && claimed !== NEWEST) {
    const data = { supported: [NEWEST], requested: claimed };
    const why = `Unsupported protocol version: ${typeof claimed === "string" ? claimed : JSON.stringify(claimed)}`;
    return JSON.stringify(failed(message.id ?? null, UNSUPPORTED, why, data));
  }
  const answer = yield* respond(asked, message, claimed !== undefined);
  return answer && JSON.stringify(answer.body);
});
