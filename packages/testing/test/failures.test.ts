/** The failure tests on a small server. It passes them all, and for each there is a mistake that only such a test finds. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { describe, test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { asked } from "../src/failures/answer.ts";
import { failureTests } from "../src/failures/index.ts";
import {
  FAILURES,
  type FailureName,
  type Losing,
  type Reads,
  type Tried,
} from "../src/failures/product.ts";
import { atEnd, type Ending, listening } from "../src/index.ts";
import { tried } from "./fixtures/tried.ts";

const options = {
  skip: !process.env.TEST_DATABASE_URL && "they need a real Postgres at TEST_DATABASE_URL",
};

/** Runs one of them, with a mistake or without one. */
async function run(name: FailureName, fault?: string, more: Partial<Tried> = {}) {
  const works: (() => unknown)[] = [];
  const t: Ending = { after: (work: () => unknown) => works.push(work) };
  atEnd(t, () => {});
  const [found] = failureTests({
    ...tried,
    ...more,
    ...(fault && { env: { FAULT: fault } }),
  }).filter((each) => each.name === FAILURES[name]);
  assert(found);
  try {
    await found.run(t);
  } finally {
    for (const work of works) await work();
  }
}
const MISTAKES: Readonly<Record<FailureName, Readonly<Record<string, RegExp>>>> = {
  coldRead: {
    "asks for each row": /list needs more statements when there is more/,
    "builds something at the first call": /read asks the database for other things the first time/,
    "writes when it reads": /read only reads, and it wrote/,
    "starts a program to read": /read started a program/,
  },
  interrupt: { "saves a half": /add is done/ },
  crash: { "does a job twice": /it happened 2 times/, "saves a half": /add is done/ },
  stop: {
    "waits for everybody": /it did not end within 10 seconds/,
    "drops who waits": /was asked before the stop, and got no answer/,
    "leaves a program behind": /it left 2 programs running/,
  },
  refuse: {
    "forgets a right": /add changes something, and needs no other right than reading/,
    "knows no organizations": /read works for somebody of another organization/,
    "looks at rights too early": /read works for somebody who lost the right while it waited/,
    "looks at rights before the change": /append works for somebody who .* waited at `BEGIN`/,
    "looks at rights before its turn": /append works for somebody who .* waited at `BEGIN`/,
  },
  secrets: {
    "logs addresses": /The log has a token of an address/,
    "logs what people wrote": /The log has what somebody wrote with add/,
    "logs the address of the database": /The log has the password of the database/,
  },
  manyServers: { "starts without a lock": /ended with 1 before it called `ready`/ },
  badNeighbour: { "does one after the other": /what came after the bad ones is done/ },
  notSaved: { "says that it failed": /It was saved, and the answer does not say/ },
  twoAtOnce: {
    "looks and then writes": /add: the same change .* happened 2 times/,
    "loses an update": /append is done, one of two changes while another one waited/,
  },
};
// They mostly wait, so some can do it together.
describe("a good server passes, and each mistake is found", { ...options, concurrency: 4 }, () => {
  for (const [key, mistakes] of Object.entries(MISTAKES)) {
    const name = key as FailureName;
    test(`${name}, with a good server`, () => run(name));
    for (const [fault, says] of Object.entries(mistakes))
      test(`${name}, with one that ${fault}`, () => assert.rejects(run(name, fault), says));
  }
  const underWay = "Another service says who may come in, and is asked once.";
  const losing = { ...(tried.losing as Losing), underWay };
  test("refuse, when another service is asked once per request", async () => {
    await run("refuse", "looks at rights too early", { losing });
    await assert.rejects(run("refuse", undefined, { losing }), {
      message: /was let in before the right ended/,
    });
    await assert.rejects(run("refuse", "forgets who left", { losing }), {
      message: /read works for somebody who lost the right before it was asked/,
    });
  });
});

test("coldRead, with a good server that says why it starts a program", options, () => {
  const read = { ...(tried.actions.read as Reads), starts: "It draws in a process of its own." };
  return run("coldRead", "starts a program to read", { actions: { ...tried.actions, read } });
});

test("coldRead, with a good server that says why reading saves something", options, () => {
  const read = { ...(tried.actions.read as Reads), saves: "It writes down who looked." };
  return run("coldRead", "writes when it reads", { actions: { ...tried.actions, read } });
});

test("refuse, with a good server that gives turns to changes and to rights", options, () =>
  run("refuse", "gives turns"),
);

for (const name of ["interrupt", "coldRead"] as const)
  test(`${name}, with a good server that has work left from before`, options, () =>
    run(name, "has work left from before"),
  );

test("what is left out has a reason, in the name of the test", () => {
  const all = failureTests(tried).map(({ name }) => name);
  assert.match(all[0] ?? "", /put \(The queue below is filled with it\.\)/);
  assert.equal(all.length, 11);
  const leaveOut = { crash: "Another test kills it." };
  assert(!failureTests({ ...tried, leaveOut }).some(({ name }) => name === FAILURES.crash));
  process.env.SHARD = "1/2";
  const one = failureTests(tried).map(({ name }) => name);
  process.env.SHARD = "2/2";
  const two = failureTests(tried).map(({ name }) => name);
  const next = failureTests(tried, 1).map(({ name }) => name);
  delete process.env.SHARD;
  assert.deepEqual(next, one, "The next list has its tests in the other part");
  assert.deepEqual([one.length, two.length, [...one, ...two].sort()], [6, 5, all.sort()]);
  assert.throws(() => failureTests({ ...tried, leaveOut: { crash: "" } }), {
    message: "Say in a sentence why the failure tests leave out crash.",
  });
  assert.throws(() => failureTests({ ...tried, queue: "later" }), { message: /a queue/ });
});
test("the code of a refusal is found, however a product says it", async (t) => {
  const tool = (text: string, more = {}) => ({
    ...{ jsonrpc: "2.0", id: 1 },
    result: { isError: true, content: [{ type: "text", text }], ...more },
  });
  const said = [
    tool("Refused (gone): it is not there any more"),
    tool("It is not there", { _meta: { error: { code: "gone" } } }),
    tool('{"status":410,"error":"gone","message":"It is not there"}'),
    tool('{"error":{"code":"gone"}}'),
    { error: "gone", message: "It is not there" },
    { error: { code: "gone" } },
    { code: "gone" },
    { jsonrpc: "2.0", id: 1, error: { code: -32_000, data: { code: "gone" } } },
  ];
  for (const body of said) {
    const status = "jsonrpc" in body ? 200 : 410;
    const origin = await listening(t, () => Response.json(body, { status }));
    const { ok, code } = await asked([origin, {}], {});
    assert.deepEqual({ ok, code }, { ok: false, code: "gone" }, JSON.stringify(body));
  }
});
test("an action that the list does not know is found", options, async () => {
  const { put: _, ...actions } = tried.actions;
  const works: (() => unknown)[] = [];
  const t = { after: (work: () => unknown) => works.push(work) };
  const [first] = failureTests({ ...tried, actions });
  await assert.rejects(async () => first?.run(t), { message: /`actions` needs each tool/ });
  for (const work of works) await work();
});
test("with Vitest it is the same list", options, async () => {
  const here = join(import.meta.dirname, "fixtures");
  const vitest = join(here, "../../node_modules/vitest/vitest.mjs");
  const words = [vitest, "run", "--config=failures.vitest.config.ts", "--reporter=verbose"];
  const { NODE_TEST_CONTEXT: _, ...env }: NodeJS.ProcessEnv = process.env;
  const said = await new Promise<string>((done) => {
    execFile(process.execPath, words, { cwd: here, env }, (_error, out, errors) =>
      done(stripVTControlCharacters(out + errors)),
    );
  });
  assert.match(said, /✓ .*The failure tests know every action/, said);
  assert.match(said, /✓ .*Bad neighbour/, said);
  // The server of this one is wrong, and Vitest has to hear of it.
  assert.match(said, /× .*Secrets/, said);
  assert.match(said, /Tests +1 failed \| 2 passed/, said);
});
