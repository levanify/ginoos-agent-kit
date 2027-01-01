import type { Ending } from "./ending.ts";
import { opened } from "./servers.ts";

export interface PretendStorage {
  /** What is stored, by `/bucket/key`. */
  readonly objects: Map<string, Buffer>;
  /** The settings of a product that uses it. */
  readonly env: Readonly<Record<string, string>>;
  /** Answers with these numbers first, before it does what it is asked. */
  readonly refusals: number[];
  /** Answers with this number whenever it is asked about the object, by the last part of its key. */
  readonly broken: Map<string, number>;
}
/** A bucket as on S3 that keeps what it is sent, as long as the request is signed. */
export async function pretendStorage(t: Ending): Promise<PretendStorage> {
  const objects = new Map<string, Buffer>();
  const refusals: number[] = [];
  const broken = new Map<string, number>();
  const origin = await opened(t, async (request, response) => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of request) if (chunk instanceof Uint8Array) chunks.push(chunk);
    const say = (status: number, body?: string | Buffer) =>
      void response.writeHead(status).end(body);
    const key = request.url ?? "";
    const refusal = broken.get(key.slice(key.lastIndexOf("/") + 1)) ?? refusals.shift();
    if (refusal) return say(refusal, "<Code>SlowDown</Code>");
    const signed = request.headers.authorization?.startsWith("AWS4-HMAC-SHA256 Credential=id/");
    if (!signed) return say(403, "<Code>AccessDenied</Code>");
    if (request.method === "PUT") objects.set(key, Buffer.concat(chunks));
    if (request.method === "DELETE") objects.delete(key);
    const found = objects.get(key);
    if (request.method !== "GET") return say(200);
    return found ? say(200, found) : say(404, "<Code>NoSuchKey</Code>");
  });
  const env = {
    S3_BUCKET: "files",
    S3_ENDPOINT: `${origin}/`,
    AWS_ACCESS_KEY_ID: "id",
    AWS_SECRET_ACCESS_KEY: "key",
  };
  return { objects, env, refusals, broken };
}
