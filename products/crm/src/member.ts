import { parseArgs } from "node:util";
import { Database } from "./database.ts";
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
const local = organization === LOCAL;
/** What to do, chosen before the database opens. It gives what there is to show. */
function choose(): (members: Members) => Promise<unknown> {
  if (command === "list") return (members) => members.list();
  if (command === "role" && subject && role)
    return (members) => members.setRole(subject, role);
  if (command === "add" && subject && local)
    return (members) => members.add(subject, role);
  if (command === "rotate" && subject && local)
    return (members) => members.rotate(subject);
  if (command === "revoke" && subject && local)
    return (members) => members.revoke(subject);
  console.error(usage);
  return process.exit(1);
}
const work = choose();
// Only the first member of all may make a new database.
const db = await Database.fromSettings({ create: command === "add" });
try {
  const result = await db
    .of(organization)
    .write((rows) => work(new Members(rows)));
  if (command === "list") console.table(result);
  else if (result !== undefined) console.log(result);
} finally {
  await db.close();
}
