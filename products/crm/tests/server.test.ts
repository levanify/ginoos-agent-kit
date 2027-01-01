/** The server as its own process: how it starts, what it says once, and how it stops. */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { type Pretend, pretendPeople } from "@agent-access/client/testing";
import { atEnd } from "@agent-kit/testing";
import { freePort, until } from "@agent-kit/testing";
import { type TestContext, test } from "vitest";
import { CrmClient } from "../src/client.ts";
import { LOCAL } from "../src/session.ts";
import { membersOf, place, rowsOf, temporary } from "./crew.ts";
import { clean, run } from "./shell.ts";

/** Runs the server until the test ends, or until it is stopped. */
async function start(t: TestContext, env: Record<string, string>, ...args: string[]) {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const child: ChildProcess = spawn(process.execPath, ["src/server.ts", ...args], {
    env: { ...clean, PORT: String(port), ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  atEnd(t, () => child.kill("SIGKILL"));
  let said = "";
  child.stdout?.on("data", (part) => {
    said += part;
  });
  let logged = "";
  child.stderr?.on("data", (part) => {
    logged += part;
  });
  while (!/Agent CRM/.test(said)) {
    if (!child.stdout) throw Error("No output");
    await Promise.race([once(child.stdout, "data"), once(child, "exit")]);
    if (child.exitCode !== null) throw Error(`It stopped: ${said}${logged}`);
  }
  const stop = async () => {
    child.kill("SIGTERM");
    const [code] = await once(child, "exit");
    return code;
  };
  return {
    ...{ url, stop, log: () => logged },
    link: /#token=(\S+)/.exec(said)?.[1],
  };
}

test("MCP over stdio needs the token of a member", async (t) => {
  const { env } = await place(t);
  const { status, stderr } = run("mcp", [], { ...env, CRM_TOKEN: "guess" });
  assert.notEqual(status, 0);
  assert.match(stderr, /A valid CRM token is required/);
});

test("the first start makes a member and prints their link once, and the work is there after a restart", async (t) => {
  const { env } = await place(t);
  const one = await start(t, { ...env, CRM_NAME: "Robin" });
  assert.ok(one.link);
  const api = new CrmClient(one.url, one.link);
  assert.equal((await api.workspace()).me.name, "Robin");
  const { id } = await api.create("companies", { name: "Lumen" });
  assert.equal(await one.stop(), 0);

  const two = await start(t, env);
  assert.equal(two.link, undefined);
  const again = new CrmClient(two.url, one.link);
  assert.equal((await again.get("companies", id)).name, "Lumen");
  assert.equal(await two.stop(), 0);
});

test("several servers share one database, and make its first member once", async (t) => {
  const { env, server } = await place(t);
  if (!server) return t.skip("Needs a server");
  const started = await Promise.all([start(t, env), start(t, env)]);
  const links = started.flatMap(({ link }) => link ?? []);
  assert.equal(links.length, 1);
  const [one, two] = started.map(({ url }) => new CrmClient(url, links[0]));
  const made = await one?.create("companies", { name: "Lumen" }, "key");
  assert.deepEqual(await two?.create("companies", { name: "Lumen" }, "key"), made);
  assert.equal((await two?.workspace())?.members.length, 1);
  for (const { stop } of started) assert.equal(await stop(), 0);
});

test("it stops also when the rest of a request never comes", async (t) => {
  const { url, link, stop } = await start(t, {}, "--demo");
  const { hostname, port } = new URL(url);
  const socket = connect(Number(port), hostname);
  atEnd(t, () => socket.destroy());
  // The server ends this connection.
  socket.on("error", () => {});
  await once(socket, "connect");
  const head = [
    "POST /v1/companies HTTP/1.1",
    "Host: crm",
    `Authorization: Bearer ${link}`,
    "Content-Type: application/json",
    "Content-Length: 100",
    "Expect: 100-continue",
  ];
  socket.write(`${head.join("\r\n")}\r\n\r\n{`);
  // It has the first half now.
  await once(socket, "data");
  // How long it waits for such a request is tested in packages/product.
  assert.equal(await stop(), 0);
});

test("the demo has work in it, and keeps nothing", async (t) => {
  const CRM_DB = join(temporary(t), "crm");
  const { url, link, stop } = await start(t, { CRM_DB }, "--demo");
  const { people, deals, tasks } = await new CrmClient(url, link).workspace();
  assert.deepEqual([people.length, deals.length, tasks.length], [8, 8, 8]);
  assert.equal(await stop(), 0);
  assert.ok(!existsSync(CRM_DB));
});

test("the server refuses settings that would leave it open or half connected", (t) => {
  const CRM_DB = join(temporary(t), "crm");
  for (const [env, reason] of [
    [{ CRM_ORIGIN: "http://crm.example.com" }, /Set CRM_ORIGIN to a secure address/],
    [{ CRM_ORIGIN: "https://crm.example.com/path" }, /without a path/],
    [{ AGENT_ACCESS_URL: "https://access.example.com" }, /Set AGENT_ACCESS_ID/],
  ] as const) {
    const { status, stderr } = run("server", [], { CRM_DB, PORT: "0", ...env });
    assert.notEqual(status, 0);
    assert.match(stderr, reason);
  }
  assert.ok(!existsSync(CRM_DB));
});

test("with Agent Access the server takes agents from there, and tells it the last action before it stops", async (t) => {
  const { world, access } = await agentAccess(t);
  const team = world.organization("Team");
  const token = world.allow(world.person("Alex", team).id, {
    organization: team,
  });
  const { env } = await place(t);
  const { url, link, stop } = await start(t, {
    ...env,
    AGENT_ACCESS_URL: access.url,
    AGENT_ACCESS_ID: "crm",
    AGENT_ACCESS_SECRET: "secret",
  });
  assert.equal(link, undefined);
  const about = await fetch(`${url}/.well-known/oauth-protected-resource/mcp`);
  assert.equal((await about.json()).resource, `${url}/mcp`);
  const response = await fetch(`${url}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "crm_settings", arguments: {} },
    }),
  });
  const { result } = await response.json();
  assert.equal(result.structuredContent.value.me.name, "Alex");
  assert.equal(await stop(), 0);
  const [action] = access.recorded;
  assert.deepEqual([action?.action, action?.outcome], ["settings", "ok"]);
});

test("a write that waits when the server is told to stop is saved, answered and reported", async (t) => {
  const asked = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let isHeld = false;
  const noted = Promise.withResolvers<void>();
  const { world, access } = await agentAccess(
    t,
    async () => {
      if (!isHeld) return;
      asked.resolve();
      await release.promise;
    },
    () => noted.promise,
  );
  const team = world.organization("Team");
  const token = world.allow(world.person("Alex", team).id, {
    organization: team,
  });
  const { env } = await place(t);
  const settings = {
    ...env,
    AGENT_ACCESS_URL: access.url,
    AGENT_ACCESS_ID: "crm",
    AGENT_ACCESS_SECRET: "secret",
  };
  const { url, stop } = await start(t, settings);
  const api = new CrmClient(url, token);
  await api.workspace();
  isHeld = true;
  const written = api.create("companies", { name: "Lumen" });
  await asked.promise;
  const stopped = stop();
  // From now on nothing new is taken.
  await until(() =>
    fetch(`${url}/health`).then(
      () => false,
      () => true,
    ),
  );
  release.resolve();
  const { id } = await written;
  // The first report is answered only now, and the second one goes out after that.
  noted.resolve();
  assert.equal(await stopped, 0);
  assert.deepEqual(
    access.recorded.map(({ action, outcome }) => [action, outcome]),
    [
      ["workspace", "ok"],
      ["create_company", "ok"],
    ],
  );
  isHeld = false;
  const again = await start(t, settings);
  const { name } = await new CrmClient(again.url, token).get("companies", id);
  assert.equal(name, "Lumen");
  assert.equal(await again.stop(), 0);
});

test("what people wrote is not in the log when something unexpected happens", async (t) => {
  const { env, use } = await place(t);
  const { token } = await use((db) => membersOf(db, LOCAL, (members) => members.add("Alex")));
  // No version ever wrote such a record, so it cannot be read.
  await use((db) =>
    rowsOf(db, LOCAL).write((rows) =>
      rows.run(
        `INSERT INTO records(organization,id,kind,body)
         VALUES($1,'x','people','{"name":"Confidential memo"}')`,
      ),
    ),
  );
  const { url, stop, log } = await start(t, env);
  const refused = { code: "internal", message: "Internal error", status: 500 };
  await assert.rejects(new CrmClient(url, token).workspace(), refused);
  assert.equal(await stop(), 0);
  assert.match(log(), /ERROR/);
  assert.doesNotMatch(log(), /Confidential/);
});

/** Agent Access as a server, with only what an agent needs. */
async function agentAccess(
  t: TestContext,
  /** What the answer about the members of an organization waits for. */
  waits: () => Promise<unknown> = async () => undefined,
  /** What the answer about the reported actions waits for. */
  reports: () => Promise<unknown> = async () => undefined,
) {
  const world: Pretend = pretendPeople({
    origin: "http://localhost",
    resource: "http://localhost/mcp",
    scopes: ["read", "write"],
  });
  const recorded: { action: string; outcome: string }[] = [];
  const server = createServer(async (request, response) => {
    const input = JSON.parse(await text(request));
    const answer = async (): Promise<unknown> => {
      if (request.url === "/v1/agent") {
        const headers = { authorization: `Bearer ${input.token}` };
        return world.agent(new Request("http://localhost", { headers }));
      }
      if (request.url === "/v1/members") {
        await waits();
        return world.call("members", input);
      }
      await reports();
      // Nobody hears the answer if the server has ended before it.
      if (!response.destroyed) recorded.push(...input.actions);
      return {};
    };
    response.end(JSON.stringify(await answer()));
  }).listen(0, "127.0.0.1");
  atEnd(t, () => server.close());
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { world, access: { url: `http://127.0.0.1:${port}`, recorded } };
}
