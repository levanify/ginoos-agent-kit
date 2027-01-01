/** The command as somebody runs it: a process of its own, with its settings, a file and real requests. */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { testDatabase } from "@agent-kit/database/testing";
import { atEnd } from "@agent-kit/testing";
import { type TestContext, test } from "vitest";
import { create, project } from "./support.ts";

const command = fileURLToPath(new URL("../dist/server.js", import.meta.url));
const OWNER_KEY = "a-long-key-for-a-test";
type Settings = Record<string, string>;

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  return String(port);
}
function folder(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), "kanban-"));
  atEnd(t, () => rmSync(path, { recursive: true, force: true }));
  return path;
}
/** Starts it, and gives its first line of output and a way to stop it. */
async function start(t: TestContext, cwd: string, settings: Settings, ...args: string[]) {
  const PORT = settings.PORT ?? (await freePort());
  const child: ChildProcess = spawn(process.execPath, [command, ...args], {
    cwd,
    env: { PATH: process.env.PATH, PORT, ...settings },
  });
  atEnd(t, () => child.kill("SIGKILL"));
  const ended = once(child, "exit");
  let said = "";
  child.stderr?.on("data", (data) => (said += data));
  await new Promise<void>((resolve) => {
    child.stdout?.on("data", (data) => {
      said += data;
      if (said.includes("Agent Kanban http")) resolve();
    });
    void ended.then(() => resolve());
  });
  const origin = "http://localhost:" + PORT;
  return {
    origin,
    ended,
    said: () => said,
    async stop() {
      child.kill("SIGTERM");
      return (await ended)[0];
    },
    post: (path: string, body: object, headers: Settings) =>
      fetch(origin + path, {
        method: "POST",
        headers: {
          origin,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...headers,
        },
        body: JSON.stringify(body),
      }),
  };
}
type Running = Awaited<ReturnType<typeof start>>;
async function signIn({ origin }: Running, key: string) {
  const response = await fetch(origin + "/access/signin", {
    method: "POST",
    headers: { origin },
    body: new URLSearchParams({ key }),
    redirect: "manual",
  });
  const [cookie = ""] = (response.headers.get("set-cookie") ?? "").split(";");
  return { cookie };
}

test("the command serves one person with a key, and keeps their work", async (t) => {
  const cwd = folder(t);
  const { url, remove } = await testDatabase();
  atEnd(t, remove);
  const place: Settings =
    url === "memory:" ? { KANBAN_DB: "work" } : { DATABASE_URL: url, DATABASE_POOL: "2" };
  const settings = { OWNER_KEY, ...place };
  const first = await start(t, cwd, settings);
  const ask = await fetch(first.origin, { redirect: "manual" });
  assert.equal(ask.status, 303);
  assert.match(ask.headers.get("location") ?? "", /^\/access\/signin/);
  assert.deepEqual(await signIn(first, "another-long-key"), { cookie: "" });
  const cookie = await signIn(first, OWNER_KEY);
  const health = await fetch(first.origin + "/healthz");
  assert.equal(health.status, 200);
  const page = await fetch(first.origin, { headers: cookie });
  assert.match(await page.text(), /<title>/);
  const me = await (await first.post("/api/me", {}, cookie)).json();
  assert.equal(me.connecting.address, first.origin + "/mcp");
  const agent = { authorization: "Bearer " + me.connecting.key };
  const params = { name: "commit", arguments: create("me") };
  const message = { jsonrpc: "2.0", id: 1, method: "tools/call", params };
  const done = await (await first.post("/mcp", message, agent)).json();
  assert.equal(done.result.structuredContent.revision, 1);
  assert.equal(await first.stop(), 0);

  const second = await start(t, cwd, settings);
  const read = await second.post("/api/project", { project }, agent);
  assert.equal((await read.json()).tasks[0].title, "First");
  assert.equal(await second.stop(), 0);
  assert.equal(existsSync(join(cwd, "work")), url === "memory:");
});

test("the command ends although somebody sent only half a request", async (t) => {
  const running = await start(t, folder(t), { OWNER_KEY });
  const { hostname, port } = new URL(running.origin);
  const visitor = connect(Number(port), hostname);
  atEnd(t, () => visitor.destroy());
  visitor.on("error", () => {});
  await once(visitor, "connect");
  visitor.write("GET /style.css HTTP/1.1\r\n");
  // The server answers this one, so by now it has read the half request too.
  await fetch(running.origin);
  const late = new Promise((resolve) => {
    setTimeout(resolve, 15_000, "late").unref();
  });
  assert.equal(await Promise.race([running.stop(), late]), 0);
});

test("the command with --demo has a board to look at, also the second time", async (t) => {
  const cwd = folder(t);
  for (const expected of [1, 1]) {
    const demo = await start(t, cwd, {}, "--demo");
    const [, key = ""] = /Temporary owner key: (\S+)/.exec(demo.said()) ?? [];
    const cookie = await signIn(demo, key);
    const board = await demo.post("/api/project", { project: "BETA" }, cookie);
    const { name, tasks, revision } = await board.json();
    assert.equal(name, "Product launch");
    assert(tasks.length > 5);
    assert.equal(revision, expected);
    assert.equal(await demo.stop(), 0);
  }
  assert(existsSync(join(cwd, "demo.sqlite")));
});

test("the command says which setting it cannot use", async (t) => {
  const settings = { OWNER_KEY, DATABASE_POOL: "many" };
  const { ended, said } = await start(t, folder(t), settings);
  assert.notEqual((await ended)[0], 0);
  assert.match(said(), /DATABASE_POOL: It is a number/);
});

test("a setting that is empty is one that is not set, as in a .env file that nobody filled in", async (t) => {
  const empty = Object.fromEntries(
    [
      "AGENT_ACCESS_URL",
      "AGENT_ACCESS_ID",
      "AGENT_ACCESS_SECRET",
      "DATABASE_URL",
      "DATABASE_POOL",
      "KANBAN_MANAGED",
      "ORIGIN",
      "HOST",
      "OWNER_KEY",
      "SQLITE_FILE",
    ].map((name) => [name, ""]),
  );
  const cwd = folder(t);
  const alone = await start(t, cwd, { ...empty, KANBAN_DB: "work" });
  const [, key = ""] = /Temporary owner key: (\S+)/.exec(alone.said()) ?? [];
  assert(key, alone.said());
  // It is not open to somebody without the key.
  const ask = await fetch(alone.origin, { redirect: "manual" });
  assert.equal(ask.status, 303);
  const page = await fetch(alone.origin, { headers: await signIn(alone, key) });
  assert.equal(page.status, 200);
  assert(existsSync(join(cwd, "work")));
  assert.equal(await alone.stop(), 0);
  // One of them alone is still a mistake.
  const half = { ...empty, AGENT_ACCESS_URL: "http://127.0.0.1:1" };
  const { ended, said } = await start(t, cwd, half);
  assert.notEqual((await ended)[0], 0, said());
});

test("the command does not start open when it should be managed", async (t) => {
  const cwd = folder(t);
  for (const settings of [
    { KANBAN_MANAGED: "1", OWNER_KEY },
    { AGENT_ACCESS_URL: "http://127.0.0.1:1" },
  ]) {
    const { ended, said } = await start(t, cwd, settings);
    assert.doesNotMatch(said(), /Agent Kanban http/, "It is open");
    assert.notEqual((await ended)[0], 0, said());
    assert.match(said(), /Agent Access|AGENT_ACCESS/);
  }
});

test("the command tells Agent Access what agents did before it ends", async (t) => {
  const org = "org_1";
  const person = { id: "usr_1", name: "Anna", email: "", confirmed: true };
  const rules = { shareOutside: false, sharePublicly: false };
  const identity = {
    person,
    organizations: [{ id: org, name: "Team", role: "member", rules }],
    principals: [`organization:${org}`, `member:${org}:${person.id}`],
    signedOutAt: null,
  };
  const recorded: { action: string; outcome: string }[] = [];
  const answers: Record<string, (input: never) => unknown> = {
    agent: () => ({
      ...identity,
      agent: { id: "con_1", name: "Planner" },
      organization: org,
      scopes: ["read", "write"],
    }),
    members: ({ principals }: { principals: string[] }) =>
      principals.map((principal) => ({
        principal,
        people: [person],
        more: false,
      })),
    record: ({ actions }: { actions: typeof recorded }) => {
      recorded.push(...actions);
      return {};
    },
  };
  const access = createServer((request, response) => {
    let body = "";
    request.on("data", (data) => (body += data));
    request.on("end", () => {
      const operation = request.url?.replace("/v1/", "") ?? "";
      const answer = answers[operation]?.(JSON.parse(body) as never);
      // Slow enough that the server has to wait for it when it stops.
      setTimeout(
        () => {
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify(answer));
        },
        operation === "record" ? 300 : 0,
      );
    });
  }).listen(0, "127.0.0.1");
  await once(access, "listening");
  atEnd(t, () => access.close());
  const { port } = access.address() as AddressInfo;
  const kanban = await start(t, folder(t), {
    AGENT_ACCESS_URL: "http://127.0.0.1:" + port,
    AGENT_ACCESS_ID: "prj_1",
    AGENT_ACCESS_SECRET: "secret",
    KANBAN_MANAGED: "1",
  });
  const metadata = "/.well-known/oauth-protected-resource/mcp";
  const { resource } = await (await fetch(kanban.origin + metadata)).json();
  assert.equal(resource, kanban.origin + "/mcp");
  const agent = { authorization: "Bearer token" };
  for (const name of ["workspace", "projects", "inbox"])
    assert.equal((await kanban.post("/api/" + name, {}, agent)).status, 200);
  assert.equal(await kanban.stop(), 0);
  assert.deepEqual(
    recorded.map(({ action, outcome }) => [action, outcome]),
    [
      ["workspace", "ok"],
      ["projects", "ok"],
      ["inbox", "ok"],
    ],
  );
});
