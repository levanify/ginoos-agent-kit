/** What can happen while a request is under way: whoever asked loses their right, or the answer of the database is lost. */
import { testDatabase } from "@miso-agent-stack/database/testing";
import { expect, test } from "vitest";
import { crew } from "./crew.ts";
import { createTables, type Settings } from "./index.ts";
import { openStore } from "./store.ts";
import { closing } from "./test-server.ts";

const origin = "http://localhost:4500";
type Transaction = Settings["database"]["transaction"];

/** A base with a deleted tea and a workflow. `around` is what each transaction goes through from then on. */
async function setUp() {
  const { url, remove } = await testDatabase();
  closing.push(remove);
  const db = await openStore({ url }),
    team = crew(origin),
    ann = team.join("ann");
  let around: ((save: () => Promise<unknown>) => Promise<unknown>) | undefined;
  const transaction: Transaction = async (work, options) => {
    const save = () => db.transaction(work, options);
    return around === undefined ? await save() : ((await around(save)) as ReturnType<typeof save>);
  };
  const tables = createTables({
    database: { ...db, transaction },
    ...{ origin, people: team.people },
  });
  closing.push(() => tables.close());
  const ask = async (method: string, path: string, body?: object) => {
    const response = await tables.app.request(`/api/bases${path}`, {
      method,
      headers: { Cookie: ann.cookie, Origin: origin, "Content-Type": "application/json" },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: response.status, said: await response.json() };
  };
  const made = async (edits: readonly object[]) => {
    const { id } = (await ask("POST", "", { title: "Teas" })).said;
    for (const [at, edit] of edits.entries())
      await ask("POST", `/${id}/changes`, {
        ...{ changeId: `change-${at}`, baseRevision: at, session: "session-1", says: "Edit" },
        edits: [edit],
      });
    return `/${id}`;
  };
  const fields = [{ id: "f_1", name: "Name", kind: "text" }];
  const base = await made([
    { edit: "addTable", id: "t_1", name: "Teas", fields },
    { edit: "addRecords", table: "Teas", records: [{ id: "r_1", values: { Name: "Sencha" } }] },
    { edit: "deleteRecords", table: "Teas", records: ["r_1"] },
    { edit: "addRecords", table: "Teas", records: [{ id: "r_2", values: { Name: "Assam" } }] },
    {
      ...{ edit: "addWorkflow", id: "w_1", table: "Teas", name: "Delivery", when: "webhook" },
      steps: [{ kind: "add", table: "Teas", values: { Name: "Assam" } }],
    },
    {
      ...{ edit: "addWorkflow", id: "w_2", table: "Teas", name: "Count", when: "pressed" },
      steps: [{ kind: "add", table: "Teas", values: { Name: "Counted" } }],
    },
  ]);
  return {
    ...{ ask, base, made },
    during: (next: typeof around) => {
      around = next;
    },
    /** Takes everything from everybody, as soon as the next transaction is about to begin. */
    loseNext: () => {
      around = async (save) => {
        around = undefined;
        await db.run("DELETE FROM shares");
        return await save();
      };
    },
  };
}

test.for([
  ["copies a base", "POST", "/duplicate", { title: "Mine" }],
  ["makes a webhook", "POST", "/webhooks", { workflow: "w_1" }],
  ["presses a button", "POST", "/press", { workflow: "w_2", records: ["r_2"] }],
  ["watches a record", "POST", "/watch", { table: "Teas", record: "r_2", on: true }],
  ["removes a link", "DELETE", "/links/:link", undefined],
  ["looks into the trash", "GET", "/trash", undefined],
  ["reads the history of a record", "GET", "/tables/t_1/records/r_1/history", undefined],
] as const)("who %s and lost the right meanwhile is refused", async ([, method, path, body]) => {
  const { ask, base, loseNext } = await setUp(),
    { views } = (await ask("GET", base)).said.base.tables.t_1,
    shown = { table: "t_1", view: Object.keys(views)[0] },
    link = await ask("POST", `${base}/links`, shown);
  expect(link.status).toBe(200);
  loseNext();
  expect(await ask(method, base + path.replace(":link", link.said.id), body)).toMatchObject({
    status: 404,
    said: { refused: "not_there" },
  });
});

test("who updates a synced table hears that the database broke off, and not that they asked for something wrong", async () => {
  const { ask, base, made, during } = await setUp(),
    shelf = await made([]),
    { views } = (await ask("GET", base)).said.base.tables.t_1,
    view = { base: base.slice(1), table: "t_1", view: Object.keys(views)[0] },
    { table } = (await ask("POST", `${shelf}/syncs`, { name: "Filled", view })).said;
  during(async (save) => {
    await save();
    throw Object.assign(new Error("connect"), { code: "ECONNRESET" });
  });
  expect(await ask("POST", `${shelf}/syncs/${table}/update`, {})).toMatchObject({
    status: 503,
    said: { refused: "unavailable" },
  });
});
