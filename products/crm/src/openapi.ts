import { z } from "zod";
import { kinds, schemas } from "./schema.js";
const parameters = [
  {
    in: "path",
    name: "id",
    required: true,
    schema: { type: "string", format: "uuid" },
  },
];
const key = {
  in: "header",
  name: "Idempotency-Key",
  schema: { type: "string", maxLength: 160 },
};
const responses = {
  "200": { description: "Success. Returns JSON." },
  "400": { description: "Validation failed" },
  "401": { description: "Invalid token" },
  "403": { description: "Permission denied" },
  "404": { description: "Unavailable record" },
  "409": { description: "Stale version or idempotency conflict" },
};
function operation(summary: string, schema?: z.ZodType, withId = false) {
  return {
    summary,
    parameters: [...(withId ? parameters : []), ...(schema ? [key] : [])],
    responses,
    ...(schema
      ? {
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: z.toJSONSchema(schema, {
                  io: "input",
                  target: "draft-2020-12",
                }),
              },
            },
          },
        }
      : {}),
  };
}
const paths: Record<string, unknown> = {
  "/workspace": {
    get: operation("All visible records, identity, stages and members"),
  },
  "/import": {
    post: operation(
      "Preview or import people from CSV",
      z.strictObject({ csv: z.string(), commit: z.boolean() }),
    ),
  },
};
for (const k of kinds) {
  const patch =
    k === "interactions"
      ? schemas.interactions.omit({ followUp: true }).partial()
      : schemas[k].partial();
  paths["/" + k] = {
    get: {
      ...operation("List " + k),
      parameters: [
        "q",
        "related",
        "limit",
        "offset",
        "ownerId",
        "status",
        "dueThrough",
      ].map((name) => ({
        name,
        in: "query",
        schema: {
          type: ["limit", "offset"].includes(name) ? "integer" : "string",
        },
      })),
    },
    post: operation("Create in " + k, schemas[k]),
  };
  paths["/" + k + "/{id}"] = {
    get: operation("Current record", undefined, true),
    patch: operation(
      "Apply versioned changes",
      z.strictObject({ version: z.int().positive(), changes: patch }),
      true,
    ),
  };
  paths["/" + k + "/{id}/context"] = {
    get: operation(
      "Linked pursuits, open tasks and ten recent interactions",
      undefined,
      true,
    ),
  };
  paths["/" + k + "/{id}/history"] = {
    get: operation("Earlier revisions, latest first", undefined, true),
  };
}
export const spec = {
  openapi: "3.1.0",
  info: { title: "Agent CRM", version: "0.1.1" },
  servers: [{ url: "/v1" }],
  security: [{ member: [] }],
  components: {
    securitySchemes: { member: { type: "http", scheme: "bearer" } },
  },
  paths,
};
