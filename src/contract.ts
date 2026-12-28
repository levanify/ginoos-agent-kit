import { z } from "zod";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";

/** What products say about themselves in `_meta.kit`: docs/product-contract.md */
const contract = z.object({
  v: z.literal(1),
  scope: z.enum(["read", "write", "publish"]).optional(),
  panel: z.boolean().optional(),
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
  /** Offered by its plain name, to panels only. */
  panel: boolean;
  /** Offered to models, under the name of its product. */
  model: boolean;
  requires: string[];
  home?: { search: string };
  start?: string;
};
/** Nothing if the product does not offer the tool through Kit. */
export function contractOf(tool: Tool): Contract | undefined {
  const said = contract.safeParse(tool._meta?.kit);
  if (!said.success) return;
  const { scope, panel, requires, home, start } = said.data;
  const model =
    ui.safeParse(tool._meta?.ui).data?.visibility?.includes("model") ?? true;
  return {
    scope: scope ?? (tool.annotations?.readOnlyHint ? "read" : "write"),
    reads: tool.annotations?.readOnlyHint === true,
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

/** How many tool lists are remembered, one for each connection and product. */
const MOST_LISTS = 500;
/**
 * What products said last, for when they do not answer. Lost at a restart, and nothing depends on it.
 * Descriptions can name what one organization has, so a list is only for the connection that received it.
 */
export function createMemory<Product extends string>() {
  const contracts = new Map<Product, Map<string, Contract>>();
  const lists = new Map<string, string>();
  const keyOf = (connection: string, product: Product) =>
    JSON.stringify([connection, product]);
  return {
    contracts: (product: Product): ReadonlyMap<string, Contract> =>
      contracts.get(product) ?? new Map(),
    keep(connection: string, product: Product, tools: Tool[]) {
      const known = contracts.get(product) ?? new Map<string, Contract>();
      // Added to and not replaced: another connection may be offered more.
      for (const tool of tools) known.set(tool.name, contractOf(tool)!);
      contracts.set(product, known);
      const key = keyOf(connection, product);
      lists.delete(key);
      lists.set(key, JSON.stringify(tools));
      if (lists.size > MOST_LISTS) lists.delete(lists.keys().next().value!);
    },
    recall(connection: string, product: Product): Tool[] | undefined {
      const list = lists.get(keyOf(connection, product));
      return list && JSON.parse(list);
    },
  };
}
export type Memory<Product extends string> = ReturnType<
  typeof createMemory<Product>
>;
