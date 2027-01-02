import { named, problemsOf, readAs, type Unread } from "@agent-whiteboard/engine";
/** The address for agents. The product answers every message, and says what is wrong with one in the words of its clients. */
import { mcpRoute, type Route } from "@miso-agent-stack/product/effect";
import { Effect, Option, Result, Schema } from "effect";
import { Sent } from "./answers.ts";
import { Entrance } from "./doors.ts";
import { panel } from "./panel.ts";
import { whiteboard } from "./programs.ts";

const message = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.Union([Schema.String, Schema.Finite]),
  method: Schema.Literals(["tools/call", "resources/read"]),
  params: Schema.optional(Schema.Unknown),
});
const read = Schema.decodeUnknownResult(Schema.fromJsonString(message));
const called = Schema.Struct({
  name: Schema.String,
  arguments: Schema.optional(named(Schema.String, Schema.Unknown)),
});
const resource = Schema.Struct({ uri: Schema.String });
/** Here a request of the newest version says which version it is. */
const metaOf = Schema.decodeUnknownOption(Schema.Struct({ _meta: Schema.Json }));

interface Wrong {
  readonly message: string;
  readonly data?: object;
  /** What it asks for is not there, so nothing happens if the product answers it as it is. */
  readonly isUnknown?: boolean;
}
const unfit = (what: string, unread: Unread): Wrong => {
  const problems = problemsOf(unread).map(({ path, message }) => ({
    expected: /expected (\w+)/.exec(message)?.[1],
    code: "invalid_type",
    path: ["params", ...path],
    message,
  }));
  return { message: `${what}: ${JSON.stringify(problems, null, 2)}` };
};
/** What is wrong with the params of a method, in the words that clients know from the releases before. */
const wrongIn = (
  { method, params }: typeof message.Type,
  tools: typeof whiteboard.tools,
): Wrong | undefined =>
  method === "tools/call"
    ? Result.match(readAs(called, params), {
        onFailure: (unread) => unfit("Invalid tools/call request", unread),
        onSuccess: ({ name }) =>
          tools.some(({ tool }) => tool.name === name)
            ? undefined
            : { message: `Tool ${name} not found`, isUnknown: true },
      })
    : Result.match(readAs(resource, params), {
        onFailure: (unread) => unfit("Invalid params for resources/read", unread),
        onSuccess: ({ uri }) =>
          uri === panel.resource.uri
            ? undefined
            : { message: `Resource not found: ${uri}`, data: { uri }, isUnknown: true },
      });

const routeOf = (offered: typeof whiteboard) =>
  mcpRoute(offered, { path: "/mcp", by: () => Entrance });
type Needs = Effect.Services<ReturnType<ReturnType<typeof routeOf>["handler"]>> | Sent;
export const mcpFor = (offered: typeof whiteboard): Route<Needs> => {
  const { handler, ...route } = routeOf(offered);
  return {
    ...route,
    handler: Effect.fnUntraced(function* (ask) {
      const { text } = yield* Sent,
        asked = read(text),
        wrong = Result.isSuccess(asked) ? wrongIn(asked.success, offered.tools) : undefined;
      if (wrong === undefined || Result.isFailure(asked))
        return yield* handler({ ...ask, text: Effect.succeed(text) });
      // Without what it asks for it is refused too. Something about the request can be wrong before that.
      const { isUnknown = false, ...said } = wrong,
        params = Option.getOrElse(metaOf(asked.success.params), () => ({})),
        without = isUnknown ? text : JSON.stringify({ ...asked.success, params }),
        refused = yield* handler({ ...ask, text: Effect.succeed(without) });
      return refused.status === 200
        ? Response.json({ jsonrpc: "2.0", id: asked.success.id, error: { code: -32602, ...said } })
        : refused;
    }),
  };
};
export const mcp = mcpFor(whiteboard);
