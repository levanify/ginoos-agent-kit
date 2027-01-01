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
export const whoAmI = (): Promise<Me> =>
  post("me", {}, { person: "", organization: "" });

/** The server said no. Any other error, without a code, means that its answer did not come. For the codes see src/refusals.ts. */
const refused = (message: string, code: string) =>
  Object.assign(Error(message), { code });

/** For one request, in milliseconds. */
const LONGEST = 60_000;
async function post(name: string, body: object, asking: Asking) {
  const stop = new AbortController();
  const late = setTimeout(
    () => stop.abort(Error("The server did not answer. Try again soon.")),
    LONGEST,
  );
  try {
    return await answerTo(name, body, asking, stop.signal);
  } finally {
    clearTimeout(late);
  }
}
/** The signal also ends the reading, because an answer can stop in the middle. */
async function answerTo(
  name: string,
  body: object,
  { person, organization }: Asking,
  signal: AbortSignal,
) {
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
  const problem = await r.json().catch(() => null);
  signal.throwIfAborted();
  // An error page of something in between does not say what the server did.
  if (!problem?.error && r.status >= 500)
    throw Error("The server cannot be reached. Try again soon.");
  throw refused(
    problem?.message || "Cannot access this workspace",
    problem?.error || "refused",
  );
}
