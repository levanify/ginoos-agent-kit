/**
 * How the hosted service reaches its database: as a login that only owns it, through a pooler in transaction mode such
 * as PgBouncer. Each transaction gets another connection to the server, and what needs the same one again is refused.
 */

import { randomBytes } from "node:crypto";
import { pooled } from "@miso-agent-stack/testing";
import pg from "pg";

/** A new database on the server at `admin`, reached as the hosted service does. */
export async function hostedDatabase(
  admin: string,
): Promise<{ url: string; direct: string; close: () => Promise<void> }> {
  const [name, login] = [`brain_test_${randomBytes(6).toString("hex")}`, "agent_brain_test"];
  await run(
    admin,
    // Logins belong to the whole server, and other tests may make this one at the same moment.
    // The setting is for tests/stock.ts, which puts rows back without their triggers. A product has no use for it.
    `do $$ begin create role ${login} login createrole password 'test'; grant set on parameter session_replication_role to ${login}; exception when duplicate_object or unique_violation then null; end $$`,
    // Somebody else may have made the role for rules on rows, when the tests of another version ran here.
    `do $$ begin if exists (select 1 from pg_roles where rolname = 'agent_brain_app') then grant agent_brain_app to ${login} with admin option; end if; end $$`,
    `create database ${name} owner ${login}`,
  );
  // pgvector lets only a superuser do this, so whoever makes the database does it.
  await run(
    Object.assign(new URL(admin), { pathname: `/${name}` }).href,
    "create extension vector",
  );
  const direct = Object.assign(new URL(admin), {
    pathname: `/${name}`,
    username: login,
    password: "test",
  }).href;
  const closing: (() => unknown)[] = [];
  const url = await pooled({ after: (close) => closing.push(close) }, direct);
  return {
    url,
    direct,
    close: async () => {
      for (const close of closing) await close();
      await run(admin, `drop database ${name} with (force)`);
    },
  };
}
export async function run(url: string, ...statements: string[]): Promise<void> {
  const client = new pg.Client(url);
  await client.connect();
  try {
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
}
