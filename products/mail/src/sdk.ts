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
export function createMail(options: Options = {}) {
  /**
   * Asks at once, so what the caller changes after the call is not in the request. Whatever goes wrong rejects, also
   * what goes wrong before there is a request.
   */
  const ask = (path: string, body: unknown) => {
    try {
      return Promise.resolve(
        (options.fetch ?? globalThis.fetch)(...requestOf(path, body, options)),
      );
    } catch (cause) {
      return Promise.reject(cause);
    }
  };
  return callsOf<Promised>((path, body) =>
    ask(path, body).then((res) =>
      res.json().then((data) => {
        if (!res.ok) throw new MailError(data.code, data.message, res.status);
        return data;
      }),
    ),
  );
}
