/** Requests to addresses that users give: what is refused, and what comes back from a real TLS server. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import dns from "node:dns";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { get as httpGet, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, mock, test } from "node:test";
import { getCACertificates, setDefaultCACertificates, TLSSocket } from "node:tls";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { Effect, Fiber } from "effect";
import { isPublicAddress, publicLookup, sendPublic } from "../src/effect/outbound.ts";

/** On this machine, where a test may go to names that end in `localhost`. Its certificate is for the first one only. */
let server: Server;
let port: number;
let handle: (request: IncomingMessage, response: ServerResponse) => void;
let connections = 0;

const allowed = ["source.localhost", "wrong.localhost"];
const send = (request: Request) => Effect.runPromise(sendPublic(request, { allowed }));
const get = (host = "source.localhost", init?: RequestInit) =>
  new Request(`https://${host}:${port}/a?b=1`, init);
const resolveTo = (...addresses: string[]) =>
  mock.method(dns, "lookup", (_host: string, { all }: dns.LookupOptions, done: Answer) => {
    const found = addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
    if (all) done(null, found);
    else done(null, found[0]?.address, found[0]?.family);
  });
type Answer = (
  error: null,
  found: dns.LookupAddress[] | string | undefined,
  family?: number,
) => void;

before(async () => {
  const folder = mkdtempSync(join(tmpdir(), "outbound-"));
  const [keyFile, certFile] = [join(folder, "key.pem"), join(folder, "cert.pem")];
  const wish = "req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=source.localhost";
  const name = "-addext subjectAltName=DNS:source.localhost";
  execFileSync("openssl", `${wish} ${name} -keyout ${keyFile} -out ${certFile}`.split(" "), {
    stdio: "ignore",
  });
  const [key, cert] = [readFileSync(keyFile, "utf8"), readFileSync(certFile, "utf8")];
  rmSync(folder, { recursive: true });
  setDefaultCACertificates([...getCACertificates("default"), cert]);
  server = createServer({ key, cert }, (request, response) => handle(request, response));
  server.on("connection", () => connections++);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  port = (server.address() as AddressInfo).port;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
afterEach(() => mock.restoreAll());

test("what is not on the internet is not public", () => {
  for (const address of [
    "0.0.0.0",
    "10.1.2.3",
    "100.100.100.200",
    "127.0.0.1",
    "168.63.129.16",
    "169.254.169.254",
    "172.31.255.255",
    "192.0.0.192",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "::7f00:1",
    "::ffff:127.0.0.1",
    "::ffff:a9fe:a9fe",
    "64:ff9b::a9fe:a9fe",
    "64:ff9b::10.0.0.1",
    "64:ff9b:1::1",
    "100::1",
    "2001::1",
    "2001:db8::1",
    "2002:7f00:1::",
    "3fff::1",
    "fc00::1",
    "fd00:ec2::254",
    "fe80::1",
    "fe80::1%en0",
    "fec0::1",
    "ff02::1",
    "localhost",
    "example.com",
  ])
    assert.equal(isPublicAddress(address), false, address);
  for (const address of [
    "1.1.1.1",
    "172.32.0.1",
    "100.128.0.1",
    "2606:4700::1111",
    "64:ff9b::101:101",
  ])
    assert.equal(isPublicAddress(address), true, address);
});

test("a name is refused when one of its addresses is private, before connecting", async () => {
  const before = connections;
  for (const addresses of [["127.0.0.1"], ["1.1.1.1", "127.0.0.1"], ["::1"], []]) {
    resolveTo(...addresses);
    await assert.rejects(send(get("rebind.test")), {
      _tag: "AddressRefused",
      message: "rebind.test leads to a private or reserved network address.",
    });
  }
  assert.equal(connections, before);
});

test("an address in the URL is checked too, and only GET and https go out", async () => {
  for (const host of ["127.0.0.1", "[::1]", "[::ffff:127.0.0.1]", "2130706433", "0x7f.1"])
    await assert.rejects(send(get(host)), { _tag: "AddressRefused", message: /private/ }, host);
  await assert.rejects(send(new Request("http://source.localhost/")), { message: /https/ });
  await assert.rejects(send(get("source.localhost", { method: "POST" })), { message: /GET/ });
});

test("with Node's own request the lookup refuses a private name, and lets a public one through", async () => {
  resolveTo("127.0.0.1");
  const [error] = await once(httpGet({ host: "rebind.test", port, lookup: publicLookup }), "error");
  assert.equal(error._tag, "AddressRefused");
  resolveTo("1.1.1.1", "2606:4700::1111");
  const found = (all: boolean) =>
    new Promise((resolve) => {
      publicLookup("public.test", { all }, (...answer) => resolve(answer));
    });
  assert.deepEqual(await found(false), [null, "1.1.1.1", 4]);
  const both = [
    { address: "1.1.1.1", family: 4 },
    { address: "2606:4700::1111", family: 6 },
  ];
  assert.deepEqual(await found(true), [null, both]);
});

test("the name is resolved once, and the request carries the right name", async () => {
  const lookup = resolveTo("127.0.0.1");
  let seen: unknown;
  handle = (request, response) => {
    const { socket, url, headers } = request;
    const sni = socket instanceof TLSSocket && socket.servername;
    seen = { sni, host: headers.host, url, key: headers["x-key"] };
    response.setHeader("set-cookie", ["a=1", "b=2"]);
    response.end("{}");
  };
  const response = await send(
    get("source.localhost", { headers: { host: "other.test", "x-key": "1" } }),
  );
  assert.deepEqual(await response.json(), {});
  assert.deepEqual(response.headers.getSetCookie(), ["a=1", "b=2"]);
  const host = `source.localhost:${port}`;
  assert.deepEqual(seen, { sni: "source.localhost", host, url: "/a?b=1", key: "1" });
  assert.equal(lookup.mock.callCount(), 1);
});

test("a certificate for another name is refused", async () => {
  resolveTo("127.0.0.1");
  handle = (_, response) => response.end("{}");
  const error = await Effect.runPromise(
    Effect.flip(sendPublic(get("wrong.localhost"), { allowed })),
  );
  assert.ok(error._tag === "NoAnswer" && error.cause instanceof Error && "code" in error.cause);
  assert.equal(error.cause.code, "ERR_TLS_CERT_ALTNAME_INVALID");
});

test("redirects are returned, not followed", async () => {
  resolveTo("127.0.0.1");
  let count = 0;
  const location = "https://source.localhost/next";
  handle = (_, response) => {
    count++;
    response.writeHead(302, { location }).end();
  };
  const response = await send(get());
  assert.deepEqual([response.status, response.headers.get("location"), count], [302, location, 1]);
});

test("compressed bodies are decoded, and empty and odd answers do not crash", async () => {
  resolveTo("127.0.0.1");
  for (const [encoding, compress] of [
    ["gzip", gzipSync],
    ["br", brotliCompressSync],
  ] as const) {
    handle = (_, response) => {
      response.setHeader("content-encoding", encoding);
      response.end(compress('{"a":1}'));
    };
    const response = await send(get());
    assert.deepEqual(await response.json(), { a: 1 });
    assert.equal(response.headers.has("content-encoding"), false);
  }
  handle = (_, response) => {
    response.setHeader("content-encoding", "gzip");
    response.end("not gzip");
  };
  const broken = await send(get());
  await assert.rejects(broken.text());
  handle = (_, response) => response.writeHead(204).end();
  assert.equal((await send(get())).body, null);
  handle = (_, response) => response.writeHead(999).end();
  await assert.rejects(send(get()), { _tag: "NoAnswer" });
});

test("the body streams, and whoever cancels or stops waiting closes the connection", async () => {
  resolveTo("127.0.0.1");
  for (const encoding of ["identity", "gzip"])
    for (const stop of ["cancel", "abort"]) {
      const closed = Promise.withResolvers<void>();
      handle = (_, response) => {
        response.on("close", () => closed.resolve());
        response.setHeader("content-encoding", encoding);
        // Never ends.
        response.write(encoding === "gzip" ? gzipSync("first") : "first");
      };
      const controller = new AbortController();
      const { body } = await send(get("source.localhost", { signal: controller.signal }));
      assert.ok(body);
      const reader = body.getReader();
      const { value } = await reader.read();
      assert.equal(new TextDecoder().decode(value), "first");
      if (stop === "cancel") await reader.cancel();
      else {
        controller.abort();
        await assert.rejects(reader.read());
      }
      await closed.promise;
    }
});

test("nobody is held up by a server or a name server that does not answer", async () => {
  const slow = () => get("source.localhost", { signal: AbortSignal.timeout(50) });
  const isTimeout = { _tag: "NoAnswer" };
  resolveTo("127.0.0.1");
  const asked = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  handle = () => {};
  await assert.rejects(send(slow()), isTimeout);
  handle = (request) => {
    request.socket.on("close", () => closed.resolve());
    asked.resolve();
  };
  const fiber = Effect.runFork(sendPublic(get(), { allowed }));
  await asked.promise;
  await Effect.runPromise(Fiber.interrupt(fiber));
  await closed.promise;
  mock.method(dns, "lookup", () => {});
  await assert.rejects(send(slow()), isTimeout);
  await assert.rejects(
    send(new Request("https://rebind.test", { signal: AbortSignal.timeout(50) })),
    isTimeout,
  );
});
