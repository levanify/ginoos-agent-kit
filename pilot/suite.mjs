/** Agent Access, Kit and real products on loopback, with people and agents that use them. */
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentAccess } from "@agent-access/client";
import { serve } from "@hono/node-server";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  connectAgent,
  idOf,
  join as invite,
  organization,
  World,
} from "../products/access/packages/core/test/support.ts";
import { gateway } from "../tests/gateway.ts";

export const host = (port) => `http://127.0.0.1:${port}`;

/** Runs `scenario` and stops everything, however it ended. `port` and the next 20 have to be free. */
export async function withSuite(port, scenario) {
  const folder = mkdtempSync(join(tmpdir(), "kit-suite-"));
  // Products must not read or write what this computer's user has.
  process.env.HOME = folder;
  process.env.AGENT_MEMORY_HOME = join(folder, "memory");
  const close = [];
  try {
    await scenario(await startSuite(port, folder, close));
  } finally {
    for (const stop of close.reverse()) await stop();
    rmSync(folder, { recursive: true, force: true });
  }
}

async function startSuite(port, folder, close) {
  const url = host(port);
  const access = host(port + 1);
  let next = port + 2;
  async function listen(at, handler) {
    const server = serve({
      ...{ port: at, hostname: "127.0.0.1", overrideGlobalObjects: false, fetch: handler },
    });
    await once(server, "listening");
    close.push(() => {
      server.close();
      server.closeAllConnections();
    });
  }
  const world = await World.start({
    ...{ appOrigin: access, masterKey: randomBytes(32).toString("base64"), credits: false },
  });
  const owner = await world.operator();
  const org = await organization(owner);
  const bob = await invite(owner, org, { name: "Bob", email: "second@example.com" });
  const front = await world.project("Kit", ["read", "write"], url, "/mcp", "gateway");
  const person = await idOf(owner, front);
  const settings = ({ id, secret }) => ({
    ...{ AGENT_ACCESS_ID: id, AGENT_ACCESS_SECRET: secret, AGENT_ACCESS_URL: access },
  });
  // Only what projects use. Nothing here needs the pages or the operator's API.
  await listen(port + 1, async (request) => {
    const { pathname } = new URL(request.url);
    if (!/^\/v1\/(?!operator\/)/.test(pathname) || request.method !== "POST")
      return new Response(null, { status: 404 });
    const body = await request.text();
    return world.fetch(pathname, { method: "POST", headers: request.headers, body });
  });

  const products = {};
  const recorders = [];
  /** Connects a product and lets everybody in the organization use it. `make` starts it, such as one of products.mjs. */
  async function add(name, make) {
    const at = next++;
    const origin = host(at);
    const kind = name === "memory" ? "personal" : "work";
    const project = await world.project(name, ["read", "write"], origin, "/mcp", kind);
    const people = agentAccess({
      ...{ origin, project: name, resource: project.resource, scopes: ["read", "write"] },
      settings: { id: project.id, secret: project.secret, url: access },
    });
    const { app, stop, ...more } = await make({
      ...{ origin, people, folder, person, organization: org, settings: settings(project) },
    });
    recorders.push(people);
    close.push(stop);
    await listen(at, (request) => app.fetch(request));
    await world.permit(project, `organization:${org}`);
    products[name] = project;
    return more;
  }

  const logs = [];
  const kit = gateway(
    {
      ...settings(front),
      ...{ KIT_ORIGIN: url, KIT_REFERENCE_KEYS: randomBytes(32).toString("hex") },
    },
    (entry) => logs.push(entry),
  );
  await listen(port, kit.fetch);

  /** An agent of somebody, connected to Kit for these products. */
  async function connect(targets, scope = ["read", "write"], browser = owner, team = org) {
    const tokens = await connectAgent(browser, front, team, scope, undefined, targets);
    const client = new Client({ name: "host", version: "1" });
    const headers = { authorization: `Bearer ${tokens.access_token}` };
    await client.connect(
      new StreamableHTTPClientTransport(new URL(front.resource), { requestInit: { headers } }),
    );
    close.push(() => client.close());
    const raw = (name, args = {}) =>
      client.callTool({ name, arguments: args }).catch((error) => {
        if (error instanceof Error) error.message = `${name} ${error.message}`;
        throw error;
      });
    const call = async (name, args = {}) => {
      const result = await raw(name, args);
      const data = result.content.find(({ type }) => type === "text")?.text;
      if (result.isError) throw Error(`${name} ${data?.slice(0, 300)}`);
      try {
        return JSON.parse(data);
      } catch {
        return data; // Some products answer in words.
      }
    };
    const tools = async () => (await client.listTools()).tools.map(({ name }) => name);
    return { client, call, raw, tools };
  }
  /** What the admins of the organization read, after everybody has reported. */
  async function actions() {
    await Promise.all([kit.recorded(), ...recorders.map((people) => people.recorded())]);
    // Access gives a follower only what is 30 seconds old, so that none is passed by.
    world.ports.clock = new Date(world.ports.clock.getTime() + 31_000);
    const all = [];
    for (let after; ;) {
      const page = await world.operate("actions", { organization: org, after });
      if (!page.actions.length) return all;
      all.push(...page.actions);
      after = page.next;
    }
  }
  return {
    ...{ world, owner, bob, org, person, front, products, logs, settings },
    ...{ add, connect, actions, close },
  };
}
