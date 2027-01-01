/** OpenAPI, made from the actions that have a path. */
import type { Action } from "./action.ts";
import { Unavailable } from "./errors.ts";
import { isRecord } from "./fields.ts";
import { inputJsonSchema } from "./json-schema.ts";
import { type Product, type Refusals, usualRefusals } from "./product.ts";

type Json = Readonly<Record<string, unknown>>;
export interface ApiOptions<R = unknown> {
  readonly title: string;
  readonly version: string;
  readonly description?: string;
  /** With the prefix of the routes, such as https://notes.example.com/v1. */
  readonly server: string;
  /**
   * Says what a refusal looks like, with the codes of each action. Left out: only that there can be one, as in documents
   * that are released already.
   */
  readonly refused?: {
    /** Codes that a call can get before the action runs, or from what it works with, such as those of Agent Access. */
    readonly also?: readonly string[];
    /** The JSON Schema of what `refusals.json` of the product gives. Left out: that of the usual body. */
    readonly body?: (codes: readonly string[]) => Json;
  };
  /** The last word on one operation, for a product whose document looks different. */
  readonly operation?: (made: Json, action: Action<R>) => Json;
  /** The last word on the document. */
  readonly document?: (made: Json) => Json;
}

/** The document of a product. Programs may have read it already, so its form is as it was. */
export function describe<R>({ actions, refusals }: Product<R>, options: ApiOptions<R>): Json {
  const { title, version, description, server, refused, operation, document } = options;
  const { also = [], body = usualBody } = refused ?? {};
  if (refused && body === usualBody && refusals.json !== usualRefusals.json)
    throw new Error(
      "This product has its own `refusals.json`. Say in `refused.body` what it gives.",
    );
  const paths: Record<string, Json> = {};
  for (const action of actions) {
    if (action.path === undefined) continue;
    const address = action.path.replace(/:(\w+)/g, "{$1}");
    const no = refused && body([...new Set([...codesOf(action, refusals), ...also])].sort());
    const made = operationOf(action, no);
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
/** What can go wrong with every action, and what it says itself. */
function codesOf(action: Action<unknown>, refusals: Refusals): string[] {
  const { invalid, scope, tooLarge, notJson, broken } = refusals;
  const always = [invalid([{ path: [], message: "" }]), scope(action), broken];
  // Only what sends a body can send a wrong one.
  const ofBody = action.method === "GET" ? [] : [tooLarge, notJson];
  return [...action.errors, ...always, ...ofBody, Unavailable].map(({ code }) => code);
}
const usualBody = (codes: readonly string[]): Json => {
  const code = {
    description: "For programs. More codes may follow.",
    anyOf: [{ enum: codes }, { type: "string" }],
  };
  const message = { type: "string", description: "What is wrong, and what to do now." };
  const required = ["code", "message"];
  const error = { type: "object", properties: { code, message }, required };
  return { type: "object", properties: { error }, required: ["error"] };
};
function operationOf(action: Action<unknown>, refused: Json | undefined): Json {
  const { name, method, path = "", description, scope, inputSchema, answer } = action;
  const properties = isRecord(inputSchema.properties) ? inputSchema.properties : {};
  const { required: names } = inputSchema;
  const required = Array.isArray(names) ? names.filter((name) => typeof name === "string") : [];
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
      default: {
        description: "Refused, with a reason",
        ...(refused && { content: { "application/json": { schema: refused } } }),
      },
    },
  };
}
