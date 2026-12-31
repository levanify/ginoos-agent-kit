/** The doors of a product, tried by clients that are not ours. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Client as OldClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as OldTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Context, Effect, Exit, Ref, Schema, Scope, Stream } from "effect";
import {
  action,
  actionRoutes,
  cookie,
  type Done,
  httpApp,
  Invalid,
  int,
  isAbout,
  mcpRoute,
  NotAllowed,
  product,
  type Respond,
  recorded,
  refusedTool,
  respond,
  route,
  sameOrigin,
  streamed,
  typedQuery,
  undescribed,
  webHandler,
  within,
} from "../src/effect/index.ts";
import { files, serve, serveStdio } from "../src/effect/node.ts";
import { askMcp, callRoute, callTool, contractCases, listTools } from "../src/effect/testing.ts";
import { app, by, heard, Notes, notes, stored } from "./notes.ts";

const context = Context.make(Notes, stored);
const handle = await Effect.runPromiseWith(context)(webHandler(app));
const signedIn = { authorization: "Bearer write", "content-type": "application/json" };
const ask = (path: string, init: RequestInit = {}) =>
  handle(new Request(`http://x${path}`, { headers: signedIn, ...init }));
const send = (path: string, body: object, headers: object = {}) =>
  ask(path, {
    method: "POST",
    headers: { ...signedIn, ...headers },
    body: JSON.stringify(body),
  });

const revisionOf = (id: string) => Effect.runSync(Ref.get(stored)).get(id)?.revision ?? 0;
const asked = { name: "read_note", arguments: { note: "n_1" } };
const clients = {
  "the client of today": async (mode: "auto" | "legacy") => {
    const client = new Client({ name: "test", version: "1" }, {
      versionNegotiation: { mode },
    } as never);
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://x/mcp"), {
        fetch: (url, init) => handle(new Request(url, init)),
        requestInit: { headers: { authorization: "Bearer write" } },
      }),
    );
    return client;
  },
};
for (const mode of ["auto", "legacy"] as const)
  test(`the client of today works, ${mode}`, async () => {
    const client = await clients["the client of today"](mode);
    assert.equal(client.getServerVersion()?.name, "agent-notes");
    assert.equal(client.getServerVersion()?.title, "Notes");
    assert.equal(client.getInstructions(), "You work for write.");
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map(({ name }) => name),
      ["read_note", "edit_note", "view_note", "picture", "break"],
    );
    assert.deepEqual(tools[0]?._meta, {
      kit: { v: 1, scope: "read", reference: ["note"] },
      ui: { resourceUri: notes.panel?.resource.uri },
    });
    const result = await client.callTool(asked);
    assert.deepEqual(result.structuredContent, { id: "n_1", text: "One", revision: 1 });
    assert.deepEqual((result._meta as { kit: object }).kit, { writable: true });
    const { resources } = await client.listResources();
    const uri = resources[0]?.uri ?? "";
    const { contents } = await client.readResource({ uri });
    assert.equal(contents[0]?.mimeType, "text/html;profile=mcp-app");
    await assert.rejects(client.callTool({ name: "nope" }), /There is no such tool/);
    const picture = await client.callTool({ name: "picture" });
    assert.deepEqual(picture.content, [{ type: "image", data: "AAAA", mimeType: "image/png" }]);
    await client.close();
  });

test("the client that most people still have works", async () => {
  const client = new OldClient({ name: "test", version: "1" });
  await client.connect(
    new OldTransport(new URL("http://x/mcp"), {
      fetch: (url, init) => handle(new Request(url, init)),
      requestInit: { headers: { authorization: "Bearer write" } },
    }),
  );
  assert.equal((await client.listTools()).tools.length, 5);
  assert.equal((await client.callTool(asked)).isError, undefined);
  await client.close();
});

test("each refusal has its status over HTTP and its words over MCP", async () => {
  const both = async (name: string, path: string, given: object, key = "write") => {
    heard.length = 0;
    const { note, ...rest } = given as { note?: string };
    const headers = { authorization: `Bearer ${key}` };
    const http = path.endsWith("edits")
      ? await send(path, rest, headers)
      : await ask(`${path}?${new URLSearchParams(rest as Record<string, string>)}`, { headers });
    const call = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: given },
    };
    const accept = "application/json, text/event-stream";
    const { result } = await (await send("/mcp", call, { accept, ...headers })).json();
    return [http.status, (await http.json()).error, result.content[0].text, result._meta];
  };
  const refused = { kit: { refused: "request" } };
  const edit = { note: "n_1", revision: 7, text: "x" };
  const outcome = (action: string, outcome: string, item?: string) => {
    const done = { action, outcome, trace: null, item, ms: "number" };
    assert.deepEqual(heard, [done, done]);
  };
  assert.deepEqual(await both("read_note", "/v1/notes/n_2", { note: "n_2" }), [
    ...[404, { code: "not_found", message: "There is no such note. List them." }],
    ...["Refused (not_found): There is no such note. List them.", undefined],
  ]);
  outcome("read_note", "refused", "n_2");
  assert.deepEqual(await both("edit_note", "/v1/notes/n_1/edits", edit), [
    ...[409, { code: "changed_since", message: "Somebody changed it. Read it again." }],
    ...["Refused (changed_since): Somebody changed it. Read it again.", refused],
  ]);
  const [status, error, , meta] = await both("read_note", "/v1/notes/n_1", {
    note: "n_1",
    odd: "1",
  });
  assert.equal(status, 400);
  assert.match(error.message, /Unrecognized key: "odd"/);
  assert.deepEqual(meta, refused);
  assert.deepEqual((await both("edit_note", "/v1/notes/n_1/edits", edit, "read"))[0], 403);
  const broken = await both("break", "/v1/break", {});
  assert.equal(broken[0], 500);
  assert.doesNotMatch(JSON.stringify(broken), /secret/);
  outcome("break", "failed");
});

test("the panel's own look for news is not reported", async () => {
  heard.length = 0;
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call" };
  const params = { name: "view_note", arguments: { note: "n_1" } };
  const accept = "application/json, text/event-stream";
  const answer = await send("/mcp", { ...call, params }, { accept });
  assert.equal((await answer.json()).result.structuredContent.text, "One");
  assert.deepEqual(heard, []);
});

test("HTTP: headers, files, limits, methods and who is not signed in", async () => {
  const missing = await handle(new Request("http://x/v1/notes/n_1"));
  assert.equal(missing.status, 401);
  assert.equal(missing.headers.get("www-authenticate"), 'Bearer resource_metadata="x"');
  assert.equal(missing.headers.get("cache-control"), "private, no-store");
  assert.equal((await ask("/healthz")).headers.get("cache-control"), null);
  assert.equal((await ask("/v1/picture")).headers.get("content-type"), "image/png");
  assert.equal(await (await ask("/files/a/b")).text(), "a/b");
  assert.equal((await ask("/nothing")).status, 404);
  assert.equal((await ask("/v1/notes/")).status, 404);
  for (const path of [
    "/Healthz",
    "/V1/notes/n_1",
    "/healthz/",
    "//healthz",
    "/healthz;a=1",
    "/%68ealthz",
  ])
    assert.equal((await ask(path)).status, 404, path);
  assert.equal(await (await ask("/files/A%20b%2Fc/%C3%B6")).text(), "A b/c/ö");
  const long = "x".repeat(1_001);
  assert.equal((await ask("/echo", { method: "POST", body: long })).status, 413);
  const stream = new Blob([long]).stream();
  assert.equal(
    (await ask("/echo", { method: "POST", body: stream, duplex: "half" } as RequestInit)).status,
    413,
  );
  assert.equal((await ask("/v1/notes/n_1/edits", { method: "POST", body: "[1]" })).status, 400);
  const { paths } = await (await ask("/v1/openapi.json")).json();
  assert.deepEqual(Object.keys(paths), [
    "/notes/{note}",
    "/notes/{note}/edits",
    "/picture",
    "/break",
  ]);
});

test("a server on Node answers, streams until it stops, and then ends", async () => {
  const scope = Scope.makeUnsafe();
  const { port } = await Effect.runPromiseWith(context)(
    Scope.provide(serve(app, { port: 0 }), scope),
  );
  const url = `http://127.0.0.1:${port}`;
  assert.deepEqual(await (await fetch(`${url}/healthz`)).json(), { ok: true });
  const echo = await fetch(`${url}/echo`, { method: "POST", headers: signedIn, body: "héé" });
  assert.equal(await echo.text(), "héé");
  const live = await fetch(`${url}/live`);
  assert.equal(live.headers.get("content-type"), "text/event-stream");
  let text = "";
  const began = performance.now();
  const reading = (async () => {
    for await (const part of live.body ?? []) text += new TextDecoder().decode(part);
  })();
  while (!text) await new Promise((resolve) => setTimeout(resolve, 5));
  await Effect.runPromise(Scope.close(scope, Exit.void));
  await reading;
  assert.match(text, /^data: a\ndata: b\n\n/);
  assert.ok(performance.now() - began < 2_000);
  await assert.rejects(fetch(`${url}/healthz`));
});

test("standard input works for clients of every age", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const context = Context.make(Notes, stored);
  const done = Effect.runPromiseWith(context)(
    serveStdio(notes, { by: by(new Request("http://x", { headers: signedIn })), input, output }),
  );
  const line = (message: object) =>
    input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  line({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
  line({ method: "notifications/initialized" });
  line({ id: "b", method: "tools/call", params: asked });
  input.write("{broken\n");
  input.end();
  await done;
  output.end();
  const answers = (await output.toArray())
    .join("")
    .trim()
    .split("\n")
    .map((each) => JSON.parse(each));
  const of = (id: unknown) => answers.find((each) => each.id === id);
  assert.equal(of(1).result.protocolVersion, "2025-06-18");
  assert.equal(of("b").result.structuredContent.text, "One");
  assert.equal(of(null).error.code, -32700);
  assert.equal(answers.length, 3);
});

test("a route that is no action is reported as well, in the words that the product chose", async () => {
  const entered = await Effect.runPromise(by(new Request("http://x", { headers: signedIn })));
  const strict = {
    ...notes,
    outcomeOf: (status: number) => (status === 403 ? "denied" : "failed"),
  } as const;
  const after = async (work: Effect.Effect<Response, NotAllowed | Respond>) => {
    heard.length = 0;
    const named = { action: "upload", trace: null, item: "n_1" };
    await Effect.runPromiseExit(recorded(strict, entered, named, work));
    return heard;
  };
  const report = { action: "upload", trace: null, item: "n_1", ms: "number" };
  const no = new NotAllowed({ message: "No." });
  assert.deepEqual(await after(Effect.succeed(new Response())), [{ ...report, outcome: "ok" }]);
  assert.deepEqual(await after(Effect.fail(no)), [{ ...report, outcome: "denied" }]);
  assert.deepEqual(await after(Effect.die("bug")), [{ ...report, outcome: "failed" }]);
  const gone = new Response(null, { status: 410 });
  assert.deepEqual(await after(respond(gone)), [{ ...report, outcome: "failed" }]);
});

test("a write that broke off says so, with the item that it was about", async () => {
  const save = action({
    ...{ name: "save", path: "/save", description: "Save.", scope: "write" },
    input: { id: Schema.String },
    ...{ answer: undescribed, errors: [] },
    run: ({ id }) => Effect.andThen(isAbout(id), Effect.die("bug")),
  });
  const heard: unknown[] = [];
  const saves = product({
    ...{ name: "agent-saves", version: "1", actions: [save] },
    outcomeOf: (status, action) =>
      status === 500 && action?.scope === "write" ? "unconfirmed" : "refused",
    refusals: {
      tool: ({ code }, action) => refusedTool(new Invalid({ message: `${action?.name} ${code}` })),
    },
  });
  const entered = {
    ...{ scopes: ["write"], services: Context.empty() },
    record: ({ item, outcome }: Done) => Effect.sync(() => heard.push([item, outcome])),
  };
  const door = { by: () => Effect.succeed(entered) };
  const http = httpApp({ routes: [mcpRoute(saves, door)] });
  const handle = await Effect.runPromise(webHandler(http));
  const said = await Promise.all(
    ["a", "b"].map((id) => callTool({ handle, headers: {} }, "save", { id })),
  );
  for (const { content } of said) assert.match(JSON.stringify(content), /save internal/);
  assert.deepEqual(heard.sort(), [
    ["a", "unconfirmed"],
    ["b", "unconfirmed"],
  ]);
});

test("a cookie is safe unless told otherwise, another site is turned away, and a stream is passed on", async () => {
  assert.equal(
    cookie("a", "b c", { maxAge: 9 }),
    "a=b%20c; Max-Age=9; Path=/; HttpOnly; Secure; SameSite=Lax",
  );
  const before = sameOrigin("http://x", new NotAllowed({ message: "Open http://x." }));
  const parts = Stream.fromIterable(["one", "two"].map((text) => new TextEncoder().encode(text)));
  const stream = route("GET", "/parts", () =>
    streamed(Stream.unwrap(Effect.map(Notes, () => parts))),
  );
  const routes = within("/:who", () => Effect.succeed(context), [stream]);
  const handle = await Effect.runPromise(webHandler(httpApp({ before, routes })));
  const from = (origin?: string) =>
    handle(new Request("http://x/me/parts", { headers: origin ? { origin } : {} }));
  assert.equal((await from("http://y")).status, 403);
  assert.equal((await from("http://x")).status, 200);
  assert.equal(await (await from()).text(), "onetwo");
});

test("a program says what is wrong with its settings, or answers until it is stopped", async (t) => {
  const start = (env: Record<string, string>) => {
    const program = spawn(process.execPath, [join(import.meta.dirname, "program.ts")], { env });
    t.after(() => program.kill("SIGKILL"));
    return program;
  };
  const wrong = start({ PORT: "none" });
  const said = (await wrong.stderr.toArray()).join("");
  assert.match(said, /Correct these settings:/);
  assert.equal(wrong.exitCode ?? (await once(wrong, "exit"))[0], 1);
  const right = start({ PORT: "0" });
  const [line] = await once(right.stdout, "data");
  assert.equal(await (await fetch(String(line).trim())).text(), "yes");
  right.kill("SIGTERM");
  assert.deepEqual(await once(right, "exit"), [0, null]);
  const slow = start({ PORT: "0", SLOW: "1" });
  await once(slow.stdout, "data");
  slow.kill("SIGTERM");
  assert.deepEqual(await once(slow, "exit"), [1, null]);
});

test("a body without a length is read only for who may come in, and only up to the limit", async () => {
  let sent = 0;
  const post = (headers: Record<string, string>) => {
    sent = 0;
    const body = new ReadableStream({
      pull(out) {
        sent += 1;
        if (sent > 100) return out.close();
        out.enqueue(new Uint8Array(100));
      },
    });
    return ask("/mcp", { method: "POST", headers, body, duplex: "half" } as RequestInit);
  };
  const accept = "application/json, text/event-stream";
  const json = { "content-type": "application/json", accept };
  assert.equal((await post(json)).status, 401);
  assert.ok(sent < 5, `${sent} parts were taken from nobody`);
  assert.equal((await post({ ...json, authorization: "Bearer write" })).status, 413);
  assert.ok(sent < 20, `${sent} parts were taken`);
});

test("a batch has a limit, a method can say how long its answer is kept, and a list can be refused", async () => {
  const more = product({
    ...{ name: "more", version: "1", actions: notes.actions },
    methods: {
      "more/kept": () => Effect.succeed({ ttlMs: 5 }),
      "more/usual": () => Effect.succeed({}),
    },
    offers: () => Effect.fail(new NotAllowed({ message: "Access could not be asked." })),
  });
  const entered = await Effect.runPromise(by(new Request("http://x", { headers: signedIn })));
  const door = { by: () => Effect.succeed(entered) };
  const its = await Effect.runPromiseWith(context)(
    webHandler(httpApp({ routes: [mcpRoute(more, door)] })),
  );
  const headers = { ...signedIn, accept: "application/json, text/event-stream" };
  const post = async (body: unknown, extra: object = {}) => {
    const init = { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify(body) };
    const answer = await its(new Request("http://x/mcp", init));
    return { status: answer.status, body: await answer.json() };
  };
  const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
  assert.equal((await post(Array(100).fill(ping))).body.length, 100);
  assert.deepEqual(await post(Array(101).fill(ping)), {
    status: 400,
    body: {
      ...{ jsonrpc: "2.0", id: null },
      error: { code: -32600, message: "Invalid Request: Batch must not exceed 100 messages" },
    },
  });
  const newest = async (method: string) => {
    const version = "2026-07-28";
    const _meta = {
      "io.modelcontextprotocol/protocolVersion": version,
      "io.modelcontextprotocol/clientCapabilities": {},
    };
    const extra = { "mcp-protocol-version": version, "mcp-method": method };
    const { body } = await post({ jsonrpc: "2.0", id: 1, method, params: { _meta } }, extra);
    return [body.result.ttlMs, body.result.cacheScope];
  };
  assert.deepEqual(await newest("more/kept"), [5, "private"]);
  assert.deepEqual(await newest("more/usual"), [0, "private"]);
  const { body } = await post({ ...ping, method: "tools/list" });
  assert.equal(body.error.message, "Access could not be asked.");
});

test("the cases of a contract fail for an answer that is not as described", async () => {
  const wrong = action({
    ...{ name: "count", path: "/count", description: "Count.", scope: "read" },
    ...{ input: {}, answer: Schema.Struct({ count: int }), errors: [] },
    run: () => Effect.succeed({ count: 0.5 }),
  });
  const counts = product({ name: "agent-counts", version: "1", actions: [wrong] });
  const doors = { by: () => Effect.succeed({ scopes: ["read"], services: Context.empty() }) };
  const routes = [mcpRoute(counts, doors), ...actionRoutes(counts, { path: "/v1", ...doors })];
  const handle = await Effect.runPromise(webHandler(httpApp({ routes })));
  const server = { handle, headers: {} };
  assert.deepEqual(
    (await listTools(server)).map(({ name }) => name),
    ["count"],
  );
  assert.equal((await askMcp(server, "tools/call", { name: "none" })).error?.code, -32602);
  assert.deepEqual(await (await callRoute(server, wrong, {})).json(), { count: 0.5 });
  const [works] = contractCases(counts, server, { count: { input: {} } });
  await assert.rejects(async () => works?.run(), /count/);
});

test("a query is read as the input of the action says", () => {
  const { inputSchema } = action({
    ...{ name: "find", description: "Find.", scope: "read" },
    input: { text: Schema.String, limit: int, tags: Schema.Array(Schema.String) },
    ...{ answer: undescribed, errors: [], run: () => Effect.succeed({}) },
  });
  const query = { text: "12", limit: "12", tags: '["a"]', other: "[" };
  const read = { text: "12", limit: 12, tags: ["a"], other: "[" };
  assert.deepEqual(typedQuery(query, { inputSchema }), read);
});

test("the files of a page are served, and TypeScript arrives as JavaScript", async () => {
  const folder = mkdtempSync(join(tmpdir(), "files-"));
  const at = (name: string) => pathToFileURL(join(folder, name));
  writeFileSync(at("page.ts"), 'import { a } from "./state.ts";\nconst b: number = a;\n');
  const open = files({ "/page.js": at("page.ts") });
  rmSync(folder, { recursive: true });
  const page = await Effect.runPromise(webHandler(httpApp({ open, routes: [] })));
  const answer = await page(new Request("http://x/page.js"));
  assert.equal(answer.headers.get("content-type"), "text/javascript");
  assert.match(await answer.text(), /^import \{ a \} from "\.\/state\.js";\nconst b\s+= a;\n$/);
});

for (const { name, run } of contractCases(
  notes,
  { handle, headers: { authorization: "Bearer write" } },
  {
    read_note: {
      input: { note: "n_1" },
      gives: { text: "One" },
      refused: { NotFound: { note: "n_2" } },
    },
    edit_note: {
      input: () => ({ note: "n_3", revision: revisionOf("n_3"), text: "Two" }),
      gives: { text: "Two" },
      refused: {
        NotFound: { note: "n_2", revision: 1, text: "" },
        Changed: { note: "n_3", revision: 99, text: "" },
      },
    },
    view_note: { input: { note: "n_1" }, refused: { NotFound: { note: "n_2" } } },
    picture: { input: {} },
    break: "It is a bug, for the test of refusals above.",
  },
))
  test(name, run);
