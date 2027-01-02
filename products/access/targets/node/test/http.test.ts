/** What `createHttpServer` adds to the server of `@miso-agent-stack/product`, whose tests have all the rest. */
import { type AddressInfo, connect } from "node:net";
import { createHttpServer, type HttpOptions } from "@agent-access/node/http";
import { afterEach, expect, test, vi } from "vitest";

let close = () => {};
afterEach(() => close());

async function serve(
  handler: (request: Request) => Promise<Response>,
  options: Partial<HttpOptions> = {},
): Promise<number> {
  const server = createHttpServer(handler, { scheme: "http:", trustProxy: false, ...options });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  close = () => {
    server.close();
    server.closeAllConnections();
  };
  return (server.address() as AddressInfo).port;
}

/** What `fetch` would not send. */
async function raw(port: number, lines: string[]): Promise<string> {
  const socket = connect(port, "127.0.0.1");
  socket.end(`${[...lines, "Connection: close"].join("\r\n")}\r\n\r\n`);
  let text = "";
  for await (const chunk of socket) text += chunk;
  return text;
}

const echoUrl = async (request: Request) =>
  new Response(`${request.url} from ${request.headers.get("x-forwarded-for")}`);

test("behind a trusted proxy, its scheme and the address it saw are used, never its host", async () => {
  const port = await serve(echoUrl, { scheme: "https:", trustProxy: true });
  expect(
    await raw(port, [
      "GET / HTTP/1.1",
      "Host: a.example",
      "X-Forwarded-Host: evil.example",
      "X-Forwarded-Proto: http",
      "X-Forwarded-For: 6.6.6.6, 9.9.9.9",
    ]),
  ).toMatch(/http:\/\/a\.example\/ from 9\.9\.9\.9\r/);
});

test("a crash answers 500 and says nothing about why", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const port = await serve(async () => {
    throw new Error("password is hunter2");
  });
  const response = await fetch(`http://127.0.0.1:${port}/secret-token`);
  expect([response.status, await response.text()]).toEqual([500, "Something went wrong\n"]);
  // The error as it was. Not the address: transfer links carry their token in the path.
  expect(log.mock.calls).toEqual([["GET failed:", new Error("password is hunter2")]]);
  log.mockRestore();
});

test("a handler may give its answer without a promise", async () => {
  const port = await serve((() => new Response("at once")) as never);
  const answer = await fetch(`http://127.0.0.1:${port}/`);
  expect([answer.status, await answer.text()]).toEqual([200, "at once"]);
});

test.each([
  ["at once", () => undefined],
  ["later", async () => undefined],
])(
  "a handler that answers nothing, %s, gets the visitor an error and keeps nobody waiting",
  async (_, handler) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const port = await serve(handler as never);
    const signal = AbortSignal.timeout(5_000);
    expect((await fetch(`http://127.0.0.1:${port}/`, { signal })).status).toBe(500);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  },
);
