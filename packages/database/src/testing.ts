/** An empty database for one test: `memory:`, or a new one on the server in TEST_DATABASE_URL. And one that fails. */
import pg from "pg";
import type { Driver, Open } from "./driver.ts";
import { between } from "./faults.ts";

export interface TestDatabase {
  url: string;
  remove(): Promise<void>;
}

/** Signs in as a login without special rights, as a product does when it is hosted. */
export async function testDatabase(admin = process.env.TEST_DATABASE_URL): Promise<TestDatabase> {
  if (!admin) return { url: "memory:", remove: async () => {} };
  const name = `test_${crypto.randomUUID().replaceAll("-", "")}`;
  await run(admin, [
    // Logins belong to the whole server, and other tests may make this one at the same moment.
    `DO $$ BEGIN CREATE ROLE agent_kit_test LOGIN CREATEROLE PASSWORD 'test'; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END $$`,
    `CREATE DATABASE ${name} OWNER agent_kit_test`,
  ]);
  const url = new URL(admin);
  url.username = "agent_kit_test";
  url.password = "test";
  url.pathname = `/${name}`;
  return {
    url: url.href,
    remove: () => run(admin, [`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`]),
  };
}

async function run(url: string, statements: string[]): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
}

/** The `t` of a test, of Node or of Vitest. */
export type Ending = NodeEnding | VitestEnding;
interface NodeEnding {
  after(work: () => unknown): unknown;
}
interface VitestEnding {
  onTestFinished(work: () => unknown): unknown;
}
export interface Failing {
  /** `before` if not given: the statement never arrives. `after`: it is done, and only the answer gets lost. */
  readonly when?: "before" | "after";
  /** Which of the statements that match, from 1. The first if not given. */
  readonly nth?: number;
}
interface Fault {
  readonly pattern: RegExp;
  readonly when: "before" | "after";
  /** How many that match come before it. */
  left: number;
}
const faults = new Set<Fault>();
/** In the words of `pg`. */
const lost = () => new Error("Connection terminated unexpectedly");

/**
 * The connection to the database breaks once, at the first statement that matches, in every database that this process
 * has opened: `failOnce(t, /INSERT INTO notes/)`. `BEGIN` and `COMMIT` count too, so `failOnce(t, /^COMMIT$/, { when:
 * "after" })` saves everything and says that it did not. If no statement matches, the test fails.
 */
export function failOnce(
  t: Ending,
  pattern: RegExp,
  { when = "before", nth = 1 }: Failing = {},
): void {
  const fault: Fault = { pattern, when, left: nth - 1 };
  faults.add(fault);
  const check = () => {
    if (faults.delete(fault))
      throw new Error(`No statement matched ${pattern}, so the database never failed.`);
  };
  if ("after" in t) t.after(check);
  else t.onTestFinished(check);
}
function faultAt(text: string): Fault["when"] | undefined {
  for (const fault of faults) {
    if (!fault.pattern.test(text)) continue;
    fault.left -= 1;
    if (fault.left >= 0) continue;
    faults.delete(fault);
    return fault.when;
  }
  return undefined;
}
async function disturbed<A>(text: string, ask: () => Promise<A>, breaks = async () => {}) {
  const when = faultAt(text);
  if (when === undefined) return ask();
  if (when === "after") await ask();
  await breaks();
  throw lost();
}

/** A transaction whose connection has gone is over, as on a server: nothing of it is saved, and every statement fails. */
function disturbedOpen(open: Open): Open {
  let isGone = false;
  const breaks = async () => {
    isGone = true;
    await open.rollback();
  };
  const ask = <A>(text: string, work: () => Promise<A>) =>
    isGone ? Promise.reject(lost()) : disturbed(text, work, breaks);
  return {
    query: (text, values, wait) => ask(text, () => open.query(text, values, wait)),
    script: (text) => ask(text, () => open.script(text)),
    commit: () => ask("COMMIT", () => open.commit()),
    rollback: () => open.rollback(),
  };
}
const disturb = (driver: Driver): Driver => {
  const begin: Driver["begin"] = (wait) =>
    disturbed("BEGIN", async () => disturbedOpen(await driver.begin(wait)));
  return {
    longest: driver.longest,
    query: (text, values, wait) => disturbed(text, () => driver.query(text, values, wait)),
    script: (text) => disturbed(text, () => driver.script(text)),
    begin,
    async transaction(work) {
      // The usual way, as long as nothing is to fail.
      if (faults.size === 0) return driver.transaction(work);
      const open = await begin();
      let result: Awaited<ReturnType<typeof work>>;
      try {
        result = await work(open);
      } catch (error) {
        await open.rollback();
        throw error;
      }
      await open.commit();
      return result;
    },
    copy: () => driver.copy(),
    close: () => driver.close(),
  };
};
between.wrap = disturb;
