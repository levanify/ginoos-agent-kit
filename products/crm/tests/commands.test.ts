/** The commands of package.json, run as somebody runs them on the server. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Crm } from "../src/crm.ts";
import { Database } from "../src/database.ts";
import { localDirectory } from "../src/directory.ts";
import { LOCAL, type Members } from "../src/members.ts";
import { membersOf, place, temporary } from "./crew.ts";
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
  const withCrm = <T>(work: (crm: Crm) => Promise<T>) =>
    use((db) =>
      work(
        new Crm(
          db,
          { organization: LOCAL, member, write: true, via: "api" },
          localDirectory,
        ),
      ),
    );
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
