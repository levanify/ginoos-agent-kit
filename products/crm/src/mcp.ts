/** MCP over stdio, for one member of a CRM that runs without Agent Access. */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { callerOf } from "./actions.ts";
import { Crm } from "./crm.ts";
import { Database } from "./database.ts";
import { localDirectory } from "./directory.ts";
import { refuse } from "./errors.ts";
import { LOCAL, Members } from "./members.ts";
import { createMcp } from "./tools.ts";

process.umask(0o077);
// Only messages of MCP may go to the standard output.
console.log = console.error;
const db = await Database.fromSettings();
// The client went away, and all that it asked for is done.
process.once("beforeExit", () => db.close());
/** Asked for every request, because the token can be revoked while this runs. */
async function enter() {
  const token = process.env.CRM_TOKEN ?? "";
  const member = await db
    .of(LOCAL)
    .read((rows) => new Members(rows).ofToken(token));
  if (!member) refuse("unauthorized", "A valid CRM token is required");
  return new Crm(
    db,
    { organization: LOCAL, member, write: true, via: "mcp" },
    localDirectory,
  );
}
await enter();
await createMcp(callerOf(enter)).connect(new StdioServerTransport());
