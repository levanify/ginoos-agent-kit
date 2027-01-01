// The addresses of the server. A request and an answer are those of the web, so tests need no network.

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { People } from "@agent-access/client/effect";
import { Cause, Effect, Option, Result, Stream } from "effect";
import * as actions from "./actions.ts";
import { kindOf, NotJson, notTheClient, saidIn, signedOut, tooLarge } from "./failures.ts";
import { WrongSetting } from "./settings.ts";

const guard = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const json = (body: unknown, status = 200) => Response.json(body, { status });
const redirect = (Location: string) => new Response(null, { status: 302, headers: { Location } });
const nothingHere = () =>
  new Response("404 Not Found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=UTF-8" },
  });
/** What went wrong, as somebody may know it. Of anything else they hear only that it failed. */
const explained = <E, R>(
  answer: Effect.Effect<Response, E, R>,
): Effect.Effect<Response, never, R> =>
  Effect.matchCauseEffect(answer, {
    onSuccess: Effect.succeed,
    onFailure: (cause) => {
      const said = saidIn(Option.getOrUndefined(Cause.findErrorOption(cause)));
      if (said)
        return Effect.succeed(json({ code: said.code, message: said.message }, said.status));
      const message = "Could not finish this request. Check your account and network.";
      return Effect.succeed(json({ code: "failed", message }, 500));
    },
  });
/** Reads all of a body, and stops at one that is too large. */
const bodyOf = Effect.fnUntraced(function* (request: Request, most: number) {
  const { body, headers } = request;
  if (!body) return "";
  if (!headers.has("transfer-encoding") && Number(headers.get("content-length")) > most)
    return yield* tooLarge();
  const parts: Uint8Array[] = [];
  let size = 0;
  yield* Stream.runForEach(
    Stream.fromReadableStream({
      evaluate: () => body,
      onError: (cause) => new NotJson({ reason: kindOf(cause) }),
    }),
    (part) => {
      size += part.length;
      if (size > most) return Effect.fail(tooLarge());
      parts.push(part);
      return Effect.void;
    },
  );
  return new TextDecoder().decode(Buffer.concat(parts));
});
/** The parts of a path, each decoded by itself, so that no slash inside one makes two of it. */
const partsOf = (url: URL) =>
  url.pathname
    .slice(1)
    .split("/")
    .map((part) =>
      Result.getOrElse(
        Result.try(() => decodeURIComponent(part)),
        () => part,
      ),
    );
const cookieOf = (request: Request, name: string) =>
  (request.headers.get("cookie") ?? "")
    .split(";")
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(name + "="))
    ?.slice(name.length + 1);

/** What a route gets. `body` is read as JSON when it is asked for, because some look at the sender first. */
type Ask = {
  readonly request: Request;
  readonly url: URL;
  readonly by: actions.By;
  /** The parts of the path that a route leaves open. */
  readonly open: readonly string[];
  readonly body: Effect.Effect<unknown, NotJson>;
};
type Run = (ask: Ask) => Effect.Effect<Response, actions.Failed, actions.Needs>;
type Route = { readonly method: "GET" | "POST"; readonly path: string; readonly run: Run };
const route = (method: Route["method"], path: string, run: Run): Route => ({ method, path, run });
/** The open parts of a route that fits, or nothing. */
const openIn = ({ method, path }: Route, request: Request, parts: readonly string[]) => {
  if (method !== (request.method === "HEAD" ? "GET" : request.method)) return undefined;
  const wanted = path.slice(1).split("/");
  const fits =
    wanted.length === parts.length &&
    wanted.every((w, i) => (w[0] === ":" ? parts[i] : w === parts[i]));
  return fits ? parts.filter((_, i) => wanted[i]?.[0] === ":") : undefined;
};
/** What `pnpm build` made for the browser. */
const pages = [
  { path: "/", file: "index.html", type: "text/html" },
  { path: "/app.css", file: "app.css", type: "text/css" },
  { path: "/app.js", file: "app.js", type: "text/javascript" },
].map(({ path, file, type }) => {
  const body = readFileSync(new URL("../dist/" + file, import.meta.url), "utf8");
  const headers = { "Content-Type": type + "; charset=utf-8" };
  return route("GET", path, () => Effect.sync(() => new Response(body, { headers })));
});
/** Asks something of the actions with the body, and gives what comes back as JSON. */
const asking = (path: string, act: (by: actions.By, body: unknown) => Answered) =>
  route("POST", path, ({ by, body }) =>
    Effect.map(
      Effect.flatMap(body, (given) => act(by, given)),
      (a) => json(a),
    ),
  );
type Answered = Effect.Effect<unknown, actions.Failed, actions.Needs>;
const routes = [
  route("GET", "/oauth/:provider", ({ by, open: [provider = ""], url }) =>
    Effect.map(Effect.result(actions.connected(by, provider, url)), (back) =>
      redirect(Result.isSuccess(back) ? "/?connected=1" : "/?connection=failed"),
    ),
  ),
  asking("/api/connect", actions.connect),
  asking("/api/find", actions.find),
  asking("/api/search", actions.search),
  route("POST", "/api/:id/:op", ({ by, open: [id = "", op = ""], body }) =>
    Effect.map(
      Effect.flatMap(body, (given) => actions.run(by, id, op, given)),
      (a) => json(a),
    ),
  ),
  ...pages,
];
/** What the providers call. They come without a person, and each proves itself in its own way. */
const hooks = {
  microsoft: route("POST", "/hooks/outlook", ({ url, body }) => {
    const challenge = url.searchParams.get("validationToken");
    if (challenge) return Effect.succeed(new Response(challenge));
    return Effect.as(
      Effect.flatMap(body, actions.newsOfOutlook),
      new Response(null, { status: 202 }),
    );
  }),
  google: route("POST", "/hooks/gmail", ({ request, body }) =>
    Effect.map(
      actions.newsOfGmail(request.headers.get("Authorization") ?? "", body),
      (heard) => new Response(null, { status: heard ? 204 : 403 }),
    ),
  ),
};

/** Answers every request. Without `people` it shows sample mail, to everybody their own. */
export const makeServer = Effect.fn("Server.make")(function* (people?: People["Service"]) {
  const { origin, push } = yield* actions.facts;
  if (!people && (yield* actions.isLive))
    return yield* new WrongSetting({ message: "Authentication is required for live mail." });
  const sessions = new Set<string>();
  const heard = [
    ...(push?.microsoft ? [hooks.microsoft] : []),
    ...(push?.google ? [hooks.google] : []),
  ];
  const known = [
    ...(people ? heard : []),
    route("GET", "/api/overview", ({ by }) =>
      Effect.map(actions.overview(by, !people), (a) => json(a)),
    ),
    ...routes,
  ];
  /** Reads the body and asks the route that fits, if there is one. */
  const ask = Effect.fnUntraced(function* (request: Request, by: actions.By, most: number) {
    const url = new URL(request.url),
      parts = partsOf(url);
    const text = most ? yield* bodyOf(request, most) : "";
    for (const some of known) {
      const open = openIn(some, request, parts);
      if (open) return yield* some.run({ request, url, by, open, body: actions.parsed(text) });
    }
    return undefined;
  });
  /** Whether a request to `/api` comes from our own page or SDK, and not from a form of another site. */
  const isOurs = ({ headers }: Request) => {
    const from = headers.get("origin");
    if (!headers.get("X-Mail-Client") || headers.get("Sec-Fetch-Site") === "cross-site")
      return false;
    return !people || !from || from === origin;
  };
  const answer = Effect.fn("Server.answer")(function* (request: Request) {
    const [area, ...rest] = partsOf(new URL(request.url));
    if (area === "hooks") {
      const heard = yield* ask(request, actions.byOf(""), 1000000);
      if (heard) return heard;
    }
    const handled = people && (yield* people.handle(request));
    if (handled) return handled;
    const isApi = area === "api" && rest.length > 0;
    if (isApi && !isOurs(request)) return yield* notTheClient();
    const user = people && (yield* people.who(request));
    if (people && !user) return isApi ? yield* signedOut() : people.ask(request);
    const cookie = cookieOf(request, "mailBrowser");
    const isNew = !cookie || (!people && !sessions.has(cookie));
    const browser = isNew ? yield* Effect.sync(() => randomUUID()) : cookie;
    if (isNew && !people) {
      sessions.add(browser);
      yield* actions.welcome(browser);
    }
    const asked = ask(request, actions.byOf(browser, user), area === "api" ? 39000000 : 0);
    const res = yield* explained(Effect.map(asked, (found) => found ?? nothingHere()));
    for (const [name, value] of Object.entries(guard)) res.headers.set(name, value);
    const secure = origin.startsWith("https:") ? "; Secure" : "";
    if (isNew)
      res.headers.append(
        "Set-Cookie",
        `mailBrowser=${browser}; Path=/; HttpOnly${secure}; SameSite=Lax`,
      );
    return res;
  });
  return {
    routes: known.map(({ method, path }) => ({ method, path })),
    answer: Effect.fnUntraced(function* (request: Request) {
      const res = yield* explained(answer(request));
      if (request.method !== "HEAD") return res;
      return new Response(null, { status: res.status, headers: res.headers });
    }),
  };
});
