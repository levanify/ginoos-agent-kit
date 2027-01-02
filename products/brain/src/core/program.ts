/** Runs another program with its input on stdin. No shell, so nothing in a document can become a command. */
import { startProgram } from "@miso-agent-stack/product/programs";
import { Effect, Schema } from "effect";
import { atMost } from "./together.js";

/** There is no such program, or it may not be started. */
export class NotStarted extends Schema.TaggedError<NotStarted, { readonly brand: unique symbol }>()(
  "NotStarted",
  { message: Schema.String },
) {}
export interface Ended {
  /** Null when it was stopped. */ code: number | null;
  out: Uint8Array;
  err: string;
  /** It wrote more than it may, and was stopped for that. */ tooMuch: boolean;
}
export interface Running {
  input: string | Uint8Array;
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Stopped after this. */
  milliseconds: number;
  /** The most bytes it may write. */
  most?: number;
  /** For one that has read all it needs when it closes its input. */
  halfRead?: boolean;
}

/** Whoever stops waiting stops the program, and so does the end of this one. */
export const runProgram = (
  program: string,
  args: readonly string[],
  { input, cwd, env, milliseconds, most = Infinity, halfRead = false }: Running,
): Effect.Effect<Ended, NotStarted> => {
  const running = Effect.callback<Ended, NotStarted>((resume) => {
    const { child, kill } = startProgram(program, args, {
      ...(cwd ? { cwd } : {}),
      ...(env ? { env } : {}),
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let err = "";
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= most) chunks.push(chunk);
      else kill();
    });
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      if (err.length < 10_000) err += text;
    });
    child.on("error", (e) => resume(Effect.fail(new NotStarted({ message: e.message }))));
    child.on("close", (code) => {
      resume(
        Effect.succeed({
          code,
          out: new Uint8Array(Buffer.concat(chunks)),
          err,
          tooMuch: size > most,
        }),
      );
    });
    // It may end, or close its input, before it has read everything.
    child.stdin.on("error", () => {
      if (!halfRead) kill();
    });
    child.stdin.end(input);
    return Effect.sync(kill);
  });
  return atMost(milliseconds, running, () =>
    Effect.succeed({
      code: null,
      out: new Uint8Array(),
      err: `It took longer than ${milliseconds / 1000} seconds.`,
      tooMuch: false,
    }),
  );
};
