import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "@agent-kit/database/effect";
import { must, until } from "@agent-kit/testing";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { Effect } from "effect";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { InBrain, inBrain } from "../src/core/db.js";
import { openDb, type Db, type Role } from "../src/index.js";
import { SearchInput } from "../src/index.js";
import { runOn } from "../src/promises.js";
import { toVector, wordNumber, wordPrefix, words } from "../src/rules/text.js";
import { MIGRATIONS } from "../src/schema.js";
import { newBrain, testDb } from "./helpers.js";
import { search } from "./inside.js";
import { hostedDatabase, run } from "./pooler.js";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
let db: Db;
beforeAll(async () => {
  db = await testDb();
  await db.admin.query(`insert into brains (id, name) values ($1, 'A'), ($2, 'B')`, [A, B]);
  await db.inBrain(A, (sql) =>
    sql.query(
      `insert into entities (brain_id, id, type, name) values ($1, 'e_1', 'person', 'Ann')`,
      [A],
    ),
  );
});
afterAll(() => db.close());

it("hides one brain from another even when a query forgets to filter", async () => {
  expect((await db.inBrain(A, (sql) => sql.query("select * from entities"))).count).toBe(1);
  expect((await db.inBrain(B, (sql) => sql.query("select * from entities"))).count).toBe(0);
});
it("refuses to write into another brain", async () => {
  await expect(
    db.inBrain(B, (sql) =>
      sql.query(
        `insert into entities (brain_id, id, type, name) values ($1, 'e_2', 'person', 'Bo')`,
        [A],
      ),
    ),
  ).rejects.toThrow(/row-level security/);
});
it("keeps whom a brain is shared with out of reach of work inside a brain", async () => {
  await expect(db.inBrain(A, (sql) => sql.query("select * from shares"))).rejects.toThrow(
    /permission denied/,
  );
});
it("lets one process open a folder, and recovers a lock left by one that was killed", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "brain-db-")), "data");
  const first = await openDb(dir);
  await expect(openDb(dir)).rejects.toThrow(/in use by another process/);
  await first.close();
  // The process number a restarted container gets again, and one that no longer exists.
  for (const pid of [process.pid, 99_999_999]) {
    await writeFile(join(dir, "agent-brain.lock"), String(pid));
    await (await openDb(dir)).close();
  }
}, 90_000);
it("refuses a folder that another container has open, where the server has the same process number", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "brain-db-")), "data");
  const first = await openDb(dir);
  vi.resetModules();
  const there = await import("../src/promises.js");
  try {
    await expect(there.openDb(dir).then((db) => db.close())).rejects.toThrow(
      /in use by another process/,
    );
  } finally {
    await first.close();
  }
  await (await there.openDb(dir)).close();
}, 90_000);
it("keeps what an older database holds searchable after an upgrade, but not replaced versions", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "brain-up-")), "data");
  const old = await PGlite.create(dir, { extensions: { vector } });
  await old.exec(
    `create table brain_schema_version (version int primary key, at timestamptz not null default now()); ${must(MIGRATIONS[0])}; insert into brain_schema_version (version) values (1)`,
  );
  await old.query(`insert into brains (id, slug, name) values ($1, 'a', 'A')`, [A]);
  for (const [id, text, replacedBy] of [
    ["s_2", "The crane permit is due in May. No permit, no crane, no permit.", null],
    ["s_1", "The crane permit is due in March.", "s_2"],
  ] as const) {
    await old.query(
      `insert into sources (brain_id, id, key, kind, title, at, text, text_hash, trust, replaced_by, version) values ($1, $2, 'k', 'document', 'Permit', now(), $3, $2, 2, $4, $5)`,
      [A, id, text, replacedBy, replacedBy ? 1 : 2],
    );
    const { vector: terms, length } = toVector(wordPrefix(A), text);
    if (!replacedBy)
      await old.query(
        `insert into passages (brain_id, source_id, n, id, heading, text, terms, length) values ($1, $2, 0, $3, '', $4, $5::tsvector, $6)`,
        [A, id, `${id}#0`, text, terms, length],
      );
  }
  await old.close();
  const now = await openDb(dir);
  const found = await now.inBrain(A, (sql) =>
    search(sql, SearchInput.parse({ query: "crane permit" }), null, null),
  );
  expect(found.passages.map((p) => p.sourceId)).toEqual(["s_2"]);
  // The migration counts words in SQL and feeding counts them in code. Both must write the same.
  const { rows } = await now.admin.query<{ n: number; c: number }>(
    "select unnest(words) as n, get_byte(counts, generate_subscripts(words, 1) - 1) as c from source_words",
  );
  expect(new Map(rows.map((r) => [r.n, r.c]))).toEqual(
    new Map(
      ["crane", "permit", "due", "may"].map((w) => [
        wordNumber(must(words(w)[0])),
        { crane: 2, permit: 3 }[w] ?? 1,
      ]),
    ),
  );
  await now.close();
}, 90_000);

const server = process.env.AGENT_BRAIN_TEST_DB;
/** Whether a server has a connection of this kind. */
async function isThere(url: string, which: string, value: unknown): Promise<boolean> {
  const client = new pg.Client(url);
  await client.connect();
  try {
    const { rowCount } = await client.query(`select 1 from pg_stat_activity where ${which}`, [
      value,
    ]);
    return rowCount === 1;
  } finally {
    await client.end();
  }
}
it.runIf(server)(
  "a connection that is lost in the middle of the work fails that work only",
  async () => {
    const work = db.inBrain(A, async (sql) => {
      const { pid } = must(
        (await sql.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0],
      );
      await run(must(server), `select pg_terminate_backend(${pid})`);
      // An 'error' event that nobody listens to would end the process here, and the tests with it.
      await until(async () => !(await isThere(must(server), "pid = $1", pid)));
      return sql.query("select 1");
    });
    await expect(work).rejects.toThrow();
    expect((await db.inBrain(A, (sql) => sql.query("select * from entities"))).count).toBe(1);
  },
);
it("is for programs what it was: rows of any type, roles that may be changed, and an error once it is closed", async () => {
  const own = await openDb("memory:", {
    snapshot: new Blob([new Uint8Array(await readFile(inject("snapshot")))]),
  });
  const rows = async <T>(text: string): Promise<T[]> => (await own.admin.query<T>(text)).rows;
  expect(await rows<{ n: number }>("select 1 as n")).toEqual([{ n: 1 }]);
  const { brain } = await newBrain(own);
  const roles: Role[] = brain.sharing().roles;
  expect(roles.reverse()).toEqual(["owner", "editor", "viewer"]);
  await own.close();
  await expect(brain.overview()).rejects.toThrow(new Error("This is closed already."));
});
it.runIf(server)(
  "waits for a free connection for as long as others need theirs, since a model may be paid for already",
  async () => {
    const few = await hostedDatabase(must(server));
    const db = await openDb(few.url, { pool: 1 });
    try {
      const busy = db.admin.query("select pg_sleep(11)");
      await until(() => isThere(few.url, "query = $1 and state = 'active'", "select pg_sleep(11)"));
      const alone = runOn(
        db,
        Effect.flatMap(Database, (d) => d.one("select 1 as n")),
      );
      const together = runOn(
        db,
        inBrain(
          A,
          InBrain.use((sql) => sql.one("select 2 as n")),
        ),
      );
      const byItself = db.inBrain(
        A,
        async (sql) => (await sql.query<{ n: number }>("select 3 as n")).rows[0],
      );
      expect(await Promise.all([alone, together, byItself])).toEqual([
        { n: 1 },
        { n: 2 },
        { n: 3 },
      ]);
      await busy;
    } finally {
      await db.close();
      await few.close();
    }
  },
  40_000,
);
// Every test that uses `testDb` runs like this on a server. These are the parts that need more than one of something.
describe.runIf(server)("hosted: a login that only owns its database, behind a pooler", () => {
  it("lets several copies start at once, also where another database of the server made the role already", async () => {
    const databases = [await hostedDatabase(must(server)), await hostedDatabase(must(server))];
    try {
      const copies = await Promise.all(
        databases.flatMap(({ url }) => [url, url, url, url]).map((url) => openDb(url)),
      );
      for (const db of copies) {
        expect(
          (await db.admin.query("select version from brain_schema_version order by 1")).rows,
        ).toEqual(MIGRATIONS.map((_, i) => ({ version: i + 1 })));
        expect(
          (
            await db.admin.query(
              "select rolsuper, rolbypassrls from pg_roles where rolname = current_user",
            )
          ).rows,
        ).toEqual([{ rolsuper: false, rolbypassrls: false }]);
        expect(
          await db.inBrain(
            A,
            async (sql) =>
              (await sql.query("select current_user as who, count(*)::int as n from claims")).rows,
          ),
        ).toEqual([{ who: "agent_brain_app", n: 0 }]);
        await db.close();
      }
    } finally {
      for (const d of databases) await d.close();
    }
  });

  it("starts with a second login once that may use the role", async () => {
    const d = await hostedDatabase(must(server));
    const login = `${new URL(d.direct).pathname.slice(1)}_login`;
    try {
      await (await openDb(d.url)).close();
      await run(
        must(server),
        `create role ${login} login createrole password 'test'`,
        `create database ${login} owner ${login}`,
      );
      const theirs = Object.assign(new URL(d.direct), {
        pathname: `/${login}`,
        username: login,
      }).href;
      await run(
        Object.assign(new URL(must(server)), { pathname: `/${login}` }).href,
        "create extension vector",
      );
      await expect(openDb(theirs)).rejects.toThrow(
        'permission denied to grant role "agent_brain_app"',
      );
      // As the README says.
      await run(must(server), `grant agent_brain_app to ${login} with admin option`);
      const db = await openDb(theirs);
      expect(
        await db.inBrain(A, async (sql) => (await sql.query("select current_user as who")).rows),
      ).toEqual([{ who: "agent_brain_app" }]);
      await db.close();
    } finally {
      await d.close();
      await run(
        must(server),
        `drop database if exists ${login} with (force)`,
        `drop role if exists ${login}`,
      );
    }
  });

  it("opens five connections at most, or as many as it is told", async () => {
    const d = await hostedDatabase(must(server));
    try {
      for (const pool of [undefined, 2]) {
        const db = await openDb(d.direct, { pool });
        const connections = await Promise.all(
          Array.from({ length: 12 }, () =>
            db.inBrain(
              A,
              async (sql) =>
                must(
                  (
                    await sql.query<{ pid: number }>(
                      "select pg_backend_pid() as pid, pg_sleep(0.05)",
                    )
                  ).rows[0],
                ).pid,
            ),
          ),
        );
        expect(new Set(connections).size).toBe(pool ?? 5);
        await db.close();
      }
    } finally {
      await d.close();
    }
  });

  it("would be stopped by the pooler of these tests if it needed a session", async () => {
    const d = await hostedDatabase(must(server));
    const ask = async (query: string | pg.QueryConfig, options: pg.ClientConfig = {}) => {
      const client = new pg.Client({ connectionString: d.url, ...options });
      client.on("error", () => {});
      try {
        await client.connect();
        return (await client.query<{ a: string }>(query)).rows;
      } finally {
        await client.end().catch(() => {});
      }
    };
    try {
      expect(await ask({ text: "select $1::text as a", values: ["yes"] })).toEqual([{ a: "yes" }]);
      for (const query of [
        "listen news",
        `set lock_timeout = '1s'`,
        "select pg_advisory_lock(1)",
        `select set_config('app.brain_id', '1', false)`,
        { name: "kept", text: "select 1" },
      ]) {
        await expect(ask(query), JSON.stringify(query)).rejects.toThrow(/pooler refuses/);
      }
      await expect(ask("select 1", { statement_timeout: 1000 })).rejects.toThrow(
        /unsupported startup parameter/,
      );
    } finally {
      await d.close();
    }
  });
});
