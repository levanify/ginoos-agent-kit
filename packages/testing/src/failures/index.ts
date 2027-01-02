/**
 * What goes wrong with every server one day, as a list that a product runs on itself:
 *
 *   for (const { name, options, run } of failureTests(tried)) test(name, options, run);
 *
 * `test` is that of Node or of Vitest. The README of this package says what to write in `tried`.
 */
import assert from "node:assert/strict";
import type { Ending } from "../ending.ts";
import { started } from "../running.ts";
import { coldRead, crash, interrupt, notSaved } from "./alone.ts";
import { asked, mcpRequest } from "./answer.ts";
import { secrets, stop } from "./ending.ts";
import { FAILURES, type FailureName, type Tried } from "./product.ts";
import { databaseFor, worked } from "./stage.ts";
import { badNeighbour, manyServers, refuse, twoAtOnce } from "./together.ts";

export { STUBBORN } from "./ending.ts";
export { FAILURES } from "./product.ts";
export type {
  Changes,
  Example,
  FailureName,
  Input,
  Losing,
  Queue,
  Reads,
  Reason,
  Thing,
  Tried,
  World,
} from "./product.ts";

const TESTS: Readonly<Record<FailureName, (t: Ending, tried: Tried) => Promise<void>>> = {
  ...{ coldRead, interrupt, crash, stop, refuse, secrets, manyServers, badNeighbour, notSaved },
  twoAtOnce,
};
/** Each of them starts servers, and some many times. */
const TIMEOUT = 600_000;

export interface FailureTest {
  readonly name: string;
  readonly options: { readonly timeout: number };
  readonly run: (t: Ending) => Promise<void>;
}

/** Why parts of a product are left out, by what they are. */
function reasonsOf({
  actions,
  firstUse,
  losing,
  programs,
  queue,
  released,
}: Tried): [string, unknown][] {
  return [
    ...Object.entries(actions).map(([name, example]): [string, unknown] => [name, example]),
    ...Object.entries(actions).map(([name, example]): [string, unknown] => [
      `losing the right to ${name}`,
      typeof example === "object" ? example.keeps : undefined,
    ]),
    ...Object.entries(actions).map(([name, example]): [string, unknown] => [
      `refusing ${name} to another organization`,
      typeof example === "object" ? example.apart : undefined,
    ]),
    ...Object.entries(actions).map(([name, example]): [string, unknown] => [
      `a fresh server that is asked ${name}`,
      typeof example === "object" && "remembers" in example ? example.remembers : undefined,
    ]),
    ...Object.entries(actions).map(([name, example]): [string, unknown] => [
      `a program that ${name} starts`,
      typeof example === "object" && "starts" in example ? example.starts : undefined,
    ]),
    ...Object.entries(actions).map(([name, example]): [string, unknown] => [
      `what reading with ${name} saves`,
      typeof example === "object" && "saves" in example ? example.saves : undefined,
    ]),
    ["what the first use saves", firstUse?.why],
    ["losing a right", losing],
    ["a program that does not stop", programs],
    ["a queue", queue],
    ["the database of the last release", released],
  ];
}
/** The server and this list have to know the same actions, and agree which of them change something. */
async function complete(t: Ending, tried: Tried) {
  const { mcp = "/mcp", actions, env = {} } = tried;
  if (!mcp.startsWith("/")) return;
  const database = await databaseFor(t, tried);
  const { about } = await started(t, { file: tried.program, env, database });
  const answer = await asked(mcpRequest(about.origin + mcp, "tools/list", {}), about.callers.able);
  worked("tools/list", answer);
  const { tools } = answer.data as {
    tools: { name: string; annotations?: { readOnlyHint?: boolean } }[];
  };
  const own = Object.entries(actions).filter(
    ([, example]) => typeof example === "string" || example.at === undefined,
  );
  assert.deepEqual(
    own.map(([name]) => name).sort(),
    tools.map(({ name }) => name).sort(),
    "`actions` needs each tool of the server: an example, or the reason why there is none.",
  );
  for (const { name, annotations } of tools) {
    const example = actions[name];
    if (typeof example === "string") continue;
    assert.equal(
      example !== undefined && "happened" in example,
      annotations?.readOnlyHint !== true,
      `${name}: an action that changes something has \`happened\`, and one that reads has not.`,
    );
  }
}

/**
 * All ten, and one that says what the product leaves out. What is left out has a reason, or this throws. A product with
 * several lists numbers them in `list`, so that no job in CI gets the longest test of each.
 */
export function failureTests(tried: Tried, list = 0): FailureTest[] {
  const { leaveOut = {} } = tried;
  const left = [...reasonsOf(tried), ...Object.entries(leaveOut)].flatMap(([what, reason]) =>
    typeof reason === "string" ? [{ what, reason }] : [],
  );
  for (const { what, reason } of left)
    if (reason.trim().split(/\s+/).length < 3)
      throw new Error(`Say in a sentence why the failure tests leave out ${what}.`);
  const options = { timeout: TIMEOUT };
  const reasons = left.map(({ what, reason }) => `${what} (${reason})`);
  const without = reasons.length ? `all but ${reasons.join(", ")}` : "nothing is left out";
  const all: FailureTest[] = [
    {
      name: `The failure tests know every action: ${without}`,
      options,
      run: (t) => complete(t, tried),
    },
    ...Object.entries(TESTS).flatMap(([key, test]) => {
      const name = key as FailureName;
      if (leaveOut[name] !== undefined) return [];
      if (name === "badNeighbour" && typeof tried.queue === "string") return [];
      return [{ name: FAILURES[name], options, run: (t: Ending) => test(t, tried) }];
    }),
  ];
  // CI says `2/3` for the second of three jobs, if a product has so many actions that one job is not enough.
  const [part = 1, parts = 1] = (process.env.SHARD || "1/1").split("/").map(Number);
  return all.filter((_, at) => (at + list) % parts === part - 1);
}
