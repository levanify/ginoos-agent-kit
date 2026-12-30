import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { readPeople } from "@agent-access/client";
import { serve } from "@hono/node-server";
import { createVideo, peopleOf } from "./server.ts";

const port = Number(process.env.PORT ?? 4800);
const hostname = process.env.HOST ?? "127.0.0.1";
const options = peopleOf(process.env.ORIGIN ?? "http://localhost:" + port);
const people = readPeople(process.env, options);
const database = process.env.DATABASE ?? "data/video.sqlite";
mkdirSync(dirname(database), { recursive: true });
const { app, close } = createVideo({ origin: options.origin, people, database });
const server = serve({ fetch: app.fetch, port, hostname }, () => {
  console.log("Agent Video listening at " + options.origin);
});
async function stop() {
  // The other half of a request may never come, and a container is killed ten seconds after it is asked to end.
  setTimeout(() => "closeAllConnections" in server && server.closeAllConnections(), 3000).unref();
  await new Promise((resolve) => server.close(resolve));
  close();
  // Agent Access still has to hear what agents did last.
  await people.recorded();
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void stop());
