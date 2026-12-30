import { createParser } from "eventsource-parser";
import { z } from "zod";
import { AccessError, type connectAccess } from "@agent-access/client";
import {
  CallToolResultSchema,
  ListResourcesResultSchema,
  ListToolsResultSchema,
  ReadResourceResultSchema,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";

import { apps } from "./apps/index.ts";
import {
  contractOf,
  itemsOf,
  type Contract,
  type Item,
  type Memory,
} from "./contract.ts";

export const productNames = [
  "office",
  "sites",
  "tables",
  "whiteboard",
  "video",
  "brain",
  "memory",
] as const;
export type Product = (typeof productNames)[number];
type Known = {
  /** Where the addresses of its panels begin. */
  views: string;
  /** For the model, on top of what the tools say. */
  guide: string;
  /** Private to one person, who allows it separately. */
  personal?: true;
  /** For products without a panel of their own. */
  app?: typeof apps.tables;
};
/** What Kit decides about each product. Its tools say the rest: docs/product-contract.md */
export const catalog: Record<Product, Known> = {
  office: {
    views: "ui://office/",
    guide: "Show files with office_open.",
  },
  sites: {
    views: "ui://agent-sites/",
    guide: "Show sites with sites_preview_site, and never publish on your own.",
  },
  tables: {
    views: "ui://kit/tables/",
    guide: "Show bases with tables_read_base.",
    app: apps.tables,
  },
  whiteboard: {
    views: "ui://kit/whiteboard/",
    guide: "Show boards with whiteboard_read_board.",
    app: apps.whiteboard,
  },
  video: {
    views: "ui://agent-video/",
    guide:
      "Open timelines with video_open_video. Render with video_start_render and poll video_render_status.",
  },
  brain: {
    views: "ui://kit/brain/",
    guide: "Show sources with brain_open.",
    app: apps.brain,
  },
  memory: {
    views: "ui://kit/memory/",
    guide:
      "Use memory only when asked, show it with memory_recall, and never copy private facts into shared work without approval.",
    personal: true,
    app: apps.memory,
  },
};
export function endpoint(raw: string) {
  const url = new URL(raw);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href !== raw
  )
    throw Error("Use a canonical HTTPS endpoint, or HTTP on loopback only");
  return url.href;
}
export function products(env: NodeJS.ProcessEnv) {
  const configured = new Map<Product, string>();
  for (const name of productNames) {
    const url = env[name.toUpperCase() + "_MCP"];
    if (url) configured.set(name, endpoint(url));
  }
  if (!configured.size || new Set(configured.values()).size !== configured.size)
    throw Error("Configure distinct product MCP endpoints");
  return configured;
}

const envelope = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.literal(1),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});
/**
 * Why a product did not answer. `refused` and `denied` mean that it did nothing. After `unconfirmed` nobody
 * knows. `reason` is for the log of the operator, so it never quotes the product.
 */
export class ProductError extends Error {
  readonly outcome: "refused" | "denied" | "unconfirmed";
  readonly reason: string;
  constructor(
    outcome: ProductError["outcome"],
    reason: string,
    message = reason,
  ) {
    super(message);
    this.outcome = outcome;
    this.reason = reason;
  }
}
/** Invalid request, unknown method and invalid parameters: found before anything was done. */
const REJECTED = [-32600, -32601, -32602];
/** For looking around, where one slow product must not hold up the others. */
const LOOK_MS = 5_000;
const CALL_MS = 50_000;
/** What Sites takes, the most of all products. The same goes for answers. */
export const MOST_BYTES = 32 * 1024 * 1024;
async function rpc<T>(
  url: string,
  token: string,
  method: string,
  params: object,
  schema: z.ZodType<T>,
  signal: AbortSignal,
) {
  const res = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
      authorization: "Bearer " + token,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok || !res.body)
    throw new ProductError(
      res.status === 401 || res.status === 403 ? "denied" : "unconfirmed",
      "status " + res.status,
    );
  const decoder = new TextDecoder();
  let length = 0,
    body = "";
  let reply: z.infer<typeof envelope> | undefined;
  const parser = res.headers
    .get("content-type")
    ?.startsWith("text/event-stream")
    ? createParser({
        onEvent: ({ data }) => {
          if (!data || reply) return;
          const frame = envelope.safeParse(JSON.parse(data));
          if (frame.success) reply = frame.data;
        },
      })
    : undefined;
  for await (const chunk of res.body) {
    length += chunk.byteLength;
    if (length > MOST_BYTES)
      throw new ProductError("unconfirmed", "response too large");
    const text = decoder.decode(chunk, { stream: true });
    if (!parser) body += text;
    else {
      parser.feed(text);
      if (reply) break;
    }
  }
  if (!parser) reply = envelope.parse(JSON.parse(body + decoder.decode()));
  if (!reply) throw new ProductError("unconfirmed", "incomplete response");
  if (reply.error)
    throw new ProductError(
      REJECTED.includes(reply.error.code) ? "refused" : "unconfirmed",
      "code " + reply.error.code,
      reply.error.message.slice(0, 1_000),
    );
  return schema.parse(reply.result);
}

/** Also counts the time that Access takes, which cannot be cancelled. */
function within<T>(ms: number, work: Promise<T>) {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ProductError("unconfirmed", "timeout")),
      ms,
    );
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export function productSession(
  access: ReturnType<typeof connectAccess>,
  { token, connection }: { token: string; connection: string },
  configured: Map<Product, string>,
  signal: AbortSignal,
  memory: Memory<Product>,
  publishSites = false,
  failed: (name: Product, error: unknown) => void = () => {},
) {
  async function connect(name: Product, ms = CALL_MS) {
    const resource = configured.get(name);
    if (!resource) return;
    // Counts the time that Access takes too.
    const late = AbortSignal.timeout(ms);
    const pass = await access
      .call("delegate", { token, resource })
      .catch((e) => {
        if (e instanceof AccessError && e.code === "forbidden")
          return undefined;
        throw e;
      });
    const { app, personal, views } = catalog[name];
    if (!pass || (personal === true) !== pass.personal) return;
    const request = <T>(
      method: string,
      params: object,
      schema: z.ZodType<T>,
      ...limits: AbortSignal[]
    ) =>
      rpc(
        resource,
        pass.token,
        method,
        params,
        schema,
        AbortSignal.any([signal, late, ...limits]),
      );
    const may = ({ scope }: Contract) =>
      pass.scopes.includes(scope) && (scope !== "publish" || publishSites);
    /** Asks the product, and remembers the answer. */
    async function learn() {
      const { tools } = await request(
        "tools/list",
        {},
        ListToolsResultSchema,
        AbortSignal.timeout(LOOK_MS),
      );
      const offered = tools.filter(contractOf);
      if (tools.length && !offered.length)
        throw new ProductError("denied", "no contract");
      memory.keep(connection, name, offered);
      return offered;
    }
    return {
      find: async (tool: string) => {
        if (!memory.contracts(name).has(tool)) await learn();
        const found = memory.contracts(name).get(tool);
        return found && { ...found, allowed: may(found) };
      },
      /** What this connection may use. */
      contracts: async () => {
        // A read-only connection may have discovered this product first.
        const tools = memory.recall(connection, name) ?? (await learn());
        return tools
          .map((tool) => [tool.name, contractOf(tool)!] as const)
          .filter(([, c]) => may(c));
      },
      tools: async () => {
        const tools = await learn().catch((error) => {
          const kept = memory.recall(connection, name);
          // A product that says no is not a product that is down.
          if (!kept || (error as ProductError).outcome === "denied")
            throw error;
          failed(name, error);
          return kept;
        });
        return tools.filter((tool) => may(contractOf(tool)!));
      },
      resources: async () =>
        app
          ? [app.resource]
          : (
              await request("resources/list", {}, ListResourcesResultSchema)
            ).resources.filter((r) => r.uri.startsWith(views)),
      read: async (uri: string) => {
        if (app) {
          if (uri !== app.resource.uri) throw Error("Unknown panel");
          return { contents: [app.view] };
        }
        return request("resources/read", { uri }, ReadResourceResultSchema);
      },
      call: async (
        tool: string,
        args: object,
      ): Promise<z.infer<typeof CallToolResultSchema>> => {
        const result = await request(
          "tools/call",
          { name: tool, arguments: args },
          CallToolResultSchema,
        );
        return app
          ? {
              ...result,
              _meta: {
                ...result._meta,
                kit: {
                  ...(result._meta?.kit as object),
                  writable: pass.scopes.includes("write"),
                },
              },
            }
          : result;
      },
    };
  }
  async function collect<T>(
    get: (
      name: Product,
      product: NonNullable<Awaited<ReturnType<typeof connect>>>,
    ) => Promise<T[]>,
  ) {
    const names = [...configured.keys()];
    const parts = await Promise.allSettled(
      names.map(async (name) => {
        const look = async () => {
          const product = await connect(name, LOOK_MS);
          return product ? get(name, product) : [];
        };
        // A little longer, so that what is remembered can still take the place of a late answer.
        return within(LOOK_MS + 1_000, look()).catch((error) => {
          failed(name, error);
          throw error;
        });
      }),
    );
    const absent = names.filter((_, i) => parts[i]!.status === "rejected");
    if (absent.length === names.length) throw Error("No products available");
    return {
      items: parts.flatMap((p) => (p.status === "fulfilled" ? p.value : [])),
      absent,
    };
  }
  /** Which product and tool a name means. Panels of products use plain names. */
  async function route(tool: string) {
    for (const name of configured.keys())
      if (tool.startsWith(name + "_"))
        return { name, tool: tool.slice(name.length + 1), plain: false };
    const owner = () =>
      [...configured.keys()].find(
        (name) => memory.contracts(name).get(tool)?.panel,
      );
    let name = owner();
    if (!name) {
      await collect(async (_, product) => product.tools());
      name = owner();
    }
    return name && { name, tool, plain: true };
  }
  return { connect, collect, route };
}
export type Session = ReturnType<typeof productSession>;

export function publicTools(name: Product, tools: Tool[]): Tool[] {
  return tools.flatMap((tool) => {
    const { panel, model, requires } = contractOf(tool)!;
    const { kit: _, ...meta } = tool._meta ?? {};
    const ui = z
      .object({ resourceUri: z.string().optional() })
      .optional()
      .parse(meta.ui);
    if (ui?.resourceUri && !ui.resourceUri.startsWith(catalog[name].views))
      throw Error("Unexpected view");
    const app = catalog[name].app;
    const shown = app?.launch.includes(tool.name)
      ? { resourceUri: app.resource.uri }
      : meta.ui;
    const { inputSchema: input } = tool;
    return [
      ...(model
        ? [
            {
              ...tool,
              name: name + "_" + tool.name,
              ...(requires.length && {
                inputSchema: {
                  ...input,
                  required: [
                    ...new Set([...(input.required ?? []), ...requires]),
                  ],
                },
              }),
              _meta: { ...meta, ...(shown ? { ui: shown } : {}) },
            },
          ]
        : []),
      ...(panel
        ? [{ ...tool, _meta: { ...meta, ui: { ...ui, visibility: ["app"] } } }]
        : []),
    ];
  });
}
type Work = Omit<Item, "open"> & { open: Open };
type Open = { tool: string; arguments: Record<string, unknown> };
export async function recent(session: Session, query: string) {
  const start: { title: string; open: Open }[] = [];
  const { items, absent } = await session.collect<Work>(
    async (name, product) => {
      const contracts = await product.contracts();
      for (const [tool, contract] of contracts)
        if (contract.start)
          start.push({
            title: contract.start,
            open: { tool: name + "_" + tool, arguments: {} },
          });
      const lists = contracts.find(([, contract]) => contract.home);
      if (!lists) return [];
      const [tool, { home }] = lists;
      const result = await product.call(
        tool,
        query ? { [home!.search]: query.slice(0, 200) } : {},
      );
      if (result.isError) throw Error("Cannot list work");
      return itemsOf(result._meta).map((item) => ({
        ...item,
        open: { ...item.open, tool: name + "_" + item.open.tool },
      }));
    },
  );
  return {
    partial: absent.length > 0,
    start: start.sort((a, b) => a.title.localeCompare(b.title)),
    items: items
      .sort(
        (a, b) =>
          (b.at ?? "").localeCompare(a.at ?? "") || a.id.localeCompare(b.id),
      )
      .slice(0, 30),
  };
}
