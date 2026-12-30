import { readFileSync } from "node:fs";
import type { People } from "@agent-access/client";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { Crm } from "./crm.ts";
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
  const crmOf = (c: Context<Env>) => {
    const { session, directory } = c.get("entered");
    return new Crm(db, session, directory);
  };

  app.use("/mcp", enter);
  app.post("/mcp", async (c) => {
    const { session, report } = c.get("entered");
    const server = createMcp(() => crmOf(c), {
      kit: session.via === "kit",
      report,
    });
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
  const key = (c: Context<Env>) => c.req.header("idempotency-key");
  app.get("/v1/me", (c) => c.json(c.get("entered").me));
  app.get("/v1/workspace", async (c) => c.json(await crmOf(c).workspace()));
  app.post("/v1/import", async (c) =>
    c.json(await crmOf(c).importPeople(await body(c), key(c))),
  );
  app.get("/v1/:kind", (c) =>
    c.json(crmOf(c).list(kindOf.parse(c.req.param("kind")), c.req.query())),
  );
  app.post("/v1/:kind", async (c) =>
    c.json(
      await crmOf(c).create(
        kindOf.parse(c.req.param("kind")),
        await body(c),
        key(c),
      ),
    ),
  );
  app.get("/v1/:kind/:id", (c) =>
    c.json(crmOf(c).get(kindOf.parse(c.req.param("kind")), c.req.param("id"))),
  );
  app.patch("/v1/:kind/:id", async (c) => {
    const { kind, id } = c.req.param();
    return c.json(
      await crmOf(c).update(kindOf.parse(kind), id, await body(c), key(c)),
    );
  });
  app.get("/v1/:kind/:id/context", (c) =>
    c.json(
      crmOf(c).context(kindOf.parse(c.req.param("kind")), c.req.param("id")),
    ),
  );
  app.get("/v1/:kind/:id/history", (c) =>
    c.json(
      crmOf(c).history(kindOf.parse(c.req.param("kind")), c.req.param("id")),
    ),
  );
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
