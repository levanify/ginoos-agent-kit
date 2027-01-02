import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { until } from "@miso-agent-stack/testing";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startReader } from "../src/core/cross-encoder.js";
import { rerankers } from "./reranker.js";

const { folder, scoped, reranker } = rerankers();

describe("fetching the reranker", () => {
  const started = async (answer: () => Promise<Response>) => {
    vi.stubGlobal("fetch", answer);
    const said: string[] = [];
    const made = await reranker((m) => said.push(m));
    await vi.waitFor(() => expect(said.join("\n")).toContain("no reranking for now"));
    return { made, said: said.join("\n") };
  };

  it("does not use or keep a file that is not the one expected", async () => {
    const { made, said } = await started(async () => new Response("something else"));
    expect(said).toContain("is not the file it should be");
    expect(made.isReady()).toBe(false);
    expect(await made.score("q", ["p"])).toBeNull();
    expect(await readdir(folder())).toEqual([]);
  });

  it.each([
    [
      "the network is down",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
    ["the publisher refuses", async () => new Response("", { status: 503 })],
  ])("leaves search working when %s", async (_, answer) => {
    const { made } = await started(answer);
    expect(made.isReady()).toBe(false);
    expect(await made.score("q", ["p"])).toBeNull();
  });
});

describe("a reranker that could not be fetched", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it.each([
    [
      "the network was down",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
    ["nobody expected what came", async () => null as unknown as Response],
  ])("is fetched again an hour later when %s", async (_, answer) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const asked = vi.fn(answer);
    vi.stubGlobal("fetch", asked);
    const said: string[] = [];
    await reranker((line) => said.push(line));
    const event = () =>
      new Promise((done) => {
        setImmediate(done);
      });
    const turns = async () => {
      for (let i = 0; i < 200; i++) await event();
    };
    while (!said.join().includes("no reranking for now")) await event();
    await turns();
    const first = asked.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await turns();
    expect(asked).toHaveBeenCalledTimes(first);
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    while (asked.mock.calls.length === first) await event();
  });
});

describe("the process that reads", () => {
  const script = new URL("./fixtures/reader.mjs", import.meta.url).pathname;
  const start = async (stuckMs?: number, setup = {}) => {
    const { score, ended } = await scoped(
      startReader({
        script,
        setup,
        environment: process.env,
        ...(stuckMs !== undefined && { stuckMs }),
      }),
    );
    return {
      ended: Effect.runPromise(ended),
      /** For a test that moves the time. */
      ask: score,
      score: (question: string, passages: string[], patienceMs: number) =>
        Effect.runPromise(score(question, passages, patienceMs)),
    };
  };

  /** No time goes by but what the test lets go by. */
  const standingStill = <A, E>(work: Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.provide(work, TestClock.layer()));

  it("answers each question with its own scores", async () => {
    const reader = await start();
    expect(
      await Promise.all([
        reader.score("slow", ["a", "bb"], 10_000),
        reader.score("fast", ["ccc"], 10_000),
      ]),
    ).toEqual([[1, 2], [3]]);
  });

  it("keeps nobody waiting, and takes no more than it can do", async () => {
    const reader = await start();
    const slow = reader.ask("slow", ["a"], 200);
    await standingStill(
      Effect.gen(function* () {
        const three = yield* Effect.forEach([1, 2, 3], () =>
          Effect.forkChild(slow, { startImmediately: true }),
        );
        expect(yield* slow).toBeNull();
        yield* TestClock.adjust(200);
        expect(yield* Effect.forEach(three, (one) => Fiber.join(one))).toEqual([null, null, null]);
        // What came too late does not become the answer to another question.
        const ask = Effect.runPromiseWith(yield* Effect.context());
        const next = reader.ask("fast", ["ccc"], 1000);
        expect(yield* Effect.promise(() => until(() => ask(next)))).toEqual([3]);
      }),
    );
  });

  it("may crash or hang without anyone else noticing", async () => {
    const crashed = await start();
    expect(
      await Promise.all([
        crashed.score("crash", ["a"], 10_000),
        crashed.score("fast", ["a"], 10_000),
      ]),
    ).toEqual([null, null]);
    expect(await crashed.ended).toBe("code 7");
    expect(await crashed.score("fast", ["a"], 10_000)).toBeNull();

    const hung = await start(0);
    await standingStill(
      Effect.gen(function* () {
        const first = yield* Effect.forkChild(hung.ask("hang", ["a"], 100), {
          startImmediately: true,
        });
        yield* TestClock.adjust(100);
        expect(yield* Fiber.join(first)).toBeNull();
        yield* TestClock.adjust(1);
        expect(yield* hung.ask("fast", ["a"], 100)).toBeNull();
      }),
    );
    expect(await hung.ended).toBe("SIGKILL");
  });

  it("says so when it cannot start, and gets no keys", async () => {
    await expect(start(undefined, { broken: true })).rejects.toMatchObject({
      ours: expect.stringContaining("ended with code 3"),
    });
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    expect(await (await start()).score("secrets", [], 10_000)).toEqual([]);
  });
});

/** A runtime and a model that are small enough to work out by hand, so that all of the real process runs here. */
describe("what the process makes of a question", () => {
  const tensors = (values: Record<string, number[]>): Buffer => {
    let at = 0;
    const header = JSON.stringify(
      Object.fromEntries(
        Object.entries(values).map(([name, v]) => [
          name,
          { dtype: "F32", shape: [v.length], data_offsets: [at, (at += v.length * 4)] },
        ]),
      ),
    );
    const length = Buffer.alloc(8);
    length.writeBigUInt64LE(BigInt(header.length));
    return Buffer.concat([
      length,
      Buffer.from(header),
      Buffer.from(new Float32Array(Object.values(values).flat()).buffer),
    ]);
  };
  const written = async () => {
    await mkdir(join(folder(), "node_modules/onnxruntime-node"), { recursive: true });
    // Its output is two numbers for each token: the sum of the row where it counts, and how much of it is padding.
    await writeFile(
      join(folder(), "node_modules/onnxruntime-node/index.js"),
      `
      exports.Tensor = class { constructor(type, data, shape) { Object.assign(this, { type, data, shape }); } };
      exports.InferenceSession = { create: async (model, options) => ({ run: async ({ input_ids, attention_mask }) => {
        const [rows, width] = input_ids.shape;
        if (input_ids.data.includes(6n)) throw new TypeError('spy');
        const data = new Float32Array(rows * width * 2);
        for (let r = 0; r < rows; r++) for (let c = 0; c < width; c++) { data[r * width * 2] += Number(input_ids.data[r * width + c]) / 10; data[r * width * 2 + 1] += Number(attention_mask.data[r * width + c]) / 10; }
        return input_ids.data.includes(7n) ? {} : { last_hidden_state: { data } };
      } }) };`,
    );
    const file = async (name: string, content: string | Buffer) => {
      await writeFile(join(folder(), name), content);
      return join(folder(), name);
    };
    return {
      runtime: await file("package.json", "{}"),
      provider: "cpu",
      threads: 1,
      network: "model",
      tokenizer: await file(
        "tokenizer.json",
        JSON.stringify({
          version: "1.0",
          truncation: null,
          padding: null,
          added_tokens: [],
          normalizer: null,
          pre_tokenizer: { type: "Whitespace" },
          post_processor: null,
          decoder: null,
          model: {
            type: "WordPiece",
            unk_token: "?",
            continuing_subword_prefix: "##",
            max_input_chars_per_word: 100,
            vocab: { "?": 0, one: 1, two: 2, three: 3, end: 4, word: 5, spy: 6, nothing: 7 },
          },
        }),
      ),
      tokenizerConfig: await file("config.json", "{}"),
      dense: await file("dense", tensors({ "linear.weight": [0.5, -0.25, 0.125, 1] })),
      norm: await file("norm", tensors({ "norm.weight": [1.5, 0.5], "norm.bias": [0.25, -0.75] })),
      out: await file("out", tensors({ "linear.weight": [2, -1], "linear.bias": [0.5] })),
    };
  };
  const script = new URL("../src/core/cross-encoder-process.ts", import.meta.url).pathname;
  const start = async () => {
    const { score, ended } = await scoped(
      startReader({ script, setup: await written(), environment: process.env }),
    );
    return {
      ended: Effect.runPromise(ended),
      score: (question: string, passages: string[], patienceMs = 60_000) =>
        Effect.runPromise(score(question, passages, patienceMs)),
    };
  };

  it("scores each passage, in the order they came and whatever is read beside it", async () => {
    const { score } = await start();
    const passages = [
      "one",
      "three three three",
      "two two",
      ...Array.from({ length: 9 }, (_, i) => "word ".repeat(i + 1)),
      "word ".repeat(600),
      "",
    ];
    const scores = await score("one two end", passages);
    expect(scores?.map((x) => Number(x.toFixed(4)))).toMatchInlineSnapshot(`
      [
        -1.7472,
        -1.746,
        -1.7479,
        -1.6369,
        5.2056,
        5.2442,
        5.2479,
        5.2489,
        5.2493,
        5.2495,
        5.2496,
        5.2497,
        5.25,
        -1.7378,
      ]
    `);
    expect(await score("end", ["three"])).toHaveLength(1);
    expect(await score("one two end", passages, -1)).toBeNull();
  });

  it("ends when the model fails, and says nothing of what it was reading", async () => {
    const { score, ended } = await start();
    expect(await score("one end", ["nothing"])).toBeNull();
    expect(await ended).toBe("code 1");
  });
});
