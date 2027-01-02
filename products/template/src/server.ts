/** Signing in, addresses and the page. The tools and their routes are made from `src/actions.ts`. */
import { Caller, enterAgent, People } from "@agent-access/client/effect";
import {
  type Ask,
  actionRoutes,
  httpApp,
  mcpRoute,
  NotAllowed,
  openApiRoute,
  route,
  SignedOut,
  within,
} from "@miso-agent-stack/product/effect";
import { files, textFile } from "@miso-agent-stack/product/effect/node";
import { Context, Effect } from "effect";
import { Actor } from "./actor.ts";
import { notesProduct } from "./mcp.ts";
import { product } from "./product.ts";
import { isHealthy, shareNote, sharingPath } from "./sharing.ts";

const file = (name: string) => new URL(`../public/${name}`, import.meta.url);
const shareElement = import.meta.resolve("@agent-access/client/share-element");
const page = textFile(file("index.html")).replaceAll("{{title}}", product.title);
const open = files({
  "/style.css": file("style.css"),
  "/page.js": file("page.ts"),
  "/state.js": file("state.ts"),
  "/share-element.js": shareElement,
  "/share-words.js": new URL("share-words.js", shareElement),
});

/** Agents. Their token says in which organization they work. */
const agent = Effect.fnUntraced(function* ({ request }: Ask) {
  const entered = yield* enterAgent(request);
  const caller = Context.get(entered.services, Caller);
  const { organization } = caller;
  if (organization === null)
    return yield* new NotAllowed({ message: "Connect again, and choose an organization." });
  return { ...entered, services: Context.make(Actor, { ...caller, organization }) };
});
const signedIn = Effect.fnUntraced(function* ({ request }: Ask) {
  const identity = yield* (yield* People).who(request);
  return identity ?? (yield* new SignedOut({ message: "Sign in again." }));
});

export function appAt(origin: string) {
  const elsewhere = new NotAllowed({ message: `Open ${origin} and try there.` });
  /** People, in the browser. Who was invited from outside is in no organization, and the shares let them in. */
  const person = Effect.fnUntraced(function* (ask: Ask) {
    const identity = yield* signedIn(ask);
    if (ask.request.method !== "GET" && ask.header("origin") !== origin) return yield* elsewhere;
    const { scopes } = yield* People;
    const { person, principals } = identity;
    const { organization = "" } = ask.params;
    const actor = { identity, person, principals, organization, scopes, agent: null };
    return { scopes, services: Context.make(Actor, actor) };
  });
  const organization = "/api/:organization";

  return httpApp({
    open: [
      route("GET", "/healthz", () =>
        Effect.as(isHealthy, Response.json({ ok: true, version: product.version })),
      ),
      openApiRoute(notesProduct, {
        ...{ path: "/v1/openapi.json", title: product.title, version: product.version },
        server: `${origin}/v1`,
        refused: { also: ["unauthorized", "forbidden", "upstream"] },
      }),
      ...open,
    ],
    before: Effect.fnUntraced(function* ({ request, header }: Ask) {
      const from = header("origin");
      if (from !== undefined && from !== origin) return yield* elsewhere;
      return yield* (yield* People).handle(request);
    }),
    routes: [
      route(
        "GET",
        "/",
        Effect.fnUntraced(function* ({ request }) {
          const people = yield* People;
          if (!(yield* people.who(request))) return people.ask(request);
          const csp = "default-src 'self'; base-uri 'none'; frame-ancestors 'none'";
          const headers = {
            "content-type": "text/html; charset=UTF-8",
            "content-security-policy": csp,
          };
          return new Response(page, { headers });
        }),
      ),
      route(
        "GET",
        "/api/me",
        Effect.fnUntraced(function* (ask) {
          const identity = yield* signedIn(ask);
          const connecting = yield* (yield* People).connecting(identity);
          const { person, organizations } = identity;
          return Response.json({ name: person.name, organizations, connecting });
        }),
      ),
      mcpRoute(notesProduct, { by: agent }),
      ...actionRoutes(notesProduct, { path: "/v1", by: agent }),
      ...actionRoutes(notesProduct, { path: organization, by: person }),
      ...within(organization, (ask) => Effect.map(person(ask), ({ services }) => services), [
        route(["GET", "POST", "DELETE"], sharingPath, shareNote),
      ]),
    ],
    headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    /** Enough for the longest note in every alphabet. */
    maxBytes: 256 * 1024,
    refusals: notesProduct.refusals,
  });
}
