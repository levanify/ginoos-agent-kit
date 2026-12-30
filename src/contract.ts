import { z } from "zod";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

/** What products say about themselves in `_meta.kit`: docs/product-contract.md */
const contract = z.object({
  v: z.literal(1),
  scope: z.enum(["read", "write", "publish"]).optional(),
  panel: z.boolean().optional(),
  reference: z
    .array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/))
    .min(1)
    .max(5)
    .optional(),
  retry: z.enum(["read", "key", "reconcile", "job"]).optional(),
  actionVersion: z.number().int().positive().optional(),
  requires: z.array(z.string()).default([]),
  home: z.object({ search: z.string() }).optional(),
  start: z.string().optional(),
});
const ui = z.object({
  resourceUri: z.string().optional(),
  visibility: z.array(z.string()).optional(),
});
export type Contract = {
  scope: "read" | "write" | "publish";
  /** Changes nothing, so it can always be sent again. */
  reads: boolean;
  retry: "read" | "key" | "reconcile" | "job";
  actionVersion: number;
  /** Offered by its plain name, to panels only. */
  panel: boolean;
  /** Offered to models, under the name of its product. */
  model: boolean;
  reference?: string[];
  requires: string[];
  home?: { search: string };
  start?: string;
};
/** Nothing if the product does not offer the tool through Kit. */
export function contractOf(tool: Tool): Contract | undefined {
  const said = contract.safeParse(tool._meta?.kit);
  if (!said.success) return;
  const { scope, panel, requires, home, start } = said.data;
  const display = ui.safeParse(tool._meta?.ui ?? {});
  if (!display.success) return;
  const model = display.data?.visibility?.includes("model") ?? true;
  const reads = tool.annotations?.readOnlyHint === true;
  const retry = said.data.retry ?? (reads ? "read" : "reconcile");
  if (
    (retry === "read") !== reads ||
    (scope === "read" && !reads) ||
    (home && !reads)
  )
    return;
  return {
    scope: scope ?? (tool.annotations?.readOnlyHint ? "read" : "write"),
    reads,
    retry,
    actionVersion: said.data.actionVersion ?? 1,
    ...(said.data.reference && { reference: said.data.reference }),
    panel: panel === true || !model,
    model,
    requires,
    ...(home && { home }),
    ...(start && { start }),
  };
}

const items = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    type: z.string(),
    at: z.string().optional(),
    place: z.string().optional(),
    open: z.object({
      tool: z.string(),
      arguments: z.record(z.string(), z.unknown()),
    }),
  }),
);
export type Item = z.infer<typeof items>[number];
export const itemsOf = (meta?: Record<string, unknown>) =>
  z.object({ kit: z.object({ items }) }).parse(meta).kit.items;

/** Descriptions for degraded discovery only. A dispatch always obtains live authority. */
export function createMemory<Product extends string>() {
  const lists = new Map<
    string,
    { data: string; expires: number; size: number }
  >();
  const pending = new Map<string, symbol>();
  let bytes = 0;
  function remove(key: string) {
    bytes -= lists.get(key)?.size ?? 0;
    lists.delete(key);
  }
  return {
    refresh(connection: string, product: Product, scopes: string[]) {
      const key = JSON.stringify([connection, product]);
      const token = Symbol();
      const scope = [...scopes].sort().join(",");
      pending.set(key, token);
      const current = () => pending.get(key) === token;
      return {
        finish(tools?: Tool[]) {
          if (!current()) return;
          pending.delete(key);
          if (!tools) return;
          remove(key);
          const data = JSON.stringify({ scope, tools });
          const size = Buffer.byteLength(data);
          if (size > 4 * 1024 * 1024) return;
          lists.set(key, { data, size, expires: Date.now() + 300000 });
          bytes += size;
          while (lists.size > 500 || bytes > 32 * 1024 * 1024)
            remove(lists.keys().next().value!);
        },
        fallback(): Tool[] | undefined {
          const entry = lists.get(key);
          if (!entry || entry.expires <= Date.now() || !current()) return;
          const saved = JSON.parse(entry.data);
          return saved.scope === scope ? saved.tools : undefined;
        },
      };
    },
    revoke(connection: string, product: Product) {
      const key = JSON.stringify([connection, product]);
      pending.delete(key);
      remove(key);
    },
  };
}
export type Memory<Product extends string> = ReturnType<
  typeof createMemory<Product>
>;
