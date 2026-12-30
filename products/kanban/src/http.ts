import { readFileSync } from "node:fs";
import type { Connecting, Identity, People } from "@agent-access/client";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { type Kanban, requireThat as check } from "./index.js";
import { actions, mcp, problem } from "./tools.js";
import { visit, visitorFrom } from "./visit.js";

/** What the page asks for first. */
export type Me = {
  organizations: { id: string; name: string }[];
  connecting: Connecting;
};
const me = async (people: People, who: Identity): Promise<Me> => ({
  organizations: who.organizations.map(({ id, name }) => ({ id, name })),
  connecting: await people.connecting(who),
});

export function application(db: Kanban, people: People, origin: string) {
  const app = new Hono();
  app.onError((err) => {
    const failure = problem(err);
    if (failure.status === 500) console.error(err.name);
    return Response.json(failure, { status: failure.status });
  });
  app.use("*", bodyLimit({ maxSize: 2 * 1024 * 1024 }));
  app.all("*", async (c) => {
    const req = c.req.raw,
      path = c.req.path;
    const source = req.headers.get("origin");
    if (source && source !== origin && req.method !== "GET")
      return c.text("Invalid origin", 403);
    if (path === "/favicon.ico") return c.body(null, 204);
    const handled = await people.handle(req);
    if (handled) return handled;
    if (path === "/app.js" || path === "/style.css") {
      return new Response(
        readFileSync(new URL("./web" + path, import.meta.url)),
        {
          headers: {
            "Content-Type": path.endsWith("js")
              ? "text/javascript"
              : "text/css",
          },
        },
      );
    }
    const useAgent = path === "/mcp" || req.headers.has("authorization");
    const who = useAgent ? await people.agent(req) : await people.who(req);
    if (who instanceof Response) return who;
    if (!who) return path === "/" ? people.ask(req) : c.text("Sign in", 401);
    if (path === "/" && !useAgent)
      return new Response(
        readFileSync(new URL("./web/index.html", import.meta.url)),
        {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy":
              "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
            "Cache-Control": "no-store",
          },
        },
      );
    if (req.method !== "POST") return c.text("POST required", 405);
    if (!useAgent && source !== origin) return c.text("Origin required", 403);
    if (path === "/api/me" && !useAgent) return c.json(await me(people, who));
    const org =
      req.headers.get("x-organization") ??
      ("organization" in who ? who.organization : who.organizations[0]?.id);
    check(typeof org === "string", "An organization is required", "forbidden");
    const visitor = visitorFrom(who, org);
    const trace = req.headers.get("x-kit-trace");
    if (
      visitor.delegated &&
      trace &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(trace)
    )
      visitor.trace = trace;
    const tools = actions(visit(db, people, visitor));
    if (path === "/mcp") return mcp(req, tools, visitor);
    const name = path.slice(5) as keyof typeof tools;
    if (!path.startsWith("/api/") || !Object.hasOwn(tools, name))
      return c.notFound();
    const body = await req.json().catch(() => null);
    return Response.json((await tools[name].run(body)).result);
  });
  return app;
}
