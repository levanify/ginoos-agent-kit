import { readFileSync } from "node:fs";
import {
  type AgentIdentity,
  type Connecting,
  type Identity,
  type People,
  traceOf,
} from "@agent-access/client";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type Kanban, key, requireThat as check } from "./index.js";
import { call, mcp, problem, toolNames } from "./tools.js";
import { type Visit, visit } from "./visit.js";

/** What the page asks for first. */
export type Me = {
  person: { id: string; name: string };
  organizations: { id: string; name: string }[];
  connecting: Connecting;
};
/** What is known of a request, in the order in which it is found out. */
type Known = { Variables: { who: Identity | AgentIdentity; visit: Visit } };

const file = (path: string, type: string, headers = {}) =>
  new Response(readFileSync(new URL("./web/" + path, import.meta.url)), {
    headers: { "Content-Type": type, ...headers },
  });

/** The order matters: what stands above a check does not need it. */
export function application(db: Kanban, people: People, origin: string) {
  const app = new Hono<Known>();
  const isAgent = (req: Request) =>
    new URL(req.url).pathname === "/mcp" || req.headers.has("authorization");
  app.onError((err) => {
    if (err instanceof HTTPException) return err.getResponse();
    const failure = problem(err);
    if (failure.status === 500) console.error(err.name);
    return Response.json(failure, { status: failure.status });
  });
  app.use(bodyLimit({ maxSize: 2 * 1024 * 1024 }));
  app.use(async (c, next) => {
    const source = c.req.header("origin");
    if (source && source !== origin && c.req.method !== "GET")
      return c.text("Invalid origin", 403);
    return next();
  });
  /** For what watches the server. */
  app.get("/healthz", async (c) => {
    const ok = await db.ping().then(
      () => true,
      () => false,
    );
    return c.json({ ok }, ok ? 200 : 503);
  });
  app.get("/favicon.ico", (c) => c.body(null, 204));
  app.use(async (c, next) => (await people.handle(c.req.raw)) ?? next());
  app.get("/app.js", () => file("app.js", "text/javascript"));
  app.get("/style.css", () => file("style.css", "text/css"));

  app.use(async (c, next) => {
    const req = c.req.raw;
    const who = isAgent(req) ? await people.agent(req) : await people.who(req);
    if (who instanceof Response) return who;
    if (!who)
      return c.req.path === "/" ? people.ask(req) : c.text("Sign in", 401);
    // What somebody typed is not saved for somebody else, who signed in in another tab.
    const member = c.req.header("x-member");
    if (member && member !== who.person.id) return c.text("Sign in", 401);
    c.set("who", who);
    return next();
  });
  app.get("/", (c, next) =>
    isAgent(c.req.raw)
      ? next()
      : file("index.html", "text/html; charset=utf-8", {
          "Content-Security-Policy":
            "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
          "Cache-Control": "no-store",
        }),
  );
  app.use(async (c, next) => {
    if (c.req.method !== "POST") return c.text("POST required", 405);
    if (!isAgent(c.req.raw) && c.req.header("origin") !== origin)
      return c.text("Origin required", 403);
    return next();
  });
  app.post("/api/me", async (c, next) => {
    if (isAgent(c.req.raw)) return next();
    const who = c.get("who");
    const { id, name } = who.person;
    return c.json<Me>({
      person: { id, name },
      organizations: who.organizations.map(({ id, name }) => ({ id, name })),
      connecting: await people.connecting(who),
    });
  });

  app.use(async (c, next) => {
    const who = c.get("who");
    const org =
      c.req.header("x-organization") ??
      ("organization" in who ? who.organization : who.organizations[0]?.id);
    check(typeof org === "string", "An organization is required", "forbidden");
    c.set("visit", visit(db, people, who, org, traceOf(c.req.raw)));
    return next();
  });
  // The page has the first people of the directory. In a large organization a board can show others too.
  app.post("/api/people", async (c, next) => {
    if (isAgent(c.req.raw)) return next();
    const { project } = z
      .strictObject({ project: key })
      .parse(await c.req.json().catch(() => null));
    return c.json(await c.get("visit").involved(project));
  });
  app.post("/mcp", (c) => mcp(c.req.raw, c.get("visit")));
  for (const name of toolNames)
    app.post("/api/" + name, async (c) => {
      const body = await c.req.json().catch(() => null);
      return Response.json((await call(c.get("visit"), name, body)).result);
    });
  return app;
}
