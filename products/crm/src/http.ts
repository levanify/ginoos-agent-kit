import { readFileSync } from "node:fs";
import type { People } from "@agent-access/client";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { creates, updates } from "./actions.ts";
import type { Database } from "./database.ts";
import { refuse } from "./errors.ts";
import { spec } from "./openapi.ts";
import { accessDoor, type Entered, localDoor } from "./people.ts";
import { problem } from "./problem.ts";
import { kinds } from "./schema.ts";
import { createMcp } from "./tools.ts";
import { version } from "./version.ts";

const web = new URL(
  import.meta.url.endsWith(".ts") ? "../dist/web/" : "../web/",
  import.meta.url,
);
const kindOf = z.enum(kinds);
type Env = { Variables: { entered: Entered } };

/** `people` is Agent Access. Without it, members sign in with the tokens that this CRM gave them. */
export function application(db: Database, origin: string, people?: People) {
  const door = people ? accessDoor(db, people, origin) : localDoor(db);
  const app = new Hono<Env>();
  app.onError((error) => {
    const { message, code, status } = problem(error);
    return Response.json({ error: message, code }, { status });
  });
  app.notFound(() => refuse("not_found", "Not found"));

  app.use("*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
  });
  app.use("*", async (c, next) => {
    const from = c.req.header("origin");
    if (from !== undefined && from !== origin)
      refuse("forbidden", "Cross-origin request refused");
    await next();
  });
  app.use(
    "*",
    bodyLimit({
      maxSize: 1_500_000,
      onError: () => refuse("too_large", "Request too large"),
    }),
  );
  app.get("/health", (c) => c.json({ ok: true, version }));
  app.get("/openapi.json", (c) => c.json(spec));
  app.use(
    "*",
    async (c, next) => (await door.page(c.req.raw)) ?? (await next()),
  );

  app.get("/", (c) => {
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    return c.html(readFileSync(new URL("index.html", web), "utf8"));
  });
  app.get("/assets/:file{[\\w-]+\\.(?:css|js)}", (c) => {
    const file = c.req.param("file");
    return c.body(readFileSync(new URL(`assets/${file}`, web), "utf8"), 200, {
      "Content-Type": file.endsWith(".css") ? "text/css" : "text/javascript",
    });
  });

  const enter = async (c: Context<Env>, next: () => Promise<void>) => {
    const entered = await door.enter(c.req.raw);
    if (entered instanceof Response) return entered;
    c.set("entered", entered);
    return next();
  };
  app.use("/mcp", enter);
  app.post("/mcp", async (c) => {
    const { caller, kit } = c.get("entered");
    const server = createMcp(caller, { kit });
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      await server.close();
    }
  });

  app.use("/v1/*", enter);
  app.use("/v1/*", async (c, next) => {
    const asked = c.req.header("x-member");
    if (
      asked !== undefined &&
      asked !== (await c.get("entered").caller.member()).id
    )
      refuse(
        "signed_out",
        "Somebody else is signed in now, and nothing was saved. Sign in again.",
      );
    return next();
  });
  const key = (c: Context<Env>) => c.req.header("idempotency-key");
  app.get("/v1/me", (c) => c.json(c.get("entered").me));
  app.get("/v1/workspace", async (c) => {
    const { act } = c.get("entered").caller;
    return c.json(await act("workspace", {}, (crm) => crm.workspace()));
  });
  app.post("/v1/import", async (c) => {
    const { act } = c.get("entered").caller;
    return c.json(
      await act("import_people", {}, async (crm) =>
        crm.importPeople(await body(c), key(c)),
      ),
    );
  });
  app.get("/v1/:kind", async (c) => {
    const { act } = c.get("entered").caller;
    const kind = kindOf.parse(c.req.param("kind"));
    return c.json(
      await act("search", {}, (crm) => crm.list(kind, c.req.query())),
    );
  });
  app.post("/v1/:kind", async (c) => {
    const { act } = c.get("entered").caller;
    const kind = kindOf.parse(c.req.param("kind"));
    return c.json(
      await act(creates[kind], {}, async (crm) =>
        crm.create(kind, await body(c), key(c)),
      ),
    );
  });
  /** The routes of one record. The id is what the action is about. */
  const one = (c: Context<Env, "/v1/:kind/:id">) => {
    const { kind, id } = c.req.param();
    const { act } = c.get("entered").caller;
    return { kind: kindOf.parse(kind), id, act };
  };
  app.get("/v1/:kind/:id", async (c) => {
    const { kind, id, act } = one(c);
    return c.json(await act("get", { id }, (crm) => crm.get(kind, id)));
  });
  app.patch("/v1/:kind/:id", async (c) => {
    const { kind, id, act } = one(c);
    return c.json(
      await act(updates[kind], { id }, async (crm) =>
        crm.update(kind, id, await body(c), key(c)),
      ),
    );
  });
  app.get("/v1/:kind/:id/context", async (c) => {
    const { kind, id, act } = one(c);
    return c.json(
      await act("get_context", { id }, (crm) => crm.context(kind, id)),
    );
  });
  app.get("/v1/:kind/:id/history", async (c) => {
    const { kind, id, act } = one(c);
    return c.json(await act("history", { id }, (crm) => crm.history(kind, id)));
  });
  app.on(["PUT", "PATCH", "POST", "DELETE"], "/v1/*", () =>
    refuse("unsupported", "Unsupported operation"),
  );
  app.all("/mcp", (c) => {
    c.header("Allow", "POST");
    return c.json({ error: "Use POST", code: "unsupported" }, 405);
  });
  return app;
}

async function body(c: Context): Promise<unknown> {
  if (!c.req.header("content-type")?.startsWith("application/json"))
    refuse("not_json", "Expected application/json");
  return c.req.json().catch(() => refuse("invalid", "Malformed JSON"));
}
