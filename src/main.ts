import { serve } from "@hono/node-server";
import { gateway } from "./server.ts";

const timeline = process.env.KIT_TIMELINE_DB
  ? (await import("./monitor.ts")).monitor(
      process.env.KIT_TIMELINE_DB,
      JSON.parse(process.env.KIT_TIMELINE_KEYS ?? "{}"),
    )
  : undefined;
if (timeline) {
  timeline.prune();
  setInterval(() => timeline.prune(), 3600000).unref();
}
const route = gateway(
  process.env,
  timeline
    ? (entry) => {
        console.log(JSON.stringify({ ...entry, at: new Date().toISOString() }));
        try {
          timeline.log(entry);
        } catch {
          console.error("Agent Kit timeline write failed");
        }
      }
    : undefined,
);
const server = serve({
  overrideGlobalObjects: false,
  hostname: process.env.KIT_BIND ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 4600),
  fetch: (request) =>
    timeline && new URL(request.url).pathname.startsWith("/_kit/")
      ? timeline.handle(request)
      : route(request),
});
// An edit cut off halfway leaves its author unsure whether it was saved.
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    server.close(() => {
      timeline?.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 55_000).unref();
  });
