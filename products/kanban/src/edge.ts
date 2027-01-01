/** The two doors: HTTP for the page and for programs, and MCP for agents. The order of the checks matters. */
import { createHash } from "node:crypto";
import {
  type AgentIdentity,
  type Identity,
  People,
  traceOf,
} from "@agent-access/client/effect";
import {
  type Ask,
  type Entered,
  httpApp,
  mcpRoute,
  perform,
  product,
  type Refusal,
  respond,
  route,
  sayRefusal,
} from "@agent-kit/product/effect";
import { files, textFile } from "@agent-kit/product/effect/node";
import { Context, Effect, Result, Schema } from "effect";
import type { Me } from "./calls.js";
import { key } from "./model.js";
import {
  accessFailures,
  Forbidden,
  Invalid,
  Missing,
  sayProblems,
} from "./refusals.js";
import { isWell, tools } from "./tools.js";
import { Visitor } from "./visitor.js";

const web = (name: string) => new URL("./web/" + name, import.meta.url);
const Version = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String }),
);
const { version } = Result.getOrThrow(
  Schema.decodeUnknownResult(Version)(
    textFile(new URL("../package.json", import.meta.url)),
  ),
);
const html = textFile(web("panel.html"));
const mimeType = "text/html;profile=mcp-app";
const uri =
  "ui://agent-kanban/project-" +
  createHash("sha256").update(html).digest("hex").slice(0, 16) +
  ".html";
const panel = {
  resource: { uri, name: "Kanban project", mimeType },
  contents: {
    uri,
    mimeType,
    text: html,
    _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
  },
};

const answerOf = (no: Refusal) => ({
  status: no.status,
  error: no.code,
  message: sayRefusal(no),
});
/** The ID of what a call is about, for the list of what agents did. Anything else could be somebody's words. */
const About = Schema.Struct({
  project: Schema.optional(Schema.Unknown),
  task: Schema.optional(Schema.Unknown),
});
const isKey = Schema.is(key);
const isTask = Schema.is(
  Schema.String.check(Schema.isPattern(/^[A-Z][A-Z0-9]{0,11}-\d+$/)),
);

export const kanban = product({
  name: "agent-kanban",
  version,
  actions: tools,
  panel,
  // Each action says it itself, after its input was read.
  allows: () => true,
  item: (given) => {
    const about = Schema.decodeUnknownResult(About)(given);
    if (Result.isFailure(about)) return undefined;
    const { project, task } = about.success;
    return isTask(task) ? task : isKey(project) ? project : undefined;
  },
  tool: (made, { scope }) => ({
    ...made,
    inputSchema: {
      $schema: "http://json-schema.org/draft-07/schema#",
      ...made.inputSchema,
    },
    annotations: { readOnlyHint: scope === "read" },
    execution: { taskSupport: "forbidden" },
  }),
  result: (made) => ({ ...made, _meta: { kit: {}, ...made._meta } }),
  refusals: {
    invalid: (problems) =>
      new Invalid({
        message: sayProblems(problems),
      }),
    unknownTool: () => new Missing({ message: "Unknown tool" }),
    broken: {
      _tag: "Broken",
      status: 500,
      code: "internal",
      message: "Request failed",
    },
    json: answerOf,
    tool: (no) => ({
      isError: true,
      _meta: {
        kit:
          no.status < 500
            ? { refused: "request" }
            : no.status === 500
              ? { unconfirmed: true }
              : {},
        error: { code: no.code },
      },
      content: [{ type: "text", text: JSON.stringify(answerOf(no)) }],
    }),
  },
});

const text = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: { "content-type": "text/plain; charset=UTF-8" },
  });
const isAgent = ({ url, header }: Ask) =>
  url.pathname === "/mcp" || header("authorization") !== undefined;
type Who = Identity | AgentIdentity;
const agentOf = (who: Who) => ("agent" in who ? who : null);

const signedIn = Effect.fnUntraced(function* (ask: Ask) {
  const { request, header, url } = ask;
  const people = yield* People;
  const who: Who | null = isAgent(ask)
    ? yield* people.agent(request).pipe(Effect.catchTags(accessFailures))
    : yield* people.who(request).pipe(Effect.catchTags(accessFailures));
  if (!who)
    return yield* respond(
      url.pathname === "/" ? people.ask(request) : text("Sign in", 401),
    );
  // What somebody typed is not saved for somebody else, who signed in in another tab.
  const member = header("x-member");
  if (member && member !== who.person.id)
    return yield* respond(text("Sign in", 401));
  return who;
});

function visitorFrom(who: Who, organization: string, trace: string | null) {
  const membership = who.organizations.find((o) => o.id === organization);
  if (!membership || !who.principals.includes(`organization:${organization}`))
    return Result.fail(
      new Forbidden({ message: "Select an organization you belong to" }),
    );
  const agent = agentOf(who);
  if (
    agent &&
    (agent.organization !== organization || !agent.scopes.includes("read"))
  )
    return Result.fail(
      new Forbidden({ message: "Agent cannot access this organization" }),
    );
  const { id, name } = who.person;
  return Result.succeed(
    Visitor.of({
      organization,
      delegated: !!agent?.kit,
      ...(agent?.kit && trace ? { trace } : {}),
      actor: { id, name, ...(agent ? { agent: agent.agent } : {}) },
      admin: membership.role === "admin",
      write: !agent || agent.scopes.includes("write"),
    }),
  );
}

export const kanbanApp = (origin: string) => {
  /** From here on everything is a POST, and a page of another place cannot send one. */
  const asking = Effect.fnUntraced(function* (ask: Ask) {
    const who = yield* signedIn(ask);
    if (ask.request.method !== "POST")
      return yield* respond(text("POST required", 405));
    if (!isAgent(ask) && ask.header("origin") !== origin)
      return yield* respond(text("Origin required", 403));
    return who;
  });
  const enter = Effect.fnUntraced(function* (ask: Ask) {
    const who = yield* asking(ask);
    const people = yield* People;
    const organization =
      ask.header("x-organization") ??
      ("organization" in who ? who.organization : who.organizations[0]?.id);
    if (typeof organization !== "string")
      return yield* new Forbidden({ message: "An organization is required" });
    const visitor = yield* Effect.fromResult(
      visitorFrom(who, organization, traceOf(ask.request)),
    );
    const agent = agentOf(who);
    const entered: Entered<Visitor> = {
      scopes: visitor.write ? ["read", "write"] : ["read"],
      services: Context.make(Visitor, visitor),
      // What a person does here is in the history of the project.
      ...(agent && {
        record: (done) => people.record(agent, done),
      }),
    };
    return entered;
  });
  const missing = (ask: Ask) =>
    Effect.as(enter(ask), text("404 Not Found", 404));

  const page = textFile(web("index.html"));
  return httpApp({
    maxBytes: 2 * 1024 * 1024,
    refusals: kanban.refusals,
    open: [
      route("GET", "/healthz", () =>
        Effect.map(isWell, (ok) =>
          Response.json({ ok }, { status: ok ? 200 : 503 }),
        ),
      ),
      route("GET", "/favicon.ico", () =>
        Effect.succeed(new Response(null, { status: 204 })),
      ),
    ],
    before: Effect.fnUntraced(function* ({ request, header }) {
      const source = header("origin");
      if (source && source !== origin && request.method !== "GET")
        return text("Invalid origin", 403);
      return yield* (yield* People).handle(request);
    }),
    routes: [
      ...files({ "/app.js": web("app.js"), "/style.css": web("style.css") }),
      route("GET", "/", (ask) =>
        isAgent(ask)
          ? missing(ask)
          : Effect.as(
              signedIn(ask),
              new Response(page, {
                headers: {
                  "content-type": "text/html; charset=utf-8",
                  "content-security-policy":
                    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
                  "cache-control": "no-store",
                },
              }),
            ),
      ),
      route(
        "POST",
        "/api/me",
        Effect.fnUntraced(function* (ask) {
          if (isAgent(ask)) return yield* missing(ask);
          const who = yield* asking(ask);
          const { id, name } = who.person;
          const connecting = yield* (yield* People)
            .connecting(who)
            .pipe(Effect.catchTags(accessFailures));
          const me: Me = {
            person: { id, name },
            organizations: who.organizations.map(({ id, name }) => ({
              id,
              name,
            })),
            connecting,
          };
          return Response.json(me);
        }),
      ),
      mcpRoute(kanban, { by: enter }),
      ...kanban.actions.map((action) =>
        route(
          "POST",
          `/api/${action.name}`,
          Effect.fnUntraced(function* (ask) {
            const entered = yield* enter(ask);
            if (action.tool === false && isAgent(ask))
              return text("404 Not Found", 404);
            const body = Schema.decodeUnknownResult(
              Schema.fromJsonString(Schema.Unknown),
            )(yield* ask.text);
            const { data } = yield* perform(
              kanban,
              action,
              entered,
              Result.getOrElse(body, () => null),
              traceOf(ask.request),
            );
            return Response.json(data);
          }),
        ),
      ),
    ],
    missing,
    // Only the headers are sent, and a host that has no server of its own around this sees the same.
    after: (response, { request }) =>
      request.method === "HEAD" ? new Response(null, response) : response,
  });
};

const isMcp = (path: string) => path === "/mcp";
const INTERNAL = -32603;
const Question = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.Union([Schema.String, Schema.Number]),
    method: Schema.String,
  }),
);
/** The question of an agent, which has to be in the answer. Somebody may have sent only half of it. */
const questionIn = (copy: Request) =>
  Effect.tryPromise({
    try: () => copy.text(),
    catch: () => new Invalid({ message: "The body did not arrive" }),
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Question)),
    Effect.timeout("1 second"),
    Effect.orElseSucceed(() => ({ id: null, method: "" })),
  );
/** What an answer needs when `request` is cut. Take it before anybody reads the body. */
export const copyOf = (request: Request) =>
  isMcp(new URL(request.url).pathname) && !request.bodyUsed
    ? request.clone()
    : request;
/**
 * The answer to a request that the end of the boards cut. That is after ten seconds: eight for what is under way, and
 * two for the database. Nobody knows whether it was saved.
 */
export const cutOff = Effect.fnUntraced(function* (
  copy: Request,
  paths: readonly string[],
) {
  const { broken, json, tool } = kanban.refusals;
  const { pathname } = new URL(copy.url);
  // Another path could be somebody's words.
  const path = paths.includes(pathname) ? pathname : "another address";
  yield* Effect.logError(
    `${copy.method} ${path} was cut: the boards closed before it was done`,
  );
  if (!isMcp(pathname) || copy.method !== "POST")
    return Response.json(json(broken), { status: broken.status });
  const { id, method } = yield* questionIn(copy);
  return Response.json({
    ...{ jsonrpc: "2.0", id },
    ...(method === "tools/call"
      ? { result: { ...tool(broken), resultType: "complete" } }
      : { error: { code: INTERNAL, message: broken.message } }),
  });
});
