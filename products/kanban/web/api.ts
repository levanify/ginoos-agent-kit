import type { Answer, Calls, Me, Sent } from "../src/calls.js";

/** For whom and in which organization a page asks. */
export interface Asking {
  person: string;
  organization: string;
}
export type Api = <Name extends keyof Calls>(
  name: Name,
  input: Sent<Name>,
) => Promise<Answer<Name>>;
/** The page uses the same actions as an agent, so `calls` says what goes in and what comes out. */
export const apiFor =
  (asking: Asking): Api =>
  (name, input) =>
    post(name, input, asking);
export const whoAmI = () => post<Me>("me", {}, { person: "", organization: "" });

/** The server said no. Any other error, without a code, means that its answer did not come. For the codes see src/refusals.ts. */
const refused = (message: string, code: string) => Object.assign(Error(message), { code });

/** For one request, in milliseconds. */
const LONGEST = 60_000;
async function post<A>(name: string, body: object, asking: Asking): Promise<A> {
  const stop = new AbortController();
  const late = setTimeout(
    () => stop.abort(Error("The server did not answer. Try again soon.")),
    LONGEST,
  );
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own server answers as src/calls.ts says
    return (await answerTo(name, body, asking, stop.signal)) as A;
  } finally {
    clearTimeout(late);
  }
}
/** What the server said no with. An error page of something in between has neither. */
const wordsOf = (problem: unknown): { readonly error?: unknown; readonly message?: unknown } =>
  typeof problem === "object" && problem ? problem : {};
/** The signal also ends the reading, because an answer can stop in the middle. */
async function answerTo(
  name: string,
  body: object,
  { person, organization }: Asking,
  signal: AbortSignal,
): Promise<unknown> {
  const r = await fetch("/api/" + name, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      ...(organization ? { "x-organization": organization } : {}),
      ...(person ? { "x-member": person } : {}),
    },
    body: JSON.stringify(body),
  });
  if (r.status === 401) throw refused("Your session has ended.", "signedOut");
  if (r.ok) return r.json();
  const { error, message } = wordsOf(await r.json().catch(() => null));
  signal.throwIfAborted();
  // An error page of something in between does not say what the server did.
  if (!error && r.status >= 500) throw Error("The server cannot be reached. Try again soon.");
  const words = typeof message === "string" && message ? message : "Cannot access this workspace";
  // Without its database, the server does not know either whether it was saved.
  if (error === "unavailable") throw Error(words);
  throw refused(words, typeof error === "string" && error ? error : "refused");
}
