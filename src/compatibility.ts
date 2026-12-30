import { createHash } from "node:crypto";
import type { Tool, Resource } from "@modelcontextprotocol/sdk/types.js";
import { contractOf } from "./contract.ts";
import { catalog, legacyOwner, publicTools, type Product } from "./products.ts";

function structural(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(structural);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, v]) => [key, structural(v)]),
    );
  return value;
}
export function schemaId(value: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(structural(value)))
    .digest("hex");
}

export type Inventory = Record<
  string,
  { version: number; shape: string; panel: boolean; schemaBytes: number }
>;

/** Run against a single fixture and role. Snapshot only contracts, never examples or actual inputs. */
export function inspect(
  product: Product,
  tools: Tool[],
  resources: Resource[],
): Inventory {
  const inventory: Inventory = Object.create(null);
  const views = new Set<string>();
  for (const view of resources) {
    if (!view.uri.startsWith(catalog[product].views)) continue;
    if (views.has(view.uri)) throw Error("Duplicate view " + view.uri);
    if (view.mimeType !== "text/html;profile=mcp-app")
      throw Error("Invalid app media type");
    views.add(view.uri);
  }
  for (const tool of tools) {
    if (!tool._meta?.kit) continue;
    const contract = contractOf(tool);
    if (!contract) throw Error("Invalid Kit contract on " + tool.name);
    if (tool.name.startsWith(product + "_"))
      throw Error("Already namespaced " + tool.name);
    const properties = tool.inputSchema.properties ?? {};
    for (const key of [
      ...contract.requires,
      ...(contract.reference ?? []),
      ...(contract.home ? [contract.home.search] : []),
    ])
      if (!Object.hasOwn(properties, key))
        throw Error("Missing field " + key + " on " + tool.name);
    if (contract.reference && !contract.reads)
      throw Error("Reference targets must be reads");
    if (product === "memory" && (contract.home || contract.reference))
      throw Error("Personal data cannot enter shared discovery");
    if (
      contract.panel &&
      legacyOwner(tool.name) &&
      legacyOwner(tool.name) !== product
    )
      throw Error("Reserved legacy callback " + tool.name);
    const uri = (tool._meta.ui as { resourceUri?: string } | undefined)
      ?.resourceUri;
    if (uri && !views.has(uri))
      throw Error("Missing resource for " + tool.name);
    publicTools(product, [tool]);
    const name = product + "_" + tool.name;
    if (inventory[name]) throw Error("Duplicate tool " + name);
    inventory[name] = {
      version: contract.actionVersion,
      panel: contract.panel,
      shape: schemaId({
        input: tool.inputSchema,
        output: tool.outputSchema,
        requires: contract.requires,
        scope: contract.scope,
        reference: contract.reference,
        retry: contract.retry,
        model: contract.model,
        panel: contract.panel,
        home: contract.home,
      }),
      schemaBytes: Buffer.byteLength(JSON.stringify(tool.inputSchema)),
    };
  }
  if (!Object.keys(inventory).length)
    throw Error("No tools available for this fixture");
  return inventory;
}
export function differences(previous: Inventory, next: Inventory) {
  const problems: string[] = [];
  for (const [name, old] of Object.entries(previous)) {
    const current = next[name];
    if (!current) problems.push(name + " removed");
    else if (current.version < old.version)
      problems.push(name + " version regressed");
    else if (old.shape !== current.shape && current.version === old.version)
      problems.push(name + " changed without a version increment");
  }
  return problems;
}
