/** The failure tests on a small server. It passes them all, and for each there is a mistake that only such a test finds. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import pg from "pg";
import { failureTests, type Thing, type Tried, type World } from "../src/failures/index.ts";
import { FAILURES, type FailureName } from "../src/failures/product.ts";
import { atEnd, type Ending } from "../src/index.ts";

const admin = process.env.TEST_DATABASE_URL;
const options = { skip: !admin && "they need a real Postgres at TEST_DATABASE_URL" };

/** As `testDatabase` of the database package, which cannot be used here because it uses this one. */
async function database() {
  const name = `test_${crypto.randomUUID().replaceAll("-", "")}`;
  const ask = async (text: string) => {
    const client = new pg.Client(admin);
    await client.connect();
    await client.query(text).finally(() => client.end());
  };
  await ask(`CREATE DATABASE ${name}`);
  const url = new URL(admin ?? "");
  url.pathname = name;
  return { url: url.href, remove: () => ask(`DROP DATABASE ${name} WITH (FORCE)`) };
}
const on = async ({ call }: World): Promise<Thing> => {
  const { id } = await call("add", { text: "one", change: crypto.randomUUID() });
  return { id };
};
const sent = async ({ call }: World, text: string): Promise<number> =>
  (await call("sent", { text })).times;
const tried: Tried = {
  program: new URL("fixtures/server.ts", import.meta.url),
  ...{ database, longestWork: 4000 },
  actions: {
    list: { input: () => ({}), keeps: "Nobody waits for a list." },
    sent: { input: (_, text) => ({ text }), keeps: "Nobody waits for a number." },
    read: { on, input: ({ id }) => ({ id }) },
    add: {
      input: (_, text) => ({ text, change: text }),
      happened: (world, _, text) => sent(world, text),
      keeps: "It looks at no rights of its own.",
    },
    append: {
      on,
      input: ({ id }, text) => ({ id, text }),
      happened: async ({ call }, { id }, text) =>
        (await call("read", { id })).body.split(text).length - 1,
    },
    put: "The queue below is filled with it.",
    start_program: "The stop below starts one with it.",
  },
  losing: { take: ({ tell }) => tell("leave"), restore: ({ tell }) => tell("come") },
  programs: ({ call }) => call("start_program", {}),
  queue: {
    put: ({ call }, change, text) => call("put", { change, text }),
    isDone: async (world, text) => (await sent(world, text)) === 1,
  },
  released: "It was never released before.",
};

/** Runs one of them, with a mistake or without one. */
async function run(name: FailureName, fault?: string) {
  const works: (() => unknown)[] = [];
  const t: Ending = { after: (work: () => unknown) => works.push(work) };
  atEnd(t, () => {});
  const [found] = failureTests({ ...tried, ...(fault && { env: { FAULT: fault } }) }).filter(
    (each) => each.name === FAILURES[name],
  );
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
});

test("what is left out has a reason, in the name of the test", () => {
  const all = failureTests(tried).map(({ name }) => name);
  assert.match(all[0] ?? "", /put \(The queue below is filled with it\.\)/);
  assert.equal(all.length, 11);
  const leaveOut = { crash: "Another test kills it." };
  assert(!failureTests({ ...tried, leaveOut }).some(({ name }) => name === FAILURES.crash));
  assert.throws(() => failureTests({ ...tried, leaveOut: { crash: "" } }), {
    message: "Say in a sentence why the failure tests leave out crash.",
  });
  assert.throws(() => failureTests({ ...tried, queue: "later" }), { message: /a queue/ });
});
test("an action that the list does not know is found", options, async () => {
  const { put: _, ...actions } = tried.actions;
  const works: (() => unknown)[] = [];
  const t = { after: (work: () => unknown) => works.push(work) };
  const [first] = failureTests({ ...tried, actions });
  await assert.rejects(async () => first?.run(t), { message: /`actions` needs each tool/ });
  for (const work of works) await work();
});
