/** The log says where a mistake of ours was, and never what a person wrote. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { test } from "node:test";
import { Context, Data, Effect, Layer, Logger, Schema } from "effect";
import {
  action,
  actionRoutes,
  httpApp,
  Logs,
  mcpRoute,
  product,
  route,
  webHandler,
} from "../src/effect/index.ts";

const secret = "Dear Bob, this is private";
class Broke extends Data.TaggedError("Broke")<{ readonly text: string; readonly cause: unknown }> {}
function failing(): unknown {
  // A message can look like a place in the code, too.
  const inner = Object.assign(new RangeError(`${secret}\n    at ${secret} (x.ts:1:1)`), {
    code: "ERR_INNER",
  });
  return new Broke({ text: secret, cause: new Error(secret, { cause: inner }) });
}
const mistakes: Record<string, () => unknown> = {
  "an error with fields and causes": failing,
  "a text": () => secret,
  "an object": () => ({ text: secret, name: secret, code: secret }),
  "an error with another message now": () => {
    const error = new Error(`${secret}\n    at ${secret} (x.ts:1:1)`);
    error.message = "other";
    return error;
  },
};
const entered = { scopes: ["read"], services: Context.empty() };
const door = { by: () => Effect.succeed(entered) };

/** Asks through every door, and gives what the log has. */
async function logged(mistake: () => unknown, logs?: "whole") {
  const work = () => Effect.die(mistake());
  const about = { scope: "read" as const, input: {}, errors: [] };
  const answer = Schema.Struct({ [secret]: Schema.String });
  const broken = product({
    ...{ name: "broken", version: "1", instructions: Effect.suspend(work) },
    actions: [
      action({ ...about, name: "break", path: "/break", description: "x", answer, run: work }),
      action({
        ...{ ...about, name: "tell", path: "/tell", description: "x" },
        answer: Schema.Struct({ texts: Schema.Record(Schema.String, Schema.Int) }),
        run: () => Effect.succeed({ texts: { [secret]: 0.5 } }),
      }),
    ],
  });
  const lines: string[] = [];
  const logger = Logger.make(({ message, cause }) => {
    lines.push(`${[message].flat().join(" ")} ${cause}`);
  });
  const layers = Layer.mergeAll(Logger.layer([logger]), Layer.succeed(Logs, logs ?? "places"));
  const routes = [
    mcpRoute(broken, door),
    ...actionRoutes(broken, { path: "/v1", ...door }),
    route("GET", "/route", work),
  ];
  const handle = await Effect.runPromise(Effect.provide(webHandler(httpApp({ routes })), layers));
  const trace = "11111111-2222-4333-8444-555555555555";
  const call = (method: string, params: object) => ({
    ...{ method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) },
    headers: {
      ...{ "content-type": "application/json", accept: "application/json, text/event-stream" },
      "x-kit-trace": trace,
    },
  });
  for (const [path, init] of [
    ["/route", { headers: { "x-kit-trace": trace } }],
    ["/v1/break", {}],
    ["/v1/tell", {}],
    ["/mcp", call("tools/call", { name: "break", arguments: {} })],
    ["/mcp", call("initialize", { protocolVersion: "2025-11-25" })],
  ] as const) {
    const answer = await handle(new Request(`http://x${path}`, init));
    if (path !== "/v1/tell") assert.ok(!(await answer.text()).includes(secret));
  }
  return lines;
}

for (const [name, mistake] of Object.entries(mistakes))
  test(`the log has no word of ${name}`, async () => {
    const lines = await logged(mistake);
    assert.equal(lines.length, 5);
    assert.ok(!lines.join("\n").includes("Bob"), lines.join("\n"));
    assert.match(lines[0] ?? "", /^GET \/route failed \(trace 1{8}-/);
    assert.match(lines[2] ?? "", /The answer of tell is not as described in 1 places/);
    assert.match(lines[3] ?? "", /^break failed \(trace 1{8}-/);
  });

test("the log says which errors there were, and where", async () => {
  const [line = ""] = await logged(failing);
  assert.match(line, /failed.*: Broke\n +at failing \(.*logs\.test\.ts:\d+:\d+\)/);
  assert.match(line, /because of Error\n +at failing/);
  assert.match(line, /because of RangeError \(ERR_INNER\)\n +at failing/);
});

test("a product can ask for the whole error", async () => {
  const lines = await logged(failing, "whole");
  assert.equal(lines.filter((line) => line.includes(secret)).length, 5);
});

test("a program says all about a start that fails, and later nothing that a person wrote", async (t) => {
  const run = async (env: Record<string, string>) => {
    const program = spawn(process.execPath, [join(import.meta.dirname, "program.ts")], {
      env: { PORT: "0", SECRET: secret, ...env },
    });
    t.after(() => program.kill("SIGKILL"));
    const said = (await program.stderr.toArray()).join("");
    assert.equal(program.exitCode ?? (await once(program, "exit"))[0], 1);
    return said;
  };
  assert.match(await run({ BREAKS: "start" }), new RegExp(secret));
  for (const how of ["callback", "main"]) {
    const said = await run({ BREAKS: how });
    assert.match(said, /The program (broke|ended): Error\n +at .*program\.ts/);
    assert.ok(!said.includes(secret), said);
    assert.match(await run({ BREAKS: how, LOGS: "whole" }), new RegExp(secret));
  }
});

test("an action that is cut off, as when the server stops, is no mistake in the log", async () => {
  const stopped = action({
    ...{ name: "stopped", path: "/stopped", description: "x", scope: "read", input: {} },
    ...{ answer: Schema.Struct({}), errors: [], run: () => Effect.interrupt },
  });
  const cut = product({ name: "cut", version: "1", instructions: "", actions: [stopped] });
  const lines: unknown[] = [];
  const logger = Logger.layer([Logger.make(({ message }) => void lines.push(message))]);
  const routes = actionRoutes(cut, { path: "/v1", ...door });
  const handle = await Effect.runPromise(Effect.provide(webHandler(httpApp({ routes })), logger));
  const { status } = await handle(
    new Request("http://x/v1/stopped", { method: "POST", body: "{}" }),
  );
  assert.equal(status, 500);
  assert.deepEqual(lines, []);
});
