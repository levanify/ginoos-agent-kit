/** What Node lets through, and a web `Request` or `URL` does not take, is refused, and is no mistake of ours. */
import assert from "node:assert/strict";
import { STATUS_CODES } from "node:http";
import { connect } from "node:net";
import { test } from "node:test";
import { Effect, Logger } from "effect";
import { httpApp, route, usualRefusals } from "../src/effect/index.ts";
import { serve } from "../src/effect/node.ts";

const get = "GET /a HTTP/1.1";
const host = "Host: x";
const upgrade = ["Connection: Upgrade", "Upgrade: foo"];
/** The lines of each request, by the status of its answer. */
const asked: Record<number, string[][]> = {
  200: [
    [get, host],
    ["GET /a HTTP/1.0"],
    ["GET http://other/a HTTP/1.1", host],
    [get, "Host: [::1]:4600"],
    [get, "Host: my_server.example:4600"],
    [get, host, "X-A: \xff\tb", "__proto__: a", "!#$%&'*+.^_`|~: a"],
    [get, host, ...upgrade],
    ["POST /a HTTP/1.1", host, ...upgrade, "Content-Length: 3", "", "abc"],
    // Clients work out dots, and the part after a `#` is theirs.
    ...["/x/../a", "/./a", "/a#b", "/a?x=\\", "/a?x=/%2e%2e/", "http://x/b/../a"].map((path) => [
      ...[`GET ${path} HTTP/1.1`, host],
    ]),
  ],
  400: [
    ["GET * HTTP/1.1", host],
    ["OPTIONS * HTTP/1.1", host],
    ["GET http:// HTTP/1.1", host],
    ["GET http://[/a HTTP/1.1", host],
    ["GET https://x:99999/a HTTP/1.1", host],
    ["GET ftp://x/a HTTP/1.1", host],
    [get],
    ...[
      "",
      "a b",
      "a\tb",
      "u@b",
      "u:p@b",
      "x:99999",
      "x:abc",
      "[::1",
      "[::",
      "<x>",
      "%00",
      "\xe9",
    ].map((name) => [get, `Host: ${name}`]),
    // The route would see /b/a, and not what a proxy saw.
    ...["x/b/", "x\\b\\", "x?b", "x#b"].map((name) => [get, `Host: ${name}`]),
    // Nor what these would become.
    ...["/b\\a", "/%2E%2e/a", "/x/.%2e/a?b", "/a/%2e", "http://x/b/%2e./a"].map((path) => [
      ...[`GET ${path} HTTP/1.1`, host],
    ]),
    [get, "Host: a b", ...upgrade],
    ...["X-A: a\x01b", "X-A: a\x00b", "X-A: a\x7fb", "X-A: a\rb", "X A: a", ": a"].map((line) => [
      ...[get, host, line],
    ]),
    ["TRACK /a HTTP/1.1", host],
  ],
  404: [
    ["GET //other/a HTTP/1.1", host],
    ["GET /a/... HTTP/1.1", host],
    ["GET /.a HTTP/1.1", host],
    ["GET /%zz HTTP/1.1", host],
  ],
  405: [
    ["TRACE /a HTTP/1.1", host],
    ["TRACE /a HTTP/1.1", host, "Content-Length: 3", "", "abc"],
    ["TRACE /a HTTP/1.1", "Host: a b"],
    ["TRACE /a HTTP/1.1", host, ...upgrade],
    ["CONNECT x:443 HTTP/1.1", host],
  ],
};
const last = "GET /healthz HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n";

/** Sends a request and then a good one, and gives all that comes until the server closes the connection. */
const say = (port: number, lines: string[]) =>
  new Promise<string>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1").setEncoding("latin1").setTimeout(5_000);
    let got = "";
    let isFirst = true;
    socket.on("data", (part) => {
      got += part;
      if (isFirst) socket.write(last);
      isFirst = false;
    });
    socket.on("close", () => resolve(got));
    // It may be closed already when the second request arrives.
    socket.on("error", () => resolve(got));
    socket.on("timeout", () => reject(new Error(`Still open after ${lines[0]}: ${got}`)));
    const end = lines.includes("") ? "" : "\r\n\r\n";
    socket.write(Buffer.from(lines.join("\r\n") + end, "latin1"));
  });

test("what cannot be a request is refused, is not logged, and leaves the connection in order", async () => {
  const log: unknown[] = [];
  let stopping = 0;
  const logger = Logger.layer([Logger.make(({ message }) => log.push(message))]);
  const yes = () => Effect.succeed(Response.json("yes"));
  const app = httpApp({
    open: [route("GET", "/healthz", yes)],
    routes: [
      route(["GET", "POST"], "/a", yes),
      route("GET", "/b/a", yes),
      route("DELETE", "/b", yes),
    ],
    headers: { "x-content-type-options": "nosniff" },
    refusals: { ...usualRefusals, json: ({ code }) => ({ refused: code }) },
  });
  const all = Effect.gen(function* () {
    const { port } = yield* serve(app, { port: 0 });
    for (const [status, requests] of Object.entries(asked))
      for (const lines of requests) {
        const got = yield* Effect.promise(() => say(port, lines));
        const [first = "", second] = got.split(/(?=HTTP\/1\.1 )/);
        assert.equal(first.slice(9, 12), status, `${lines.join(" | ")} got ${first}`);
        assert.equal(first.split("\r\n", 1)[0], `HTTP/1.1 ${status} ${STATUS_CODES[status]}`);
        const isOpen = !/^connection: close/im.test(first);
        assert.equal(second?.slice(9, 12), isOpen ? "200" : undefined, lines.join(" | "));
        if (status === "405") assert.match(first, /^allow: GET, POST, DELETE\r$/im);
        // Node itself answers what it cannot read, and closes.
        if (isOpen && (status === "400" || status === "405")) {
          assert.match(first, /^x-content-type-options: nosniff\r$/m);
          const code = status === "400" ? "invalid" : "wrong_method";
          assert.ok(first.endsWith(`\r\n\r\n{"refused":"${code}"}`), first);
        }
      }
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* all;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          stopping = performance.now();
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(logger)),
  );
  assert.ok(performance.now() - stopping < 2_000, "A connection was left open");
  assert.deepEqual(log, []);
});
