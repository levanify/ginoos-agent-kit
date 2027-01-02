import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { must } from "@miso-agent-stack/testing";
import { Effect, Fiber, Result } from "effect";
import { afterAll, beforeAll, expect, it, onTestFinished } from "vitest";
import * as own from "../src/core/models.js";
import type { Db } from "../src/index.js";
import { embedderFrom, organiserFrom } from "../src/index.js";
import { newBrain, testDb } from "./helpers.js";

/** A stand-in for the providers: records what was asked and answers in their format. */
let server: Server;
let base = "";
let reply: (path: string, body: Record<string, unknown>) => unknown = () => ({});
const asked: { path: string; headers: Record<string, unknown>; body: Record<string, unknown> }[] =
  [];
let db: Db;
beforeAll(async () => {
  db = await testDb();
  server = createServer(
    (req, res) =>
      void (async () => {
        let raw = "";
        for await (const part of req) raw += part;
        const body = JSON.parse(raw) as Record<string, unknown>;
        asked.push({ path: must(req.url), headers: req.headers, body });
        res
          .setHeader("content-type", "application/json")
          .end(JSON.stringify(reply(must(req.url), body)));
      })(),
  ).listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await db.close();
});
const ask = { system: "Read.", user: "Text.", schema: { type: "object" } };

it("asks Anthropic for JSON in the schema and counts cached tokens as read", async () => {
  reply = () => ({
    stop_reason: "end_turn",
    content: [{ type: "text", text: '{"a":1}' }],
    usage: { input_tokens: 5, cache_read_input_tokens: 90, output_tokens: 3 },
  });
  const out = await must(
    organiserFrom("anthropic/some-model", {
      ANTHROPIC_BASE_URL: base,
      ANTHROPIC_API_KEY: "k",
    }),
  ).complete(ask);
  expect(out).toEqual({ json: { a: 1 }, inputTokens: 95, outputTokens: 3 });
  expect(asked.at(-1)).toMatchObject({
    path: "/v1/messages",
    headers: { "x-api-key": "k" },
    body: {
      model: "some-model",
      output_config: { format: { type: "json_schema", schema: { type: "object" } } },
    },
  });
  reply = () => ({
    stop_reason: "max_tokens",
    content: [{ type: "text", text: '{"a":' }],
    usage: { input_tokens: 5, output_tokens: 3 },
  });
  await expect(
    must(organiserFrom("anthropic/some-model", { ANTHROPIC_BASE_URL: base })).complete(ask),
  ).rejects.toThrow(/stopped early/);
});
it("asks any OpenAI-compatible server", async () => {
  reply = () => ({
    choices: [
      { finish_reason: "stop", message: { content: 'Here it is:\n```json\n{"a":1}\n```' } },
    ],
    usage: { prompt_tokens: 7, completion_tokens: 2 },
  });
  expect(
    await must(
      organiserFrom("openai/org/model", {
        OPENAI_BASE_URL: `${base}/v1/`,
        OPENAI_API_KEY: "k",
      }),
    ).complete(ask),
  ).toEqual({ json: { a: 1 }, inputTokens: 7, outputTokens: 2 });
  expect(asked.at(-1)).toMatchObject({
    path: "/v1/chat/completions",
    headers: { authorization: "Bearer k" },
    body: { model: "org/model" },
  });
});
it("finds by meaning what shares no word with the question", async () => {
  // Two directions of meaning: boats, and everything else.
  reply = (_p, body) => ({
    data: (body.input as string[])
      .map((t, index) => ({ index, embedding: /ferry|vessel/i.test(t) ? [1, 0.1] : [0.1, 1] }))
      .reverse(),
  });
  const { brain } = await newBrain(db, {
    embedder: embedderFrom("openai/embed", { OPENAI_EMBED_BASE_URL: base }),
  });
  await brain.feed({ key: "a", title: "Boats", text: "The ferry sails at nine." });
  await brain.feed({ key: "b", title: "Food", text: "The canteen opens at nine." });
  expect((await brain.search({ query: "vessel departure" })).passages).toEqual([]);
  expect((await brain.tend()).embedded).toBe(2);
  const found = await brain.search({ query: "vessel departure" });
  expect(must(found.passages[0]).title).toBe("Boats");
  expect(found.weak).toBe(false);
  // Still answers, by words, while the embedding server is down.
  const { brain: offline } = await newBrain(db, {
    embedder: {
      name: "openai/embed",
      embed: async () => {
        throw new Error("down");
      },
    },
  });
  await offline.feed({ key: "a", title: "Boats", text: "The ferry sails at nine." });
  expect((await offline.search({ query: "ferry" })).passages).toHaveLength(1);
});
it("keeps passages waiting when the embedding server answers for only some of them", async () => {
  reply = () => ({ data: [{ index: 0, embedding: [1, 0] }] });
  const { brain } = await newBrain(db, {
    embedder: embedderFrom("openai/embed", { OPENAI_EMBED_BASE_URL: base }),
  });
  for (const key of ["a", "b"])
    await brain.feed({ key, title: key, text: `The ferry ${key} sails.` });
  await expect(brain.tend()).rejects.toThrow(/1 of 2/);
  reply = (_p, body) => ({
    data: (body.input as string[]).map((_, index) => ({ index, embedding: [1, 0] })),
  });
  expect((await brain.tend()).embedded).toBe(2);
});
it("says which provider gave an answer it cannot read", async () => {
  reply = () => ({ message: "proxy login page" });
  await expect(
    must(organiserFrom("anthropic/some-model", { ANTHROPIC_BASE_URL: base })).complete(ask),
  ).rejects.toThrow(/127\.0\.0\.1.*not the agreed shape/);
  for (const [bad, what] of [
    [null, "null"],
    ["x", "string"],
  ]) {
    reply = () => ({ data: [{ index: 0, embedding: [bad, 0.5, 0.5] }] });
    await expect(
      must(embedderFrom("openai/e", { OPENAI_BASE_URL: base })).embed(["a"]),
    ).rejects.toThrow(
      `not the agreed shape: data.0.embedding.0 Invalid input: expected number, received ${what}`,
    );
  }
});
it.each([
  [
    "anthropic/m",
    "cut off",
    {
      stop_reason: "max_tokens",
      content: [{ text: '{"a":' }],
      usage: { input_tokens: 500, output_tokens: 400 },
    },
  ],
  [
    "anthropic/m",
    "no JSON",
    {
      stop_reason: "end_turn",
      content: [{ text: "Sorry." }],
      usage: { input_tokens: 500, output_tokens: 400 },
    },
  ],
  [
    "openai/m",
    "cut off",
    {
      choices: [{ finish_reason: "length", message: { content: '{"a":' } }],
      usage: { prompt_tokens: 500, completion_tokens: 400 },
    },
  ],
  [
    "openai/m",
    "no JSON",
    {
      choices: [{ finish_reason: "stop", message: { content: "Sorry." } }],
      usage: { prompt_tokens: 500, completion_tokens: 400 },
    },
  ],
])(
  "counts what an answer of no use has cost, so that the monthly limit holds (%s, %s)",
  async (spec, _how, answered) => {
    reply = () => answered;
    const organiser = organiserFrom(spec, { ANTHROPIC_BASE_URL: base, OPENAI_BASE_URL: base });
    const { brain } = await newBrain(db, { organiser, monthlyTokenLimit: 1500 });
    for (const n of [1, 2, 3, 4, 5])
      await brain.feed({ key: `d${n}`, title: `D${n}`, text: `The ferry ${n} sails.` });
    const before = asked.length;
    await expect(brain.tend({ skills: false })).rejects.toThrow(/monthly model limit/);
    const calls = asked.length - before;
    expect(calls).toBeLessThan(5);
    expect((await brain.overview()).model).toMatchObject({ calls, tokens: calls * 900 });
  },
);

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
    const folder = mkdtempSync(join(tmpdir(), "ab-model-"));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    const [program, told] = [join(folder, "stubborn.mjs"), join(folder, "pids.json")];
    writeFileSync(program, STUBBORN);
    const model = Result.getOrThrow(
      own.organiserFrom(`command:${process.execPath} ${program} ${told}`),
    );
    const ask = { system: "Read.", user: "Kestrel sells cranes.", schema: {} };
    const reading = Effect.runFork(must(model).complete(ask));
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
    const folder = mkdtempSync(join(tmpdir(), "ab-model-"));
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
import { organiserFrom } from ${JSON.stringify(new URL("../src/core/models.ts", import.meta.url))};
const model = Result.getOrThrow(organiserFrom(${JSON.stringify(`command:${process.execPath} ${program} ${told}`)}));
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
