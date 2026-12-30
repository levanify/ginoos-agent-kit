/** One request to a product, over MCP. */
import { createParser } from "eventsource-parser";
import { z } from "zod";

export function endpoint(raw: string) {
  const url = new URL(raw);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href !== raw
  )
    throw Error("Use a canonical HTTPS endpoint, or HTTP on loopback only");
  return url.href;
}

/**
 * Why a product did not answer. `refused` and `denied` mean that it did nothing. After `unconfirmed` nobody
 * knows. `reason` is for the log of the operator, so it never quotes the product.
 */
export class ProductError extends Error {
  readonly outcome: "refused" | "denied" | "unconfirmed";
  readonly reason: string;
  constructor(outcome: ProductError["outcome"], reason: string, message = reason) {
    super(message);
    this.outcome = outcome;
    this.reason = reason;
  }
}

/** What Sites takes, the most of all products. The same goes for answers. */
export const MOST_BYTES = 32 * 1024 * 1024;
/** Invalid request, unknown method and invalid parameters: found before anything was done. */
const REJECTED = [-32600, -32601, -32602];
const envelope = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.literal(1),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});
type Envelope = z.infer<typeof envelope>;

export interface Address {
  url: string;
  token: string;
  /** The product logs it too, so that both sides of a call can be joined. */
  trace: string | undefined;
}
export async function rpc<T>(
  { url, token, trace }: Address,
  method: string,
  params: object,
  schema: z.ZodType<T>,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal,
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
      authorization: `Bearer ${token}`,
      ...(trace ? { "x-kit-trace": trace } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok || !response.body)
    throw new ProductError(
      response.status === 401 || response.status === 403 ? "denied" : "unconfirmed",
      `status ${response.status}`,
    );
  const reply = await readReply(response.body, response.headers.get("content-type") ?? "");
  if (reply.error)
    throw new ProductError(
      REJECTED.includes(reply.error.code) ? "refused" : "unconfirmed",
      `code ${reply.error.code}`,
      reply.error.message.slice(0, 1_000),
    );
  return schema.parse(reply.result);
}

async function readReply(stream: ReadableStream<Uint8Array>, type: string): Promise<Envelope> {
  const decoder = new TextDecoder();
  let length = 0;
  let body = "";
  let reply: Envelope | undefined;
  const parser = type.startsWith("text/event-stream")
    ? createParser({
        onEvent: ({ data }) => {
          if (!data || reply) return;
          const frame = envelope.safeParse(JSON.parse(data));
          if (frame.success) reply = frame.data;
        },
      })
    : undefined;
  for await (const chunk of stream) {
    length += chunk.byteLength;
    if (length > MOST_BYTES) throw new ProductError("unconfirmed", "response too large");
    const text = decoder.decode(chunk, { stream: true });
    if (parser) parser.feed(text);
    else body += text;
    if (reply) break;
  }
  if (!parser) reply = envelope.parse(JSON.parse(body + decoder.decode()));
  if (!reply) throw new ProductError("unconfirmed", "incomplete response");
  return reply;
}

/** Also counts the time that Access takes, which cannot be cancelled. */
export function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ProductError("unconfirmed", "timeout")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
