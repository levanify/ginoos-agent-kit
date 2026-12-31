import { z } from "zod";
import type { Crm } from "./crm.ts";
import { problem } from "./problem.ts";
import type { Kind, Member } from "./schema.ts";

/** What creates and what edits a record of each kind. */
export const creates = {
  companies: "create_company",
  people: "create_person",
  deals: "create_deal",
  interactions: "log_interaction",
  tasks: "create_task",
} as const satisfies Record<Kind, string>;
export const updates = {
  companies: "update_company",
  people: "update_person",
  deals: "update_deal",
  interactions: "update_interaction",
  tasks: "update_task",
} as const satisfies Record<Kind, string>;

export type ToolName =
  | "search"
  | "get"
  | "get_context"
  | "history"
  | "settings"
  | "follow_ups"
  | (typeof creates)[Kind]
  | (typeof updates)[Kind];
/** The last two are only in the HTTP API. */
export type Action = ToolName | "workspace" | "import_people";

/** How a call of an action ended. */
export interface Ended {
  action: Action;
  outcome: "ok" | "refused" | "failed";
  /** The id of the record that it was about, and never what somebody wrote. */
  item: string | null;
  ms: number;
}
/** Whoever sent a request. There is no other way from a request to the CRM, so every use has a name. */
export interface Caller {
  member(): Promise<Member>;
  /** `input` is what was asked for. Everything that can be refused belongs into `work`. */
  act<T>(
    action: Action,
    input: unknown,
    work: (crm: Crm) => T | Promise<T>,
  ): Promise<T>;
}

const about = z.object({ id: z.uuid() });
const itemOf = (value: unknown) => about.safeParse(value).data?.id ?? null;

/** `enter` throws when they may not come in any more. `report` hears of each call once, however it ended. */
export function callerOf(
  enter: () => Crm | Promise<Crm>,
  report?: (ended: Ended) => void,
): Caller {
  return {
    member: async () => (await enter()).me(),
    async act(action, input, work) {
      const started = performance.now();
      const ended = (outcome: Ended["outcome"], item: string | null) =>
        report?.({ action, outcome, item, ms: performance.now() - started });
      try {
        const value = await work(await enter());
        ended("ok", itemOf(input) ?? itemOf(value));
        return value;
      } catch (error) {
        const refusal = problem(error);
        ended(refusal.status >= 500 ? "failed" : "refused", itemOf(input));
        throw refusal;
      }
    },
  };
}
