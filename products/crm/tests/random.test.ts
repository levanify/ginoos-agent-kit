/** Rules with endless input, checked with random input. FC_RUNS=3000 looks for longer, as the nightly run does. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import * as fc from "fast-check";
import { Crm } from "../src/crm.ts";
import type { Database } from "../src/database.ts";
import { localDirectory } from "../src/directory.ts";
import { CrmError } from "../src/errors.ts";
import { type Kind, kinds, linksOf } from "../src/schema.ts";
import { fold } from "../src/search.ts";
import { database, first, membersOf } from "./crew.ts";

const numRuns = Number(process.env.FC_RUNS ?? 30);
const due = "2026-05-01";
const occurredAt = "2026-05-01T09:00:00Z";

/** Three editors of an organization that nobody used before. */
async function team(db: Database) {
  const organization = randomUUID();
  const ids = await membersOf(db, organization, async (members) => {
    const added = [];
    for (const name of ["Alex", "Pat", "Robin"])
      added.push((await members.add(name)).id);
    return added;
  });
  const crms = ids.map(
    (member) =>
      new Crm(
        db,
        { organization, member, write: true, via: "api" },
        localDirectory,
      ),
  );
  return { ids, crms };
}
const codeOf = async (work: () => unknown) => {
  try {
    await work();
    return null;
  } catch (error) {
    return error instanceof CrmError ? error.code : String(error);
  }
};

/** Who should see a record, worked out from the rules in the README and not from the code. */
type Known = { kind: Kind; id: string; audience: Set<number> };
const person = fc.nat(2);
const some = fc.uniqueArray(fc.nat(9), { maxLength: 2 });
const step = fc.oneof(
  fc.record({
    kind: fc.constant("deals" as const),
    by: person,
    team: fc.option(fc.uniqueArray(person), { nil: undefined }),
  }),
  fc.record({
    kind: fc.constant("interactions" as const),
    by: person,
    private: fc.boolean(),
    deals: some,
    followUp: fc.option(person, { nil: undefined }),
  }),
  fc.record({
    kind: fc.constant("tasks" as const),
    by: person,
    private: fc.boolean(),
    deals: some,
    source: fc.option(fc.nat(9), { nil: undefined }),
    owner: person,
  }),
);
const both = (a: Set<number>, b: Set<number>) => a.intersection(b);

test("nobody sees or changes a record through any way in that its rules hide from them", async (t) => {
  const db = await database(t);
  await fc.assert(
    fc.asyncProperty(fc.array(step, { maxLength: 12 }), async (steps) => {
      const { ids, crms } = await team(db);
      const crmOf = (n: number) => crms[n] ?? assert.fail();
      const idOf = (n: number) => ids[n] ?? assert.fail();
      const all = new Set([0, 1, 2]);
      const company = await crmOf(0).create("companies", { name: "Lumen" });
      const known: Known[] = [
        { kind: "companies", id: company.id, audience: all },
      ];
      const pick = (kind: Kind, n: number) => {
        const found = known.filter((one) => one.kind === kind);
        return found[n % found.length];
      };

      for (const [i, step] of steps.entries()) {
        const crm = crmOf(step.by);
        if (step.kind === "deals") {
          const { id } = await crm.create("deals", {
            name: `Deal ${i}`,
            companyId: company.id,
            pipeline: "Sales",
            stage: "Discovery",
            team: step.team?.map(idOf),
          });
          const audience = step.team ? new Set([step.by, ...step.team]) : all;
          known.push({ kind: "deals", id, audience });
          continue;
        }
        const deals = step.deals.flatMap((n) => pick("deals", n) ?? []);
        const source =
          step.kind === "tasks" && step.source !== undefined
            ? pick("interactions", step.source)
            : undefined;
        const linked = [...deals, ...(source ? [source] : [])];
        const audience = linked.reduce(
          (left, { audience }) => both(left, audience),
          step.private ? new Set([step.by]) : all,
        );
        const owner = step.kind === "tasks" ? step.owner : step.followUp;
        const expected = linked.some(({ audience }) => !audience.has(step.by))
          ? "not_found"
          : owner !== undefined && !audience.has(owner)
            ? "invalid"
            : null;
        const data = {
          name: `Record ${i}`,
          private: step.private,
          dealIds: deals.map(({ id }) => id),
        };
        const code = await codeOf(async () => {
          if (step.kind === "tasks") {
            const { id } = await crm.create("tasks", {
              ...data,
              due,
              interactionId: source?.id,
              ownerId: idOf(step.owner),
            });
            known.push({ kind: "tasks", id, audience });
            return;
          }
          const followUp = owner !== undefined && {
            followUp: { name: "Next", due, ownerId: idOf(owner) },
          };
          const { id, followUpId } = await crm.create("interactions", {
            ...{ ...data, channel: "Call", occurredAt },
            ...followUp,
          });
          known.push({ kind: "interactions", id, audience });
          if (followUpId)
            known.push({ kind: "tasks", id: followUpId, audience });
        });
        assert.equal(code, expected);
      }

      for (const [n, crm] of crms.entries()) {
        const seen = known.filter(({ audience }) => audience.has(n));
        const idsOf = (kind: Kind) =>
          seen
            .filter((one) => one.kind === kind)
            .map(({ id }) => id)
            .sort();
        const workspace = await crm.workspace();
        for (const kind of kinds) {
          const found = workspace[kind].map(({ id }) => id).sort();
          assert.deepEqual(found, idsOf(kind));
          const { items } = await crm.list(kind, { limit: 500 });
          const listed = items.map(({ id }) => id);
          assert.deepEqual(listed.sort(), idsOf(kind));
        }
        const mine = await crm.followUps({ ownerId: idOf(n) });
        for (const { id } of mine) assert.ok(idsOf("tasks").includes(id));
        for (const { kind, id, audience } of known) {
          const code = audience.has(n) ? null : "not_found";
          assert.equal(await codeOf(() => crm.get(kind, id)), code);
          assert.equal(await codeOf(() => crm.history(kind, id)), code);
          assert.equal(await codeOf(() => crm.context(kind, id)), code);
          if (code) {
            const edit = { version: 1, changes: { name: "Taken" } };
            assert.equal(await codeOf(() => crm.update(kind, id, edit)), code);
            continue;
          }
          const { deals, tasks, interactions } = await crm.context(kind, id);
          for (const near of [...deals, ...tasks, ...interactions]) {
            assert.ok(seen.some((one) => one.id === near.id));
            assert.ok(linksOf({ ...near }).includes(id));
          }
        }
      }
    }),
    { numRuns },
  );
});

test("however requests are repeated and mixed, each key writes once and each version follows the last", async (t) => {
  const db = await database(t);
  const request = fc.record({
    by: fc.nat(1),
    key: fc.option(fc.nat(3), { nil: undefined }),
    /** The version that somebody read, which may be old or one that never was. */
    version: fc.integer({ min: 1, max: 4 }),
    title: fc.constantFrom("CEO", "CFO"),
  });
  await fc.assert(
    fc.asyncProperty(fc.array(request, { maxLength: 15 }), async (requests) => {
      const { crms } = await team(db);
      const { id } = await first(crms).create("people", { name: "Noor" });
      let current = 1;
      const receipts = new Map<string, { asked: string; answer: unknown }>();
      const versions: string[] = [];
      for (const { by, key, version, title } of requests) {
        const crm = crms[by] ?? assert.fail();
        const asked = JSON.stringify([version, title]);
        const place = `${by} ${key}`;
        const before = key === undefined ? undefined : receipts.get(place);
        const data = { version, changes: { title } };
        let answer: unknown;
        const code = await codeOf(async () => {
          const given = key === undefined ? undefined : `key-${key}`;
          answer = await crm.update("people", id, data, given);
        });
        if (before) {
          assert.equal(code, before.asked === asked ? null : "key_reused");
          if (!code) assert.deepEqual(answer, before.answer);
          continue;
        }
        assert.equal(code, version === current ? null : "stale");
        if (code) continue;
        current++;
        versions.push(title);
        if (key !== undefined) receipts.set(place, { asked, answer });
      }
      const history = (await first(crms).history("people", id)).reverse();
      assert.deepEqual(
        history.map(({ version }) => version),
        Array.from({ length: current }, (_, i) => i + 1),
      );
      assert.deepEqual(
        history
          .slice(1)
          .map(({ record }) => ("title" in record ? record.title : "")),
        versions,
      );
    }),
    { numRuns },
  );
});

test("an import adds what its preview said, and nothing when it is repeated", async (t) => {
  const db = await database(t);
  const cell = fc.oneof(
    fc.string({ maxLength: 12 }),
    fc.constantFrom(
      "Noor",
      "Lumen",
      "lumen",
      "a,b",
      'say "hi"',
      "line\nbreak",
      "",
    ),
  );
  const row = fc.record({
    name: cell,
    email: fc.oneof(
      cell,
      fc.constantFrom("a@example.com", "A@example.com", "b@example.com"),
    ),
    company: cell,
  });
  const quoted = (text: string) => `"${text.replaceAll('"', '""')}"`;
  await fc.assert(
    fc.asyncProperty(fc.array(row, { maxLength: 10 }), async (rows) => {
      const { crms } = await team(db);
      const crm = first(crms);
      const lines = rows.map(({ name, email, company }) =>
        [name, email, company].map(quoted).join(","),
      );
      const csv = ["name,email,company", ...lines].join("\n");
      const preview = await crm.importPeople({ csv, commit: false });
      assert.equal((await crm.list("people", {})).total, 0);
      assert.equal(preview.rows.length, rows.length);
      const done = await crm.importPeople({ csv, commit: true });
      assert.deepEqual(done.rows, preview.rows);
      const wanted = preview.rows.filter(({ result }) => result === "New");
      assert.equal(done.added, wanted.length);
      const people = (await crm.list("people", {})).items.map(
        ({ name, email }) => [name, email],
      );
      assert.deepEqual(
        people.reverse(),
        wanted.map(({ name, email }) => [name.trim(), email]),
      );
      const names = (await crm.list("companies", {})).items.map(({ name }) =>
        name.toLowerCase(),
      );
      assert.equal(new Set(names).size, names.length);
      assert.equal((await crm.importPeople({ csv, commit: true })).added, 0);
    }),
    { numRuns },
  );
});

test("a text is found by any part of it, in any case and Unicode form", async () => {
  const forms = ["NFC", "NFD", "NFKC", "NFKD"] as const;
  const text = fc.oneof(
    fc.string({ unit: "grapheme", maxLength: 20 }),
    fc.string({
      unit: fc.constantFrom(..."aéßøŁİıςΣёй가각がｶﾞकि אָأ"),
      maxLength: 20,
    }),
  );
  await fc.assert(
    fc.property(text, text, text, (before, part, after) => {
      const whole = fold(`${before} ${part} ${after}`);
      for (const form of forms)
        assert.ok(whole.includes(fold(part.normalize(form))));
      assert.ok(whole.includes(fold(part.toUpperCase())));
      assert.equal(fold(whole), whole);
    }),
    { numRuns: numRuns * 10 },
  );
});
