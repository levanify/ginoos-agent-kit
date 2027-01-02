/** What products say over MCP, what can go wrong with them, and what the operator reads about it. */
import type { AgentIdentity, Outcome } from "@agent-access/client/effect";
import { isoDateTimeOffset, refusal } from "@miso-agent-stack/product/effect";
import { Context, Effect, type Redacted, Schema } from "effect";

/** Of what is asked and of what is answered. Sites takes this much, the most of all products. */
export const MOST_BYTES = 32 * 1024 * 1024;

/**
 * Why a product did not answer. `refused` and `denied` mean that it did nothing. After `unconfirmed` nobody
 * knows. `reason` is for the log of the operator, so it never quotes the product.
 */
export class Unanswered extends refusal<Unanswered>()("Unanswered", {
  status: 502,
  code: "unanswered",
  fields: {
    outcome: Schema.Literals(["refused", "denied", "unconfirmed"]),
    reason: Schema.String,
  },
}) {}
export const unanswered = (
  outcome: Unanswered["outcome"],
  reason: string,
  message = reason,
): Unanswered => new Unanswered({ outcome, reason, message });

/** The code of the network, or else the kind of the error. Never its words. */
export const reasonOf = (error: unknown): string => {
  const { name, cause } = error instanceof Error ? error : { name: "Error", cause: undefined };
  const isCoded = typeof cause === "object" && cause !== null && "code" in cause;
  return isCoded && typeof cause.code === "string" ? cause.code : name;
};

/** Never says which of the two it is. The number is part of the text that clients know. */
export class NotShared extends refusal<NotShared>()("NotShared", {
  status: 404,
  code: "not_shared",
}) {}
export const NOT_SHARED = "Unavailable or not shared with this connection";
export const notShared = (): NotShared =>
  new NotShared({ message: `MCP error -32602: ${NOT_SHARED}` });

const Meta = Schema.Record(Schema.String, Schema.Unknown);
const optional = Schema.optionalKey;
const text = optional(Schema.String);
const flag = optional(Schema.Boolean);

const isBase64 = (value: string) => {
  try {
    atob(value);
    return true;
  } catch {
    return false;
  }
};
const Base64 = Schema.String.check(Schema.makeFilter(isBase64, { expected: "base64" }));

const Icon = Schema.Struct({
  src: Schema.String,
  mimeType: text,
  sizes: optional(Schema.Array(Schema.String)),
  theme: optional(Schema.Literals(["light", "dark"])),
});
const icons = optional(Schema.Array(Icon));
/** A JSON schema. Of its parts Kit only looks whether they are objects. */
const Shape = Schema.StructWithRest(
  Schema.Struct({
    type: Schema.Literal("object"),
    properties: optional(Schema.Record(Schema.String, Schema.ObjectKeyword)),
    required: optional(Schema.Array(Schema.String)),
  }),
  [Meta],
);
export const Tool = Schema.Struct({
  name: Schema.String,
  title: text,
  icons,
  description: text,
  inputSchema: Shape,
  outputSchema: optional(Shape),
  annotations: optional(
    Schema.Struct({
      title: text,
      readOnlyHint: flag,
      destructiveHint: flag,
      idempotentHint: flag,
      openWorldHint: flag,
    }),
  ),
  execution: optional(
    Schema.Struct({
      taskSupport: optional(Schema.Literals(["required", "optional", "forbidden"])),
    }),
  ),
  _meta: optional(Meta),
});
export type Tool = typeof Tool.Type;

const annotations = optional(
  Schema.Struct({
    audience: optional(Schema.Array(Schema.Literals(["user", "assistant"]))),
    priority: optional(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
    lastModified: optional(isoDateTimeOffset),
  }),
);
const resource = {
  name: Schema.String,
  title: text,
  icons,
  uri: Schema.String,
  description: text,
  mimeType: text,
  size: optional(Schema.Finite),
  annotations,
  _meta: optional(Meta),
};
export const Resource = Schema.Struct(resource);
export type Resource = typeof Resource.Type;

const contents = { uri: Schema.String, mimeType: text, _meta: optional(Meta) };
const Contents = Schema.Union([
  Schema.Struct({ ...contents, text: Schema.String }),
  Schema.Struct({ ...contents, blob: Base64 }),
]);
export type Contents = typeof Contents.Type;

const part = { annotations, _meta: optional(Meta) };
const media = { data: Base64, mimeType: Schema.String, ...part };
const Part = Schema.Union([
  Schema.Struct({ type: Schema.Literal("text"), text: Schema.String, ...part }),
  Schema.Struct({ type: Schema.Literal("image"), ...media }),
  Schema.Struct({ type: Schema.Literal("audio"), ...media }),
  Schema.Struct({ type: Schema.Literal("resource_link"), ...resource }),
  Schema.Struct({ type: Schema.Literal("resource"), resource: Contents, ...part }),
]);

/** Fields that Kit does not know may be newer, so the rest of a result goes through. */
export const ToolResult = Schema.StructWithRest(
  Schema.Struct({
    _meta: optional(Meta),
    content: Schema.Array(Part).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed([]))),
    structuredContent: optional(Meta),
    isError: flag,
  }),
  [Meta],
);
export type ToolResult = typeof ToolResult.Type;
export const ToolPage = Schema.Struct({ tools: Schema.Array(Tool), nextCursor: text });
export const ResourcePage = Schema.Struct({ resources: Schema.Array(Resource), nextCursor: text });
export const Read = Schema.Struct({ contents: Schema.Array(Contents) });

/** One line for the operator. Never holds what people wrote, tokens or the words of a product. */
export interface Entry {
  readonly event:
    | "tool"
    | "look"
    | "request"
    | "tools/list"
    | "resources/list"
    | "resources/read"
    | "home"
    | "home/read"
    | "admission";
  readonly trace?: string;
  readonly organization?: string;
  readonly person?: string | undefined;
  readonly partial?: boolean;
  readonly dispatched?: boolean;
  /** Its handle. */
  readonly product?: string;
  readonly tool?: string;
  readonly connection?: string;
  readonly outcome: Outcome;
  readonly reason?: string;
  readonly ms?: number;
}

/** One request of a connection that Agent Access knows. */
export interface VisitShape {
  readonly who: AgentIdentity;
  readonly organization: string;
  /** Of the agent, for Kit. Only Agent Access gets it, and never a product. */
  readonly token: Redacted.Redacted;
  readonly trace: string;
  /** The moment, in milliseconds, when nobody waits for the answer any more. */
  readonly until: number;
  readonly note: (entry: Entry) => Effect.Effect<void>;
}
export class Visit extends Context.Service<Visit, VisitShape>()(
  "@miso-agent-stack/server/model/Visit",
) {}
/** Where the operator reads what happened. */
export class Journal extends Context.Service<
  Journal,
  { readonly write: (entry: Entry) => Effect.Effect<void> }
>()("@miso-agent-stack/server/model/Journal") {}
