/** Requests that come at the same moment, to one server or to several that share a database. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type TestContext, test } from "node:test";
import { setTimeout as after } from "node:timers/promises";
import { pretendPeople } from "@agent-access/client/testing";
import { testDatabase } from "@agent-kit/database/testing";
import { Crm } from "../src/crm.ts";
import { Database } from "../src/database.ts";
import { accessDirectories, localDirectory } from "../src/directory.ts";
import { CrmError } from "../src/errors.ts";
import { membersOf } from "./crew.ts";

/** Two servers with one database. The built-in one has only one server, which is then both of them. */
async function servers(t: TestContext) {
  const { url, remove } = await testDatabase();
  const shared = url !== "memory:";
  const one = await Database.open(url);
  const two = shared ? await Database.open(url) : one;
  t.after(async () => {
    await one.close();
    if (shared) await two.close();
    await remove();
  });
  return { one, two, shared };
}
/** Two colleagues, each on another server. */
async function colleagues(t: TestContext) {
  const { one, two } = await servers(t);
  const organization = randomUUID();
  const [alex, pat] = await membersOf(one, organization, async (members) => [
    (await members.add("Alex")).id,
    (await members.add("Pat")).id,
  ]);
  const crm = (db: Database, member = "") =>
    new Crm(
      db,
      { organization, member, write: true, via: "api" },
      localDirectory,
    );
  return { alex: crm(one, alex), again: crm(two, alex), pat: crm(two, pat) };
}
/** Does it `times` times at once, in turn as each of them, and gives every answer or the code of its refusal. */
const atOnce = <A, T>(
  times: number,
  who: A[],
  work: (one: A, n: number) => T,
) =>
  Promise.all(
    Array.from({ length: times }, async (_, n) => {
      const one = who[n % who.length];
      if (one === undefined) throw Error("Nobody");
      try {
        return await work(one, n);
      } catch (error) {
        if (error instanceof CrmError) return error.code;
        throw error;
      }
    }),
  );

test("one key that is sent many times at once writes once, and each gets the same receipt", async (t) => {
  const { alex, again } = await colleagues(t);
  const data = {
    ...{ name: "Intro", channel: "Call", occurredAt: "2026-05-01T09:00:00Z" },
    followUp: { name: "Send deck", due: "2026-05-03" },
  };
  const answers = await atOnce(10, [alex, again], (crm) =>
    crm.create("interactions", data, "intent"),
  );
  for (const answer of answers) assert.deepEqual(answer, answers[0]);
  assert.equal((await alex.list("interactions", {})).total, 1);
  assert.equal((await alex.list("tasks", {})).total, 1);
});

test("of many edits of one version at once, one is saved and the others are told", async (t) => {
  const { alex, pat } = await colleagues(t);
  const { id } = await alex.create("people", { name: "Noor" });
  const answers = await atOnce(10, [alex, pat], (crm, n) =>
    crm.update("people", id, { version: 1, changes: { title: `${n}` } }),
  );
  assert.equal(answers.filter((answer) => answer === "stale").length, 9);
  const history = await alex.history("people", id);
  assert.deepEqual(
    history.map(({ version }) => version),
    [2, 1],
  );
});

test("the same import from two people at once adds each person and company once", async (t) => {
  const { alex, pat } = await colleagues(t);
  const lines = Array.from(
    { length: 50 },
    (_, n) => `Person ${n},person${n}@example.com,Company ${n % 7}`,
  );
  const csv = ["name,email,company", ...lines].join("\n");
  const answers = await atOnce(6, [alex, pat], async (crm) => {
    const { added } = await crm.importPeople({ csv, commit: true });
    return added;
  });
  assert.deepEqual(answers.sort(), [0, 0, 0, 0, 0, 50]);
  assert.equal((await alex.list("people", {})).total, 50);
  assert.equal((await alex.list("companies", {})).total, 7);
});

test("somebody whose first requests come at once is one member", async (t) => {
  const { one, two } = await servers(t);
  const access = pretendPeople({
    origin: "http://localhost",
    resource: "http://localhost/mcp",
    scopes: ["read", "write"],
  });
  const team = access.organization("Team");
  const alex = access.person("Alex", team);
  for (let n = 0; n < 20; n++) access.person(`Person ${n}`, team);
  const directories = [one, two].map((db) =>
    accessDirectories(db, access)(team),
  );
  // Some of them read the list of everybody as well.
  const ids = await atOnce(12, directories, async (at, n) => {
    if (n % 3 === 0) await at.directory.readAll();
    return at.memberOf(alex.id);
  });
  assert.equal(new Set(ids).size, 1);
  const members = await membersOf(one, team, (members) => members.list());
  assert.equal(members.length, 21);
});

test("a write waits for another one of its organization, and for nobody else", async (t) => {
  const { one, two, shared } = await servers(t);
  const [here, elsewhere] = [randomUUID(), randomUUID()];
  const done: string[] = [];
  const add = (db: Database, organization: string, name: string) =>
    membersOf(db, organization, (members) => members.add(name)).then(() =>
      done.push(name),
    );
  const [started, end] = [
    Promise.withResolvers<void>(),
    Promise.withResolvers<void>(),
  ];
  const first = membersOf(one, here, async (members) => {
    await members.add("First");
    started.resolve();
    await end.promise;
  });
  await started.promise;
  const second = add(two, here, "Second");
  try {
    if (shared) {
      await add(two, elsewhere, "Elsewhere");
      // A read is not kept waiting, and sees nothing that is not complete.
      const list = await two
        .of(here)
        .read((rows) =>
          rows.all("SELECT name FROM members WHERE organization=$1"),
        );
      assert.deepEqual(list, []);
    }
    await after(100);
    assert.deepEqual(done, shared ? ["Elsewhere"] : []);
  } finally {
    end.resolve();
  }
  await first;
  await second;
  const all = await membersOf(one, here, (members) => members.list());
  assert.deepEqual(
    all.map(({ name }) => name),
    ["First", "Second"],
  );
});

test("what only reads cannot write", async (t) => {
  const { one } = await servers(t);
  await assert.rejects(
    one
      .of("org")
      .read((rows) =>
        rows.run("UPDATE members SET name='x' WHERE organization=$1"),
      ),
    /read-only transaction/,
  );
});
