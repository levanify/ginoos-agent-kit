/** Databases of earlier versions, as those versions wrote them, and one that several processes use. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { Worker } from "node:worker_threads";
import { CrmClient } from "../src/client.ts";
import { Database } from "../src/database.ts";
import { LOCAL, Members } from "../src/members.ts";
import { MIGRATIONS } from "../src/migrations.ts";
import { first, organizations, serve, temporary } from "./crew.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8");
const token = (name: string) => `${name}-token-`.repeat(4);

/** Writes the old database to a file, and gives its rows before anything newer opened it. */
function old(t: TestContext, name: string) {
  const path = join(temporary(t), "crm.sqlite");
  const db = new DatabaseSync(path);
  // `.dump` leaves out the version, which was 1 in both releases.
  db.exec(`${fixture(`${name}.sql`)}PRAGMA user_version=1;`);
  const rows = (table: string) =>
    db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  const before = {
    records: rows("records"),
    history: rows("history"),
    receipts: rows("receipts"),
    events: name.includes("bound") ? rows("kit_events") : [],
  };
  db.close();
  return { path, before };
}
/** The rows of the new tables without the organization, which every one of them must have. */
function without(db: Database, organization: string) {
  const rows = db.of(organization);
  const strip = (found: Record<string, unknown>[]) =>
    found.map(({ organization: given, ...row }) => {
      assert.equal(given, organization);
      return row;
    });
  return {
    records: strip(
      rows.all(
        "SELECT * FROM records WHERE organization=:organization ORDER BY rowid",
      ),
    ),
    history: strip(
      rows.all(
        "SELECT * FROM history WHERE organization=:organization ORDER BY rowid",
      ),
    ),
    receipts: strip(
      rows.all(
        "SELECT * FROM receipts WHERE organization=:organization ORDER BY rowid",
      ),
    ),
    events: strip(
      rows.all(
        "SELECT * FROM events WHERE organization=:organization ORDER BY rowid",
      ),
    ),
  };
}
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test("released migrations never change", () => {
  const hashes = MIGRATIONS.map((step) =>
    createHash("sha256").update(step).digest("hex"),
  );
  // Databases have run these. Undo your change to the old step, and add a step at the end instead.
  assert.deepEqual(hashes, [
    "c3a0b43b51d0b28e9b5bc184a4bc1396bceb174f1ef5f4062c86631cfd943b9b",
    "5eb057d61812f204ba077f058e9532fb694e431af1ee973fd2482e9ea054f50e",
    "54710aa6199d5c45c07caa66b951ec71c1ec9c1ee89f55dc0f588cbb0a1eb205",
  ]);
});

test("records of one kind are found without reading and sorting all others", (t) => {
  const { path } = old(t, "v0.2-bound");
  new Database(path).close();
  const db = new DatabaseSync(path);
  const plan = db
    .prepare(
      "EXPLAIN QUERY PLAN SELECT id,body FROM records WHERE organization=? AND kind=? ORDER BY rowid DESC",
    )
    .all("org_team", "people");
  db.close();
  assert.match(String(plan[0]?.detail), /organization=\? AND kind=\?/);
  assert.equal(plan.length, 1, "It sorts them again.");
});

test("a database that v0.2 bound becomes its organization's, and its linked people keep their work", async (t) => {
  const ids = JSON.parse(fixture("v0.2-bound.json"));
  const { path, before } = old(t, "v0.2-bound");
  const db = new Database(path);
  const { access, url } = await organizations(t, db);

  assert.deepEqual(plain(without(db, "org_team")), plain(before));
  assert.deepEqual(plain(without(db, LOCAL)), {
    records: [],
    history: [],
    receipts: [],
    events: [],
  });

  // Agent Access knows the same organization and people by the ids that v0.2 stored.
  const { agent } = access;
  access.agent = async (request) => {
    const [person, organization, name] = (
      request.headers.get("authorization")?.slice(7) ?? ""
    ).split("/");
    if (!person || !organization || !name) return agent(request);
    return {
      person: { id: person, name, email: "", confirmed: true },
      organizations: [
        {
          id: organization,
          name: "Team",
          role: "member",
          rules: { shareOutside: true, sharePublicly: true },
        },
      ],
      principals: [`organization:${organization}`],
      signedOutAt: null,
      agent: { id: "con_1", name: "Planner" },
      scopes: ["read", "write"],
      organization,
    };
  };
  const everybody = [
    { id: "usr_alex", name: "Alex Doe" },
    { id: "usr_blair", name: "Blair" },
    { id: "usr_new", name: "Casey" },
  ].map((person) => ({ ...person, email: "", confirmed: true }));
  access.call = (async (
    _: string,
    { principals: [principal] }: { principals: string[] },
  ) => [{ principal, people: everybody, more: false }]) as typeof access.call;
  const as = (person: string, organization = "org_team") =>
    new CrmClient(url, `${person}/${organization}/X`);

  const alex = as("usr_alex");
  const workspace = await alex.workspace();
  assert.deepEqual(workspace.me, {
    id: ids.alex,
    name: "Alex Doe",
    role: "editor",
  });
  assert.ok(workspace.deals.some((deal) => deal.id === ids.secret));
  assert.ok(workspace.tasks.some((task) => task.name === "Personal reminder"));
  assert.equal((await alex.history("people", ids.noor)).length, 2);
  assert.equal((await alex.history("tasks", ids.task)).length, 3);

  // The keys of v0.2 still give their first receipts, and the withdrawn one stays withdrawn.
  const lumen = { name: "Lumen", domain: "lumen.example" };
  assert.equal(
    (await alex.create("companies", lumen, "company")).id,
    ids.company,
  );
  assert.equal(
    (await alex.update("people", ids.noor, 1, { title: "Partner" }, "title"))
      .version,
    2,
  );
  await assert.rejects(alex.create("companies", { name: "Other" }, "company"), {
    code: "key_reused",
  });
  await assert.rejects(
    alex.update("tasks", ids.task, 1, { priority: "High" }, "raise"),
    {
      code: "key_withdrawn",
    },
  );

  // Blair only viewed, and sees the deal of their team but not the one of nobody else.
  const blair = as("usr_blair");
  const seen = await blair.workspace();
  assert.equal(seen.me.id, ids.blair);
  assert.equal(seen.me.role, "viewer");
  assert.deepEqual(
    seen.deals.map((deal) => deal.id),
    [ids.shared],
  );
  assert.deepEqual(seen.tasks, []);
  await assert.rejects(blair.create("companies", { name: "Lumen" }), {
    code: "forbidden",
  });

  // Casey was never linked. Their name stands in the history, and a person of that name is somebody new.
  const casey = seen.members.filter((member) => member.name === "Casey");
  assert.deepEqual(casey.map((member) => member.id === ids.casey).sort(), [
    false,
    true,
  ]);
  assert.equal(casey.find((member) => member.id === ids.casey)?.former, true);
  assert.ok(
    !(await as("usr_new").workspace()).tasks.some(
      (task) => task.name === "Casey private",
    ),
  );

  assert.deepEqual(
    (await as("usr_alex", "org_other").workspace()).companies,
    [],
  );
});

test("a database of v0.1 becomes the local organization, and its tokens keep working", async (t) => {
  const ids = JSON.parse(fixture("v0.1-local.json"));
  const { path, before } = old(t, "v0.1-local");
  const db = new Database(path);
  assert.deepEqual(plain(without(db, LOCAL)), plain(before));
  const url = await serve(t, db);

  const alex = new CrmClient(url, token("alex"));
  const { me, members, tasks, people } = await alex.workspace();
  assert.equal(me.id, ids.alex);
  assert.equal(first(tasks).name, "Private");
  assert.equal(first(people).createdBy, ids.gone);
  assert.deepEqual(
    members.map(({ id, role, former }) => [id, role, former]),
    [
      [ids.alex, "editor", undefined],
      [ids.vera, "viewer", undefined],
      [ids.gone, "editor", true],
    ],
  );
  assert.equal(
    (await alex.create("companies", { name: "Lumen" }, "company")).id,
    ids.company,
  );
  assert.deepEqual(
    (await new CrmClient(url, token("vera")).workspace()).tasks,
    [],
  );
  await assert.rejects(new CrmClient(url, token("gone")).workspace(), {
    code: "unauthorized",
  });
  assert.equal(new Members(db.of(LOCAL)).ofToken(token("alex")), ids.alex);
});

test("opening a database again changes nothing, and a newer one is refused", async (t) => {
  const { path } = old(t, "v0.2-bound");
  const once = new Database(path);
  const after = without(once, "org_team");
  once.close();
  const again = new Database(path);
  assert.deepEqual(without(again, "org_team"), after);
  again.close();
  const newer = new DatabaseSync(path);
  newer.exec(`PRAGMA user_version=${MIGRATIONS.length + 1}`);
  newer.close();
  assert.throws(() => new Database(path), /Update CRM/);
});

test("a migration that fails leaves the old database as it was", (t) => {
  const { path, before } = old(t, "v0.2-bound");
  const broken = new DatabaseSync(path);
  broken.exec("INSERT INTO records VALUES('x','people',NULL)");
  broken.close();
  assert.throws(() => new Database(path), /NOT NULL/);
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  assert.equal(
    db.prepare("SELECT count(*) n FROM records").get()?.n,
    before.records.length + 1,
  );
  assert.equal(
    db.prepare("SELECT organization FROM kit_workspace").get()?.organization,
    "org_team",
  );
  assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 1);
});

test("a write has the database to itself from its start, and a read does not", (t) => {
  const path = join(temporary(t), "crm.sqlite");
  const db = new Database(path);
  const other = new DatabaseSync(path);
  t.after(() => {
    other.close();
    db.close();
  });
  const write = () => other.exec("BEGIN IMMEDIATE; ROLLBACK");
  db.transaction("write", () => assert.throws(write, /database is locked/));
  db.transaction("read", write);
});

test("a write waits for another process that is writing", async (t) => {
  const path = join(temporary(t), "crm.sqlite");
  const db = new Database(path);
  /** Turns 1 when the other one has the database, and 2 when this one asks for it. */
  const turn = new Int32Array(new SharedArrayBuffer(4));
  const other = new Worker(
    `const { DatabaseSync } = require("node:sqlite");
     const { path, turn } = require("node:worker_threads").workerData;
     const db = new DatabaseSync(path);
     db.exec("BEGIN IMMEDIATE");
     Atomics.store(turn, 0, 1);
     Atomics.notify(turn, 0);
     Atomics.wait(turn, 0, 1);
     Atomics.wait(turn, 0, 2, 200);
     db.exec("COMMIT");
     db.close();`,
    { eval: true, workerData: { path, turn } },
  );
  t.after(async () => {
    await other.terminate();
    db.close();
  });
  assert.notEqual(Atomics.wait(turn, 0, 0, 10_000), "timed-out");
  Atomics.store(turn, 0, 2);
  Atomics.notify(turn, 0);
  const { id } = new Members(db.of(LOCAL)).add("Alex");
  assert.equal(new Members(db.of(LOCAL)).get(id)?.name, "Alex");
});
