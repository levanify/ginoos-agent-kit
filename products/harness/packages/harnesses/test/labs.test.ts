import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HarnessId, HarnessSession, TurnContext } from "@levanify/harness-core";
import { promisedHarness } from "@levanify/harness-core/effect";
import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cases } from "../../core/test/fake.ts";
import { makeClaude } from "../src/claude.ts";
import { makeCodex } from "../src/codex.ts";

/** What Claude Code and Codex say, against stand-ins that need no login: their own programs are never started here. */
const claudeStandIn = fileURLToPath(new URL("./claude-stand-in.ts", import.meta.url));
const codexStandIn = fileURLToPath(new URL("./codex-stand-in.ts", import.meta.url));
const claude = () => promisedHarness(makeClaude(claudeStandIn));
const codex = () => promisedHarness(makeCodex({}, codexStandIn));

let root: string;
let session: HarnessSession;
const open = async (id: HarnessId) => {
  const folders = { workspace: join(root, "workspace"), home: join(root, "home") };
  session = await (id === "claude" ? claude() : codex()).start({
    ...{ ...folders, model: "m", tools: "workspace", instructions: "", mcpServers: [] },
    access: {
      type: "api",
      provider: id === "claude" ? "anthropic" : "openai",
      baseUrl: "http://127.0.0.1:1/",
    },
  });
};
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "harness-labs-"));
  await Promise.all([mkdir(join(root, "workspace")), mkdir(join(root, "home"))]);
});
afterEach(async () => {
  await session.close();
  await rm(root, { recursive: true, force: true });
});

/** One turn, and the order in which the engine was told of it. */
async function turn(text: string, changes: Partial<TurnContext> = {}) {
  const told: string[] = [];
  const outcome = await session.run(
    { text, images: [] },
    {
      start: (item) => {
        if (item.type === "tool") told.push(`begins ${item.id}`);
      },
      delta: () => {},
      complete: (item) => {
        if (item.type === "message") told.push(item.text);
      },
      notice: () => {},
      approve: async ({ input }) => {
        told.push(`asks ${(input as { command: string }).command}`);
        return true;
      },
      question: async () => ({}),
      ...changes,
    },
  );
  return { told, outcome };
}

/** What the stand-in writes for a step, in its order. */
function written(step: string, index: number): string[] {
  const id = `${step}-${index}`;
  if (step === "text") return [id];
  if (step === "long") return Array.from({ length: 700 }, (_, part) => `${id}-${part}`);
  const one = [`begins ${id}`, `asks ${id}`];
  return step === "one"
    ? one
    : [...one, `${id} between`, `begins ${id} second`, `asks ${id} second`];
}
const asks = (one: string) => one.startsWith("asks ");

it("puts no question of Claude before what was said ahead of it", async () => {
  await open("claude");
  const step = fc.constantFrom("text", "text", "text", "one", "one", "two", "long");
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 20 }), async (steps) => {
      const { told, outcome } = await turn(steps.join(" "));
      expect(outcome.result).toEqual({ status: "completed" });
      const all = steps.flatMap(written);
      // A question may come later than it was written, when more was said in the same moment.
      expect(told.filter((one) => !asks(one))).toEqual(all.filter((one) => !asks(one)));
      expect(told.filter(asks)).toEqual(all.filter(asks));
      for (const question of all.filter(asks)) {
        const ahead = all.slice(0, all.indexOf(question)).length;
        expect(told.indexOf(question)).toBeGreaterThanOrEqual(ahead);
      }
    }),
    cases(60),
  );
});

it("puts no question of a turn that has ended to the next one", async () => {
  await open("claude");
  for (let round = 0; round < 20; round++) {
    await turn("leave");
    const { told, outcome } = await turn("text");
    expect(told).toEqual(["text-0"]);
    expect(outcome.result).toEqual({ status: "completed" });
  }
});

describe.each(["claude", "codex"] as const)("%s", (id) => {
  it("ends a turn whose session is closed", async () => {
    await open(id);
    let begin = () => {};
    const begun = new Promise<void>((resolve) => {
      begin = resolve;
    });
    // Says something, and nothing more after it.
    const running = turn("text wait", { complete: () => begin() });
    await begun;
    await session.close();
    expect((await running).outcome.result).toMatchObject({ status: "failed", code: "harness" });
  });
});

it("reads a message of Codex that has no text yet", async () => {
  await open("codex");
  const { told, outcome } = await turn("no text yet");
  expect(told).toEqual(["hello"]);
  expect(outcome.result).toEqual({ status: "completed" });
});

it("reads to the end of a piece in which one message has another shape", async () => {
  await open("codex");
  expect((await turn("nonsense")).outcome.result).toEqual({ status: "completed" });
});
