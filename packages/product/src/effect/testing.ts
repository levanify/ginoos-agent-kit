/** What every product tries on its own actions. It works with any test runner, and talks to the doors as a client does. */
import { isDeepStrictEqual } from "node:util";
import { Effect, Exit, Schema } from "effect";
import type { Action } from "./action.ts";
import { explain, problemText } from "./explain.ts";
import { reading } from "./fields.ts";
import type { Product, Tool, ToolResult } from "./product.ts";

/** From `webHandler`, or `fetch` of a server that runs. */
export type Handle = (request: Request) => Promise<Response>;
export interface Doors {
  readonly handle: Handle;
  /** Who asks, such as `{ authorization: "Bearer …" }`. */
  readonly headers: Readonly<Record<string, string>>;
  readonly origin?: string;
  /** Left out: `/mcp`. */
  readonly mcp?: string;
  /** The prefix of the routes. Left out: `/v1`. */
  readonly http?: string;
}
type Input = Readonly<Record<string, unknown>>;
type Making = Input | (() => Input | Promise<Input>);
export interface Example {
  /** Makes an input that works. It is called again for each try, so a change can have something of its own. */
  readonly input: Making;
  /** A part of the answer that shows that it worked. */
  readonly gives?: object;
  /** For each error in `errors` by its tag: an input that ends in it, or why no test can cause it. */
  readonly refused?: Readonly<Record<string, Making | string>>;
  /** Leaves out the comparison of the two doors, for an answer that is another one each time. */
  readonly varies?: true;
}
export interface Case {
  readonly name: string;
  readonly run: () => Promise<void>;
}

function must(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const show = (value: unknown) => JSON.stringify(value, null, 2);
/** Whether everything in `part` is in `whole`. */
const holds = (whole: unknown, part: unknown): boolean => {
  if (typeof part !== "object" || part === null) return Object.is(whole, part);
  if (typeof whole !== "object" || whole === null) return false;
  if (Array.isArray(part) && (!Array.isArray(whole) || whole.length !== part.length)) return false;
  return Object.entries(part).every(([key, each]) =>
    holds((whole as Record<string, unknown>)[key], each),
  );
};

/** One message of MCP, without a session, as Miso Agent Stack sends it. */
export async function askMcp(
  { handle, headers, origin = "http://localhost", mcp = "/mcp" }: Doors,
  method: string,
  params: object = {},
): Promise<{
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}> {
  const answer = await handle(
    new Request(`${origin}${mcp}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  return (await answer.json()) as { result?: unknown; error?: { code: number; message: string } };
}
export async function listTools(doors: Doors): Promise<readonly Tool[]> {
  const { result, error } = await askMcp(doors, "tools/list");
  must(!error, `tools/list: ${error?.message}`);
  return (result as { tools: Tool[] }).tools;
}
export async function callTool(doors: Doors, name: string, input: object): Promise<ToolResult> {
  const { result, error } = await askMcp(doors, "tools/call", { name, arguments: input });
  must(!error, `${name}: ${error?.message}`);
  return result as ToolResult;
}
/** Calls the route of an action. */
export function callRoute(
  { handle, headers, origin = "http://localhost", http = "/v1" }: Doors,
  { method, path = "/" }: Pick<Action, "method" | "path">,
  input: Input,
): Promise<Response> {
  const rest = { ...input };
  const address = path.replace(/:(\w+)/g, (_, name: string) => {
    const value = rest[name];
    delete rest[name];
    return encodeURIComponent(String(value));
  });
  const url = new URL(`${origin}${http}${address}`);
  if (method !== "GET")
    return handle(
      new Request(url, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(rest),
      }),
    );
  for (const [name, value] of Object.entries(rest))
    if (value !== undefined)
      url.searchParams.set(name, typeof value === "string" ? value : JSON.stringify(value));
  return handle(new Request(url, { headers }));
}

const made = async (making: Making) =>
  structuredClone(typeof making === "function" ? await making() : making);
const textOf = ({ content }: ToolResult) =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("\n");

/**
 * The cases of all actions. In the test file of a product:
 *
 *   for (const { name, run } of contractCases(product, doors, examples)) test(name, run);
 *
 * Each action needs an example. A text instead says why it cannot be tried here, and which test tries it.
 */
export function contractCases<R, Name extends string>(
  product: Product<R, Name>,
  doors: Doors | (() => Doors | Promise<Doors>),
  examples: Readonly<Record<Name, Example | string>>,
): readonly Case[] {
  const { refusals } = product;
  const open = async () => (typeof doors === "function" ? doors() : doors);
  return product.actions.flatMap((action): Case[] => {
    const { name, path, errors, scope, kit } = action;
    const example: Example | string = examples[name];
    if (typeof example === "string") return [];
    const { input, gives, refused = {}, varies } = example;
    const tool = product.tools.find((each) => each.action === action)?.tool;
    const viaMcp = async (given: Input): Promise<Heard | undefined> =>
      tool && readTool(await callTool(await open(), tool.name, given));
    const viaHttp = async (given: Input): Promise<Heard | undefined> =>
      path === undefined ? undefined : readAnswer(await callRoute(await open(), action, given));
    const both = async (making: Making) => {
      const answers = [await viaMcp(await made(making)), await viaHttp(await made(making))];
      return answers.filter((each) => each !== undefined);
    };
    const cases: Case[] = [
      {
        name: `${name} works in every door, with the same answer as described`,
        async run() {
          const answers = await both(input);
          for (const { door, ok, data, text } of answers) {
            must(ok, `${name} was refused over ${door}: ${text}`);
            if (data === undefined) continue;
            must(gives === undefined || holds(data, gives), `${door} gave ${show(data)}`);
            const wrong = unlikeAnswer(action, data);
            must(!wrong, `The answer of ${name} is not as described:\n${wrong}`);
          }
          const [one, other] = answers;
          if (scope !== "read" || varies || !one?.data || !other?.data) return;
          must(
            isDeepStrictEqual(one.data, other.data),
            `MCP gave ${show(one.data)}\nHTTP gave ${show(other.data)}`,
          );
        },
      },
      {
        name: `${name} refuses a field that it does not know`,
        async run() {
          const wrong = async () => ({ ...(await made(input)), notAField: "x" });
          const { status } = refusals.invalid([]);
          for (const answer of await both(wrong)) {
            must(!answer.ok, `${name} took an unknown field over ${answer.door}`);
            must(answer.text.includes("notAField"), `${answer.door} says only: ${answer.text}`);
            must(answer.status === undefined || answer.status === status, `HTTP ${answer.status}`);
          }
        },
      },
      {
        name: `${name} gives each of its errors its status`,
        async run() {
          const tags = new Map(errors.map((error) => [error.tag, error]));
          for (const [tag, error] of tags) {
            const making = refused[tag];
            must(making !== undefined, `${name} can give ${tag}. Add an example that ends in it.`);
            if (typeof making === "string") continue;
            for (const { door, ok, status, text } of await both(making)) {
              must(!ok, `${name} was not refused with ${tag} over ${door}`);
              must(status === undefined || status === error.status, `${tag} has status ${status}`);
              must(text.includes(error.code), `${door} does not say ${error.code}: ${text}`);
            }
          }
          for (const tag of Object.keys(refused))
            must(tags.has(tag), `${name} does not list ${tag} in its errors`);
        },
      },
    ];
    if (kit !== false && kit?.retry === "key")
      cases.push({
        name: `${name} gives the first answer again when a change is repeated`,
        async run() {
          for (const via of [viaMcp, viaHttp]) {
            const given = await made(input);
            const first = await via(given);
            const again = await via(given);
            if (!first || !again) continue;
            must(first.ok && again.ok, `${again.door} refused the repeat: ${again.text}`);
            must(
              isDeepStrictEqual(first.data, again.data),
              `First ${show(first.data)}\nthen ${show(again.data)}`,
            );
          }
        },
      });
    return cases;
  });
}
interface Heard {
  readonly door: "MCP" | "HTTP";
  readonly ok: boolean;
  readonly status?: number;
  readonly data: unknown;
  readonly text: string;
}
const readTool = (result: ToolResult): Heard => ({
  door: "MCP",
  ok: result.isError !== true,
  data: result.structuredContent,
  text: textOf(result),
});
async function readAnswer(answer: Response): Promise<Heard> {
  const { ok, status } = answer;
  const about = { door: "HTTP", ok, status } as const;
  if (!answer.headers.get("content-type")?.includes("json"))
    return { ...about, data: undefined, text: `HTTP ${status}` };
  const data: unknown = await answer.json();
  // Written as JSON, a sign such as " would have a \ before it.
  return { ...about, data, text: textsIn(data).join("\n") };
}
const textsIn = (value: unknown): string[] =>
  typeof value === "object" && value !== null
    ? Object.values(value).flatMap(textsIn)
    : [`${value}`];
function unlikeAnswer({ answer }: Pick<Action, "answer">, data: unknown): string | undefined {
  const decode = Schema.decodeUnknownEffect(
    answer as unknown as Schema.ConstraintDecoder<unknown>,
    reading,
  );
  const error = Exit.findErrorOption(Effect.runSyncExit(decode(data)));
  return error._tag === "Some" ? problemText(explain(error.value)) : undefined;
}
