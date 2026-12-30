import { readPeople } from "@agent-access/client";
import { serve } from "@hono/node-server";
import { product, projectAt } from "./product.ts";
import { createServer } from "./server.ts";

const { PORT, HOST, ORIGIN, DATABASE } = process.env;
const port = Number(PORT || product.port);
const project = projectAt(ORIGIN || `http://localhost:${port}`);
const { app, close } = createServer({
  origin: project.origin,
  people: readPeople(process.env, project),
  database: DATABASE || `data/${product.handle}.sqlite`,
});
const server = serve({ fetch: app.fetch, port, hostname: HOST || "127.0.0.1" }, () =>
  console.log(`${product.title} is at ${project.origin}`),
);
// Answers what was asked before, and takes nothing new.
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    server.close(() => void close());
    // Who sent half a request, and nothing more, does not hold it up.
    setTimeout(() => "closeAllConnections" in server && server.closeAllConnections(), 5_000).unref();
  });
