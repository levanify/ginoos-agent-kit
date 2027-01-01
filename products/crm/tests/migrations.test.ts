/** Databases of earlier versions, as those versions wrote them, and how each moves to Postgres. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { roleStep } from "@agent-kit/database";
import { testDatabase } from "@agent-kit/database/testing";
import { CrmClient } from "../src/client.ts";
import { Database } from "../src/database.ts";
import { LOCAL } from "../src/session.ts";
import { MIGRATIONS, ROLE } from "../src/migrations.ts";
import { STEPS } from "../src/sqlite.ts";
import {
  first,
  membersOf,
  organizations,
  rowsOf,
  serve,
  temporary,
} from "./crew.ts";
import { run } from "./shell.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8");
const token = (name: string) => `${name}-token-`.repeat(4);
const hash = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");

/** Writes the old database to a file, and gives its rows before anything newer opened it. */
function old(t: TestContext, name: string) {
  const path = join(temporary(t), "crm.sqlite");
  const db = new DatabaseSync(path);
  // `.dump` leaves out the version, which was 1 in both releases.
  db.exec(`${fixture(`${name}.sql`)}PRAGMA user_version=1;`);
  const rows = (table: string, order = "rowid") =>
    db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all();
  const before = {
    records: rows("records"),
    history: rows("history", "id,version"),
    receipts: rows("receipts", "actor,key"),
    events: name.includes("bound") ? rows("kit_events") : [],
  };
  db.close();
  return { path, before };
}
/** Starts from the file as the server does: beside it, or in the database of TEST_DATABASE_URL. */
async function starter(t: TestContext, path: string) {
  const { url, remove } = await testDatabase();
  t.after(remove);
  return () =>
    url === "memory:"
      ? Database.open(path)
      : Database.open(url, { file: path });
}
/** The same, open until the test ends. */
async function moved(t: TestContext, path: string) {
  const db = await (await starter(t, path))();
  t.after(() => db.close());
  return db;
}
/** What is stored for an organization, without its name and without the numbers that only say the order. */
const without = (db: Database, organization: string) =>
  rowsOf(db, organization).read(async (rows) => ({
    records: await rows.all(
      "SELECT id,kind,body FROM records WHERE organization=$1 ORDER BY changed",
    ),
    history: await rows.all(
      `SELECT id,version,actor,via,at,body FROM history
       WHERE organization=$1 ORDER BY id COLLATE "C",version`,
    ),
    receipts: await rows.all(
      `SELECT actor,key,digest,result FROM receipts
       WHERE organization=$1 ORDER BY actor COLLATE "C",key COLLATE "C"`,
    ),
    events: await rows.all(
      "SELECT id,actor,connection,action,at,trace FROM events WHERE organization=$1 ORDER BY id",
    ),
  }));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

test("released migrations never change", () => {
  // Databases have run these. Undo your change to the old step, and add a step at the end instead.
  assert.deepEqual(
    MIGRATIONS.map((step) => hash(step.replace(roleStep(ROLE), ""))),
    ["a2f6dbba62414907e51e7032b859ecdbd0a73555288a2e0b1b4625e63b0f3e01"],
  );
  assert.deepEqual(STEPS.map(hash), [
    "c3a0b43b51d0b28e9b5bc184a4bc1396bceb174f1ef5f4062c86631cfd943b9b",
    "5eb057d61812f204ba077f058e9532fb694e431af1ee973fd2482e9ea054f50e",
    "54710aa6199d5c45c07caa66b951ec71c1ec9c1ee89f55dc0f588cbb0a1eb205",
  ]);
});

test("a database that v0.2 bound becomes its organization's, and its linked people keep their work", async (t) => {
  const ids = JSON.parse(fixture("v0.2-bound.json"));
  const { path, before } = old(t, "v0.2-bound");
  const db = await moved(t, path);
  const { access, url } = await organizations(t, db);

  assert.deepEqual(await without(db, "org_team"), plain(before));
  assert.deepEqual(await without(db, LOCAL), {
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
  const db = await moved(t, path);
  assert.deepEqual(await without(db, LOCAL), plain(before));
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
  assert.equal(
    await membersOf(db, LOCAL, (members) => members.ofToken(token("alex"))),
    ids.alex,
  );
});

test("a database of v0.3 keeps every organization, the order of its lists, and goes on from there", async (t) => {
  const path = join(temporary(t), "crm.sqlite");
  const file = new DatabaseSync(path);
  file.exec(`${STEPS.join("")}PRAGMA user_version=3;`);
  const member = file.prepare(
    "INSERT INTO members VALUES(?,?,?,?,'editor',NULL,?)",
  );
  for (const [organization, id, person, active] of [
    ["org_a", "z", "usr_1", 1],
    ["org_a", "a", "usr_2", 0],
    ["org_b", "m", "usr_1", 1],
  ] as const)
    member.run(organization, id, person, `Name of ${id}`, active);
  const body = (id: string) =>
    JSON.stringify({ id, name: "Zoë \0 \ud83d {\"1\"}, '2'", version: 1 });
  // An edit replaced the row, so the oldest record can be the latest change.
  for (const id of ["one", "two", "three", "one"])
    file
      .prepare("INSERT OR REPLACE INTO records VALUES('org_a',?,'people',?)")
      .run(id, body(id));
  file.exec(`INSERT INTO events VALUES(41,'org_b','m','con','POST people','now',NULL);
    INSERT INTO receipts VALUES('org_b','m','with ' || char(0),'digest',NULL)`);
  file.close();

  const db = await moved(t, path);
  const people = (organization: string) =>
    membersOf(db, organization, (members) => members.list());
  assert.deepEqual(await people("org_a"), [
    { id: "z", name: "Name of z", role: "editor" },
    { id: "a", name: "Name of a", role: "editor", former: true },
  ]);
  assert.equal((await people("org_b")).length, 1);
  const { records } = await without(db, "org_a");
  assert.deepEqual(records, [
    { id: "two", kind: "people", body: body("two") },
    { id: "three", kind: "people", body: body("three") },
    { id: "one", kind: "people", body: body("one") },
  ]);
  const rows = rowsOf(db, "org_b");
  const key = await rows.read((rows) =>
    rows.get(
      "SELECT digest FROM receipts WHERE organization=$1 AND actor='m' AND key=$2",
      ["with \0"],
    ),
  );
  assert.deepEqual(key, { digest: "digest" });
  // New rows get numbers after the old ones.
  await rows.write((rows) =>
    rows.run(
      "INSERT INTO events(organization,actor,connection,action,at) VALUES($1,'m','con','x','now')",
    ),
  );
  assert.deepEqual(
    (await without(db, "org_b")).events.map(
      (event) => "id" in event && event.id,
    ),
    [41, 42],
  );
});

test("a file moves once and stays as it was, and what was written since is there", async (t) => {
  const { path } = old(t, "v0.2-bound");
  const file = hash(readFileSync(path));
  const start = await starter(t, path);
  const once = await start();
  const after = await without(once, "org_team");
  const { id } = await membersOf(once, LOCAL, (members) => members.add("New"));
  await once.close();
  const again = await start();
  assert.deepEqual(await without(again, "org_team"), after);
  const found = await membersOf(again, LOCAL, (members) => members.get(id));
  assert.equal(found?.name, "New");
  await again.close();
  assert.equal(hash(readFileSync(path)), file);
});

test("the commands move the file of an earlier version, and still find the data without it", (t) => {
  const { path } = old(t, "v0.1-local");
  const list = () => run("member", ["list"], { CRM_DB: path });
  assert.match(list().stdout, /Alex[\s\S]*Vera[\s\S]*Gone/);
  assert.ok(existsSync(`${path}.postgres`));
  rmSync(path);
  assert.match(list().stdout, /Alex[\s\S]*Vera[\s\S]*Gone/);
});

test("a newer file is refused", async (t) => {
  const { path } = old(t, "v0.2-bound");
  const newer = new DatabaseSync(path);
  newer.exec(`PRAGMA user_version=${STEPS.length + 1}`);
  newer.close();
  await assert.rejects(await starter(t, path), /Update CRM/);
});

test("a move that fails leaves the old file as it was, and the next start tries again", async (t) => {
  const { path, before } = old(t, "v0.2-bound");
  const change = (sql: string) => {
    const db = new DatabaseSync(path);
    db.exec(sql);
    db.close();
  };
  change("INSERT INTO records VALUES('x','people',NULL)");
  const file = hash(readFileSync(path));
  const start = await starter(t, path);
  await assert.rejects(start, /NOT NULL/);
  assert.equal(hash(readFileSync(path)), file);
  change("DELETE FROM records WHERE id='x'");
  const db = await start();
  t.after(() => db.close());
  assert.deepEqual(await without(db, "org_team"), plain(before));
});
