import { z } from "zod";
import type { Action } from "./action.ts";
import type { FileRoute } from "./files.ts";
import { version } from "./mcp.ts";

export function openApi(origin: string, actions: Action[], files: FileRoute[]) {
  const paths: Record<string, Record<string, object>> = {};
  function add(method: string, path: string, operation: object) {
    const key = path.replace(/:(\w+)/g, "{$1}");
    paths[key] = { ...paths[key], [method.toLowerCase()]: operation };
  }
  for (const action of actions) {
    const path = action.path.replace(/:(\w+)/g, "{$1}");
    const schema = z.toJSONSchema(action.input, { io: "input" });
    const fields = Object.entries(schema.properties ?? {});
    const parameters = fields
      .filter(([key]) => path.includes("{" + key + "}") || action.method === "GET")
      .map(([name, field]) => ({
        name,
        in: path.includes("{" + name + "}") ? "path" : "query",
        required: schema.required?.includes(name) ?? false,
        schema: field,
      }));
    const body = Object.fromEntries(fields.filter(([key]) => !path.includes("{" + key + "}")));
    const required = schema.required?.filter((name) => Object.hasOwn(body, name)) ?? [];
    add(action.method, action.path, {
      operationId: action.name,
      summary: action.description,
      parameters,
      "x-agent-scope": action.kit.scope,
      ...(action.method === "POST" && {
        requestBody: {
          required: required.length > 0,
          content: {
            "application/json": {
              schema: { type: "object", properties: body, required, additionalProperties: false },
            },
          },
        },
      }),
      responses: { 200: { description: "Success" }, default: { description: "Request refused" } },
    });
  }
  for (const { method, path, scope, spec } of files) add(method, path, { ...spec, "x-agent-scope": scope });
  return {
    openapi: "3.1.0",
    info: { title: "Agent Video", version },
    servers: [{ url: origin + "/v1" }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    paths,
  };
}
