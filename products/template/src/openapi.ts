import { z } from "zod";
import type { Action } from "./action.ts";
import { product } from "./product.ts";

export function openApi(origin: string, actions: readonly Action[]) {
  const paths: Record<string, Record<string, object>> = {};
  for (const { name, method, path, description, scope, input } of actions) {
    const { properties = {}, required = [] } = z.toJSONSchema(input, { io: "input" });
    const inPath = (field: string) => path.split("/").includes(`:${field}`);
    const parameters = Object.entries(properties)
      .filter(([field]) => inPath(field) || method === "GET")
      .map(([name, schema]) => ({
        ...{ name, in: inPath(name) ? "path" : "query", required: required.includes(name), schema },
      }));
    const schema = {
      type: "object",
      properties: Object.fromEntries(Object.entries(properties).filter(([field]) => !inPath(field))),
      required: required.filter((field) => !inPath(field)),
      additionalProperties: false,
    };
    const address = path.replace(/:(\w+)/g, "{$1}");
    paths[address] = {
      ...paths[address],
      [method.toLowerCase()]: {
        ...{ operationId: name, summary: description, parameters, "x-agent-scope": scope },
        ...(method === "POST" && { requestBody: { content: { "application/json": { schema } } } }),
        responses: { 200: { description: "Done" }, default: { description: "Refused, with a reason" } },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: product.title, version: product.version },
    servers: [{ url: `${origin}/v1` }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    paths,
  };
}
