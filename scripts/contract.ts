import { readFileSync } from "node:fs";
import {
  ListToolsResultSchema,
  ListResourcesResultSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { productNames } from "../src/products.ts";
import { inspect, differences } from "../src/compatibility.ts";

const snapshot = (file: string) => {
  const data = z
    .object({
      product: z.enum(productNames),
      catalog: ListToolsResultSchema,
      views: ListResourcesResultSchema,
    })
    .parse(JSON.parse(readFileSync(file, "utf8")));
  if (data.catalog.nextCursor || data.views.nextCursor)
    throw Error("Collect all pages before comparing snapshots");
  return inspect(data.product, data.catalog.tools, data.views.resources);
};
const [, , candidate, baseline] = process.argv;
if (!candidate)
  throw Error(
    "Supply a candidate fixture and optionally its released fixture.",
  );
const inventory = snapshot(candidate);
const changes = baseline ? differences(snapshot(baseline), inventory) : [];
console.log(JSON.stringify({ inventory, changes }, null, 2));
if (changes.length) process.exitCode = 1;
