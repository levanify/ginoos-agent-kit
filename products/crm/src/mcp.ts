import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcp } from "./tools.js";
import { Store, dbPath } from "./store.js";
process.umask(0o077);
const token = process.env.CRM_TOKEN ?? "";
const store = new Store(dbPath());
store.auth(token);
await createMcp(store, token).connect(new StdioServerTransport());
