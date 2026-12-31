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
} from "@agent-kit/product/effect";
import { Context, Effect, Schema } from "effect";
import { Actor } from "./actor.ts";
import { Address } from "./address.ts";
import { page, staticFile } from "./browser.ts";
import { Invalid } from "./errors.ts";
import { answerFile, denied, type Entered, fileRoutes, ours } from "./files.ts";
import { compose } from "./film.ts";
import { openApiOptions } from "./openapi.ts";
import { version, videoProduct } from "./product.ts";
import { Store } from "./store.ts";

/** Whoever came in, with the trace of Kit. */
const entered = <E extends { readonly services: Context.Context<Caller> }>(who: E, { request }: Ask) => {
  const { identity: _, ...caller } = Context.get(who.services, Caller);
  return { ...who, services: Context.make(Actor, { ...caller, trace: traceOf(request) }) };
};
const agent = (ask: Ask) => Effect.map(enterAgent(ask.request), (who): Entered => entered(who, ask));
/** Somebody at a page of ours, in the organization that the page names, or else in their first one. */
const callerAtPage = Effect.fnUntraced(function* ({ request, header }: Ask) {
  const { origin } = yield* Address;
  const alone = yield* enterPerson(request);
  const { organizations } = Context.get(alone.services, Caller).identity;
  const organization = header("x-organization") ?? organizations[0]?.id ?? null;
  if (organization !== null && !organizations.some(({ id }) => id === organization)) return yield* denied();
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
        ? yield* Effect.mapError(
            Schema.decodeUnknownEffect(Body)(text),
            () => new Invalid({ message: "Expected a JSON object." }),
          )
        : {};
  if (typeof input !== "object" || input === null || Array.isArray(input) || Object.hasOwn(input, "video"))
    return yield* new Invalid({ message: "Supply a JSON object with the video ID only in the path." });
  return input;
});

const html = (text: string, headers: Record<string, string> = {}) =>
  new Response(text, { headers: { "content-type": "text/html; charset=UTF-8", ...headers } });
const nothing = () => new Response("404 Not Found", { status: 404 });
const file = (name: string) => Effect.sync(() => staticFile(name) ?? nothing());
/** Everybody at a page has to be signed in. */
const signedIn = Effect.fnUntraced(function* ({ request }: Ask) {
  const people = yield* People;
  const who = yield* people.who(request);
  return who ?? (yield* respond(people.ask(request)));
});

const sharing = Effect.fnUntraced(function* (ask: Ask) {
  const store = yield* Store;
  const who = yield* callerAtPage(ask);
  const caller = Context.get(who.services, Caller);
  const actor = Context.get(entered(who, ask).services, Actor);
  const { video: id = "" } = ask.params;
  const { title } = yield* store.read(actor, id);
  const { role, organization } = yield* store.access(actor, id);
  if (!organization) return yield* denied();
  return yield* answerSharing(yield* People, ask.request, caller.identity, {
    ...{ name: title, url: Address.studio(yield* Address, id), organization, publicly: false },
    roles: role === "owner" ? ["viewer", "commenter", "editor"] : [],
    list: store.shares(actor, id),
    put: (share, check) => store.share(actor, id, share, check),
    remove: (principal, check) => store.unshare(actor, id, principal, check),
  });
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
      route("GET", "/static/studio.css", () => file("studio.css")),
      route("GET", "/static/studio/:file", ({ params }) => file(`studio/${params.file}`)),
      route("GET", "/static/:file", ({ params }) => file(params.file ?? "")),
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
        Effect.map(signedIn(ask), () => html(page("studio.html"), { "x-frame-options": "SAMEORIGIN" })),
      ),
      route(
        "GET",
        "/connect",
        Effect.fnUntraced(function* (ask) {
          const who = yield* signedIn(ask);
          return Response.json(yield* (yield* People).connecting(who));
        }),
      ),
      route(
        "GET",
        "/api/me",
        Effect.fnUntraced(function* (ask) {
          const { identity } = Context.get((yield* callerAtPage(ask)).services, Caller);
          const { kind: mode } = yield* People;
          return Response.json({ name: identity.person.name, organizations: identity.organizations, mode });
        }),
      ),
      route(["GET", "POST", "DELETE"], "/api/videos/:video/sharing", sharing),
      route(
        "GET",
        "/api/videos/:video/preview",
        Effect.fnUntraced(function* (ask) {
          const store = yield* Store;
          const actor = Context.get((yield* person(ask)).services, Actor);
          const { video: id = "" } = ask.params;
          const cut = yield* store.read(actor, id);
          const base = `/api/videos/${id}/files/`;
          const made = yield* compose(cut, yield* store.assets(actor, id), base);
          return html(made.replace("</head>", '<script src="/static/runtime.js"></script></head>'));
        }, Effect.catchTag("ToolFailed", ours)),
      ),
      mcpRoute(videoProduct, { by: agent, maxBytes: 6 * 1024 * 1024 }),
      ...both("/v1", agent),
      ...both("/api", person),
    ],
  });
