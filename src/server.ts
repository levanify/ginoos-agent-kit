import { createHash } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
  McpError,
  ErrorCode,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import {
  connectAccess,
  createAgents,
  readAccessSettings,
} from "@agent-access/client";
import { z } from "zod";
import {
  catalog,
  legacyOwner,
  productNames,
  endpoint,
  MOST_BYTES,
  ProductError,
  products,
  productSession,
  publicTools,
  recent,
  type Product,
  type Session,
} from "./products.ts";
import { references, referenceTools } from "./references.ts";
import { createMemory } from "./contract.ts";
import { home, homeView, homeTool, panel } from "./views.ts";

function missing(): never {
  throw new McpError(
    ErrorCode.InvalidParams,
    "Unavailable or not shared with this connection",
  );
}
/** One line for the operator. Never holds what people wrote, tokens or the words of a product. */
export type Log = (entry: {
  event:
    | "tool"
    | "look"
    | "request"
    | "tools/list"
    | "resources/list"
    | "resources/read"
    | "home"
    | "home/read"
    | "admission";
  trace?: string;
  organization?: string;
  person?: string;
  partial?: boolean;
  dispatched?: boolean;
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
const list = (words: string[]) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(words);
/** Short, because Codex repeats it in the description of every tool. */
const instructions = (names: Product[]) =>
  [
    `Use kit_home to resume shared work. Tool names begin with the product, also where a description leaves that out. Read before editing. After an uncertain write, check history first. Only retry an identical request when the product guarantees replay. Never overwrite a conflict on your own.`,
    ...names.map((name) => catalog[name].guide),
  ].join(" ");
function createServer(
  session: Session,
  names: Product[],
  log: Log,
  connection: string,
  organization: string,
  links: ReturnType<typeof references>,
) {
  const server = new Server(
    { name: "agent-kit", version: "0.1.0-beta.5" },
    {
      capabilities: { tools: {}, resources: {} },
      instructions: instructions(names),
    },
  );
  async function observe<T>(
    event: "tools/list" | "resources/list" | "resources/read" | "home",
    work: () => Promise<T>,
  ) {
    const start = Date.now();
    try {
      const value = await work();
      const meta = value as {
        _meta?: { partial?: boolean };
        structuredContent?: { partial?: boolean };
      };
      log({
        event,
        connection,
        outcome: "ok",
        ms: Date.now() - start,
        partial:
          meta._meta?.partial ?? meta.structuredContent?.partial ?? false,
      });
      return value;
    } catch (error) {
      log({
        event,
        connection,
        ms: Date.now() - start,
        ...(error instanceof McpError
          ? { outcome: "denied" as const }
          : explain(error)),
      });
      throw error;
    }
  }
  server.setRequestHandler(ListToolsRequestSchema, async () =>
    observe("tools/list", async () => {
      const { items, absent } = await session.collect(async (name, p) =>
        publicTools(name, await p.tools()).filter((tool) => {
          const ui = tool._meta?.ui as { visibility?: string[] } | undefined;
          return (
            !(ui?.visibility?.length === 1 && ui.visibility[0] === "app") ||
            legacyOwner(tool.name) === name
          );
        }),
      );
      const degraded = [...new Set([...absent, ...session.stale])];
      // The only place where a model reads that something is missing.
      const first = degraded.length
        ? {
            ...homeTool,
            description: `${homeTool.description} Not answering when this list was made: ${list(degraded)}. Some tools may be missing or cached. Check availability before acting.`,
          }
        : homeTool;
      const tools: Tool[] = [first, ...(links ? referenceTools : []), ...items];
      const policy = tools
        .map((t) => [
          t.name,
          t.annotations,
          t._meta?.kit,
          t._meta?.ui,
          t.inputSchema,
        ])
        .sort(([a], [b]) => String(a).localeCompare(String(b)));
      const capabilities = createHash("sha256")
        .update(
          JSON.stringify([organization, connection, policy], (key, value) =>
            (key === "description" || key === "title") &&
            typeof value === "string"
              ? undefined
              : value,
          ),
        )
        .digest("hex");
      return {
        tools,
        _meta: {
          partial: degraded.length > 0,
          ...(degraded.length ? {} : { capabilities }),
        },
      };
    }),
  );
  server.setRequestHandler(ListResourcesRequestSchema, async () =>
    observe("resources/list", async () => {
      const { items, absent } = await session.collect((_, p) => p.resources());
      return {
        resources: [home, ...items],
        _meta: { partial: absent.length > 0 },
      };
    }),
  );
  server.setRequestHandler(
    ReadResourceRequestSchema,
    async ({ params: { uri } }) =>
      observe("resources/read", async () => {
        if (uri === home.uri) return { contents: [homeView] };
        for (const product of productNames) {
          if (!uri.startsWith(catalog[product].views)) continue;
          const service = await session.connect(product);
          if (!service) return missing();
          const { contents } = await service.read(uri);
          if (contents.some((c) => c.uri !== uri)) return missing();
          return { contents: contents.map(panel) };
        }
        return missing();
      }),
  );
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const args = params.arguments ?? {};
    if (params.name === "kit_home")
      return observe("home", async () => {
        const { query } = z
          .strictObject({ query: z.string().max(200).default("") })
          .parse(args);
        const summary = await recent(session, query);
        return {
          content: [{ type: "text", text: JSON.stringify(summary) }],
          structuredContent: summary,
        };
      });
    const started = Date.now();
    let product: Product | undefined;
    let tool: string | undefined;
    const note = (outcome: "ok" | ProductError["outcome"], reason?: string) =>
      log({
        event: "tool",
        dispatched: !!sent,
        ...(product && { product }),
        // A name that no product knows is something that a model wrote.
        ...(tool && { tool }),
        connection,
        outcome,
        ...(reason && { reason }),
        ms: Date.now() - started,
      });
    let sent: { reads: boolean; retry: string } | undefined;
    try {
      if (
        links &&
        (params.name === "kit_reference" || params.name === "kit_resolve")
      ) {
        const result = await links(
          session,
          organization,
          params.name === "kit_reference",
          args,
          (p, t) => {
            product = p;
            tool = t;
            sent = { reads: true, retry: "read" };
          },
        ).catch(() => undefined);
        note(result ? "ok" : "denied", params.name);
        return (
          result ??
          failure("Unavailable or not shared with this connection", false)
        );
      }
      const target = await session.route(params.name);
      if (!target) throw new ProductError("denied", "no such tool");
      product = target.name;
      const service = await session.connect(target.name);
      if (!service) throw new ProductError("denied", "no grant");
      const found = await service.find(target.tool);
      if (!found || !(target.plain ? found.panel : found.model))
        throw new ProductError("denied", "no such tool");
      tool = target.tool;
      if (!found.allowed) {
        note("refused", "no scope");
        return failure(
          `This connection has no permission to ${found.scope} here. The person can allow it by connecting again.`,
          false,
        );
      }
      const lacking = found.requires.filter((key) => !Object.hasOwn(args, key));
      if (lacking.length) {
        note("refused", "lacks arguments");
        return failure(
          `Read the current state first, then call this again with ${list(lacking)}.`,
          false,
        );
      }
      sent = found;
      const result = await service.call(target.tool, args);
      if (result.isError)
        note(
          (result._meta?.kit as { unconfirmed?: boolean } | undefined)
            ?.unconfirmed
            ? "unconfirmed"
            : "refused",
          codeOf(result),
        );
      else note("ok");
      return result;
    } catch (error) {
      const { outcome, reason } = explain(error);
      note(outcome, reason);
      if (outcome === "denied") return missing();
      if (outcome === "refused")
        return failure((error as ProductError).message, false);
      const its = product
        ? product[0]!.toUpperCase() + product.slice(1)
        : "a product";
      return failure(
        !sent
          ? `Kit could not reach ${its} just now, so this call did nothing. Try it again in a moment. The other products are not affected.`
          : sent.reads
            ? `${its} did not answer. This call only reads, so it is safe to try it again in a moment. The other products are not affected.`
            : `${its} did not confirm this, so nobody knows yet whether it was done. ${sent.retry === "key" ? "Only replay the very same call with its original operation key." : "Check the current state and history before deciding whether to try again. Repeating the very same call could duplicate the write."}`,
        true,
      );
    }
  });
  return server;
}
/** The code at the front of a refusal, as products write it: "invalid: …" or "Refused (invalid): …". Never its words. */
function codeOf({ content }: CallToolResult) {
  const [first] = content;
  if (first?.type !== "text") return;
  const found = /^(?:[A-Z][a-z]+ \(([a-z_]{1,40})\)|([a-z_]{1,40})): /.exec(
    first.text,
  );
  return found?.[1] ?? found?.[2];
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
  const memory = createMemory<Product>();
  const links = references(env.KIT_REFERENCE_KEYS, resource, configured);
  const active = new Map<string, number>();
  const limit = Number(env.KIT_MAX_IN_FLIGHT ?? 64);
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw Error("Invalid KIT_MAX_IN_FLIGHT");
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
    const trace = crypto.randomUUID();
    const report: Log = (entry) => {
      try {
        log({ ...entry, trace });
      } catch {
        /* An observer must not change a tool outcome. */
      }
    };
    let tenant: string | undefined;
    const origin = req.headers.get("origin");
    if (origin && origin !== env.KIT_ORIGIN) {
      report({ event: "admission", outcome: "denied" });
      return new Response(null, { status: 403 });
    }
    try {
      const access = connectAccess(settings, {
        fetch: (input, init) => {
          const headers = new Headers(init?.headers);
          headers.set("x-kit-trace", trace);
          return fetch(input, { ...init, headers });
        },
      });
      const who = await createAgents({
        access,
        resource,
        scopes: [
          "read",
          "write",
          ...(env.KIT_SITES_PUBLISH === "1" ? ["publish" as const] : []),
        ],
      }).who(req);
      if (!("agent" in who)) {
        report({ event: "admission", outcome: "denied" });
        return who;
      }
      if (!who.organization || !who.scopes.includes("read")) {
        report({ event: "admission", outcome: "denied" });
        return new Response(null, { status: 403 });
      }
      if (req.method !== "POST")
        return new Response(null, { status: 405, headers: { Allow: "POST" } });
      const audit: Log = (entry) =>
        report({
          ...entry,
          organization: who.organization ?? undefined,
          ...(entry.product !== "memory" && { person: who.person.id }),
          connection: who.agent.id,
        });
      if ((active.get(who.organization) ?? 0) >= limit) {
        audit({ event: "admission", outcome: "refused", reason: "capacity" });
        return new Response(null, {
          status: 429,
          headers: { "retry-after": "2" },
        });
      }
      tenant = who.organization;
      active.set(tenant, (active.get(tenant) ?? 0) + 1);
      const token = req.headers
        .get("authorization")!
        .replace(/^Bearer\s+/i, "");
      const server = createServer(
        productSession(
          access,
          { token, connection: who.organization + " " + who.agent.id },
          configured,
          AbortSignal.any([req.signal, AbortSignal.timeout(26000)]),
          memory,
          env.KIT_SITES_PUBLISH === "1",
          (product, error) =>
            audit({
              event: "look",
              product,
              connection: who.agent.id,
              ...explain(error),
            }),
          trace,
          (product, tool, ms, ok) =>
            audit({
              event: "home/read",
              product,
              tool,
              ms,
              outcome: ok ? "ok" : "unconfirmed",
            }),
        ),
        [...configured.keys()],
        audit,
        who.agent.id,
        who.organization,
        links,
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
      report({ event: "request", ...explain(error) });
      return Response.json({ error: "Service unavailable" }, { status: 503 });
    } finally {
      if (tenant) {
        const left = active.get(tenant)! - 1;
        if (left) active.set(tenant, left);
        else active.delete(tenant);
      }
    }
  };
}
