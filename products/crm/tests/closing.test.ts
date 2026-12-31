/** The end of a program with promises, such as the pilot of Agent Kit. A server that is told to stop is in server.test.ts. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { application } from "../src/http.ts";
import { LOCAL } from "../src/session.ts";
import { crmOf, membersOf, place } from "./crew.ts";
import { clean } from "./shell.ts";

const NAMES = ["One", "Three", "Two"];
const sorted = (records: { name: string }[]) =>
  records.map(({ name }) => name).sort();

test("closing the database waits for every change that began, and takes no new one", async (t) => {
  const { use } = await place(t);
  let id = "";
  await use(async (db) => {
    ({ id } = await membersOf(db, LOCAL, (members) => members.add("Alex")));
    const crm = crmOf(db, LOCAL, id);
    const saves = NAMES.map((name) => crm.create("companies", { name }));
    const closed = db.close();
    await assert.rejects(crm.create("companies", { name: "Late" }));
    assert.deepEqual(sorted(await Promise.all(saves)), NAMES);
    await closed;
  });
  const { items } = await use((db) =>
    crmOf(db, LOCAL, id).list("companies", {}),
  );
  assert.deepEqual(sorted(items), NAMES);
});

for (const isFirst of [true, false])
  test(`closing the database waits for ${isFirst ? "the first requests of all" : "every request that began"}`, async (t) => {
    const { use } = await place(t);
    const origin = "http://crm.example";
    const headers = { "Content-Type": "application/json", Authorization: "" };
    await use(async (db) => {
      const { token } = await membersOf(db, LOCAL, (all) => all.add("Alex"));
      headers.Authorization = `Bearer ${token}`;
      const { fetch } = application(db, origin);
      const ask = (path: string, init?: RequestInit) =>
        fetch(new Request(`${origin}/v1/${path}`, { ...init, headers }));
      if (!isFirst) assert.equal((await ask("me")).status, 200);
      const save = (name: string) =>
        ask("companies", { method: "POST", body: JSON.stringify({ name }) });
      // All in one moment: nothing waits between the requests and the end.
      const saves = NAMES.map(save);
      const closed = db.close();
      const statuses = (await Promise.all(saves)).map(({ status }) => status);
      assert.deepEqual(statuses, [200, 200, 200]);
      await closed;
    });
    await use(async (db) => {
      const { fetch } = application(db, origin);
      const asked = new Request(`${origin}/v1/companies`, { headers });
      const { items } = await (await fetch(asked)).json();
      assert.deepEqual(sorted(items), NAMES);
    });
  });

test("a program that never closes its database ends when its work is done", async (t) => {
  const { env, folder } = await place(t);
  const url = env.DATABASE_URL ?? folder;
  const at = new URL("../src/database.ts", import.meta.url).href;
  const { status, signal, stdout, stderr } = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `const { Database } = await import(${JSON.stringify(at)});
       await Database.open(${JSON.stringify(url)});
       console.log("open");`,
    ],
    { env: clean, encoding: "utf8", timeout: 60_000 },
  );
  assert.deepEqual([status, signal, stdout], [0, null, "open\n"], stderr);
});
