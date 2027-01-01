/** What the log says while a test runs. Work in the background has nobody else to tell that it failed. */
import { Cause, type Layer, Logger, LogLevel, References } from "effect";
import { atEnd, type Ending } from "./ending.ts";

export interface Line {
  readonly level: LogLevel.LogLevel;
  /** The message, and the cause if there is one. */
  readonly text: string;
  /** What belongs to it, such as `job`, `try`, `trace` and `call`. */
  readonly about: Readonly<Record<string, unknown>>;
}
export interface Heard {
  /** Give it to the services of the test, in the place of the log. */
  readonly layer: Layer.Layer<never>;
  readonly lines: readonly Line[];
  /** Something goes wrong on purpose. It has to come, or the test fails too. */
  expect(pattern: RegExp): void;
}

const wordsOf = (part: unknown) =>
  typeof part === "string"
    ? part
    : Cause.isCause(part)
      ? Cause.pretty(part)
      : part instanceof Error
        ? `${part.name}: ${part.message}`
        : (JSON.stringify(part) ?? String(part));

/**
 * Collects the log. At its end the test fails if there was a warning or an error that it did not `expect`, such as a job
 * that failed and then went well at the second try.
 */
export function heard(t: Ending): Heard {
  const lines: Line[] = [];
  const expected: RegExp[] = [];
  const logger = Logger.make(({ logLevel, message, cause, fiber }) => {
    const parts: unknown[] = Array.isArray(message) ? message : [message];
    if (cause.reasons.length) parts.push(cause);
    const about = fiber.getRef(References.CurrentLogAnnotations);
    lines.push({ level: logLevel, text: parts.map(wordsOf).join(" "), about });
  });
  atEnd(t, () => {
    const wrong = lines.filter(({ level }) => LogLevel.isGreaterThanOrEqualTo(level, "Warn"));
    const hidden = wrong.filter(({ text }) => !expected.some((each) => each.test(text)));
    const missing = expected.filter((each) => !wrong.some(({ text }) => each.test(text)));
    const says = [
      ...hidden.map(({ text, about }) => `The log has: ${text} ${JSON.stringify(about)}`),
      ...missing.map((each) => `The log should have a warning like ${each}, and has none.`),
    ];
    if (says.length)
      throw new Error(`${says.join("\n")}\nIf it is meant to fail, say so with \`expect\`.`);
  });
  return { layer: Logger.layer([logger]), lines, expect: (pattern) => void expected.push(pattern) };
}
