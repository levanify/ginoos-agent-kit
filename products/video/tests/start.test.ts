/** `pnpm start`, as an operator runs it: a process with settings, a port and a database file. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { connect, createServer } from "node:net";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createClient } from "../src/client.ts";
import { actor, folder, has } from "./support.ts";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  server.close();
  await once(server, "close");
  if (!address || typeof address === "string") throw Error("No port");
  return address.port;
}

/** Runs the command until `stop`, which asks it to end as a container does and gives its exit code. */
async function start(t: TestContext, settings: Record<string, string>) {
  const port = await freePort();
  const origin = "http://127.0.0.1:" + port;
  const { PATH = "" } = process.env;
  const child = spawn(process.execPath, [main], {
    env: { PATH, PORT: String(port), ORIGIN: origin, ...settings },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => child.kill("SIGKILL"));
  const [said] = await Promise.race([once(child.stdout, "data"), once(child, "exit")]);
  assert.match(String(said), /listening/);
  const stop = async () => {
    const ended = once(child, "exit");
    child.kill("SIGTERM");
    return (await ended)[0];
  };
  return { origin, stop };
}

/** What Video asks Agent Access: who an agent is. It keeps what it hears about their actions. */
async function agentAccess(t: TestContext) {
  const heard: unknown[] = [];
  const agent = actor("Alice");
  const server = serve({
    ...{ hostname: "127.0.0.1", port: 0 },
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/v1/agent") return Response.json(agent);
      if (pathname !== "/v1/record") return new Response(null, { status: 404 });
      // Slower than the server needs to close, which shows that the command waits for it.
      await new Promise((resolve) => setTimeout(resolve, 300));
      heard.push(...(await request.json()).actions);
      return Response.json({});
    },
  });
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No port");
  return { heard, url: "http://127.0.0.1:" + address.port };
}

test("the server keeps its projects between runs, and tells Agent Access what agents did before it ends", async (t) => {
  const { heard, url } = await agentAccess(t);
  const settings = {
    ...{ AGENT_ACCESS_URL: url, AGENT_ACCESS_ID: "video", AGENT_ACCESS_SECRET: "secret" },
    DATABASE: join(folder(t), "new", "video.sqlite"),
  };
  const first = await start(t, settings);
  assert.equal((await fetch(first.origin + "/healthz")).status, 200);
  const made = await createClient({ origin: first.origin, token: "token" }).create({ title: "Kept" });
  assert.equal(await first.stop(), 0);
  assert.ok(existsSync(settings.DATABASE));
  has(heard, [{ action: "create_video", outcome: "ok", item: made.id }]);

  const second = await start(t, settings);
  const kept = await createClient({ origin: second.origin, token: "token" }).read(made.id);
  assert.deepEqual(kept, made);
  // The rest of this request never comes. A container is killed ten seconds after it is asked to end.
  const half = connect(Number(new URL(second.origin).port), "127.0.0.1").on("error", () => {});
  t.after(() => half.destroy());
  await once(half, "connect");
  half.write("POST /mcp HTTP/1.1\r\nHost: localhost\r\nContent-");
  // An answer to what came later: the half was read.
  assert.equal((await fetch(second.origin + "/healthz")).status, 200);
  const asked = performance.now();
  assert.equal(await second.stop(), 0);
  assert.ok(performance.now() - asked < 8000);
  assert.equal(heard.length, 2);
});

test("the server does not start without a way to know who somebody is", async (t) => {
  const child = spawn(process.execPath, [main], {
    env: {
      PATH: process.env.PATH,
      PORT: String(await freePort()),
      DATABASE: join(folder(t), "video.sqlite"),
    },
    stdio: "ignore",
  });
  t.after(() => child.kill("SIGKILL"));
  assert.notEqual((await once(child, "exit"))[0], 0);
});
