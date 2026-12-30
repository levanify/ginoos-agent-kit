import { AccessError } from "@agent-access/client";
import { z } from "zod";
import { CrmError } from "./errors.ts";

/** Turns whatever went wrong into what callers are told. HTTP and MCP both ask here. */
export function problem(error: unknown): CrmError {
  if (error instanceof CrmError) return error;
  if (error instanceof z.ZodError)
    return new CrmError(
      "invalid",
      error.issues
        .slice(0, 4)
        .map((issue) => `${issue.path.join(".")} ${issue.message}`)
        .join(", "),
    );
  if (error instanceof AccessError)
    return new CrmError(
      "unavailable",
      "Agent Access does not answer. Try again soon.",
    );
  console.error(error);
  return new CrmError("internal", "Internal error");
}
