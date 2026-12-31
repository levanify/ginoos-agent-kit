/** OpenAPI, made from the actions that have a path. */
import type { Action } from "./action.ts";
import { inputJsonSchema } from "./json-schema.ts";
import type { Product } from "./product.ts";

type Json = Readonly<Record<string, unknown>>;
export interface ApiOptions<R = unknown> {
  readonly title: string;
  readonly version: string;
  readonly description?: string;
  /** With the prefix of the routes, such as https://notes.example.com/v1. */
  readonly server: string;
  /** The last word on one operation, for a product whose document looks different. */
  readonly operation?: (made: Json, action: Action<R>) => Json;
  /** The last word on the document. */
  readonly document?: (made: Json) => Json;
}

/** The document of a product. Programs may have read it already, so its form is as it was. */
export function describe<R>({ actions }: Product<R>, options: ApiOptions<R>): Json {
  const { title, version, description, server, operation, document } = options;
  const paths: Record<string, Json> = {};
  for (const action of actions) {
    if (action.path === undefined) continue;
    const address = action.path.replace(/:(\w+)/g, "{$1}");
    const made = operationOf(action);
    const said = operation ? operation(made, action) : made;
    paths[address] = { ...paths[address], [action.method.toLowerCase()]: said };
  }
  const made = {
    openapi: "3.1.0",
    info: { title, version, ...(description !== undefined && { description }) },
    servers: [{ url: server }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    paths,
  };
  return document?.(made) ?? made;
}
function operationOf(action: Action<unknown>): Json {
  const { name, method, path = "", description, scope, inputSchema, answer } = action;
  const properties = (inputSchema.properties ?? {}) as Json;
  const required = (inputSchema.required ?? []) as readonly string[];
  const inPath = (field: string) => path.split("/").includes(`:${field}`);
  const parameters = Object.entries(properties)
    .filter(([field]) => inPath(field) || method === "GET")
    .map(([field, schema]) => ({
      name: field,
      in: inPath(field) ? "path" : "query",
      required: required.includes(field),
      schema,
    }));
  const schema = {
    type: "object",
    properties: Object.fromEntries(Object.entries(properties).filter(([field]) => !inPath(field))),
    required: required.filter((field) => !inPath(field)),
    additionalProperties: false,
  };
  const done = action.announced
    ? { content: { "application/json": { schema: inputJsonSchema(answer) } } }
    : {};
  return {
    ...{ operationId: name, summary: description, parameters, "x-agent-scope": scope },
    ...(method !== "GET" && { requestBody: { content: { "application/json": { schema } } } }),
    responses: {
      200: { description: "Done", ...done },
      default: { description: "Refused, with a reason" },
    },
  };
}
