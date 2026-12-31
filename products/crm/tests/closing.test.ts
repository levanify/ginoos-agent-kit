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

test("closing the database waits for every request that began", async (t) => {
  const { use } = await place(t);
  const origin = "http://crm.example";
  const token = await use(async (db) => {
    const add = await membersOf(db, LOCAL, (members) => members.add("Alex"));
    const { fetch } = application(db, origin);
    const headers = {
      Authorization: `Bearer ${add.token}`,
      "Content-Type": "application/json",
    };
    const ask = (path: string, init?: RequestInit) =>
      fetch(new Request(`${origin}${path}`, { ...init, headers }));
    // From here on the handler is there, so a request begins when it is sent.
    assert.equal((await ask("/v1/me")).status, 200);
    const saves = NAMES.map((name) =>
      ask("/v1/companies", { method: "POST", body: JSON.stringify({ name }) }),
    );
    await db.close();
    const statuses = (await Promise.all(saves)).map(({ status }) => status);
    assert.deepEqual(statuses, [200, 200, 200]);
    return add.token;
  });
  const names = await use(async (db) => {
    const { fetch } = application(db, origin);
    const headers = { Authorization: `Bearer ${token}` };
    const asked = new Request(`${origin}/v1/companies`, { headers });
    return sorted((await (await fetch(asked)).json()).items);
  });
  assert.deepEqual(names, NAMES);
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
