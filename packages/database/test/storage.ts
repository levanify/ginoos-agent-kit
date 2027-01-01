import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { TestContext } from "node:test";

/** Storage that keeps what it is sent, as long as the request is signed. */
export async function storage(t: TestContext) {
  const objects = new Map<string, Buffer>();
  /** Answers with these numbers first, before it does what it is asked. */
  const refusals: number[] = [];
  /** Answers with this number whenever it is asked about the object. */
  const broken = new Map<string, number>();
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const key = request.url ?? "";
    const refusal = broken.get(key.slice(key.lastIndexOf("/") + 1)) ?? refusals.shift();
    if (refusal) return response.writeHead(refusal).end("<Code>SlowDown</Code>");
    const signed = request.headers.authorization?.startsWith("AWS4-HMAC-SHA256 Credential=id/");
    if (!signed) return response.writeHead(403).end("<Code>AccessDenied</Code>");
    if (request.method === "PUT") objects.set(key, Buffer.concat(chunks));
    if (request.method === "DELETE") objects.delete(key);
    const found = objects.get(key);
    if (request.method === "GET" && !found)
      return response.writeHead(404).end("<Code>NoSuchKey</Code>");
    return response.end(request.method === "GET" ? found : undefined);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  const env = {
    S3_BUCKET: "files",
    S3_ENDPOINT: `http://127.0.0.1:${port}/`,
    AWS_ACCESS_KEY_ID: "id",
    AWS_SECRET_ACCESS_KEY: "key",
  };
  return { objects, env, refusals, broken };
}
