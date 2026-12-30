import { z } from "zod";
import { REFUSALS } from "./errors.ts";
import { changes, kinds, schemas } from "./schema.ts";
import { version } from "./version.ts";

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
const member = {
  in: "header",
  name: "X-Member",
  description:
    "The id of the member who writes. Refused as signed_out when somebody else is signed in by then.",
  schema: { type: "string", format: "uuid" },
};
const refusal = (description: string) => ({
  description,
  content: {
    "application/json": { schema: { $ref: "#/components/schemas/Refusal" } },
  },
});
const responses = {
  "200": { description: "Success. Returns JSON." },
  "400": refusal("Validation failed"),
  "401": refusal("Invalid token, or no session"),
  "403": refusal("Permission denied"),
  "404": refusal("Unavailable record"),
  "409": refusal("Stale version or idempotency conflict"),
};
function operation(summary: string, schema?: z.ZodType, withId = false) {
  return {
    summary,
    parameters: [
      ...(withId ? parameters : []),
      ...(schema ? [key, member] : []),
    ],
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
  "/me": {
    get: operation("Your organization, and those you can switch to"),
  },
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
  paths[`/${k}`] = {
    get: {
      ...operation(`List ${k}`),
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
    post: operation(`Create in ${k}`, schemas[k]),
  };
  paths[`/${k}/{id}`] = {
    get: operation("Current record", undefined, true),
    patch: operation(
      "Apply versioned changes",
      z.strictObject({ version: z.int().positive(), changes: changes[k] }),
      true,
    ),
  };
  paths[`/${k}/{id}/context`] = {
    get: operation(
      "Linked pursuits, open tasks and ten recent interactions",
      undefined,
      true,
    ),
  };
  paths[`/${k}/{id}/history`] = {
    get: operation("Earlier revisions, latest first", undefined, true),
  };
}
export const spec = {
  openapi: "3.1.0",
  info: { title: "Agent CRM", version },
  servers: [{ url: "/v1" }],
  security: [{ member: [] }],
  components: {
    securitySchemes: { member: { type: "http", scheme: "bearer" } },
    schemas: {
      Refusal: {
        type: "object",
        required: ["error", "code"],
        properties: {
          error: { type: "string", description: "For people and models" },
          code: {
            type: "string",
            enum: Object.keys(REFUSALS),
            description: "For programs. It never changes its meaning.",
          },
        },
      },
    },
  },
  paths,
};
