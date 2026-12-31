/** Real failures, over real connections: products that break off, never end or say too much, and callers that leave. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createInterface } from "node:readline";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { editBase, kit, listBases, product, reply, text, tool, work } from "./support.ts";

type Answer = (request: IncomingMessage, response: ServerResponse) => void;
/** A product that lists its tools as it should, and answers a call with bare hands. */
async function rough(t: TestContext, tools: object[], answer: Answer) {
  const calls: { closed: boolean }[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const { method } = JSON.parse(body) as { method: string };
    if (method === "tools/list") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { tools } }));
      return;
    }
    const call = { closed: false };
    calls.push(call);
    response.on("close", () => (call.closed = true));
    answer(request, response);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return { origin: `http://127.0.0.1:${address.port}`, calls };
}

/** Kit as a program of its own, as people run it. */
async function program(t: TestContext, env: NodeJS.ProcessEnv) {
  const port = 5_600 + Math.floor(Math.random() * 3_000);
  const child = spawn(process.execPath, ["src/main.ts"], {
    env: { ...process.env, ...env, PORT: String(port) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => child.kill("SIGKILL"));
  const logs: Record<string, unknown>[] = [];
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (line.startsWith("{")) logs.push(JSON.parse(line));
  });
  const origin = `http://127.0.0.1:${port}`;
  await until(() =>
    fetch(`${origin}/healthz`).then(
      ({ ok }) => ok,
      () => false,
    ),
  );
  const call = (name: string, signal?: AbortSignal) =>
    fetch(`${origin}/mcp`, {
      method: "POST",
      headers: {
        authorization: "Bearer token",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        ...{ jsonrpc: "2.0", id: 1, method: "tools/call" },
        params: { name, arguments: {} },
      }),
      ...(signal && { signal }),
    });
  return { logs, call, child };
}
async function until(isSo: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await isSo()) return;
    await pause(50);
  }
  assert.fail("It did not come to that");
}
const HEAD = '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"';

const BREAKS: Record<string, { answer: Answer; reason: RegExp }> = {
  "closes without a word": {
    answer: (_, response) => response.destroy(),
    reason: /^(UND_ERR_SOCKET|ECONNRESET)$/,
  },
  "closes in the middle of JSON": {
    answer: (_, response) => {
      response.writeHead(200, { "content-type": "application/json", "content-length": "5000" });
      response.write(HEAD);
      setTimeout(() => response.destroy(), 50);
    },
    reason: /^(UND_ERR_SOCKET|ECONNRESET|UND_ERR_RES_CONTENT_LENGTH_MISMATCH)$/,
  },
  "closes in the middle of a stream": {
    answer: (_, response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(`data: ${HEAD}`);
      setTimeout(() => response.destroy(), 50);
    },
    reason: /^(UND_ERR_SOCKET|ECONNRESET)$/,
  },
  "never stops talking": {
    answer: (_, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write(HEAD);
      const part = "x".repeat(1024 * 1024);
      const more = () => {
        while (!response.destroyed && response.write(part));
        if (!response.destroyed) response.once("drain", more);
      };
      more();
    },
    reason: /^response too large$/,
  },
};
for (const [name, { answer, reason }] of Object.entries(BREAKS))
  test(`A product that ${name} is asked once, and a write is called unconfirmed`, async (t) => {
    const { origin, calls } = await rough(t, [editBase, tool("read_base", {}, true)], answer);
    const { call, logs, reported } = await kit(
      t,
      { tables: () => assert.fail() },
      { address: () => `${origin}/mcp` },
    );
    const write = (await call("tables_edit_base")).result;
    assert.equal(write.isError, true);
    assert.equal(write._meta.kit.unconfirmed, true);
    assert.match(write.content[0].text, /^Tables did not confirm this, so nobody knows/);
    assert.equal(calls.length, 1);
    const read = (await call("tables_read_base")).result;
    assert.match(read.content[0].text, /^Tables did not answer/);
    assert.equal(calls.length, 2);
    // Nothing is read from it any more.
    await until(() => calls.every(({ closed }) => closed));
    assert.deepEqual(
      logs.map(({ outcome }) => outcome),
      ["unconfirmed", "failed"],
    );
    for (const entry of logs) assert.match(String(entry.reason), reason);
    assert.deepEqual(
      (await reported()).map(({ outcome }) => outcome),
      ["unconfirmed", "failed"],
    );
  });

test("When the caller leaves, the product is let go, its place is free, and the doubt is reported", async (t) => {
  let isStuck = true;
  const { origin, calls } = await rough(t, [editBase], (_, response) => {
    if (!isStuck) response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: text("saved") }));
  });
  const { env, reported } = await kit(
    t,
    { tables: () => assert.fail() },
    { address: () => `${origin}/mcp`, env: { KIT_MAX_IN_FLIGHT: "1" } },
  );
  const { call, logs } = await program(t, env);
  const leaving = new AbortController();
  const left = assert.rejects(call("tables_edit_base", leaving.signal));
  await until(() => calls.length === 1);
  assert.equal((await call("tables_edit_base")).status, 429);
  leaving.abort();
  await left;
  await until(() => calls[0]?.closed === true && logs.some(({ event }) => event === "tool"));
  const entry = logs.find(({ event }) => event === "tool");
  assert.deepEqual(
    [entry?.outcome, entry?.dispatched, entry?.tool],
    ["unconfirmed", true, "edit_base"],
  );
  isStuck = false;
  const next = await call("tables_edit_base");
  assert.equal(next.status, 200);
  assert.match(await next.text(), /saved/);
  // Nobody sent the first one again.
  assert.equal(calls.length, 2);
  await until(async () => (await reported()).length === 2);
  assert.deepEqual(
    (await reported()).map(({ outcome }) => outcome),
    ["unconfirmed", "ok"],
  );
});

test("A product that begins an answer and never ends it holds up nobody", async (t) => {
  const begins = () =>
    new Response(
      new ReadableStream({
        start: (controller) => controller.enqueue(new TextEncoder().encode("data: {")),
      }),
      { headers: { "content-type": "text/event-stream" } },
    );
  const { ask, call } = await kit(t, {
    stuck: begins,
    // It lists its tools, and then nothing of its work.
    half: product([listBases], begins),
    tables: product([listBases, editBase], async (request) =>
      ((await request.json()) as { method: string }).method === "resources/list"
        ? reply({ resources: [{ uri: "ui://tables/a", name: "A" }] })
        : work("read_base", [{ id: "b_1" }]),
    ),
  });
  const started = Date.now();
  const [tools, resources, home] = await Promise.all([
    ask("tools/list"),
    ask("resources/list"),
    call("kit_home"),
  ]);
  assert.ok(Date.now() - started < 8_000);
  assert.match(tools.result.tools[0].description, /Not answering when this list was made: stuck\./);
  assert.equal(resources.result.resources.length, 2);
  assert.equal(resources.result._meta.partial, true);
  assert.equal(home.result.structuredContent.items.length, 1);
  assert.equal(home.result.structuredContent.partial, true);
});

test("The pass of a product follows no redirect", async (t) => {
  let visited = 0;
  const elsewhere = await rough(t, [], () => {});
  const { call } = await kit(t, {
    office: () => {
      visited++;
      return new Response(null, { status: 307, headers: { location: `${elsewhere.origin}/mcp` } });
    },
  });
  assert.equal((await call("office_open")).result.isError, true);
  assert.deepEqual([visited, elsewhere.calls.length], [1, 0]);
});

test("A question that is too long is refused, whether it says how long it is or not", async (t) => {
  const { raw, logs } = await kit(t, { tables: () => assert.fail() });
  const long = "x".repeat(32 * 1024 * 1024 + 1);
  const refused = {
    jsonrpc: "2.0",
    id: null,
    error: {
      code: -32000,
      message: "Payload Too Large: Request body must not exceed 33554432 bytes",
    },
  };
  const said = await raw("/mcp", { body: long, headers: { "content-length": `${long.length}` } });
  assert.deepEqual([said.status, await said.json()], [413, refused]);
  const inParts = { body: new Blob([long]).stream(), duplex: "half" };
  const streamed = await raw("/mcp", inParts);
  assert.deepEqual([streamed.status, await streamed.json()], [413, refused]);
  assert.deepEqual(logs, []);
});

test("Kit that is told to stop finishes the calls under way, reports them and ends", async (t) => {
  let finish = () => {};
  const { origin, calls } = await rough(t, [editBase], (_, response) => {
    finish = () => response.end(JSON.stringify({ jsonrpc: "2.0", id: 1, result: text("saved") }));
  });
  const { env, reported } = await kit(
    t,
    { tables: () => assert.fail() },
    { address: () => `${origin}/mcp` },
  );
  const { call, child } = await program(t, env);
  const ended = once(child, "exit");
  const answer = call("tables_edit_base");
  await until(() => calls.length === 1);
  child.kill("SIGTERM");
  await pause(300);
  // Nothing new is taken.
  await assert.rejects(call("tables_edit_base"));
  finish();
  assert.match(await (await answer).text(), /saved/);
  assert.deepEqual(await ended, [0, null]);
  assert.deepEqual(
    (await reported()).map(({ action, outcome }) => [action, outcome]),
    [["edit_base", "ok"]],
  );
});
