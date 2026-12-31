#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { serve } from "@hono/node-server";
import { readPeople } from "@agent-access/client";
import { Kanban } from "./index.js";
import { application } from "./http.js";
import { seed } from "./demo.js";

const env = { ...process.env };
const port = Number(env.PORT || 4610);
const origin = new URL(env.ORIGIN || "http://localhost:" + port).origin;
const demo = process.argv.includes("--demo");
/** For who wants no server at all rather than one for a single person. */
if (
  env.KANBAN_MANAGED === "1" &&
  (!env.AGENT_ACCESS_ID ||
    !env.AGENT_ACCESS_URL ||
    !env.AGENT_ACCESS_SECRET ||
    demo)
)
  throw Error("Managed Kanban requires Agent Access");
if (
  !env.OWNER_KEY &&
  !Object.keys(env).some(
    (k) => k.startsWith("AGENT_ACCESS_") || k.startsWith("HOST_APP_"),
  )
) {
  env.OWNER_KEY = randomBytes(24).toString("base64url");
  console.log("Temporary owner key:", env.OWNER_KEY);
}
const people = readPeople(env, {
  origin,
  project: "kanban",
  resource: origin + "/mcp",
  scopes: ["read", "write"],
});
const pool = Number(env.DATABASE_POOL || 5);
if (!Number.isInteger(pool) || pool < 1)
  throw Error("DATABASE_POOL is a number of connections, such as 5");
const db = await Kanban.open(
  env.DATABASE_URL || env.KANBAN_DB || (demo ? "demo.sqlite" : "kanban.sqlite"),
  { pool, sqliteFile: env.SQLITE_FILE || undefined },
);
if (demo && people.kind === "me")
  await seed(
    db.for({
      actor: { id: "me", name: "Me" },
      organization: "home",
      write: true,
      admin: true,
      members: [{ id: "me", name: "Me" }],
    }),
  );
const app = application(db, people, origin);
const server = serve(
  { fetch: app.fetch, hostname: env.HOST || "127.0.0.1", port },
  () => console.log("Agent Kanban", origin),
);
/** Finishes what is under way, and tells Agent Access what agents did until now. */
async function stop() {
  const finished = new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  // The other half of a request may never come.
  await Promise.race([finished, setTimeout(3000, undefined, { ref: false })]);
  try {
    await people.recorded();
  } finally {
    if ("closeAllConnections" in server) server.closeAllConnections();
    await db.close();
  }
}
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());
