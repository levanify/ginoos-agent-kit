import { managed } from "./access.js";
import { createServer, type IncomingMessage } from "node:http";
import { readFileSync } from "node:fs";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { Store, dbPath } from "./store.js";
import { createMcp, message } from "./tools.js";
import { CrmError } from "./client.js";
import { spec } from "./openapi.js";
import { seed } from "./demo.js";
async function body(req: IncomingMessage) {
  if (!req.headers["content-type"]?.startsWith("application/json"))
    throw new CrmError(415, "Expected application/json");
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > 1500000)
      throw new CrmError(413, "Request too large");
    parts.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    throw new CrmError(400, "Malformed JSON");
  }
}
export function serve(
  store: Store,
  authorize = managed(store.db, process.env),
) {
  return createServer(async (req, res) => {
    const path = req.url ?? "/",
      method = req.method ?? "";
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    );
    function json(status: number, value: unknown) {
      res
        .writeHead(status, { "content-type": "application/json" })
        .end(JSON.stringify(value));
    }
    try {
      if (path === "/openapi.json") return json(200, spec);
      if (path === "/health") return json(200, { ok: true, version: "0.2.0" });
      const kit = path === "/kit/mcp";
      if (kit || path === "/mcp" || path.startsWith("/v1/")) {
        if (
          req.headers.origin &&
          new URL(req.headers.origin).host !== req.headers.host
        )
          throw new CrmError(403, "Cross-origin request refused");
        if (kit && !authorize) throw new CrmError(404, "Unavailable");
        const token =
          kit && authorize
            ? await authorize(req.headers.authorization ?? "")
            : (req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1] ?? "");
        const trace = req.headers["x-kit-trace"];
        if (
          typeof token !== "string" &&
          typeof trace === "string" &&
          /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(trace)
        )
          token.trace = trace;
        store.auth(token);
        if (kit || path === "/mcp") {
          if (method !== "POST") return json(405, { error: "Use POST" });
          const input = await body(req);
          const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: undefined,
            enableJsonResponse: true,
          });
          const mcp = createMcp(store, token);
          res.on("close", () => void mcp.close());
          await mcp.connect(transport);
          await transport.handleRequest(req, res, input);
          return;
        }
        const data = method === "GET" ? undefined : await body(req);
        const key = req.headers["idempotency-key"];
        return json(
          200,
          store.run(
            token,
            method,
            path.slice(3),
            data,
            typeof key === "string" ? key : undefined,
          ),
        );
      }
      const file = path.split("?")[0];
      if (
        method === "GET" &&
        (file === "/" || /^\/assets\/[\w-]+\.(css|js)$/.test(file))
      ) {
        const content = readFileSync(
          new URL(
            "../web" + (file === "/" ? "/index.html" : file),
            import.meta.url,
          ),
        );
        res
          .writeHead(200, {
            "content-type":
              file === "/"
                ? "text/html; charset=utf-8"
                : file.endsWith(".css")
                  ? "text/css"
                  : "text/javascript",
          })
          .end(content);
        return;
      }
      json(404, { error: "Not found" });
    } catch (e) {
      if (!res.headersSent)
        json(
          e instanceof CrmError
            ? e.status
            : e instanceof z.ZodError
              ? 400
              : 500,
          { error: message(e) },
        );
      else res.end();
    }
  });
}
if (import.meta.main) {
  process.umask(0o077);
  const demo = process.argv.includes("--demo");
  const store = new Store(demo ? ":memory:" : dbPath());
  const authorize = managed(store.db, process.env);
  if (authorize && demo)
    throw Error("Managed mode cannot use the in-memory demo");
  const port = Number(process.env.PORT ?? 4600);
  const host = process.env.HOST ?? "127.0.0.1";
  const base = "http://localhost:" + port;
  let token = "";
  if (!authorize && !store.db.prepare("SELECT 1 FROM members LIMIT 1").get()) {
    token = store.add(
      process.env.CRM_NAME ?? "Alex Morgan",
      "editor",
      demo ? undefined : process.env.CRM_TOKEN,
    ).token;
    if (demo) seed(store, token);
  }
  serve(store).listen(port, host, () => {
    console.log("Agent CRM   " + base);
    if (token && (demo || !process.env.CRM_TOKEN))
      console.log(
        "Save this private sign-in link. Shown once.\n" +
          base +
          "/#token=" +
          encodeURIComponent(token),
      );
  });
}
