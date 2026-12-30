/** The commands of package.json, run as somebody runs them on the server. */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Crm } from "../src/crm.ts";
import { Database } from "../src/database.ts";
import { localDirectory } from "../src/directory.ts";
import { LOCAL, Members } from "../src/members.ts";
import { temporary } from "./crew.ts";
import { run } from "./shell.ts";

const tokenIn = (text: string) =>
  /token: '([0-9a-f]{64})'/.exec(text)?.[1] ?? "";
const open = <T>(path: string, work: (members: Members, db: Database) => T) => {
  const db = new Database(path);
  try {
    return work(new Members(db.of(LOCAL)), db);
  } finally {
    db.close();
  }
};

test("members are added, listed, changed, rotated and revoked on the server", (t) => {
  const CRM_DB = join(temporary(t), "crm.sqlite");
  const member = (...args: string[]) => run("member", args, { CRM_DB });
  const missing = member("list");
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /There is no database at/);
  assert.ok(!existsSync(CRM_DB));

  const added = member("add", "Sales assistant");
  assert.equal(added.status, 0, added.stderr);
  member("add", "Observer", "viewer");
  const [assistant, observer] = open(CRM_DB, (members) => members.list());
  assert.deepEqual(
    [assistant?.name, assistant?.role],
    ["Sales assistant", "editor"],
  );
  assert.deepEqual([observer?.name, observer?.role], ["Observer", "viewer"]);
  const id = assistant?.id ?? "";
  const old = tokenIn(added.stdout);
  assert.equal(
    open(CRM_DB, (members) => members.ofToken(old)),
    id,
  );
  assert.match(
    member("list").stdout,
    /Sales assistant.*editor[\s\S]*Observer.*viewer/,
  );

  member("role", id, "viewer");
  assert.equal(open(CRM_DB, (members) => members.get(id))?.role, "viewer");
  assert.notEqual(member("role", id, "owner").status, 0);

  const rotated = /[0-9a-f]{64}/.exec(member("rotate", id).stdout)?.[0] ?? "";
  const ofToken = (token: string) =>
    open(CRM_DB, (members) => members.ofToken(token));
  assert.deepEqual([ofToken(old), ofToken(rotated)], [undefined, id]);

  assert.equal(member("revoke", id).status, 0);
  assert.equal(ofToken(rotated), undefined);
  assert.equal(open(CRM_DB, (members) => members.get(id))?.former, true);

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

test("a backup is made while CRM is used, holds everything, and overwrites nothing", (t) => {
  const folder = temporary(t);
  const CRM_DB = join(folder, "crm.sqlite");
  const copy = join(folder, "copy.sqlite");
  const db = new Database(CRM_DB);
  t.after(() => db.close());
  const { id } = new Members(db.of(LOCAL)).add("Alex");
  const { status, stdout } = run("backup", [copy], { CRM_DB });
  assert.deepEqual([status, stdout], [0, `Verified backup: ${copy}\n`]);
  assert.equal(open(copy, (members) => members.get(id))?.name, "Alex");
  assert.notEqual(run("backup", [copy], { CRM_DB }).status, 0);
  assert.notEqual(run("backup", [], { CRM_DB }).status, 0);
});

test("old linked tasks are found and restricted on the server", async (t) => {
  const CRM_DB = join(temporary(t), "crm.sqlite");
  const db = new Database(CRM_DB);
  const { id: member } = new Members(db.of(LOCAL)).add("Alex");
  const crm = new Crm(
    db,
    { organization: LOCAL, member, write: true, via: "api" },
    localDirectory,
  );
  const { followUpId = "" } = await crm.create("interactions", {
    name: "Intro",
    channel: "Call",
    occurredAt: "2026-05-01T09:00:00Z",
    followUp: { name: "Send deck", due: "2026-05-03" },
  });
  const privacy = (...args: string[]) => run("privacy", args, { CRM_DB });
  assert.match(privacy("review").stdout, new RegExp(followUpId));
  assert.doesNotMatch(
    privacy("--organization", "org_team", "review").stdout,
    new RegExp(followUpId),
  );
  assert.notEqual(privacy("restrict", followUpId, "7").status, 0);
  assert.equal(crm.get("tasks", followUpId).private, undefined);
  assert.equal(privacy("restrict", followUpId, "1").status, 0);
  assert.equal(crm.get("tasks", followUpId).private, true);
  assert.doesNotMatch(privacy("review").stdout, new RegExp(followUpId));
  assert.notEqual(privacy().status, 0);
  db.close();
});
