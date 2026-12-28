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
export const productNames = [
  "office",
  "sites",
  "tables",
  "whiteboard",
  "brain",
  "memory",
] as const;
export type Product = (typeof productNames)[number];
type Manifest = {
  prefix: string;
  operations: string[];
  callbacks: string[];
  app?: typeof apps.tables;
};
const embedded = (id: keyof typeof apps, operations: string[]): Manifest => ({
  prefix: "ui://kit/" + id + "/",
  operations,
  callbacks: [],
  app: apps[id],
});
export const catalog: Record<Product, Manifest> = {
  tables: embedded("tables", [
    "list_bases",
    "create_base",
    "read_base",
    "read_records",
    "summarize_records",
    "list_edits",
    "edit_base",
    "import_csv",
    "undo_change",
    "base_history",
    "record_history",
    "read_file",
    "export_csv",
    "find_duplicates",
  ]),
  whiteboard: embedded("whiteboard", [
    "list_boards",
    "create_board",
    "read_board",
    "list_comments",
    "list_edits",
    "edit_board",
    "undo_change",
    "board_history",
    "list_versions",
    "compare_versions",
    "look_at_board",
    "check_board",
    "plan_layout",
    "read_picture",
  ]),
  brain: embedded("brain", [
    "search",
    "entities",
    "open",
    "related",
    "feed",
    "feeding_plan",
    "correct",
  ]),
  memory: embedded("memory", ["recall", "remember", "forget"]),
  office: {
    prefix: "ui://office/",
    operations: [
      "search",
      "fetch",
      "download",
      "open",
      "upload",
      "create",
      "edit",
      "undo",
      "restore",
      "merge",
      "share",
      "delete",
      "decide",
      "session",
    ],
    callbacks: ["fetch", "edit", "undo"],
  },
  sites: {
    prefix: "ui://agent-sites/",
    operations: [
      "get_guide",
      "list_sites",
      "get_site",
      "create_site",
      "get_upload_link",
      "get_download_link",
      "trash_site",
      "read_files",
      "edit_files",
      "preview_site",
      "publish_site",
      "load_preview",
      "query_data",
      "write_data",
      "refresh_source",
    ],
    callbacks: ["load_preview"],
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
  token: string,
  configured: Map<Product, string>,
  signal: AbortSignal,
  publishSites = false,
  failed: (name: Product, error: unknown) => void = () => {},
) {
  async function connect(name: Product, ms = CALL_MS) {
    const resource = configured.get(name);
    if (!resource) return;
    const pass = await access
      .call("delegate", { token, resource })
      .catch((e) => {
        if (e instanceof AccessError && e.code === "forbidden")
          return undefined;
        throw e;
      });
    if (!pass || (name === "memory") !== pass.personal) return;
    const request = <T>(method: string, params: object, schema: z.ZodType<T>) =>
      rpc(
        resource,
        pass.token,
        method,
        params,
        schema,
        AbortSignal.any([signal, AbortSignal.timeout(ms)]),
      );
    const publish =
      name === "sites" && publishSites && pass.scopes.includes("publish");
    const app = catalog[name].app;
    return {
      tools: async () =>
        (await request("tools/list", {}, ListToolsResultSchema)).tools.filter(
          (t) =>
            catalog[name].operations.includes(t.name) &&
            (t.name === "publish_site"
              ? publish
              : pass.scopes.includes("write") ||
                t.annotations?.readOnlyHint === true),
        ),
      resources: async () =>
        app
          ? [app.resource]
          : (
              await request("resources/list", {}, ListResourcesResultSchema)
            ).resources.filter((r) => r.uri.startsWith(catalog[name].prefix)),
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
        if (name === "sites" && tool === "publish_site") {
          const checked = z
            .object({
              version: z.number().int().positive(),
              expected_draft: z.number().int().positive(),
              expected_live: z.number().int().positive().nullable(),
            })
            .safeParse(args);
          if (!publish || !checked.success)
            return Promise.resolve({
              isError: true,
              content: [
                {
                  type: "text" as const,
                  text: "Publication needs separate permission, the chosen version and expected_draft and expected_live from get_site.",
                },
              ],
            });
        }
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
                kit: { writable: pass.scopes.includes("write") },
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
    const parts = await Promise.allSettled(
      [...configured.keys()].map(async (name) => {
        const look = async () => {
          const product = await connect(name, LOOK_MS);
          return product ? get(name, product) : [];
        };
        return within(LOOK_MS, look()).catch((error) => {
          failed(name, error);
          throw error;
        });
      }),
    );
    const partial = parts.some((p) => p.status === "rejected");
    if (parts.every((p) => p.status === "rejected"))
      throw Error("No products available");
    return {
      items: parts.flatMap((p) => (p.status === "fulfilled" ? p.value : [])),
      partial,
    };
  }
  return { connect, collect };
}
export type Session = ReturnType<typeof productSession>;

export function publicTools(name: Product, tools: Tool[]): Tool[] {
  return tools.flatMap((tool) => {
    const original = tool.name;
    const ui = z
      .object({ resourceUri: z.string().optional() })
      .optional()
      .parse(tool._meta?.ui);
    if (ui?.resourceUri && !ui.resourceUri.startsWith(catalog[name].prefix))
      throw Error("Unexpected view");
    // Existing standalone panels call the native names. Only expose those aliases to apps.
    const callback = catalog[name].callbacks.includes(original);
    const alias = callback
      ? [
          {
            ...tool,
            _meta: { ...tool._meta, ui: { ...ui, visibility: ["app"] } },
          },
        ]
      : [];
    if (original === "load_preview") return alias;
    const app = catalog[name].app;
    const display = app?.launch.includes(original)
      ? { _meta: { ...tool._meta, ui: { resourceUri: app.resource.uri } } }
      : {};
    return [{ ...tool, ...display, name: name + "_" + original }, ...alias];
  });
}
export function route(tool: string) {
  for (const name of productNames) {
    const product = catalog[name];
    if (product.callbacks.includes(tool)) return { name, tool };
    if (tool.startsWith(name + "_")) {
      const native = tool.slice(name.length + 1);
      if (native !== "load_preview" && product.operations.includes(native))
        return { name, tool: native };
    }
  }
}
const files = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      title: z.string(),
      at: z.string().optional(),
      place: z.string().optional(),
    }),
  ),
});
const sites = z.object({
  sites: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      last_change: z.object({ at: z.string() }).nullish(),
    }),
  ),
});
type Item = {
  id: string;
  title: string;
  type: string;
  at?: string;
  open: string;
  place?: string;
};
export async function recent(session: Session, query: string) {
  const available: Product[] = [];
  const { items, partial } = await session.collect<Item>(
    async (name, product) => {
      available.push(name);
      if (name === "memory" || name === "brain") return [];
      if (name === "tables" || name === "whiteboard") {
        const table = name === "tables";
        const key = table ? "bases" : "boards";
        const result = await product.call(
          "list_" + key,
          !table && query ? { text: query.slice(0, 200) } : {},
        );
        const text = result.content.find((item) => item.type === "text")?.text;
        if (result.isError || !text) throw Error("Cannot list work");
        const list = z
          .array(
            z.object({
              id: z.string(),
              title: z.string(),
              updated: z.string().optional(),
            }),
          )
          .parse(JSON.parse(text)[key]);
        return list
          .filter(
            (row) =>
              !table || row.title.toLowerCase().includes(query.toLowerCase()),
          )
          .map((row) => ({
            id: row.id,
            title: row.title,
            type: table ? "base" : "board",
            at: row.updated,
            open: table ? "tables_read_base" : "whiteboard_read_board",
          }));
      }
      if (name === "office") {
        const result = await product.call("search", query ? { query } : {});
        // Office answers with each place that matches, best first. Here a file counts once.
        const seen = new Set<string>();
        return files
          .parse(result.structuredContent)
          .results.filter(
            (f) =>
              ["spreadsheet", "document", "deck"].includes(f.type) &&
              !seen.has(f.id) &&
              seen.add(f.id),
          )
          .map((f) => ({ ...f, open: "office_open" }));
      }
      const list = sites.parse(
        (await product.call("list_sites", {})).structuredContent,
      );
      return list.sites
        .filter((s) => s.name.toLowerCase().includes(query.toLowerCase()))
        .map((s) => ({
          id: s.id,
          title: s.name,
          type: "site",
          at: s.last_change?.at,
          open: "sites_preview_site",
        }));
    },
  );
  return {
    partial,
    available: available.sort(),
    items: items
      .sort(
        (a, b) =>
          (b.at ?? "").localeCompare(a.at ?? "") || a.id.localeCompare(b.id),
      )
      .slice(0, 30),
  };
}
