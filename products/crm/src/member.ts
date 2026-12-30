import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { Database, dbPath } from "./database.ts";
import { LOCAL, Members } from "./members.ts";

const usage = `Expected one of
  list
  role ID editor|viewer
  add NAME [editor|viewer]     only without Agent Access, like the next two
  rotate ID
  revoke ID
With --organization ID for an organization of Agent Access.`;

process.umask(0o077);
const {
  values: { organization = LOCAL },
  positionals: [command, subject, role],
} = parseArgs({
  allowPositionals: true,
  options: { organization: { type: "string" } },
});
// A misspelled path must not make a new database, except for the first member of all.
if (command !== "add" && !existsSync(dbPath()))
  throw Error(`There is no database at ${dbPath()}`);
const db = new Database(dbPath());
const members = new Members(db.of(organization));
const local = organization === LOCAL;
if (command === "list") console.table(members.list());
else if (command === "role" && subject && role) members.setRole(subject, role);
else if (command === "add" && subject && local)
  console.log(members.add(subject, role));
else if (command === "rotate" && subject && local)
  console.log(members.rotate(subject));
else if (command === "revoke" && subject && local) members.revoke(subject);
else throw Error(usage);
db.close();
