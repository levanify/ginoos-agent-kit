import { existsSync } from "node:fs";
import { readPeople } from "@agent-access/client";
import { bucketFrom } from "@agent-kit/database";
import { serve } from "@hono/node-server";
import { createVideo, peopleOf } from "./server.ts";

const port = Number(process.env.PORT ?? 4800);
const hostname = process.env.HOST ?? "127.0.0.1";
const options = peopleOf(process.env.ORIGIN ?? "http://localhost:" + port);
const people = readPeople(process.env, options);
const { DATABASE_URL, DATABASE, DATABASE_POOL, SQLITE_FILE } = process.env;
// Up to 0.3.0 it was the file video.sqlite. What was moved from there is in the folder beside it.
const before = ["data/video.sqlite.postgres", "data/video.sqlite"].find((path) => existsSync(path));
const { app, close } = await createVideo({
  origin: options.origin,
  people,
  database: DATABASE_URL || DATABASE || before || "data/video",
  pool: DATABASE_POOL ? Number(DATABASE_POOL) : undefined,
  sqliteFile: SQLITE_FILE || undefined,
  bucket: bucketFrom(process.env),
});
const server = serve({ fetch: app.fetch, port, hostname }, () => {
  console.log("Agent Video listening at " + options.origin);
});
async function stop() {
  // The other half of a request may never come, and a container is killed ten seconds after it is asked to end.
  setTimeout(() => "closeAllConnections" in server && server.closeAllConnections(), 3000).unref();
  await new Promise((resolve) => server.close(resolve));
  await close();
  // Agent Access still has to hear what agents did last.
  await people.recorded();
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void stop());
