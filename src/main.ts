import { serve } from "@hono/node-server";
import { gateway } from "./server.ts";

const kit = gateway(process.env);
const server = serve({
  overrideGlobalObjects: false,
  hostname: process.env.KIT_BIND ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 4600),
  fetch: kit.fetch,
});
// An edit cut off halfway leaves its author unsure whether it was saved.
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    server.close(() => void kit.recorded().finally(() => process.exit(0)));
    // Every call has ended by then. Who sent half a request, and nothing more, does not keep the reports from being sent.
    setTimeout(
      () => "closeAllConnections" in server && server.closeAllConnections(),
      30_000,
    ).unref();
    setTimeout(() => process.exit(1), 55_000).unref();
  });
