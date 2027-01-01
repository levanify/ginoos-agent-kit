/** OpenAPI for programs, made from the routes of src/actions.ts. */
import { inputJsonSchema } from "@agent-kit/product/effect/schema";
import { bodyOf } from "./actions.ts";
import { REFUSALS } from "./codes.ts";
import { kinds } from "./model.ts";
import { api } from "./tools.ts";
import { version } from "./version.ts";

const id = {
  in: "path",
  name: "id",
  required: true,
  schema: { type: "string", format: "uuid" },
};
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
const filters = [
  ...["q", "related", "limit", "offset", "ownerId", "status", "dueThrough"],
].map((name) => ({
  name,
  in: "query",
  schema: {
    type: ["limit", "offset"].includes(name) ? "integer" : "string",
  },
}));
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
/** What a route takes and gives, in the form that programs have read since the first version. */
function operation(name: string, path: string, summary: string) {
  const body = bodyOf(name);
  return {
    summary,
    parameters: [
      ...(path.includes("/:id") ? [id] : []),
      ...(name === "search" ? filters : []),
      ...(body ? [key, member] : []),
    ],
    responses,
    ...(body && {
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              $schema: "https://json-schema.org/draft/2020-12/schema",
              ...inputJsonSchema(body),
            },
          },
        },
      },
    }),
  };
}

const paths: Record<string, Record<string, ReturnType<typeof operation>>> = {
  // Who asks is no action: nobody has to hear that a page looked.
  "/me": {
    get: operation(
      "me",
      "/me",
      "Your organization, and those you can switch to",
    ),
  },
};
for (const { name, path = "", method, description } of api.actions) {
  // A route that takes every kind of record is a path for each of them.
  const all = path.startsWith("/:kind") ? kinds : [""];
  for (const kind of all) {
    const address = path.replace(":kind", kind).replace(":id", "{id}");
    const summary = name === "search" ? `${description} ${kind}` : description;
    paths[address] = {
      ...paths[address],
      [method.toLowerCase()]: operation(name, path, summary),
    };
  }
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
