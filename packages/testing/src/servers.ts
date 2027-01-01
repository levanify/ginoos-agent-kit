/** Servers of a test, among them one that does everything wrong that an outside service can do wrong. */
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { atEnd, type Ending } from "./ending.ts";
import { portOf } from "./ports.ts";

export type Handler = (request: Request) => Response | Promise<Response>;
type Raw = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

/** Gives the address. At the end of the test it closes, also in the middle of an answer. */
export async function opened(t: Ending, raw: Raw): Promise<string> {
  const server = createServer((request, response) => {
    raw(request, response).catch((error: unknown) => {
      // The handler of the test itself is wrong, so it must not look like an answer.
      console.error(error);
      response.destroy();
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  atEnd(t, async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  });
  return `http://127.0.0.1:${portOf(server)}`;
}

async function requestOf(request: IncomingMessage): Promise<Request> {
  const body: Uint8Array[] = [];
  for await (const part of request) if (part instanceof Uint8Array) body.push(part);
  const headers = Object.entries(request.headersDistinct).flatMap(([name, values = []]) =>
    values.map((value): [string, string] => [name, value]),
  );
  const { method = "GET", url = "/" } = request;
  return new Request(new URL(url, `http://${request.headers.host ?? "127.0.0.1"}`), {
    ...{ method, headers },
    ...(method !== "GET" && method !== "HEAD" && { body: Buffer.concat(body) }),
  });
}
async function answer(response: ServerResponse, given: Response) {
  const cookies = given.headers.getSetCookie();
  const headers = Object.fromEntries(given.headers);
  response.writeHead(given.status, {
    ...headers,
    ...(cookies.length && { "set-cookie": cookies }),
  });
  if (!given.body) {
    response.end();
    return;
  }
  const body = given.body.getReader();
  // Who asked has gone, so an answer without an end has to stop.
  response.on("close", () => void body.cancel().catch(() => {}));
  try {
    for (let part = await body.read(); !part.done; part = await body.read())
      response.write(part.value);
    response.end();
  } catch {
    response.destroy();
  }
}
/** A web handler at an address of its own: `const origin = await listening(t, app.fetch)`. */
export const listening = (t: Ending, handler: Handler): Promise<string> =>
  opened(t, async (request, response) => answer(response, await handler(await requestOf(request))));

/**
 * What goes wrong with one request:
 * - `silent`: it is taken, and no answer ever comes.
 * - `stuck`: the answer begins, and never goes on.
 * - `cut`: the connection drops before an answer. What was asked may be done.
 * - `half`: the connection drops in the middle of the answer.
 * - `garbage`: what comes is not HTTP.
 * - `page`: 200 with a page, as from a network that wants people to sign in.
 * - `empty`: 200 with nothing.
 * - a number: this status, with an error as JSON.
 */
export type Fault = "silent" | "stuck" | "cut" | "half" | "garbage" | "page" | "empty" | number;
/** All of them, for a test that goes through each. */
export const FAULTS: readonly Fault[] = [
  ...(["silent", "stuck", "cut", "half", "garbage", "page", "empty"] as const),
  ...[400, 401, 403, 404, 409, 413, 429, 500, 502, 503, 504],
];

function misbehave(fault: Fault, { socket }: IncomingMessage, response: ServerResponse) {
  const json = { "content-type": "application/json" };
  if (typeof fault === "number") {
    response.writeHead(fault, json).end('{"error":"made by a test"}');
    return;
  }
  switch (fault) {
    case "silent":
      return;
    case "stuck":
      response.writeHead(200, json).write('{"began":');
      return;
    case "cut":
      socket.destroy();
      return;
    case "half":
      response.writeHead(200, { ...json, "content-length": 1000 });
      response.write('{"began":', () => socket.destroy());
      return;
    case "garbage":
      socket.end("This is no answer.\r\n\r\n");
      return;
    case "page":
      response
        .writeHead(200, { "content-type": "text/html" })
        .end("<!doctype html><title>Sign in to the network</title>");
      return;
    case "empty":
      response.writeHead(200).end();
  }
}

export interface Misbehaving {
  readonly origin: string;
  /** What was asked, in order: `POST /v1/send`. So a test sees whether something was sent twice. */
  readonly asked: readonly string[];
  /** What the next requests get, one after the other. Later ones are answered well again. */
  next(...faults: Fault[]): void;
  /** What every request gets from now on. Without a fault it is well again. */
  always(fault?: Fault): void;
}
/**
 * An outside service that does what the test says. `handler` is how it answers when all is well. With `cut` and `half`
 * it has done its work by then, as a real one may have.
 */
export async function misbehaving(
  t: Ending,
  handler: Handler = () => Response.json({}),
): Promise<Misbehaving> {
  const asked: string[] = [];
  const coming: Fault[] = [];
  let usual: Fault | undefined;
  const origin = await opened(t, async (request, response) => {
    asked.push(`${request.method} ${request.url}`);
    const fault = coming.shift() ?? usual;
    const isDone = fault === undefined || fault === "cut" || fault === "half";
    const given = await requestOf(request);
    const good = isDone ? await handler(given) : undefined;
    if (fault !== undefined) misbehave(fault, request, response);
    else if (good) await answer(response, good);
  });
  return {
    origin,
    asked,
    next: (...faults) => void coming.push(...faults),
    always: (fault) => {
      usual = fault;
    },
  };
}
