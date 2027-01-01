/** The end of a program with promises, such as the pilot of Agent Kit. A server that is told to stop is in server.test.ts. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { pretendPeople } from "@agent-access/client/testing";
import { application } from "../src/http.ts";
import { LOCAL } from "../src/session.ts";
import { crmOf, membersOf, place, rowsOf } from "./crew.ts";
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

test("a request that the end of the database leaves without an answer hears it, and the log has a line", async (t) => {
  const { env, use } = await place(t);
  const lines: string[] = [];
  t.mock.method(console, "error", (...said: unknown[]) => {
    lines.push(said.join(" "));
  });
  const origin = "http://crm.example";
  await use(async (db) => {
    const { token } = await membersOf(db, LOCAL, (all) => all.add("Alex"));
    const { fetch } = application(db, origin);
    const ask = async (path: string, method = "GET") => {
      const init = {
        ...{ method, body: method === "GET" ? null : '{"name":"Noor"}' },
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      };
      const answer = await fetch(new Request(`${origin}${path}`, init));
      return [answer.status, (await answer.json()).code];
    };
    assert.deepEqual(await ask("/v1/me"), [200, undefined]);
    // Somebody else holds the organization and never lets go, so this one cannot end.
    const began = Promise.withResolvers<void>();
    const held = rowsOf(db, LOCAL).write(() => {
      began.resolve();
      return new Promise<never>(() => {});
    });
    const stuck = assert.rejects(held);
    await began.promise;
    const cut = ask("/v1/people", "POST");
    const tool = {
      name: "crm_create_company",
      arguments: { key: "k", data: { name: "Noor" } },
    };
    const called = fetch(
      new Request(`${origin}/mcp`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          ...{ jsonrpc: "2.0", id: 7, method: "tools/call", params: tool },
        }),
      }),
    );
    await db.close();
    assert.deepEqual(await cut, [503, "stopped"]);
    const answer = await (await called).json();
    assert.match(JSON.stringify(answer), /It may have been saved/);
    // The built-in database has one connection. There the call is cut while it signs in, before its ID is read.
    if (env.DATABASE_URL)
      assert.deepEqual([answer.id, answer.result.isError], [7, true]);
    await stuck;
    assert.deepEqual(await ask("/v1/people/secret-id?q=secret"), [
      503,
      "closed",
    ]);
    assert.deepEqual(await ask("/secret"), [503, "closed"]);
  });
  // Each one that was cut, and the first that came too late.
  const told = lines.filter((line) => / was (cut|refused): /.test(line));
  assert.equal(told.length, 3, lines.join("\n"));
  const cuts = told.slice(0, 2).join("\n");
  assert.match(cuts, /POST \/v1\/\S+ was cut: /);
  assert.match(cuts, /POST \/mcp was cut: /);
  assert.match(told[2] ?? "", /GET \/v1\/:kind\/:id was refused: /);
  assert.doesNotMatch(lines.join(), /secret|Noor/);
});

test("a 503 of the program itself is not logged as the end of the database", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  const { use } = await place(t);
  const origin = "http://crm.example";
  const resource = `${origin}/mcp`;
  const people = pretendPeople({ origin, resource, scopes: ["read"] });
  people.handle = async () => new Response("Back at noon", { status: 503 });
  await use(async (db) => {
    const { fetch } = application(db, origin, people);
    const answer = await fetch(new Request(`${origin}/people`));
    assert.deepEqual(
      [answer.status, await answer.text()],
      [503, "Back at noon"],
    );
  });
  assert.equal(error.mock.callCount(), 0);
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
