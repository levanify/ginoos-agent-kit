/** The second lock: the rules on rows hold even for a query that forgets the organization. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { openDatabase, type Transaction } from "@agent-kit/database";
import { testDatabase } from "@agent-kit/database/testing";
import { Kanban, type Session } from "../dist/index.js";
import { MIGRATIONS, ROLE } from "../dist/schema.js";

const [ana, ben] = [
  { id: "a", name: "Ana" },
  { id: "b", name: "Ben" },
];
const session = (organization: string): Session => ({
  organization,
  actor: ana,
  members: [ana, ben],
  admin: false,
  write: true,
});
const change = (name: string) => ({
  project: "WEB",
  edits: [
    { type: "createProject" as const, name },
    { type: "create" as const, fields: { title: name, assignee: "b" } },
  ],
});

/** A place that the product and the test can open one after the other. */
async function place(t: TestContext) {
  const { url, remove } = await testDatabase();
  const folder = mkdtempSync(join(tmpdir(), "kanban-"));
  t.after(async () => {
    await remove();
    rmSync(folder, { recursive: true });
  });
  const where = url === "memory:" ? join(folder, "boards") : url;
  return {
    async kanban<T>(work: (db: Kanban) => Promise<T>) {
      const db = await Kanban.open(where);
      return work(db).finally(() => db.close());
    },
    async directly<T>(
      work: (db: Awaited<ReturnType<typeof openDatabase>>) => Promise<T>,
    ) {
      const db = await openDatabase({
        url: where,
        name: "kanban",
        migrations: MIGRATIONS,
      });
      return work(db).finally(() => db.close());
    },
  };
}
const TABLES =
  "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> 'schema_version' ORDER BY 1";

test("a query without the organization finds and changes nothing of others", async (t) => {
  const { kanban, directly } = await place(t);
  await kanban(async (db) => {
    for (const name of ["red", "blue"])
      await db.for(session(name)).commit(change(name));
  });
  await directly(async (db) => {
    const tables = (await db.all<{ name: string }>(TABLES)).map((x) => x.name);
    assert.deepEqual(tables, ["history", "inbox", "outcomes", "projects"]);
    const as = <T>(org: string, work: (sql: Transaction) => Promise<T>) =>
      db.transaction(work, {
        as: { role: ROLE, settings: { "app.org": org } },
      });
    const orgs = (sql: Transaction, table: string) =>
      sql.all(`SELECT DISTINCT org FROM ${table}`);
    for (const table of tables) {
      assert.equal((await db.all(`SELECT * FROM ${table}`)).length, 2, table);
      assert.deepEqual(
        await as("red", (sql) => orgs(sql, table)),
        [{ org: "red" }],
        table,
      );
      assert.deepEqual(await as("", (sql) => orgs(sql, table)), [], table);
      const count = await as("red", (sql) =>
        sql.run(`UPDATE ${table} SET org = org`),
      );
      assert.equal(count, 1, table);
      await assert.rejects(
        as("red", (sql) => sql.run(`UPDATE ${table} SET org = 'blue'`)),
        /row-level security/,
        table,
      );
    }
    for (const table of tables)
      assert.equal(
        await as("red", (sql) => sql.run(`DELETE FROM ${table}`)),
        1,
        table,
      );
    for (const table of tables)
      assert.deepEqual(
        await db.all(`SELECT org FROM ${table}`),
        [{ org: "blue" }],
        table,
      );
  });
});

test("everything that a workspace does is under these rules", async (t) => {
  const { kanban, directly } = await place(t);
  await kanban((db) => db.for(session("red")).commit(change("red")));
  // Without a rule that lets something through, the role sees nothing. The owner of the tables would see all.
  await directly(async (db) => {
    for (const { name } of await db.all<{ name: string }>(TABLES))
      await db.run(`DROP POLICY own ON ${name}`);
  });
  await kanban(async (db) => {
    const w = db.for({ ...session("red"), actor: ben });
    assert.deepEqual(await w.list(), []);
    assert.deepEqual(await w.search(), []);
    assert.deepEqual(await w.inbox(), []);
    assert.equal(await w.unread(), 0);
    assert.deepEqual(await w.markRead(9), { updated: 0 });
    for (const hidden of [
      () => w.get("WEB"),
      () => w.history("WEB"),
      () =>
        w.commit({
          project: "WEB",
          edits: [{ type: "deleteView", name: "x" }],
        }),
    ])
      await assert.rejects(hidden, { code: "missing" });
    assert.deepEqual(
      await w.concerns({
        project: "WEB",
        edits: [{ type: "comment", task: "WEB-1", body: "x" }],
      }),
      [],
    );
    await assert.rejects(w.commit(change("red")), /row-level security/);
  });
});
