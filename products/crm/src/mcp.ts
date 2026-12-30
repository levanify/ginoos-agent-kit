/** MCP over stdio, for one member of a CRM that runs without Agent Access. */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { callerOf } from "./actions.ts";
import { Crm } from "./crm.ts";
import { Database, dbPath } from "./database.ts";
import { localDirectory } from "./directory.ts";
import { refuse } from "./errors.ts";
import { LOCAL, Members } from "./members.ts";
import { createMcp } from "./tools.ts";

process.umask(0o077);
const db = new Database(dbPath());
/** Asked for every request, because the token can be revoked while this runs. */
function enter() {
  const member = new Members(db.of(LOCAL)).ofToken(process.env.CRM_TOKEN ?? "");
  if (!member) refuse("unauthorized", "A valid CRM token is required");
  return new Crm(
    db,
    { organization: LOCAL, member, write: true, via: "mcp" },
    localDirectory,
  );
}
enter();
await createMcp(callerOf(enter)).connect(new StdioServerTransport());
