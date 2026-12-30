import { readFileSync } from "node:fs";
import type { People, AgentIdentity, Identity } from "@agent-access/client";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { type Kanban, requireThat as check, type Session } from "./index.js";
import { actions, mcp, problem } from "./tools.js";

export async function sessionFor(
  people: People,
  who: Identity | AgentIdentity,
  org: string,
): Promise<Session> {
  const membership = who.organizations.find((o) => o.id === org);
  check(
    membership && who.principals.includes(`organization:${org}`),
    "Select an organization you belong to",
    "forbidden",
  );
  const agent = "agent" in who ? who : null;
  check(
    !agent || (agent.organization === org && agent.scopes.includes("read")),
    "Agent cannot access this organization",
    "forbidden",
  );
  const members: Session["members"] = [];
  const seen = new Set<string>();
  let more = true;
  for (let offset = 0; more && offset < 100000;) {
    const [directory] = await people.call("members", {
      principals: [`organization:${org}`],
      ...{ offset },
    });
    check(
      directory?.principal === `organization:${org}`,
      "Directory unavailable",
      "forbidden",
    );
    more = directory.more;
    const previous = members.length;
    for (const { id, name } of directory.people) {
      if (!seen.has(id)) {
        members.push({ id, name });
        seen.add(id);
      }
    }
    if (previous === members.length) break;
    offset += directory.people.length;
  }
  const { id, name } = who.person;
  if (more && !seen.has(id)) members.push({ id, name });
  return {
    organization: org,
    delegated: !!agent?.kit,
    directoryPartial: more,
    members,
    actor: { id, name, ...(agent ? { agent: agent.agent } : {}) },
    admin: membership.role === "admin",
    write: !agent || agent.scopes.includes("write"),
  };
}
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
    if (path === "/api/me" && !useAgent) {
      return c.json({
        organizations: who.organizations.map(({ id, name }) => ({ id, name })),
        connecting: await people.connecting(who),
      });
    }
    const org =
      req.headers.get("x-organization") ??
      ("organization" in who ? who.organization : who.organizations[0]?.id);
    check(typeof org === "string", "An organization is required", "forbidden");
    const session = await sessionFor(people, who, org);
    const trace = req.headers.get("x-kit-trace");
    if (
      session.delegated &&
      trace &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(trace)
    )
      session.trace = trace;
    const methods = actions(db.for(session), session);
    if (path === "/mcp")
      return mcp(req, methods, session.write, !!session.delegated);
    const name = path.slice(5) as keyof typeof methods;
    if (!path.startsWith("/api/") || !Object.hasOwn(methods, name))
      return c.notFound();
    const body = await req.json().catch(() => null);
    return Response.json(methods[name].run(body));
  });
  return app;
}
