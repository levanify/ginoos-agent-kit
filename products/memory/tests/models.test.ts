/** The two provider formats, against a stand-in for the network. */

import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { must } from "@miso-agent-stack/testing";
import { Effect, Fiber, Result } from "effect";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";
import { distillerFrom, embedderFrom, modelsFrom } from "../src/core/models.js";
import { readProviders } from "../src/settings.js";

const asked: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
function answer(body: unknown, status = 200) {
  asked.length = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    asked.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(init.body as string) as Record<string, unknown>,
    });
    return new Response(JSON.stringify(body), { status });
  });
}
afterEach(() => {
  vi.unstubAllGlobals();
});
const complete = (spec: string, env: Record<string, string>, input: typeof ask) =>
  Effect.runPromise(Result.getOrThrow(distillerFrom(spec, readProviders(env))).complete(input));
const embed = (spec: string, env: Record<string, string>, texts: string[]) =>
  Effect.runPromise(Result.getOrThrow(embedderFrom(spec, readProviders(env))).embed(texts));
const ask = { system: "Be brief", user: "Hello", schema: { type: "object" } };

it("speaks to Anthropic", async () => {
  answer({
    stop_reason: "end_turn",
    content: [{ type: "text", text: '{"a":1}' }],
    usage: { input_tokens: 5, output_tokens: 2 },
  });
  expect(await complete("anthropic/some-model", { ANTHROPIC_API_KEY: "test" }, ask)).toEqual({
    json: { a: 1 },
    inputTokens: 5,
    outputTokens: 2,
  });
  expect(asked[0]).toMatchObject({
    url: "https://api.anthropic.com/v1/messages",
    headers: { "x-api-key": "test" },
    body: { model: "some-model", system: "Be brief" },
  });
});

it("speaks to OpenAI and to anything that imitates it", async () => {
  answer({ choices: [{ finish_reason: "stop", message: { content: '```json\n{"a":1}\n```' } }] });
  expect(
    await complete("openai/qwen", { OPENAI_BASE_URL: "http://localhost:11434/v1/" }, ask),
  ).toMatchObject({ json: { a: 1 } });
  expect(asked[0]).toMatchObject({
    url: "http://localhost:11434/v1/chat/completions",
    body: { model: "qwen" },
  });
  answer({
    data: [
      { index: 1, embedding: [0, 1] },
      { index: 0, embedding: [1, 0] },
    ],
  });
  expect(await embed("openai/e", { OPENAI_API_KEY: "test" }, ["a", "b"])).toEqual([
    [1, 0],
    [0, 1],
  ]);
});

it("says what a provider answered when it is not what was agreed", async () => {
  answer({ error: { message: "model not loaded" } });
  for (const work of [
    () => complete("anthropic/m", { ANTHROPIC_API_KEY: "test" }, ask),
    () => complete("openai/m", { OPENAI_API_KEY: "test" }, ask),
    () => embed("openai/m", { OPENAI_API_KEY: "test" }, ["a"]),
  ])
    await expect(work()).rejects.toThrow(/model not loaded/);
});

it("sends nobody's words to a public provider without a key: the address of a local model was probably lost", async () => {
  answer({});
  for (const work of [
    () => complete("openai/qwen", {}, ask),
    () => embed("openai/qwen", {}, ["a"]),
    () => complete("anthropic/m", {}, ask),
  ])
    await expect(work()).rejects.toThrow(/_API_KEY/);
  expect(asked).toEqual([]);
});

it("uses the key as it is now, so a program can renew it while memory runs inside", async () => {
  answer({
    choices: [{ finish_reason: "stop", message: { content: "{}" } }],
    data: [{ index: 0, embedding: [1] }],
  });
  const env: Record<string, string> = { OPENAI_API_KEY: "first" };
  const { distiller, embedder } = await Effect.runPromise(
    modelsFrom({ llm: "openai/m", embed: "openai/e" }, readProviders(env)),
  );
  for (const key of ["first", "renewed"]) {
    env.OPENAI_API_KEY = key;
    await Effect.runPromise(must(distiller).complete(ask));
    await Effect.runPromise(must(embedder).embed(["a"]));
  }
  expect(asked.map((x) => x.headers.authorization)).toEqual([
    "Bearer first",
    "Bearer first",
    "Bearer renewed",
    "Bearer renewed",
  ]);
});

/** Writes who it is and who its child is, and answers nothing. */
const STUBBORN = `
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
child.on("spawn", () => writeFileSync(process.argv[2], JSON.stringify([process.pid, child.pid])));
process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
`;
const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
it.skipIf(process.platform === "win32")(
  "ends a program that answers for a model, and all that it started, when nobody waits for it any more",
  async () => {
    const folder = mkdtempSync(join(tmpdir(), "am-model-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const [program, told] = [join(folder, "stubborn.mjs"), join(folder, "pids.json")];
    writeFileSync(program, STUBBORN);
    const model = Result.getOrThrow(
      distillerFrom(`command:${process.execPath} ${program} ${told}`, readProviders(process.env)),
    );
    const reading = Effect.runFork(model.complete(ask));
    await expect.poll(() => existsSync(told)).toBe(true);
    const pids = JSON.parse(readFileSync(told, "utf8")) as number[];
    onTestFinished(() => {
      for (const pid of pids.filter(isAlive)) process.kill(pid, "SIGKILL");
    });
    expect(pids.map(isAlive)).toEqual([true, true]);
    await Effect.runPromise(Fiber.interrupt(reading));
    await expect.poll(() => pids.map(isAlive), { timeout: 5000 }).toEqual([false, false]);
  },
);

it.skipIf(process.platform === "win32").each(["SIGINT", "SIGTERM", "SIGHUP", "SIGKILL"] as const)(
  "ends it too when %s ends this program",
  async (signal) => {
    const folder = mkdtempSync(join(tmpdir(), "am-model-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const [program, told, host] = [
      join(folder, "stubborn.mjs"),
      join(folder, "pids.json"),
      join(folder, "host.mts"),
    ];
    writeFileSync(program, STUBBORN);
    writeFileSync(
      host,
      `
import { Effect, Result } from ${JSON.stringify(import.meta.resolve("effect"))};
import { distillerFrom } from ${JSON.stringify(new URL("../src/core/models.ts", import.meta.url))};
import { readProviders } from ${JSON.stringify(new URL("../src/settings.ts", import.meta.url))};
const model = Result.getOrThrow(distillerFrom(${JSON.stringify(`command:${process.execPath} ${program} ${told}`)}, readProviders(process.env)));
Effect.runFork(model.complete({ system: "Read.", user: "Kestrel sells cranes.", schema: {} }));
`,
    );
    const running = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), host], {
      stdio: ["ignore", "inherit", "inherit"],
    });
    onTestFinished(() => void running.kill("SIGKILL"));
    await expect.poll(() => existsSync(told), { timeout: 30_000 }).toBe(true);
    const pids = JSON.parse(readFileSync(told, "utf8")) as number[];
    onTestFinished(() => {
      for (const pid of pids.filter(isAlive)) process.kill(pid, "SIGKILL");
    });
    expect(pids.map(isAlive)).toEqual([true, true]);
    running.kill(signal);
    await expect.poll(() => pids.map(isAlive), { timeout: 10_000 }).toEqual([false, false]);
    expect(running.signalCode).toBe(signal);
  },
  60_000,
);
