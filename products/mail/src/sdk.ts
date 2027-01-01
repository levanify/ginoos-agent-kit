// The SDK with promises. It needs nothing but `fetch`, runs in the browser, and is published alone.
import { callsOf, type Options, requestOf, type Way } from "./calls.ts";

export type * from "./types.ts";

export class MailError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
interface Promised extends Way {
  readonly Given: Promise<this["Answer"]>;
}
/** Whether Mail refused, and not a proxy or a sign-in page before it. */
const isRefusal = (data: unknown): data is { code: string; message: string } =>
  typeof data === "object" &&
  data !== null &&
  "code" in data &&
  typeof data.code === "string" &&
  "message" in data &&
  typeof data.message === "string";

export function createMail(options: Options = {}) {
  /**
   * Asks at once, so what the caller changes after the call is not in the request. Whatever goes wrong rejects, also
   * what goes wrong before there is a request.
   */
  // oxlint-disable-next-line effecttsgo/async-function -- This file is published alone, for programs without Effect.
  const ask = async <Answer>(path: string, body: unknown): Promise<Answer> => {
    const res = await (options.fetch ?? globalThis.fetch)(...requestOf(path, body, options));
    const data: unknown = await res.json();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The server has the same types, and src/calls.ts says which call gives what.
    if (res.ok) return data as Answer;
    if (isRefusal(data)) throw new MailError(data.code, data.message, res.status);
    // As when there is no answer: without a code, because nobody knows whether Mail did what was asked.
    throw new MailError("", "The answer is not from Agent Mail.", res.status);
  };
  return callsOf<Promised>(ask);
}
