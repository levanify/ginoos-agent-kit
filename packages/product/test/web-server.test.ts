/** What a request becomes on Node, and how its answer gets out. Where `serve` promises the same, both are tried. */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { type AddressInfo, connect, type Socket } from "node:net";
import { type TestContext, test } from "node:test";
import { setImmediate as turn } from "node:timers/promises";
import { Cause, Effect, Exit, Logger, Scope } from "effect";
import { httpApp, route } from "../src/effect/index.ts";
import { serve } from "../src/effect/node.ts";
import {
  CannotListen,
  serveWeb,
  type WebServerOptions,
  webServer,
} from "../src/effect/web-server.ts";

type Answer = (request: Request) => Response | Promise<Response>;
interface Running {
  readonly port: number;
  readonly url: string;
  /** What is in the log. */
  readonly said: string[];
  readonly stop: () => Promise<void>;
}
async function open<E>(
  t: TestContext,
  server: Effect.Effect<{ readonly port: number }, E, Scope.Scope>,
): Promise<Running> {
  const said: string[] = [];
  const logger = Logger.make(({ message, cause }) => {
    said.push(`${String(message)} ${Cause.pretty(cause)}`);
  });
  const scope = Scope.makeUnsafe();
  const { port } = await Effect.runPromise(
    Scope.provide(server, scope).pipe(Effect.provide(Logger.layer([logger]))),
  );
  const stop = () => Effect.runPromise(Scope.close(scope, Exit.void));
  t.after(stop);
  return { port, url: `http://127.0.0.1:${port}`, said, stop };
}
/** At once if the answer is no promise, and then nobody had time to begin with the body. */
const handled = (answer: Answer) => (request: Request) =>
  Effect.suspend(() => {
    const given = answer(request);
    return given instanceof Promise ? Effect.promise(() => given) : Effect.succeed(given);
  });
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
const servers = {
  serveWeb: (
    t: TestContext,
    answer: Answer,
    options: Partial<WebServerOptions & { readonly lastAnswers: "1 second" | "1 minute" }> = {},
  ) =>
    open(
      t,
      serveWeb(handled(answer), {
        // Those who still send when a test is over are not waited for.
        ...{ port: 0, scheme: "http:", trustProxy: false, lastAnswers: "100 millis" },
        ...options,
      }),
    ),
  serve: (t: TestContext, answer: Answer, options: { readonly lastAnswers?: "1 minute" } = {}) => {
    const all = route(METHODS, "/*", ({ request }) => handled(answer)(request), {
      maxBytes: Number.POSITIVE_INFINITY,
    });
    return open(t, serve(httpApp({ routes: [all] }), { port: 0, ...options }));
  },
};

/** What `fetch` would not send. */
async function raw(port: number, lines: readonly string[]): Promise<string> {
  const socket = connect(port, "127.0.0.1");
  socket.end(`${[...lines, "Connection: close"].join("\r\n")}\r\n\r\n`);
  let text = "";
  for await (const part of socket) text += String(part);
  return text;
}
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

for (const [name, start] of Object.entries(servers)) {
  test(`${name}: each cookie keeps its own header`, async (t) => {
    const cookies = ["a=1; Expires=Thu, 21 Oct 2027 07:28:00 GMT", "b=2"];
    const headers = cookies.map((cookie): [string, string] => ["set-cookie", cookie]);
    const { url } = await start(t, () => new Response("ok", { headers }));
    assert.deepEqual((await fetch(url)).headers.getSetCookie(), cookies);
  });

  test(`${name}: bodies stream both ways, and the answer starts before the request has ended`, async (t) => {
    const { url } = await start(t, ({ body }) => new Response(body));
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    const sending = writable.getWriter();
    void sending.write(new TextEncoder().encode("first"));
    const init = { method: "POST", body: readable, duplex: "half" };
    const reader = (await fetch(url, init)).body?.getReader();
    assert.equal(text((await reader?.read())?.value), "first");
    void sending.write(new TextEncoder().encode("last"));
    void sending.close();
    assert.equal(text((await reader?.read())?.value), "last");
    assert.equal((await reader?.read())?.done, true);
  });

  test(`${name}: a refusal reaches someone who is still uploading`, async (t) => {
    const { url } = await start(t, async ({ body }) => {
      const reader = body?.getReader();
      await reader?.read();
      await reader?.cancel();
      return new Response("too large", { status: 413 });
    });
    const answer = await fetch(url, { method: "PUT", body: new Uint8Array(30 * 1024 * 1024) });
    assert.deepEqual([answer.status, await answer.text()], [413, "too large"]);
  });

  test(`${name}: when the visitor leaves, the answer stops`, async (t) => {
    const left = Promise.withResolvers<void>();
    const { url } = await start(t, () => {
      const pull = async (to: ReadableStreamDefaultController<Uint8Array>) => {
        to.enqueue(new Uint8Array(1024));
        await turn();
      };
      return new Response(new ReadableStream({ pull, cancel: () => left.resolve() }));
    });
    const visitor = new AbortController();
    await fetch(url, { signal: visitor.signal });
    visitor.abort();
    await left.promise;
  });

  test(`${name}: a crash answers 500, says nothing about why, and the log has no address`, async (t) => {
    const { url, said } = await start(t, () => Promise.reject(new Error("password is hunter2")));
    const answer = await fetch(`${url}/secret-token`);
    assert.equal(answer.status, 500);
    assert.doesNotMatch(await answer.text(), /hunter2/);
    assert.equal(said.length, 1);
    assert.doesNotMatch(said.join(), /secret-token/);
  });
}

for (const [name, start] of Object.entries(servers)) {
  test(`${name}: a proxy hangs up before we do`, async (t) => {
    const { url } = await start(t, () => new Response("ok"));
    const [, seconds] =
      /^timeout=(\d+)$/.exec((await fetch(url)).headers.get("keep-alive") ?? "") ?? [];
    // 240 s is how long Azure and the load balancer of Sites in AWS keep an idle connection.
    assert.ok(Number(seconds) > 240, seconds);
  });

  test(
    `${name}: it ends at once when all is answered, although connections are kept`,
    { timeout: 20_000 },
    async (t) => {
      const go = Promise.withResolvers<void>();
      const arrived = Promise.withResolvers<void>();
      const { port, stop } = await start(
        t,
        async ({ url }) => {
          if (!url.endsWith("/slow")) return new Response("ok");
          arrived.resolve();
          await go.promise;
          return new Response("in time");
        },
        // Much longer than this test may take.
        { lastAnswers: "1 minute" },
      );
      /** Asks once, and keeps its connection for more. */
      const ask = (path: string) => {
        const socket = connect(port, "127.0.0.1").on("error", () => {});
        t.after(() => socket.destroy());
        socket.write(`GET ${path} HTTP/1.1\r\nHost: a.example\r\n\r\n`);
        return { said: once(socket, "data").then(String), gone: once(socket, "close") };
      };
      const idle = ask("/");
      assert.match(await idle.said, /keep-alive/i);
      const slow = ask("/slow");
      await arrived.promise;
      const stopping = stop();
      await idle.gone;
      go.resolve();
      assert.match(await slow.said, /^HTTP\/1.1 200/);
      await slow.gone;
      await stopping;
    },
  );
}

const echo = ({ url, headers }: Request) =>
  new Response(`${url} from ${headers.get("x-forwarded-for")}`);

test("the address comes from the Host header, and cannot be bent by the path or the client", async (t) => {
  const { port } = await servers.serveWeb(t, echo, { scheme: "https:" });
  const claims = [
    "X-Forwarded-Host: evil.example",
    "X-Forwarded-Proto: http",
    "X-Forwarded-For: 1.1.1.1",
  ];
  const lines = ["GET //evil.example/a?b HTTP/1.1", "Host: Trip.Example.com", ...claims];
  assert.match(
    await raw(port, lines),
    /https:\/\/trip\.example\.com\/\/evil\.example\/a\?b from (::ffff:)?127\.0\.0\.1\r/,
  );
  for (const [target, host] of [
    ["/", "me@evil.example"],
    ["/", "a.example/b"],
    ["/", ""],
    ["http://evil.example/", "a.example"],
    ["*", "a.example"],
  ])
    assert.match(
      await raw(port, [`GET ${target} HTTP/1.1`, `Host: ${host}`]),
      /^HTTP\/1.1 400[^]*\r\n\r\n[^]*Bad request\n/,
      `${target} at ${host}`,
    );
  assert.match(await raw(port, ["TRACE / HTTP/1.1", "Host: a.example"]), /^HTTP\/1.1 400/);
});

test("behind a trusted proxy, its scheme and the address it saw are used, never its host", async (t) => {
  const { port } = await servers.serveWeb(t, echo, { scheme: "https:", trustProxy: true });
  const claims = [
    "X-Forwarded-Host: evil.example",
    "X-Forwarded-Proto: http",
    "X-Forwarded-For: 6.6.6.6, 9.9.9.9",
  ];
  const said = await raw(port, ["GET / HTTP/1.1", "Host: a.example", ...claims]);
  assert.match(said, /http:\/\/a\.example\/ from 9\.9\.9\.9\r/);
});

test("an upload may take as long as it is told", () => {
  const limitOf = (longestRequest?: "15 minutes") =>
    webServer(handled(echo), { scheme: "http:", trustProxy: false, longestRequest }, () => {})
      .requestTimeout;
  assert.deepEqual([limitOf(), limitOf("15 minutes")], [5 * 60_000, 15 * 60_000]);
});

test("an endless body is not read on once there is an answer", async (t) => {
  const server = webServer(
    handled((request) => {
      const see = () => new Response(null, { status: 303 });
      // At once, before anybody has begun to read.
      return new URL(request.url).pathname === "/read" ? request.arrayBuffer().then(see) : see();
    }),
    { scheme: "http:", trustProxy: false },
    Effect.runFork,
  );
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  const connected = once(server, "connection") as Promise<[Socket]>;
  const socket = connect(port, "127.0.0.1");
  socket.write("POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 1000000000\r\n\r\n");
  const sent = 30_000_000;
  socket.write(Buffer.alloc(sent));
  assert.match(String((await once(socket, "data"))[0]), /^HTTP\/1.1 303/);
  // Meanwhile it reads as much from somebody else.
  const init = { method: "POST", redirect: "manual", body: Buffer.alloc(sent) } as const;
  for (let i = 0; i < 3; i++) await fetch(`http://127.0.0.1:${port}/read`, init);
  const [{ bytesRead }] = await connected;
  socket.destroy();
  assert.ok(bytesRead < sent / 10, `${bytesRead}`);
});

test("the signal of a request ends when its visitor leaves, and the work for them goes on", async (t) => {
  const arrived = Promise.withResolvers<void>();
  const done = Promise.withResolvers<boolean>();
  const { url, said } = await servers.serveWeb(t, async ({ signal }) => {
    arrived.resolve();
    await once(signal, "abort");
    await turn();
    done.resolve(signal.aborted);
    return new Response("saved");
  });
  const visitor = new AbortController();
  const asked = fetch(url, { method: "POST", signal: visitor.signal });
  await arrived.promise;
  visitor.abort();
  await assert.rejects(asked);
  assert.equal(await done.promise, true);
  assert.deepEqual(said, []);
});

test("HEAD has the headers and no body, and what would make the body is let go", async (t) => {
  const left = Promise.withResolvers<void>();
  const { url } = await servers.serveWeb(t, () => {
    const body = new ReadableStream({ cancel: () => left.resolve() });
    return new Response(body, { headers: { "x-kind": "endless" } });
  });
  const answer = await fetch(url, { method: "HEAD" });
  assert.deepEqual([answer.status, answer.headers.get("x-kind")], [200, "endless"]);
  await left.promise;
});

test("a handler that answers nothing gets the visitor an error and keeps nobody waiting", async (t) => {
  // What code without types can do.
  const nothing = (() => undefined) as never;
  const { url, said } = await servers.serveWeb(t, nothing);
  const answer = await fetch(url);
  assert.deepEqual([answer.status, await answer.text()], [500, "Something went wrong\n"]);
  assert.equal(said.length, 1);
  assert.match(said.join(), /^GET failed:/);
});

test("when the scope closes, what was asked is answered, and half a request is waited for only so long", async (t) => {
  const go = Promise.withResolvers<void>();
  const arrived = Promise.withResolvers<void>();
  const { port, url, stop } = await servers.serveWeb(
    t,
    async () => {
      arrived.resolve();
      await go.promise;
      return new Response("in time");
    },
    { lastAnswers: "1 second" },
  );
  const asked = fetch(url).then((answer) => answer.text());
  await arrived.promise;
  const half = connect(port, "127.0.0.1").on("error", () => {});
  half.write("POST / HTTP/1.1\r\nHost: a.example\r\nContent-Length: 10\r\n\r\nhalf");
  const gone = new Promise<void>((resolve) => half.on("close", () => resolve()));
  await once(half, "connect");
  const stopping = stop();
  go.resolve();
  assert.equal(await asked, "in time");
  await stopping;
  await gone;
  await assert.rejects(fetch(url));
});

test("a port that another program has is a failure of its own", async (t) => {
  const other = createServer();
  await once(other.listen(0), "listening");
  t.after(() => other.close());
  const { port } = other.address() as AddressInfo;
  const options = { port, scheme: "http:", trustProxy: false } as const;
  const failure = await Effect.runPromise(
    Effect.scoped(serveWeb(handled(echo), options)).pipe(Effect.flip),
  );
  assert.ok(failure instanceof CannotListen);
  assert.match(String(failure.cause), /EADDRINUSE/);
});
