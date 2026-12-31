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

/** The server said no. Any other error means that its answer did not come. */
export class Refused extends Error {
  constructor(
    message: string,
    /** Such as "conflict". See src/refusals.ts. */
    readonly code?: string,
  ) {
    super(message);
  }
}

async function post(
  name: string,
  body: object,
  { person, organization }: Asking,
) {
  const r = await fetch("/api/" + name, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(organization ? { "x-organization": organization } : {}),
      ...(person ? { "x-member": person } : {}),
    },
    body: JSON.stringify(body),
  });
  if (r.status === 401)
    throw new Refused("Your session has ended.", "signedOut");
  if (r.ok) return r.json();
  const problem = await r.json().catch(() => null);
  // An error page of something in between does not say what the server did.
  if (!problem?.error && r.status >= 500)
    throw Error("The server cannot be reached. Try again soon.");
  throw new Refused(
    problem?.message || "Cannot access this workspace",
    problem?.error,
  );
}
