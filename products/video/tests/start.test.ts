/** `pnpm start`, as an operator runs it: a process with settings, a port and a database file. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { atEnd, freePort, listening } from "@agent-kit/testing";
import { type TestContext, test } from "vitest";
import { z } from "zod";
import { createClient } from "../src/client.ts";
import { actor, database, folder, has } from "./support.ts";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));

/** Runs the command until `stop`, which asks it to end as a container does and gives its exit code. */
async function start(t: TestContext, settings: Record<string, string>, cwd = folder(t)) {
  const port = await freePort();
  const origin = "http://127.0.0.1:" + port;
  const { PATH = "" } = process.env;
  const child = spawn(process.execPath, [main], {
    env: { PATH, PORT: String(port), ORIGIN: origin, ...settings },
    ...{ cwd, stdio: ["ignore", "pipe", "inherit"] },
  });
  atEnd(t, () => child.kill("SIGKILL"));
  let said = "";
  child.stdout.on("data", (text) => {
    said += text;
  });
  while (!said.includes("listening")) {
    const [ended] = await Promise.race([once(child.stdout, "data"), once(child, "exit")]);
    assert.ok(ended !== null && typeof ended !== "number", "It ended: " + said);
  }
  /** With `patience`, it is killed after so many milliseconds, as a container is, and has no exit code then. */
  const stop = async (patience?: number) => {
    const ended = once(child, "exit");
    child.kill("SIGTERM");
    const kill = patience && setTimeout(() => child.kill("SIGKILL"), patience);
    const [code] = await ended;
    clearTimeout(kill);
    return code;
  };
  return { origin, stop };
}
/** Waits until nobody can connect there any more, so the server has heard that it has to stop. */
async function closed(origin: string) {
  for (;;) {
    const socket = connect(Number(new URL(origin).port), "127.0.0.1");
    const isOpen = await once(socket, "connect").then(
      () => true,
      () => false,
    );
    socket.destroy();
    if (!isOpen) return;
    await new Promise(setImmediate);
  }
}

/** What Video asks Agent Access: who an agent is. It keeps what it hears about their actions, after `ready`. */
async function agentAccess(t: TestContext, ready: Promise<unknown> = Promise.resolve()) {
  const heard: unknown[] = [];
  const agent = actor("Alice");
  const url = await listening(t, async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/v1/agent") return Response.json(agent);
    if (pathname !== "/v1/record") return new Response(null, { status: 404 });
    await ready;
    heard.push(...z.object({ actions: z.array(z.unknown()) }).parse(await request.json()).actions);
    return Response.json({});
  });
  const access = {
    AGENT_ACCESS_URL: url,
    ...{ AGENT_ACCESS_ID: "video", AGENT_ACCESS_SECRET: "secret" },
  };
  return { heard, access };
}

/** The settings for a new database: this folder, or one on the server in TEST_DATABASE_URL. */
async function place(t: TestContext, path: string): Promise<Record<string, string>> {
  const url = await database(t);
  return url === "memory:" ? { DATABASE: path } : { DATABASE_URL: url, DATABASE_POOL: "2" };
}

test("the server keeps its projects between runs, and tells Agent Access what agents did before it ends", async (t) => {
  const ready = Promise.withResolvers<void>();
  const { heard, access } = await agentAccess(t, ready.promise);
  const settings = {
    ...access,
    ...(await place(t, join(folder(t), "new", "video"))),
  };
  const first = await start(t, settings);
  assert.equal((await fetch(first.origin + "/healthz")).status, 200);
  const made = await createClient({ origin: first.origin, token: "token" }).create({
    title: "Kept",
  });
  let hasEnded = false;
  const stopped = first.stop().finally(() => (hasEnded = true));
  await closed(first.origin);
  // A command that does not wait for Agent Access would be gone in this time.
  for (let i = 0; i < 100 && !hasEnded; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(hasEnded, false, "It ended before Agent Access had answered");
  ready.resolve();
  assert.equal(await stopped, 0);
  has(heard, [{ action: "create_video", outcome: "ok", item: made.id }]);

  const second = await start(t, settings);
  const kept = await createClient({ origin: second.origin, token: "token" }).read(made.id);
  assert.deepEqual(kept, made);
  // The rest of this request never comes.
  const half = connect(Number(new URL(second.origin).port), "127.0.0.1").on("error", () => {});
  atEnd(t, () => half.destroy());
  await once(half, "connect");
  half.write("POST /mcp HTTP/1.1\r\nHost: localhost\r\nContent-");
  // An answer to what came later: the half was read.
  assert.equal((await fetch(second.origin + "/healthz")).status, 200);
  assert.equal(await second.stop(8000), 0, "A container is killed after ten seconds");
  assert.equal(heard.length, 2);
});

test("saves that are under way when the server is asked to stop are answered and kept", async (t) => {
  const { access } = await agentAccess(t);
  const settings = { ...access, ...(await place(t, join(folder(t), "video"))) };
  const first = await start(t, settings);
  const titles = ["One", "Three", "Two"];
  const saves = titles.map((title) => {
    const save = request(`${first.origin}/v1/videos`, {
      ...{ method: "POST", agent: false, headers: { authorization: "Bearer token" } },
    });
    const answer = once(save, "response").then(([response]) => response.resume().statusCode);
    const body = JSON.stringify({ title });
    save.write(body.slice(0, 5));
    return { answer, finish: () => save.end(body.slice(5)) };
  });
  // An answer to what came later: the first halves were read.
  assert.equal((await fetch(first.origin + "/healthz")).status, 200);
  const stopped = first.stop();
  await closed(first.origin);
  for (const { finish } of saves) finish();
  assert.deepEqual(await Promise.all(saves.map(({ answer }) => answer)), [200, 200, 200]);
  assert.equal(await stopped, 0);
  const second = await start(t, settings);
  const kept = await createClient({ origin: second.origin, token: "token" }).list();
  assert.deepEqual(kept.map(({ title }) => title).sort(), titles);
  assert.equal(await second.stop(), 0);
});

test("a new version takes over what an earlier one left in its usual place", async (t) => {
  const { access } = await agentAccess(t);
  const cwd = folder(t);
  mkdirSync(join(cwd, "data"));
  const file = join(cwd, "data", "video.sqlite");
  const old = new DatabaseSync(file);
  old.exec(readFileSync(new URL("fixtures/before-steps.sql", import.meta.url), "utf8"));
  old.exec("UPDATE shares SET principal='member:studio:alice' WHERE role='owner'");
  old.close();
  const { DATABASE_URL } = await place(t, "");
  const settings = { ...access, ...(DATABASE_URL && { DATABASE_URL, SQLITE_FILE: file }) };
  for (const isFirst of [true, false]) {
    const { origin, stop } = await start(t, settings, cwd);
    const sdk = createClient({ origin, token: "token" });
    has(await sdk.list(), [{ title: "Before steps" }]);
    assert.equal(await stop(), 0);
    // Once it is moved, the built-in database needs the old file no more.
    if (isFirst && !DATABASE_URL) rmSync(file);
  }
});

test("a server that is asked to stop does not wait for a film that somebody waits for", async (t) => {
  const { access } = await agentAccess(t);
  const { PRODUCER_HEADLESS_SHELL_PATH = "" } = process.env;
  const settings = {
    ...access,
    ...(await place(t, join(folder(t), "video"))),
    PRODUCER_HEADLESS_SHELL_PATH,
  };
  const first = await start(t, settings);
  const sdk = createClient({ origin: first.origin, token: "token" });
  const { id } = await sdk.create({ title: "Long", scenes: [{ shape: "knot", seconds: 60 }] });
  const waiting = sdk.render(id, 1).then(
    () => "a film",
    () => "none",
  );
  while ((await sdk.status(id)).status !== "rendering")
    await new Promise((done) => setTimeout(done, 20));
  assert.equal(await first.stop(), 0);
  assert.equal(await waiting, "none");
  const second = await start(t, settings);
  const { status } = await createClient({ origin: second.origin, token: "token" }).status(id);
  assert.equal(status, "failed", "It was noted before the server ended");
  assert.equal(await second.stop(), 0);
});

test("the server does not start without a way to know who somebody is", async (t) => {
  const child = spawn(process.execPath, [main], {
    env: {
      PATH: process.env.PATH,
      PORT: String(await freePort()),
      DATABASE: "memory:",
    },
    stdio: "ignore",
  });
  atEnd(t, () => child.kill("SIGKILL"));
  assert.notEqual((await once(child, "exit"))[0], 0);
});
