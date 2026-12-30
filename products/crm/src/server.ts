import { readAccessSettings, readPeople } from "@agent-access/client";
import { serve } from "@hono/node-server";
import { Database, dbPath } from "./database.ts";
import { seed } from "./demo.ts";
import { application } from "./http.ts";
import { LOCAL, Members } from "./members.ts";

process.umask(0o077);
const { env } = process;
const demo = process.argv.includes("--demo");
const port = Number(env.PORT ?? 4620);
const origin = env.CRM_ORIGIN ?? `http://localhost:${port}`;
if (
  new URL(origin).origin !== origin ||
  !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin)
)
  throw Error(
    "Set CRM_ORIGIN to a secure address without a path, such as https://crm.example.com",
  );
const people = readAccessSettings(env)
  ? readPeople(env, {
      project: "crm",
      origin,
      resource: `${origin}/mcp`,
      scopes: ["read", "write"],
    })
  : undefined;
if (people && demo)
  throw Error("The demo runs without Agent Access. Remove its settings.");

const db = new Database(demo ? ":memory:" : dbPath());
const members = new Members(db.of(LOCAL));
let link = "";
if (!people && !members.list().length) {
  const { id, token } = members.add(
    env.CRM_NAME ?? "Alex Morgan",
    "editor",
    demo ? undefined : env.CRM_TOKEN,
  );
  if (demo) await seed(db, id);
  if (demo || !env.CRM_TOKEN)
    link = `${origin}/#token=${encodeURIComponent(token)}`;
}
const app = application(db, origin, people);
const server = serve(
  { fetch: app.fetch, port, hostname: env.HOST ?? "127.0.0.1" },
  () => {
    const once = `\nSave this private sign-in link. Shown once.\n${link}`;
    console.log(`Agent CRM   ${origin}${link && once}`);
  },
);
/** Ends what is running, and tells Agent Access the rest of what agents did. */
const stop = () => {
  server.close(async () => {
    await people?.recorded();
    db.close();
    process.exit();
  });
  // The other half of a request may never come.
  setTimeout(() => {
    if ("closeAllConnections" in server) server.closeAllConnections();
  }, 3000);
};
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
