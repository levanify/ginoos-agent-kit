/** The commands of package.json, run as somebody runs them on the server. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Database as Open } from "@agent-kit/database/effect";
import { Effect } from "effect";
import { Database } from "../src/database.ts";
import { LOCAL } from "../src/session.ts";
import {
  crmOf,
  type Members,
  membersOf,
  place,
  rowsOf,
  temporary,
} from "./crew.ts";
import { run } from "./shell.ts";

const tokenIn = (text: string) =>
  /token: '([0-9a-f]{64})'/.exec(text)?.[1] ?? "";

test("members are added, listed, changed, rotated and revoked on the server", async (t) => {
  const { env, folder, server, use } = await place(t);
  const member = (...args: string[]) => run("member", args, env);
  const inside = <T>(work: (members: Members) => Promise<T>) =>
    use((db) => membersOf(db, LOCAL, work));
  if (!server) {
    const missing = member("list");
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /There is no database at/);
    assert.ok(!existsSync(folder));
  }

  const added = member("add", "Sales assistant");
  assert.equal(added.status, 0, added.stderr);
  member("add", "Observer", "viewer");
  const [assistant, observer] = await inside((members) => members.list());
  assert.deepEqual(
    [assistant?.name, assistant?.role],
    ["Sales assistant", "editor"],
  );
  assert.deepEqual([observer?.name, observer?.role], ["Observer", "viewer"]);
  const id = assistant?.id ?? "";
  const ofToken = (token: string) =>
    inside((members) => members.ofToken(token));
  const now = () => inside((members) => members.get(id));
  const old = tokenIn(added.stdout);
  assert.equal(await ofToken(old), id);
  assert.match(
    member("list").stdout,
    /Sales assistant.*editor[\s\S]*Observer.*viewer/,
  );

  member("role", id, "viewer");
  assert.equal((await now())?.role, "viewer");
  assert.notEqual(member("role", id, "owner").status, 0);

  const rotated = /[0-9a-f]{64}/.exec(member("rotate", id).stdout)?.[0] ?? "";
  assert.deepEqual(
    [await ofToken(old), await ofToken(rotated)],
    [undefined, id],
  );

  assert.equal(member("revoke", id).status, 0);
  assert.equal(await ofToken(rotated), undefined);
  assert.equal((await now())?.former, true);

  // With Agent Access, who belongs to an organization is not decided here.
  for (const args of [
    ["add", "X"],
    ["rotate", id],
    ["revoke", id],
    ["unknown"],
  ]) {
    const refused = member("--organization", "org_team", ...args);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /Expected one of/);
  }
  assert.notEqual(member("role", "nobody", "viewer").status, 0);
});

test("a backup of the built-in database holds everything, starts a new one, and overwrites nothing", async (t) => {
  const folder = temporary(t);
  const env = { CRM_DB: join(folder, "crm") };
  const copy = join(folder, "copy.tar");
  const { stdout } = run("member", ["add", "Alex"], env);
  const made = run("backup", [copy], env);
  assert.equal(made.stdout, `Verified backup: ${copy}\n`, made.stderr);

  const restored = join(folder, "restored");
  mkdirSync(restored);
  execFileSync("tar", ["-xf", copy, "-C", restored]);
  const db = await Database.open(restored);
  t.after(() => db.close());
  const member = await membersOf(db, LOCAL, (members) =>
    members.ofToken(tokenIn(stdout)),
  );
  assert.ok(member);

  assert.notEqual(run("backup", [copy], env).status, 0);
  assert.notEqual(run("backup", [], env).status, 0);
  // While a server has it, a second process would destroy it.
  const busy = run("backup", [`${copy}.2`], { CRM_DB: restored });
  assert.match(busy.stderr, /is in use by another process/);
});

test("a database on a server is copied with the tools of Postgres", async (t) => {
  const { env, server } = await place(t);
  if (!server) return t.skip("Needs a server");
  const refused = run("backup", [join(temporary(t), "copy.tar")], env);
  assert.match(refused.stderr, /Use pg_dump/);
});

test("old linked tasks are found and restricted on the server", async (t) => {
  const { env, use } = await place(t);
  const { member } = await use((db) =>
    membersOf(db, LOCAL, async (members) => ({
      member: (await members.add("Alex")).id,
    })),
  );
  const withCrm = <T>(work: (crm: ReturnType<typeof crmOf>) => Promise<T>) =>
    use((db) => work(crmOf(db, LOCAL, member)));
  const { followUpId = "" } = await withCrm((crm) =>
    crm.create("interactions", {
      name: "Intro",
      channel: "Call",
      occurredAt: "2026-05-01T09:00:00Z",
      followUp: { name: "Send deck", due: "2026-05-03" },
    }),
  );
  const isPrivate = async () =>
    (await withCrm((crm) => crm.get("tasks", followUpId))).private;
  const privacy = (...args: string[]) => run("privacy", args, env);
  assert.match(privacy("review").stdout, new RegExp(followUpId));
  assert.doesNotMatch(
    privacy("--organization", "org_team", "review").stdout,
    new RegExp(followUpId),
  );
  assert.notEqual(privacy("restrict", followUpId, "7").status, 0);
  assert.equal(await isPrivate(), undefined);
  assert.equal(privacy("restrict", followUpId, "1").status, 0);
  assert.equal(await isPrivate(), true);
  assert.doesNotMatch(privacy("review").stdout, new RegExp(followUpId));
  assert.notEqual(privacy().status, 0);
});

test("a restricted task is hidden with its history, once, and only in its own organization", async (t) => {
  const { env, use } = await place(t);
  const day = { occurredAt: "2026-05-01T09:00:00Z", channel: "Call" };
  const followUp = { name: "Send deck", due: "2026-05-03" };
  const made = await use(async (db) => {
    const add = (name: string) =>
      membersOf(db, LOCAL, async (members) => (await members.add(name)).id);
    const [alex, pat] = [await add("Alex"), await add("Pat")];
    const as = (member: string) => crmOf(db, LOCAL, member);
    const crm = as(alex);
    const { followUpId: open = "" } = await crm.create(
      "interactions",
      { name: "Open", ...day, followUp },
      "first",
    );
    const { followUpId: closed = "" } = await crm.create("interactions", {
      ...{ name: "Closed", ...day, private: true, followUp },
    });
    const { id: alone } = await crm.create("tasks", followUp);
    // Pat has it now, and would go on seeing it.
    await crm.update(
      "tasks",
      open,
      { version: 1, changes: { ownerId: pat } },
      "second",
    );
    const other = await crm.create("companies", { name: "Lumen" }, "third");
    return { alex, pat, open, closed, alone, other };
  });
  const privacy = (...args: string[]) => run("privacy", args, env);
  const { stdout } = privacy("review");
  assert.ok(stdout.includes(made.open));
  assert.ok(!stdout.includes(made.closed) && !stdout.includes(made.alone));
  assert.ok(!stdout.includes("Send deck"), "It tells no text of a person");
  for (const [args, says] of [
    [["restrict", "none", "1"], "Unknown task"],
    [["restrict", made.alone, "1"], "Expected a non-private linked task"],
    [["restrict", made.closed, "1"], "Expected a non-private linked task"],
    [["restrict", made.open], "Version changed. Review the task again."],
    [["restrict", made.open, "1"], "Version changed. Review the task again."],
    [
      ["--organization", "org_team", "restrict", made.open, "2"],
      "Unknown task",
    ],
    [["restrict"], "Expected one of\n  review\n  restrict TASK_ID VERSION"],
    [["forget", made.open], "With --organization ID for an organization of"],
  ] as const) {
    const refused = privacy(...args);
    assert.equal(refused.status, 1, args.join(" "));
    assert.ok(refused.stderr.includes(says), refused.stderr);
  }
  const done = privacy("restrict", made.open, "2");
  assert.equal(
    done.stdout,
    `Restricted linked task to its creator: ${made.open}\n`,
  );
  assert.match(privacy("restrict", made.open, "3").stderr, /non-private/);

  await use(async (db) => {
    const as = (member: string) => crmOf(db, LOCAL, member);
    const [alex, pat] = [as(made.alex), as(made.pat)];
    const hidden = { code: "not_found" };
    await assert.rejects(pat.get("tasks", made.open), hidden);
    await assert.rejects(pat.history("tasks", made.open), hidden);
    await assert.rejects(pat.context("tasks", made.open), hidden);
    assert.equal((await pat.list("tasks", {})).items.length, 1);
    const task = await alex.get("tasks", made.open);
    assert.deepEqual(
      [task.private, task.ownerId, task.version],
      [true, made.alex, 3],
    );
    // The answer that held the task is gone, and its key stays taken. Others stay, also the one that only names it.
    const withdrawn = { code: "key_withdrawn", status: 409 };
    const edit = { version: 1, changes: { ownerId: made.pat } };
    await assert.rejects(
      alex.update("tasks", made.open, edit, "second"),
      withdrawn,
    );
    await assert.rejects(
      alex.create("companies", { name: "Something else" }, "second"),
      withdrawn,
    );
    const first = await alex.create(
      "interactions",
      { name: "Open", ...day, followUp },
      "first",
    );
    assert.equal(first.followUpId, made.open);
    assert.deepEqual(
      await alex.create("companies", { name: "Lumen" }, "third"),
      made.other,
    );
    const text = JSON.stringify(
      await rowsOf(db, LOCAL).read((rows) =>
        rows.all("SELECT result FROM receipts WHERE organization=$1"),
      ),
    );
    assert.ok(!text.includes(`"id":"${made.open}"`), text);
    assert.ok(text.includes("null"));
  });
});

test("a token is shown only when it is saved", async (t) => {
  const { env, use } = await place(t);
  const member = (...args: string[]) => run("member", args, env);
  const old = tokenIn(member("add", "Alex").stdout);
  const ofToken = (token: string) =>
    use((db) => membersOf(db, LOCAL, (members) => members.ofToken(token)));
  const id = (await ofToken(old)) ?? "";
  assert.ok(id);
  // Every statement works, and the commit does not.
  const refuse = [
    `CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql
     AS $$ BEGIN RAISE EXCEPTION 'The commit fails'; END $$`,
    `CREATE CONSTRAINT TRIGGER refuse AFTER INSERT OR UPDATE ON members
     DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION refuse()`,
  ];
  await use((db) =>
    db.run(
      Effect.flatMap(Open, ({ run }) =>
        Effect.forEach(refuse, (sql) => run(sql), { concurrency: 1 }),
      ),
    ),
  );
  for (const args of [
    ["rotate", id],
    ["add", "Pat"],
  ]) {
    const { status, stdout } = member(...args);
    assert.notEqual(status, 0);
    assert.equal(stdout, "");
  }
  assert.equal(await ofToken(old), id);
  assert.doesNotMatch(member("list").stdout, /Pat/);
});

test("a backup keeps every record, its history and receipts, and only its owner can read the file", async (t) => {
  const folder = temporary(t);
  const env = { CRM_DB: join(folder, "crm") };
  const copy = join(folder, "copy.tar");
  const { stdout } = run("member", ["add", "Alex"], env);
  const read = async (path: string) => {
    const db = await Database.open(path);
    try {
      const token = tokenIn(stdout);
      const found = await membersOf(db, LOCAL, (all) => all.ofToken(token));
      assert.ok(found);
      const crm = crmOf(db, LOCAL, found);
      const made = await crm.create("companies", { name: "Lumen" }, "once");
      await crm.update(
        "companies",
        made.id,
        { version: 1, changes: { sector: "Energy" } },
        "twice",
      );
      return {
        made,
        rows: await rowsOf(db, LOCAL).read(async (rows) => ({
          members: await rows.all(
            "SELECT * FROM members WHERE organization=$1 ORDER BY id",
          ),
          records: await rows.all(
            "SELECT * FROM records WHERE organization=$1 ORDER BY id",
          ),
          history: await rows.all(
            "SELECT * FROM history WHERE organization=$1 ORDER BY id, version",
          ),
          receipts: await rows.all(
            "SELECT * FROM receipts WHERE organization=$1 ORDER BY key",
          ),
        })),
      };
    } finally {
      await db.close();
    }
  };
  const before = await read(env.CRM_DB);
  assert.deepEqual(
    Object.values(before.rows).map((rows) => rows.length),
    [1, 1, 2, 2],
  );
  assert.equal(run("backup", [copy], env).status, 0);
  assert.equal(statSync(copy).mode & 0o777, 0o600);
  const bytes = readFileSync(copy);
  const again = run("backup", [copy], env);
  assert.equal(again.status, 1);
  assert.ok(readFileSync(copy).equals(bytes), "The first copy stays as it is");
  assert.match(run("backup", [], env).stderr, /Pass a new file path/);
  const lost = run("backup", [join(folder, "x.tar")], {
    CRM_DB: join(folder, "none"),
  });
  assert.match(lost.stderr, /There is no database at /);
  const restored = join(folder, "restored");
  mkdirSync(restored);
  execFileSync("tar", ["-xf", copy, "-C", restored]);
  assert.deepEqual(await read(restored), before);
});
