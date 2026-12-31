/** An empty database for one test: `memory:`, or a new one on the server in TEST_DATABASE_URL. */
import pg from "pg";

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
