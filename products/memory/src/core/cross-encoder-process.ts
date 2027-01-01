/**
 * The process that does the reading for cross-encoder.ts. The runtime works in long stretches during which
 * its process can do nothing else, and may hang or crash; here neither touches the server.
 *
 * It imports only types of ours, so that Node can also run it before it is compiled.
 */
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { Tokenizer } from "@huggingface/tokenizers";
import { Cause, Clock, Effect, Exit, Queue, Schema } from "effect";
import type { Answer, Setup, Task } from "./cross-encoder.js";

/** Question and passage together; what is longer is cut. */
const MAX_TOKENS = 512;
const MAX_QUESTION_TOKENS = 128;
/** Reading passages of like length together wastes little on padding. */
const BATCH = 8;

/** The part of onnxruntime-node that is used here. */
interface Session {
  run(inputs: Record<string, object>): Promise<Record<string, { data: Float32Array }>>;
}
interface Runtime {
  InferenceSession: {
    create(
      model: string,
      options: {
        executionProviders: string[];
        intraOpNumThreads: number;
        logSeverityLevel: number;
      },
    ): Promise<Session>;
  };
  Tensor: new (type: "int64", data: BigInt64Array, shape: number[]) => object;
}

class NotRead extends Schema.TaggedError<NotRead, { readonly brand: unique symbol }>()("NotRead", {
  kind: Schema.String,
  message: Schema.String,
}) {}
const attempt = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({
    try: work,
    catch: (e) =>
      e instanceof Error
        ? new NotRead({ kind: e.name, message: e.message })
        : new NotRead({ kind: "Error", message: String(e) }),
  });
/** What the server starts this process with. */
const Asked = Schema.fromJsonString(
  Schema.Struct({
    runtime: Schema.String,
    provider: Schema.Literals(["webgpu", "cpu"]),
    threads: Schema.Finite,
    network: Schema.String,
    tokenizer: Schema.String,
    tokenizerConfig: Schema.String,
    dense: Schema.String,
    norm: Schema.String,
    out: Schema.String,
  }),
);
/** The tokenizer says itself what it misses in these. */
const objectIn = (file: Buffer): object =>
  Schema.decodeSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))(
    file.toString("utf8"),
  );
const file = (path: string) => attempt(() => readFile(path));

/** Gives what scores the passages of a question. Null when that is not done in time. */
const load = Effect.fnUntraced(function* (at: Setup) {
  // oxlint-disable-next-line typescript/no-unsafe-assignment -- the runtime is fetched by this version number, and not there when this is checked
  const ort: Runtime = createRequire(at.runtime)("onnxruntime-node");
  const session = yield* attempt(() =>
    ort.InferenceSession.create(at.network, {
      executionProviders: [at.provider],
      intraOpNumThreads: at.threads,
      logSeverityLevel: 3,
    }),
  );
  const tokenizer = yield* file(at.tokenizer);
  const tokenizerConfig = yield* file(at.tokenizerConfig);
  const encoder = new Tokenizer(objectIn(tokenizer), objectIn(tokenizerConfig));
  const dense = yield* file(at.dense);
  const norm = yield* file(at.norm);
  const out = yield* file(at.out);
  const head = headOf({
    ...tensors(dense, "dense."),
    ...tensors(norm, "norm."),
    ...tensors(out, "out."),
  });

  return Effect.fnUntraced(function* ({ question, passages, until }: Task) {
    const asked = encoder.encode(question).ids;
    const end = asked.slice(-1);
    const start =
      asked.length > MAX_QUESTION_TOKENS
        ? [...asked.slice(0, MAX_QUESTION_TOKENS - 1), ...end]
        : asked;
    const inputs = passages
      .map((p, index) => ({
        index,
        ids: [
          ...start,
          ...encoder
            .encode(p, { add_special_tokens: false })
            .ids.slice(0, MAX_TOKENS - start.length - 1),
          ...end,
        ],
      }))
      .sort((a, b) => a.ids.length - b.ids.length);
    const scores = passages.map(() => 0);
    for (let i = 0; i < inputs.length; i += BATCH) {
      if ((yield* Clock.currentTimeMillis) > until) return null;
      const batch = inputs.slice(i, i + BATCH);
      const width = Math.max(...batch.map((x) => x.ids.length));
      const ids = new BigInt64Array(batch.length * width);
      const mask = new BigInt64Array(batch.length * width);
      batch.forEach((x, row) =>
        x.ids.forEach((id, column) => {
          ids[row * width + column] = BigInt(id);
          mask[row * width + column] = 1n;
        }),
      );
      const shape = [batch.length, width];
      const { last_hidden_state: hidden } = yield* attempt(() =>
        session.run({
          input_ids: new ort.Tensor("int64", ids, shape),
          attention_mask: new ort.Tensor("int64", mask, shape),
        }),
      );
      if (!hidden)
        return yield* new NotRead({ kind: "Error", message: "the model gave no output" });
      // The first token of each passage stands for the whole of it.
      batch.forEach((x, row) => {
        scores[x.index] = head(
          hidden.data.subarray(row * width * head.size, (row * width + 1) * head.size),
        );
      });
    }
    return scores;
  });
});

/** The last layers, which the exported network leaves out: dense, GELU, normalise, and down to one number. */
function headOf(weights: Record<string, Float32Array>): {
  (first: Float32Array): number;
  size: number;
} {
  const w = (name: string): Float32Array => {
    const found = weights[name];
    if (!found) throw new Error(`the model has no ${name}`);
    return found;
  };
  const [dense, scale, shift, out, bias] = [
    w("dense.linear.weight"),
    w("norm.norm.weight"),
    w("norm.norm.bias"),
    w("out.linear.weight"),
    w("out.linear.bias"),
  ];
  const size = scale.length;
  const score = (first: Float32Array): number => {
    const x = Array.from({ length: size }, (_, row) => {
      let sum = 0;
      for (let i = 0; i < size; i++) sum += nth(dense, row * size + i) * nth(first, i);
      return sum * 0.5 * (1 + erf(sum / Math.SQRT2));
    });
    const mean = x.reduce((a, b) => a + b, 0) / size;
    const deviation = Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / size + 1e-5);
    return x.reduce(
      (sum, v, i) => sum + nth(out, i) * (((v - mean) / deviation) * nth(scale, i) + nth(shift, i)),
      nth(bias, 0),
    );
  };
  return Object.assign(score, { size });
}

/** Nothing can be worked out with a number that is not there. */
const nth = (list: Float32Array, index: number): number => list[index] ?? NaN;

/** Abramowitz and Stegun 7.1.26, right to seven digits. */
function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return x < 0 ? -y : y;
}

const Header = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.Struct({ data_offsets: Schema.optional(Schema.Tuple([Schema.Finite, Schema.Finite])) }),
  ),
);
/** A safetensors file: the length of a JSON header, the header, then the numbers. */
function tensors(file: Buffer, prefix: string): Record<string, Float32Array> {
  const start = 8 + Number(file.readBigUInt64LE(0));
  const header = Schema.decodeSync(Header)(file.toString("utf8", 8, start));
  return Object.fromEntries(
    Object.entries(header).flatMap(([name, { data_offsets: at }]) =>
      at
        ? [
            [
              `${prefix}${name}`,
              new Float32Array(new Uint8Array(file.subarray(start + at[0], start + at[1])).buffer),
            ],
          ]
        : [],
    ),
  );
}

const program = Effect.gen(function* () {
  const asked = yield* Schema.decodeUnknownEffect(Asked)(process.argv[2]);
  const score = yield* load(asked);
  // The first full batch is slow, as a graphics chip has to be prepared for it. Better now than when someone waits.
  yield* score({
    id: 0,
    question: "ready?",
    passages: Array.from({ length: BATCH }, () => "word ".repeat(MAX_TOKENS)),
    until: Infinity,
  });
  const tasks = yield* Queue.unbounded<Task>();
  process.on("message", (task: Task) => {
    Queue.offerUnsafe(tasks, task);
  });
  const tell = (said: "ready" | Answer) => process.send?.(said);
  tell("ready");
  reading = true;
  // oxlint-disable-next-line kit/no-dying-loop -- its end is the end of this process, which goes to the log, and the server starts another one
  return yield* Effect.forever(
    Effect.flatMap(Queue.take(tasks), (task) =>
      Effect.map(score(task), (scores) => tell({ id: task.id, scores })),
    ),
  );
});

/** Once it reads, what went wrong may quote what it was reading, and this goes to the log. */
let reading = false;
process.on("disconnect", () => process.exit());
// Ctrl-C reaches both. This one ends with the server.
process.on("SIGINT", () => {});
// The server starts another one. A graphics chip that was lost, for example, does not come back in this process.
const end = (e: unknown): never => {
  const kind = Schema.is(NotRead)(e) ? e.kind : e instanceof Error ? e.name : "Error";
  process.stderr.write(
    `reranker: ${reading ? kind : e instanceof Error ? e.message : String(e)}\n`,
  );
  return process.exit(1);
};
process.on("uncaughtException", end);
Effect.runCallback(program, {
  onExit: (exit) => (Exit.isFailure(exit) ? end(Cause.squash(exit.cause)) : undefined),
});
