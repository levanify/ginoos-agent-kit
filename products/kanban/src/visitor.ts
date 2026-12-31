/** Who asks, and what they may do. The edge finds out, for each request again. */
import { Context } from "effect";
import type { Session } from "./model.js";

/** Who else is in the organization is asked for when it is needed. */
export type Visiting = Omit<
  Session,
  "members" | "asked" | "directoryPartial"
> & { readonly delegated: boolean };
export class Visitor extends Context.Service<Visitor, Visiting>()(
  "agent-kanban/Visitor",
) {}
