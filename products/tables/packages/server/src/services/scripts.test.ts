import { Effect, Fiber, ManagedRuntime } from "effect";
import { TestClock } from "effect/testing";
import { expect, test } from "vitest";
import { closing } from "../test-server.ts";
import { answersFrom, Scripts, scriptsLayer } from "./scripts.ts";

test("a script has no way out and cannot hold up the server, however it goes about it", async () => {
  const runtime = ManagedRuntime.make(scriptsLayer);
  closing.push(() => runtime.dispose());
  const run = (code: string, input = {}) =>
    runtime.runPromise(Effect.flatMap(Scripts, (scripts) => scripts.run({ code, input })));
  expect(
    await run(
      'output = ["fetch","process","require","std","os","setTimeout","XMLHttpRequest","WebAssembly"].filter((n) => n in globalThis)',
    ),
  ).toEqual({ output: [] });
  expect(
    await run('import("node:fs").then((m) => { output = "in" }, () => { output = "out" })'),
  ).toEqual({
    output: "out",
  });
  expect(await run('output = this.constructor.constructor("return typeof process")()')).toEqual({
    output: "undefined",
  });
  expect(await run("globalThis.left = 1; Array.prototype.map = null; output = 1")).toEqual({
    output: 1,
  });
  expect(await run("output = [typeof left, typeof [].map]")).toEqual({
    output: ["undefined", "function"],
  });

  let ticks = 0;
  const ticking = setInterval(() => ticks++, 5);
  closing.push(() => clearInterval(ticking));
  for (const code of ["while (true) {}", "[].indexOf.call({length: 2 ** 53 - 1}, 1)"]) {
    ticks = 0;
    expect(await run(code)).toEqual({
      problem: expect.stringMatching(/took longer than a second/),
    });
    // It took a second somewhere else, so this thread could go on all the while.
    expect(ticks, code).toBeGreaterThan(20);
  }
  // Whichever limit it meets first.
  expect(await run("const again = () => Promise.resolve().then(again); again()")).toHaveProperty(
    "problem",
  );
  expect(
    await run("const a = []; for (;;) a.push(new Array(10_000).fill(a.length))"),
  ).toHaveProperty("problem");
  expect(await run("const f = () => f(); f()")).toEqual({
    problem: expect.stringMatching(/^Line 1: .*stack/),
  });
  expect(await run('output = "x".repeat(200_000)')).toEqual({
    problem: "The output is larger than 100 kB",
  });
  expect(await run("output = {}; output.me = output")).toHaveProperty("problem");
  expect(await run('(async () => {\n  await null\n  throw new Error("lost")\n})()')).toEqual({
    problem: "Line 3: Error: lost",
  });
  expect(await run("(async () => { output = await Promise.resolve(3) })()")).toEqual({ output: 3 });
  expect(await run("new Promise(() => {})")).toEqual({
    problem: "It waits for something that never comes",
  });
  expect(await run("let a = ;")).toEqual({
    problem: expect.stringMatching(/^Line 1: SyntaxError/),
  });
  expect(await run("output = input.a", { a: "</script>\u2028`" })).toEqual({
    output: "</script>\u2028`",
  });
});
test("all scripts of one run together have a limit", async () => {
  const slow = Scripts.of({
    run: () => Effect.as(Effect.sleep("2 seconds"), { problem: "It took longer than a second" }),
  });
  const answers = answersFrom(slow),
    wants = Array.from({ length: 9 }, (_, at) => ({ code: String(at), input: null }));
  await Effect.runPromise(
    Effect.gen(function* () {
      const found = yield* Effect.forkChild(answers.find(wants));
      yield* TestClock.adjust("1 minute");
      yield* Fiber.join(found);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect(answers.answer(wants[2] ?? { code: "", input: null })).toEqual({
    problem: "It took longer than a second",
  });
  expect(answers.answer(wants[8] ?? { code: "", input: null })).toEqual({
    problem: "The scripts of one run take at most 5 seconds together",
  });
});
