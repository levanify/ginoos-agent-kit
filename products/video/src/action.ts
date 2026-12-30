import { z } from "zod";
import { invalid, Refusal } from "./engine.ts";
import type { Actor } from "./store.ts";

export type Scope = "read" | "write";
/** `items` are pieces of work for the home view of Kit. `image` is a JPEG as base64. */
export type Result = { data: object; items?: object[]; image?: string };
/** What Kit reads in `_meta.kit`: docs/product-contract.md of agent-kit. */
type Kit = {
  v: 1;
  scope: Scope;
  /** The compact editor beside the chat calls this tool, so Kit also offers its plain name, to panels only. */
  panel: boolean;
  /** On the one tool that lists recent work: the argument that takes the words to look for. */
  home?: { search: string };
  /** The text of a button that calls this tool without arguments. */
  start?: string;
  /** How a call whose answer got lost is settled: sent again with its `operationKey`, or found by its job. */
  retry?: "key" | "job";
  /** The arguments that name the same thing forever, for a read that others may link to. */
  reference?: string[];
  /** Raise it when `input` or `kit` of a released action changes. */
  actionVersion?: number;
};

/** One thing that a person or an agent can do. HTTP, OpenAPI and MCP are all made from this. */
export type Action<Name extends string = string> = {
  name: Name;
  method: "GET" | "POST";
  path: string;
  description: string;
  input: z.ZodObject;
  destructive: boolean;
  opensPanel: boolean;
  kit: Kit;
  /** Checks the scope and the input before anything else, whoever calls it. */
  run(actor: Actor, given: unknown): Promise<Result>;
};

type Definition<Name extends string, Input extends z.ZodObject> = {
  name: Name;
  /** Below `/v1`. `:video` in it is `video` of the input. */
  path: string;
  /** An agent chooses the tool by this text. */
  description: string;
  scope: Scope;
  input: Input;
  /** For a read whose input does not fit into a query of plain texts. */
  method?: "POST";
  /** It replaces or removes something that people made. */
  destructive?: true;
  /** Its result opens the compact editor. */
  opensPanel?: true;
  panel?: true;
  kit?: Omit<Kit, "v" | "scope" | "panel">;
  /** Runs with checked input. The store checks what the actor may do with the project. */
  run(actor: Actor, input: z.output<Input>): Result | Promise<Result>;
};

export function action<const Name extends string, Input extends z.ZodObject>(
  given: Definition<Name, Input>,
): Action<Name> {
  const { name, path, description, scope, input } = given;
  return {
    name,
    path,
    description,
    input,
    method: given.method ?? (scope === "read" ? "GET" : "POST"),
    destructive: given.destructive ?? false,
    opensPanel: given.opensPanel ?? false,
    kit: { v: 1, scope, panel: given.panel ?? false, ...given.kit },
    async run(actor, raw) {
      if (!actor.scopes.includes(scope))
        throw new Refusal(403, "not_allowed", "This connection needs " + scope + " access.");
      const params = input.safeParse(raw);
      if (!params.success) invalid(z.prettifyError(params.error));
      return given.run(actor, params.data);
    },
  };
}
