/** Tests that reach out of this computer and hide it, and some that stay here. Both runners run them, and a test reads who failed. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import dgram from "node:dgram";
import { lookup, resolve4 } from "node:dns/promises";
import { once } from "node:events";
import { createServer, get } from "node:http";
import { connect } from "node:net";
import { connect as connectSafely } from "node:tls";
import { Worker } from "node:worker_threads";
import pg from "pg";
import { attempted, type Ending, listening } from "../../src/index.ts";

type Declare = (name: string, work: (t: Ending) => Promise<void>) => void;
const hide = () => {};
const END = `.on("error", () => {})`;
const TRIES = `require("node:net").connect(80, "203.0.113.9")${END}`;

export function tries(test: Declare): void {
  test("bad: fetch by name", async () => {
    await fetch("http://service.example/").catch(hide);
  });
  test("bad: fetch by address, encrypted", async () => {
    await fetch("https://203.0.113.9/").catch(hide);
  });
  test("bad: an address of IPv4, written as one of IPv6", async () => {
    await fetch("http://[::ffff:203.0.113.9]/").catch(hide);
  });
  test("bad: node:http", async () => {
    const request = get("http://service.example/");
    await once(request, "error");
  });
  test("bad: a socket", async () => {
    await once(connect({ host: "203.0.113.9", port: 25 }), "error").catch(hide);
  });
  test("bad: an encrypted socket", async () => {
    await once(connectSafely({ host: "service.example", port: 993 }), "error").catch(hide);
  });
  test("bad: Postgres", async () => {
    await new pg.Client("postgres://a:b@service.example/c").connect().catch(hide);
  });
  test("bad: a name", async () => {
    await lookup("service.example").catch(hide);
  });
  test("bad: a name, asked of a server for names", async () => {
    await resolve4("service.example").catch(hide);
  });
  test("bad: a datagram", async () => {
    const socket = dgram.createSocket("udp4");
    await new Promise((done) => socket.send("x", 53, "203.0.113.9", done));
    socket.close();
  });
  test("bad: a name that a lookup of its own leads out", async () => {
    const request = get("http://service.example/", {
      lookup: (_, options, done) =>
        options.all
          ? done(null, [{ address: "203.0.113.9", family: 4 }])
          : done(null, "203.0.113.9", 4),
    });
    await once(request, "error");
  });
  test("bad: a program that the test starts", async () => {
    await once(spawn(process.execPath, ["-e", TRIES]), "exit");
  });
  test("bad: a worker", async () => {
    await once(new Worker(TRIES, { eval: true }), "exit");
  });
  test("good: this computer", async (t) => {
    const origin = await listening(t, () => new Response("here"));
    assert.equal(await (await fetch(origin)).text(), "here");
    assert.equal(await (await fetch(origin.replace("127.0.0.1", "localhost"))).text(), "here");
  });
  test("good: this computer, written in other ways", async () => {
    // Not every computer has IPv6, so only the attempts count.
    for (const host of [
      "[::1]",
      "[0:0:0:0:0:0:0:1]",
      "[::ffff:127.0.0.1]",
      "[::ffff:7f00:1]",
      "127.1",
    ])
      await fetch(`http://${host}:1234/`).catch(hide);
    for (const host of ["::ffff:7f00:1", "127.1", "0x7f000001"])
      await once(connect({ host, port: 1234 }), "error").catch(hide);
  });
  test("good: another name for a server of the test", async () => {
    const server = createServer((_, response) => response.end("here")).listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address === "object");
    const request = get(`http://service.example:${address.port}/`, {
      lookup: (_, options, done) =>
        options.all
          ? done(null, [{ address: "127.0.0.1", family: 4 }])
          : done(null, "127.0.0.1", 4),
    });
    const [response] = await once(request, "response");
    assert.equal(response.statusCode, 200);
    response.resume();
    server.close();
    server.closeAllConnections();
  });
  test("good: a test that is about the attempt", async () => {
    await assert.rejects(fetch("http://service.example/"));
    assert.deepEqual(attempted(), ["service.example:80"]);
  });
  test("good: no settings of this computer", async () => {
    for (const name of ["OPENAI_API_KEY", "PRODUCT_ORIGIN", "GIT_DIR", "HTTPS_PROXY"])
      assert.equal(process.env[name], undefined, name);
    assert(process.env.PATH);
    assert.equal(process.env.TEST_DATABASE_URL, "postgres://127.0.0.1:1/a");
  });
}
