/** What one request of a connection may do with its products. Nothing here outlives the request but `memory`. */

import type { connectAccess, KitProduct } from "@agent-access/client";
import { type Contract, contractOf } from "@agent-kit/product";
import {
  type CallToolResult,
  CallToolResultSchema,
  ListResourcesResultSchema,
  ListToolsResultSchema,
  ReadResourceResultSchema,
  type Resource,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";
import { apps } from "./apps/index.ts";
import type { Memory } from "./memory.ts";
import { endpoint, MOST_BYTES, ProductError, rpc, within } from "./rpc.ts";
import { publicView, withPrefix } from "./tools.ts";

/** For looking around, where one slow product must not hold up the others. */
const LOOK_MS = 5_000;
const CALL_MS = 24_000;
const MOST_CATALOG = 4 * 1024 * 1024;

export interface SessionOptions {
  access: Pick<ReturnType<typeof connectAccess>, "call">;
  /** Of the agent, for Kit. */
  token: string;
  /** Whose tools are remembered. */
  connection: string;
  signal: AbortSignal;
  memory: Memory;
  trace?: string;
  /** A product did not answer while looking around. */
  failed?: (handle: string, error: unknown) => void;
  /** Kit itself called a tool, for the home view. */
  child?: (handle: string, tool: string, ms: number, ok: boolean) => void;
}

export function createSession(options: SessionOptions) {
  const { access, token, connection, signal, memory, trace, failed = () => {} } = options;
  /** Products whose tools are from memory. */
  const stale = new Set<string>();

  function open(product: KitProduct, late: AbortSignal) {
    const { handle, scopes } = product;
    const address = { url: endpoint(product.resource), token: product.pass.token, trace };
    const app = apps[handle];
    const request = <T>(
      method: string,
      params: object,
      schema: z.ZodType<T>,
      ...limits: AbortSignal[]
    ) => rpc(address, method, params, schema, AbortSignal.any([signal, late, ...limits]));
    const may = ({ scope }: Contract) => scopes.includes(scope);

    async function learn(mayRemember = false): Promise<Tool[]> {
      const refresh = memory.refresh(connection, handle, scopes);
      const deadline = AbortSignal.timeout(LOOK_MS);
      try {
        const tools = await pages(async (params) => {
          const page = await request("tools/list", params, ListToolsResultSchema, deadline);
          return { items: page.tools, next: page.nextCursor };
        });
        const offered = tools.filter((tool) => contractOf(tool));
        if (tools.length && !offered.length) throw new ProductError("denied", "no contract");
        requireOnce(tools.map(({ name }) => name));
        refresh.finish(offered);
        return offered;
      } catch (error) {
        if (error instanceof ProductError && error.outcome === "denied") {
          refresh.finish([]);
          throw error;
        }
        const last = mayRemember ? refresh.fallback() : undefined;
        refresh.finish();
        if (!last) throw error;
        stale.add(handle);
        failed(handle, error);
        return last;
      }
    }
    /** What this connection may do, with what the product says about it. */
    const allowed = async (mayRemember = false) =>
      (await learn(mayRemember)).flatMap((tool) => {
        const contract = contractOf(tool);
        return contract && may(contract) ? [{ tool, contract }] : [];
      });

    return {
      product,
      async find(name: string) {
        const tool = (await learn()).find((each) => each.name === name);
        const contract = tool && contractOf(tool);
        return contract && { ...contract, allowed: may(contract) };
      },
      contracts: () => allowed(),
      tools: async () => (await allowed(true)).map(({ tool }) => tool),
      async resources(): Promise<Resource[]> {
        if (app) return [app.resource];
        const resources = await pages(async (params) => {
          const page = await request("resources/list", params, ListResourcesResultSchema);
          return { items: page.resources, next: page.nextCursor };
        });
        requireOnce(resources.map(({ uri }) => uri));
        return resources
          .filter(({ uri }) => uri.startsWith("ui://"))
          .map((resource) => publicView(handle, resource));
      },
      /** `asked` is the address through Kit, and `uri` the one in the product. */
      async read(asked: string, uri: string) {
        if (app) return app.resource.uri === asked ? [app.view] : undefined;
        const { contents } = await request("resources/read", { uri }, ReadResourceResultSchema);
        if (contents.some((content) => content.uri !== uri)) return undefined;
        return contents.map((content) => withPrefix(handle, { ...content, uri: asked }));
      },
      async call(tool: string, args: object): Promise<CallToolResult> {
        const params = { name: tool, arguments: args };
        const result = await request("tools/call", params, CallToolResultSchema);
        if (!app) return result;
        const kit = { ...(result._meta?.kit as object), writable: scopes.includes("write") };
        return { ...result, _meta: { ...result._meta, kit } };
      },
    };
  }
  type Opened = ReturnType<typeof open>;

  /** Nothing if this connection may not use it, or if there is no such product. */
  async function connect(handle: string): Promise<Opened | undefined> {
    // Counts the time that Access takes too.
    const late = AbortSignal.timeout(CALL_MS);
    const [product] = await access.call("products", { token, handle });
    if (product) return open(product, late);
    memory.revoke(connection, handle);
    return undefined;
  }

  /** Asks all products at once, and goes on without those that do not answer. */
  async function collect<T>(get: (product: Opened) => Promise<T[]>) {
    const products = await access.call("products", { token });
    const parts = await Promise.all(
      products.map(async (product) => {
        // A little longer, so that what is remembered can still take the place of a late answer.
        const work = within(LOOK_MS + 1_000, get(open(product, AbortSignal.timeout(LOOK_MS))));
        const items = await work.catch((error: unknown) => {
          failed(product.handle, error);
          return null;
        });
        return { handle: product.handle, items };
      }),
    );
    const absent: string[] = [];
    const items: T[] = [];
    let size = 0;
    for (const part of parts) {
      const length = part.items ? Buffer.byteLength(JSON.stringify(part.items)) : 0;
      if (!part.items || size + length > MOST_BYTES - 65_536) {
        absent.push(part.handle);
        continue;
      }
      items.push(...part.items);
      size += length;
    }
    if (products.length && absent.length === products.length) throw Error("No products available");
    return { items, absent };
  }
  return { connect, collect, stale, child: options.child };
}
export type Session = ReturnType<typeof createSession>;

function requireOnce(names: string[]) {
  if (new Set(names).size !== names.length) throw new ProductError("denied", "duplicate names");
}
async function pages<T>(
  read: (params: { cursor?: string }) => Promise<{ items: T[]; next: string | undefined }>,
): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  let size = 0;
  do {
    if (seen.size >= 32 || (cursor !== undefined && seen.has(cursor)))
      throw new ProductError("unconfirmed", "incomplete catalog");
    if (cursor !== undefined) seen.add(cursor);
    const page = await read(cursor === undefined ? {} : { cursor });
    size += Buffer.byteLength(JSON.stringify(page.items));
    if (size > MOST_CATALOG || items.length + page.items.length > 2_048)
      throw new ProductError("unconfirmed", "catalog too large");
    items.push(...page.items);
    cursor = page.next;
  } while (cursor !== undefined);
  return items;
}
