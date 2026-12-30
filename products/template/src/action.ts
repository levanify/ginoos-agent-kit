/** What an action is, and the one place where every call of one passes. */
import { AccessError, type AgentIdentity, type Outcome, type Recorder, traceOf } from "@agent-access/client";
import type { KitItem, KitTool } from "@agent-kit/product";
import { z } from "zod";
import { noteId, Refusal } from "./model.ts";
import type { Actor } from "./store.ts";

type Scope = "read" | "write";
export type Result = {
  data: { id?: string } & object;
  /** Pieces of work for the home view of Kit. */
  items?: KitItem[];
  /** Whether the panel may offer changes. */
  writable?: boolean;
};
type Definition<Name extends string, Input extends z.ZodObject> = {
  name: Name;
  /** Below the organization. `:note` in it is `note` of the input. */
  path: string;
  /** An agent chooses the tool by this text. */
  description: string;
  scope: Scope;
  input: Input;
  /** It replaces something that people made. */
  destructive?: true;
  /** Its result opens the panel. */
  opensPanel?: true;
  /** Only the panel and the page call it. Models do not see it. */
  hidden?: true;
  kit?: Omit<KitTool, "v" | "scope" | "panel">;
  /** Runs with checked input. The store decides what the actor may do with the note. */
  run(actor: Actor, input: z.output<Input>): Result | Promise<Result>;
};
/** One thing that a person or an agent can do. HTTP, OpenAPI and MCP are made from it. */
export type Action<Name extends string = string> = Omit<Definition<Name, z.ZodObject>, "run"> & {
  method: "GET" | "POST";
  /** Checks the scope and the input before anything else, whoever calls it. */
  run(actor: Actor, given: unknown): Promise<Result>;
};

export function action<const Name extends string, Input extends z.ZodObject>(
  given: Definition<Name, Input>,
): Action<Name> {
  const { scope, input } = given;
  return {
    ...given,
    method: scope === "read" ? "GET" : "POST",
    async run(actor, raw) {
      if (!actor.scopes.includes(scope))
        throw new Refusal(
          "not_allowed",
          `This connection needs ${scope} access. Connect it again to allow it.`,
        );
      const parsed = input.safeParse(raw);
      if (!parsed.success) throw new Refusal("invalid", z.prettifyError(parsed.error));
      return given.run(actor, parsed.data);
    },
  };
}

/** What to tell whoever asked. Of a mistake of ours they learn only that there was one. */
export function problemOf(error: unknown) {
  if (error instanceof Refusal || error instanceof AccessError) {
    const { code, message, status } = error;
    return { code, message, status };
  }
  console.error(error);
  return { code: "internal", message: "That did not work, and nothing was changed.", status: 500 } as const;
}

const about = z.object({ note: noteId });
/** Runs an action, and tells Agent Access when an agent did it, however it ended. */
export async function perform(
  people: Recorder,
  request: Request,
  action: Action,
  actor: Actor,
  given: unknown,
) {
  const started = performance.now();
  const report = (outcome: Outcome, item = about.safeParse(given).data?.note) => {
    // The panel looks for news by itself. That is nothing that the agent did.
    if (!actor.agent || (action.hidden && action.scope === "read")) return;
    const agent: AgentIdentity = { ...actor, agent: actor.agent };
    const ms = performance.now() - started;
    people.record(agent, { action: action.name, outcome, trace: traceOf(request), item, ms });
  };
  try {
    const result = await action.run(actor, given);
    report("ok", result.data.id);
    return { result };
  } catch (error) {
    const problem = problemOf(error);
    report(problem.status === 500 ? "failed" : "refused");
    return { problem };
  }
}
