import { z } from "zod";
import type { Action } from "./actions.ts";
import { version } from "./mcp.ts";

export function openApi(origin: string, actions: Action[]) {
  const paths: Record<string, Record<string, object>> = {};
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
    const route = (paths[path] ??= {});
    route[action.method.toLowerCase()] = {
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
    };
  }
  paths["/videos/{video}/exports/{revision}"] = {
    get: {
      operationId: "download_video",
      "x-agent-scope": "read",
      parameters: ["video", "revision"].map((name) => ({
        name,
        in: "path",
        required: true,
        schema: { type: name === "video" ? "string" : "integer" },
      })),
      responses: { 200: { description: "Private MP4", content: { "video/mp4": {} } } },
    },
  };
  const videoParameter = {
    name: "video",
    in: "path",
    required: true,
    schema: { type: "string", format: "uuid" },
  };
  paths["/videos/{video}/media"].post = {
    operationId: "upload_media",
    "x-agent-scope": "write",
    parameters: [videoParameter, { name: "name", in: "query", required: true, schema: { type: "string" } }],
    requestBody: { required: true, content: { "video/mp4": {}, "audio/mpeg": {}, "audio/wav": {} } },
    responses: { 200: { description: "Imported media metadata and asset ID" } },
  };
  paths["/videos/{video}/source"] = {
    get: {
      operationId: "download_source",
      "x-agent-scope": "read",
      parameters: [videoParameter],
      responses: { 200: { description: "HyperFrames project", content: { "application/zip": {} } } },
    },
  };
  paths["/videos/{video}/files/{file}"] = {
    get: {
      operationId: "download_media",
      "x-agent-scope": "read",
      parameters: [videoParameter, { name: "file", in: "path", required: true, schema: { type: "string" } }],
      responses: { 200: { description: "Source media" }, 206: { description: "Byte range" } },
    },
  };
  return {
    openapi: "3.1.0",
    info: { title: "Agent Video", version },
    servers: [{ url: origin + "/v1" }],
    security: [{ bearer: [] }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    paths,
  };
}
