import type { z } from "zod";
import type { Me } from "../src/http.js";
import type { Tools } from "../src/tools.js";
import { state } from "./state.js";

export type { Me };
/** The page uses the same tools as an agent, so their code says what goes in and what comes out. */
type Name = keyof Tools;
type Result<N extends Name> = Awaited<ReturnType<Tools[N]["run"]>>["result"];
export type Space = Result<"workspace">;

export const api = <N extends Name>(
  name: N,
  input: z.input<Tools[N]["input"]>,
): Promise<Result<N>> => post(name, input);
export const whoAmI = (): Promise<Me> => post("me", {});

async function post(name: string, body: object) {
  const { organization } = state;
  const r = await fetch("/api/" + name, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(organization ? { "x-organization": organization } : {}),
    },
    body: JSON.stringify(body),
  });
  if (r.status === 401) location.reload();
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => null))?.message ||
        "Cannot access this workspace",
    );
  return r.json();
}
