import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  McpError,
  ErrorCode,
} from "@modelcontextprotocol/sdk/types.js";
import {
  connectAccess,
  createAgents,
  readAccessSettings,
} from "@agent-access/client";
import { z } from "zod";
import {
  catalog,
  productNames,
  endpoint,
  MOST_BYTES,
  ProductError,
  products,
  productSession,
  publicTools,
  recent,
  route,
  type Product,
  type Session,
} from "./products.ts";
import { home, homeView, homeTool, panel } from "./views.ts";

function missing(): never {
  throw new McpError(
    ErrorCode.InvalidParams,
    "Unavailable or not shared with this connection",
  );
}
/** One line for the operator. Never holds what people wrote, tokens or the words of a product. */
export type Log = (entry: {
  event: "tool" | "look" | "request";
  product?: Product;
  tool?: string;
  connection?: string;
  outcome: "ok" | ProductError["outcome"];
  reason?: string;
  ms?: number;
}) => void;
function explain(error: unknown): {
  outcome: ProductError["outcome"];
  reason: string;
} {
  if (error instanceof ProductError)
    return { outcome: error.outcome, reason: error.reason };
  const { name, cause } = error instanceof Error ? error : new Error();
  const code = (cause as { code?: unknown } | undefined)?.code;
  return {
    outcome: "unconfirmed",
    reason: typeof code === "string" ? code : name,
  };
}
const failure = (text: string, unconfirmed: boolean) => ({
  isError: true,
  content: [{ type: "text" as const, text }],
  ...(unconfirmed && { _meta: { kit: { unconfirmed } } }),
});
function createServer(session: Session, log: Log, connection: string) {
  const server = new Server(
    { name: "agent-kit", version: "0.1.0-beta.2" },
    {
      capabilities: { tools: {}, resources: {} },
      instructions:
        "Use kit_home to resume shared work. Each product tool starts with office_, sites_, tables_, whiteboard_, brain_ or memory_. Use these prefixes for names in tool descriptions. To display a base, board, source or personal memory use tables_read_base, whiteboard_read_board, brain_open or memory_recall. Use memory only on explicit request. Never copy private facts into shared work without approval. Use office_fetch with what history or sites_get_site for context. Read current contents before editing. Preserve native change IDs on retries. Show results with office_open or sites_preview_site. Never automatically overwrite a conflict or publish a draft.",
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const { items, partial } = await session.collect(async (name, p) =>
      publicTools(name, await p.tools()),
    );
    return { tools: [homeTool, ...items], _meta: { partial } };
  });
  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    const { items, partial } = await session.collect((_, p) => p.resources());
    return { resources: [home, ...items], _meta: { partial } };
  });
  server.setRequestHandler(
    ReadResourceRequestSchema,
    async ({ params: { uri } }) => {
      if (uri === home.uri) return { contents: [homeView] };
      for (const product of productNames) {
        if (!uri.startsWith(catalog[product].prefix)) continue;
        const service = await session.connect(product);
        if (!service) return missing();
        const { contents } = await service.read(uri);
        if (contents.some((c) => c.uri !== uri)) return missing();
        return { contents: contents.map(panel) };
      }
      return missing();
    },
  );
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const args = params.arguments ?? {};
    if (params.name === "kit_home") {
      const { query } = z
        .strictObject({ query: z.string().max(500).default("") })
        .parse(args);
      const summary = await recent(session, query);
      return {
        content: [{ type: "text", text: JSON.stringify(summary) }],
        structuredContent: summary,
      };
    }
    const target = route(params.name);
    if (!target) return missing();
    const started = Date.now();
    const note = (outcome: "ok" | ProductError["outcome"], reason?: string) =>
      log({
        event: "tool",
        product: target.name,
        tool: target.tool,
        connection,
        outcome,
        ...(reason && { reason }),
        ms: Date.now() - started,
      });
    let sent = false;
    try {
      const service = await session.connect(target.name);
      if (!service) throw new ProductError("denied", "no grant");
      sent = true;
      const result = await service.call(target.tool, args);
      note(result.isError ? "refused" : "ok");
      return result;
    } catch (error) {
      const { outcome, reason } = explain(error);
      note(outcome, reason);
      if (outcome === "denied") return missing();
      if (outcome === "refused")
        return failure((error as ProductError).message, false);
      return failure(
        sent
          ? "Product did not confirm the result. Check current history before retrying. Reuse the original change ID."
          : "Kit could not check access just now. Nothing was changed. Try again in a moment.",
        true,
      );
    }
  });
  return server;
}
export function gateway(
  env: NodeJS.ProcessEnv,
  log: Log = (entry) =>
    console.log(JSON.stringify({ at: new Date().toISOString(), ...entry })),
) {
  const settings = readAccessSettings(env);
  if (!settings) throw Error("Register Kit with Agent Access first");
  endpoint(settings.url + "/");
  const resource = endpoint((env.KIT_ORIGIN ?? "") + "/mcp");
  if (
    new URL(resource).origin !== env.KIT_ORIGIN ||
    new URL(settings.url).origin !== settings.url
  )
    throw Error("Kit and Access require origins without paths");
  const configured = products(env);
  if ([...configured.values()].includes(resource))
    throw Error("Recursive product address");
  const access = connectAccess(settings);
  const agents = createAgents({
    access,
    resource,
    scopes:
      env.KIT_SITES_PUBLISH === "1"
        ? ["read", "write", "publish"]
        : ["read", "write"],
  });
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return Response.json({ ok: true });
    const metadata = agents.metadata(req);
    if (metadata && req.method === "GET") return metadata;
    if (url.pathname !== "/mcp") return new Response(null, { status: 404 });
    const origin = req.headers.get("origin");
    if (origin && origin !== env.KIT_ORIGIN)
      return new Response(null, { status: 403 });
    try {
      const who = await agents.who(req);
      if (!("agent" in who)) return who;
      if (!who.organization || !who.scopes.includes("read"))
        return new Response(null, { status: 403 });
      if (req.method !== "POST")
        return new Response(null, { status: 405, headers: { Allow: "POST" } });
      const token = req.headers
        .get("authorization")!
        .replace(/^Bearer\s+/i, "");
      const server = createServer(
        productSession(
          access,
          token,
          configured,
          req.signal,
          env.KIT_SITES_PUBLISH === "1",
          (product, error) =>
            log({
              event: "look",
              product,
              connection: who.agent.id,
              ...explain(error),
            }),
        ),
        log,
        who.agent.id,
      );
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
        maxRequestBodySize: MOST_BYTES,
      });
      await server.connect(transport);
      try {
        return await transport.handleRequest(req);
      } finally {
        await server.close();
      }
    } catch (error) {
      log({ event: "request", ...explain(error) });
      return Response.json({ error: "Service unavailable" }, { status: 503 });
    }
  };
}
