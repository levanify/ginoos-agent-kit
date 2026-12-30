import type { z } from "zod";
import type { Me } from "../src/http.js";
import type { Tools } from "../src/tools.js";
import { state } from "./state.js";

export type { Me };
/** The page uses the same tools as an agent, so their code says what goes in and what comes out. */
type Name = keyof Tools;
type Result<N extends Name> = Awaited<ReturnType<Tools[N]["run"]>>["result"];
export type Space = Result<"workspace">;
export type Found = Result<"search">[number];
type Person = Space["members"][number];

export const api = <N extends Name>(
  name: N,
  input: z.input<Tools[N]["input"]>,
  organization?: string,
): Promise<Result<N>> => post(name, input, organization);
export const whoAmI = (): Promise<Me> => post("me", {});
/** Those who have or reported a task of a project, and are members now. */
export const peopleOf = (
  project: string,
  organization?: string,
): Promise<Person[]> => post("people", { project }, organization);

/** The server said no. Any other error means that its answer did not come. */
export class Refused extends Error {
  constructor(
    message: string,
    /** Such as "conflict". See `problem` in src/tools.ts. */
    readonly code?: string,
  ) {
    super(message);
  }
}

async function post(
  name: string,
  body: object,
  organization = state.organization,
) {
  const { person } = state.me;
  const r = await fetch("/api/" + name, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(organization ? { "x-organization": organization } : {}),
      ...(person.id ? { "x-member": person.id } : {}),
    },
    body: JSON.stringify(body),
  });
  if (r.status === 401) {
    state.ended = true;
    throw new Refused("Your session has ended.", "signedOut");
  }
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
