/** The addresses of Video: its pages, `/api` for them, `/v1` for programs and `/mcp` for agents. */
import {
  answerSharing,
  Caller,
  type CallerShape,
  enterAgent,
  enterPerson,
  People,
} from "@agent-access/client/effect";
import {
  type Action,
  type Ask,
  actionRoutes,
  httpApp,
  mcpRoute,
  openApiRoute,
  respond,
  route,
  sameOrigin,
  traceOf,
} from "@miso-agent-stack/product/effect";
import { Context, Effect, Schema } from "effect";
import { Actor } from "./actor.ts";
import { Address } from "./address.ts";
import { packageFile, page, studioModule, styles } from "./browser.ts";
import { Invalid } from "./errors.ts";
import { answerFile, type Entered, fileRoutes } from "./files.ts";
import { openApiOptions } from "./openapi.ts";
import { version, videoProduct } from "./product.ts";
import { denied, previewPage, sharedProject } from "./transfer.ts";

/** Whoever came in, with the trace of Kit. */
const entered = <E extends { readonly services: Context.Context<Caller> }>(
  who: E,
  { request }: Ask,
) => {
  const { identity: _, ...caller } = Context.get(who.services, Caller);
  return { ...who, services: Context.make(Actor, { ...caller, trace: traceOf(request) }) };
};
const agent = (ask: Ask) =>
  Effect.map(enterAgent(ask.request), (who): Entered => entered(who, ask));
/** Somebody at a page of ours, in the organization that the page names, or else in their first one. */
const callerAtPage = Effect.fnUntraced(function* ({ request, header }: Ask) {
  const { origin } = yield* Address;
  const alone = yield* enterPerson(request);
  const { organizations } = Context.get(alone.services, Caller).identity;
  const organization = header("x-organization") ?? organizations[0]?.id ?? null;
  if (organization !== null && !organizations.some(({ id }) => id === organization))
    return yield* denied();
  if (request.method !== "GET" && header("origin") !== origin) return yield* denied();
  const caller: CallerShape = { ...Context.get(alone.services, Caller), organization };
  return { ...alone, services: Context.make(Caller, caller) };
});
const person = (ask: Ask) => Effect.map(callerAtPage(ask), (who): Entered => entered(who, ask));

const Body = Schema.fromJsonString(Schema.Unknown);
/** What was asked, without the video: that is only in the path, so that nobody names two. */
const given = Effect.fnUntraced(function* (ask: Ask, { method }: Action<unknown>) {
  const text = method === "GET" ? "" : yield* ask.text;
  const input: unknown =
    method === "GET"
      ? ask.query
      : text
        ? yield* Effect.catchTag(
            Schema.decodeEffect(Body)(text),
            "SchemaError",
            () => new Invalid({ message: "Expected a JSON object." }),
          )
        : {};
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input) ||
    Object.hasOwn(input, "video")
  )
    return yield* new Invalid({
      message: "Supply a JSON object with the video ID only in the path.",
    });
  return input;
});

const html = (text: string, headers: Record<string, string> = {}) =>
  new Response(text, { headers: { "content-type": "text/html; charset=UTF-8", ...headers } });
const nothing = () => new Response("404 Not Found", { status: 404 });
/** Everybody at a page has to be signed in. */
const signedIn = Effect.fnUntraced(function* ({ request }: Ask) {
  const people = yield* People;
  const who = yield* people.who(request);
  return who ?? (yield* respond(people.ask(request)));
});

const sharing = Effect.fnUntraced(function* (ask: Ask) {
  const who = yield* callerAtPage(ask);
  const item = yield* Effect.provide(
    sharedProject(ask.params.video ?? ""),
    entered(who, ask).services,
  );
  const { identity } = Context.get(who.services, Caller);
  const people = yield* People;
  return yield* answerSharing(people, ask.request, identity, item);
});
const preview = Effect.fnUntraced(function* (ask: Ask) {
  const { video = "" } = ask.params;
  const made = previewPage(video, `/api/videos/${video}/files/`);
  const page = yield* Effect.provide(made, (yield* person(ask)).services);
  return html(page.replace("</head>", '<script src="/static/runtime.js"></script></head>'));
});

/** What an agent does below `/v1`, and a person at a page below `/api`. */
const both = (path: "/v1" | "/api", by: (ask: Ask) => ReturnType<typeof agent | typeof person>) => [
  ...actionRoutes(videoProduct, { path, by, given }),
  ...fileRoutes.map((each) =>
    route(
      each.method,
      `${path}${each.path}`,
      answerFile(each, by),
      each.maxBytes === undefined ? {} : { maxBytes: each.maxBytes },
    ),
  ),
];

export const videoApp = (origin: string) =>
  httpApp({
    refusals: videoProduct.refusals,
    maxBytes: 64 * 1024,
    open: [
      route("GET", "/healthz", () => Effect.succeed(Response.json({ ok: true, version }))),
      openApiRoute(videoProduct, { path: "/v1/openapi.json", ...openApiOptions(origin) }),
      route("GET", "/static/studio.css", () => Effect.sync(styles)),
      route("GET", "/static/studio/:file", ({ params }) =>
        Effect.sync(() => studioModule(params.file ?? "") ?? nothing()),
      ),
      route("GET", "/static/:file", ({ params }) =>
        Effect.sync(() => packageFile(params.file ?? "") ?? nothing()),
      ),
    ],
    headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    before: Effect.fnUntraced(function* (ask: Ask) {
      const answer = yield* (yield* People).handle(ask.request);
      return answer ?? (yield* sameOrigin(origin, denied())(ask));
    }),
    // Nobody learns which addresses there are without saying who they are.
    missing: Effect.fnUntraced(function* (ask: Ask) {
      if (ask.url.pathname.startsWith("/v1/")) yield* agent(ask);
      if (ask.url.pathname.startsWith("/api/")) yield* person(ask);
      return nothing();
    }),
    routes: [
      route("GET", "/", () =>
        Effect.succeed(new Response(null, { status: 302, headers: { location: "/studio" } })),
      ),
      route("GET", "/studio", (ask) =>
        Effect.map(signedIn(ask), () =>
          html(page("studio.html"), { "x-frame-options": "SAMEORIGIN" }),
        ),
      ),
      route(
        "GET",
        "/connect",
        Effect.fnUntraced(function* (ask) {
          const who = yield* signedIn(ask);
          const settings = yield* (yield* People).connecting(who);
          return Response.json(settings);
        }),
      ),
      route(
        "GET",
        "/api/me",
        Effect.fnUntraced(function* (ask) {
          const { identity } = Context.get((yield* callerAtPage(ask)).services, Caller);
          const { kind: mode } = yield* People;
          return Response.json({
            name: identity.person.name,
            organizations: identity.organizations,
            mode,
          });
        }),
      ),
      route(["GET", "POST", "DELETE"], "/api/videos/:video/sharing", sharing),
      route("GET", "/api/videos/:video/preview", preview),
      mcpRoute(videoProduct, { by: agent, maxBytes: 6 * 1024 * 1024 }),
      ...both("/v1", agent),
      ...both("/api", person),
    ],
  });
