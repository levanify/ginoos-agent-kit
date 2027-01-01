/** What nobody sends by mistake, and what only some products do. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { Context, Effect, Queue, Result, Schema, Stream } from "effect";
import {
  action,
  cookie,
  events,
  explain,
  httpApp,
  mcpRoute,
  problemText,
  product,
  reading,
  record,
  refusal,
  route,
  webHandler,
} from "../src/effect/index.ts";

/** Until it is so, and still is a little later. */
async function ended(isSo: () => boolean) {
  for (let calm = 0; calm < 50; calm = isSo() ? calm + 1 : 0) await nextTurn();
}

const entered = { scopes: ["read"], services: Context.empty() };
const door = { by: () => Effect.succeed(entered) };
class ImportFailed extends refusal<ImportFailed>()("ImportFailed", {
  ...{ status: 422, code: "import_failed" },
  fields: { problems: Schema.Array(Schema.String) },
}) {}
const imports = product({
  ...{ name: "imports", version: "1" },
  actions: [
    action({
      ...{ name: "import_all", description: "Take over a file.", scope: "read" },
      ...{ input: {}, answer: Schema.Struct({}), errors: [ImportFailed] },
      run: () =>
        Effect.fail(new ImportFailed({ message: "Two lines are wrong.", problems: ["1"] })),
    }),
  ],
  methods: { "imports/own": () => Effect.succeed({ own: true }) },
});
const handle = await Effect.runPromise(
  webHandler(
    httpApp({
      open: [route("POST", "/hook", (ask) => Effect.map(ask.text, (text) => new Response(text)))],
      routes: [
        mcpRoute(imports, door),
        route("GET", "/who", (ask) =>
          Effect.succeed(new Response(ask.cookie("session") ?? "nobody")),
        ),
      ],
      maxBytes: 1_000,
    }),
  ),
);
const say = async (method: string, params: object = {}) => {
  const answer = await handle(
    new Request("http://x/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  return answer.json();
};

test("a method is only what the product offers, not what every object has", async () => {
  assert.deepEqual((await say("imports/own")).result, { own: true });
  for (const method of ["toString", "constructor", "valueOf", "__proto__", "hasOwnProperty"])
    assert.deepEqual((await say(method)).error, { code: -32601, message: "Method not found" });
});

test("a refusal keeps its words when it has a field called problems", async () => {
  const { result } = await say("tools/call", { name: "import_all", arguments: {} });
  assert.equal(result.content[0].text, "Refused (import_failed): Two lines are wrong.");
});

test("a route that is open has the limit of a body too", async () => {
  const post = (body: BodyInit) =>
    handle(new Request("http://x/hook", { method: "POST", body, ...{ duplex: "half" } }));
  assert.equal(await (await post("short")).text(), "short");
  assert.equal((await post("x".repeat(1_001))).status, 413);
  assert.equal((await post(new Blob(["x".repeat(1_001)]).stream())).status, 413);
});

test("who asks only for the headers leaves nothing running", { timeout: 20_000 }, async () => {
  let running = 0;
  const ticks = Stream.tick("5 millis").pipe(
    Stream.onStart(Effect.sync(() => (running += 1))),
    Stream.ensuring(Effect.sync(() => (running -= 1))),
    Stream.map(() => ({ data: "x" })),
  );
  const live = await Effect.runPromise(
    webHandler(httpApp({ routes: [route("GET", "/live", () => events(ticks))] })),
  );
  const answer = await live(new Request("http://x/live", { method: "HEAD" }));
  assert.equal(answer.headers.get("content-type"), "text/event-stream");
  assert.equal(answer.body, null);
  await ended(() => running === 0);
});

test(
  "events begin at once: what comes right after the answer is heard, after the comment",
  { timeout: 20_000 },
  async () => {
    let running = 0;
    let tell = (_: string) => {};
    const source = Stream.callback<{ data: string }>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          running += 1;
          tell = (data) => Queue.offerUnsafe(queue, { data });
        }),
        () => Effect.sync(() => (running -= 1)),
      ),
    );
    for (const beat of [undefined, "1 hour"] as const)
      for (let n = 0; n < 50; n++) {
        const answer = await Effect.runPromise(events(source, beat ? { beat } : {}));
        tell("now");
        const reader = answer.body?.pipeThrough(new TextDecoderStream()).getReader();
        let text = "";
        while (!text.includes("now")) text += (await reader?.read())?.value;
        assert.equal(text, ":\n\ndata: now\n\n");
        await reader?.cancel();
        // Nobody reads this one.
        await (await Effect.runPromise(events(source, beat ? { beat } : {}))).body?.cancel();
      }
    await ended(() => running === 0);
  },
);

test("a short stream of events comes whole and in order, and ends", async () => {
  const many = Array.from({ length: 200 }, (_, at) => ({ data: `${at}` }));
  for (const all of [[], many.slice(0, 1), many])
    for (const source of [Stream.fromIterable(all), Stream.rechunk(Stream.fromIterable(all), 1)])
      for (const beat of [undefined, "1 hour"] as const) {
        const answer = await Effect.runPromise(events(source, beat ? { beat } : {}));
        const said = all.map(({ data }) => `data: ${data}\n\n`).join("");
        assert.equal(await answer.text(), `:\n\n${said}`);
      }
});

test("a body that breaks off is not taken for a whole one", async () => {
  const half = (text: string) =>
    new ReadableStream({
      async start(out) {
        out.enqueue(new TextEncoder().encode(text));
        await nextTurn();
        out.error(new Error("gone"));
      },
    });
  for (const text of ["half of it", ""]) {
    const init = { method: "POST", body: half(text), ...{ duplex: "half" } };
    assert.equal((await handle(new Request("http://x/hook", init))).status, 400);
  }
});

test("very many mistakes in one input are found fast and told in short", () => {
  const many = Object.fromEntries(Array.from({ length: 100_000 }, (_, at) => [`k${at}`, 1]));
  const texts = Schema.Array(Schema.String);
  const cases: [Schema.Decoder<unknown>, unknown, RegExp][] = [
    [
      Schema.Struct({ a: Schema.optional(Schema.String) }),
      many,
      /^✖ Unrecognized keys: "k0", .*, "k99" and 99,900 more$/,
    ],
    [record(Schema.String, Schema.String), many, /^✖ .*\n {2}→ at k0\n(.*\n)*✖ And 99,900 more/],
    [texts, Object.values(many), /\n {2}→ at \[99\]\n✖ And 99,900 more problems$/],
    [
      Schema.Struct({ a: Schema.optional(Schema.String) }),
      { ["x".repeat(100_000)]: 1 },
      /^✖ Unrecognized key: "x{200}…"$/,
    ],
  ];
  for (const [schema, input, said] of cases) {
    const read = Schema.decodeUnknownResult(schema, reading)(input);
    assert.ok(Result.isFailure(read));
    const began = performance.now();
    const text = problemText(explain(read.failure));
    assert.match(text, said);
    assert.ok(text.length < 10_000, `${text.length} signs`);
    // It took minutes for a record. This computer can be busy.
    // oxlint-disable-next-line kit/no-real-clock -- work without a pause cannot be ended by a `timeout`
    assert.ok(performance.now() - began < 5_000);
  }
});

test("a header and an event hold only what they are given", async () => {
  const who = (header: string) =>
    handle(new Request("http://x/who", { headers: { cookie: header } })).then((a) => a.text());
  assert.equal(await who("sessionx; other=1"), "nobody");
  assert.equal(await who("sessionx; session=mine"), "mine");
  assert.match(cookie("a", "b", { path: "/x; Domain=evil" }), /; Path=\/x%3B%20Domain=evil;/);
  const event = { event: "a\ndata: b", id: "1\r\nretry: 5", data: "c" };
  const answer = await Effect.runPromise(events(Stream.make(event)));
  assert.equal(await answer.text(), ":\n\nevent: a data: b\ndata: c\nid: 1 retry: 5\n\n");
});

test("a whole program answers over standard input, and ends with it", async () => {
  const program = spawn(process.execPath, [join(import.meta.dirname, "stdio.ts")]);
  const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
  // JSON leaves these signs as they are, and some programs take them for the end of a line.
  const odd = JSON.stringify({ ...ping, id: 2, params: { text: "a\u2028b\u2029c\u0085d ö" } });
  const bytes = new TextEncoder().encode(`${JSON.stringify(ping)}\r\n${odd}`);
  // Cut within the last letter.
  program.stdin.write(bytes.slice(0, -4));
  // The answer to the first line shows that this part was read by itself.
  await once(program.stdout, "readable");
  program.stdin.end(bytes.slice(-4));
  const lines = (await program.stdout.toArray()).join("").trim().split("\n");
  assert.deepEqual(
    lines.map((line) => JSON.parse(line)).sort((a, b) => a.id - b.id),
    [1, 2].map((id) => ({ jsonrpc: "2.0", id, result: {} })),
  );
  assert.equal(program.exitCode ?? (await once(program, "exit"))[0], 0);
});
