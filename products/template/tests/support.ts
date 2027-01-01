import { once } from "node:events";
import { type AddressInfo, createServer as createNetServer } from "node:net";
import { pretendPeople } from "@agent-access/client/effect/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { openProduct } from "../scripts/open.ts";
import type { ActorShape } from "../src/actor.ts";
import { product, projectAt } from "../src/product.ts";

/** A test, or what else needs to clean up at its end. */
export type Ending = { after(work: () => unknown): unknown };

/** More runs of the random tests at night. */
export const runs = (usual: number) => ({ numRuns: usual * Number(process.env.RUNS || 1) });

/** A port that nobody listens on. */
export async function freePort() {
  const probe = createNetServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  return port;
}

/** The value, or a failed test that says what was missing. */
export function must<T>(value: T, what = "a value"): NonNullable<T> {
  if (value === undefined || value === null) throw Error(`Expected ${what}`);
  return value;
}

/**
 * A server and two organizations. Alice is in both and Bob is in Studio. `key` is an agent
 * of Alice in Studio, and `read` is one that may only read.
 */
export async function setup(t: Ending, origin = `http://localhost:${product.port}`) {
  const project = projectAt(origin);
  const people = pretendPeople(project);
  const { app: routes, ...app } = await openProduct(origin, people.layer);
  t.after(app.close);
  const studio = people.organization("Studio");
  const other = people.organization("Other");
  const alice = people.person("Alice", studio, other);
  const bob = people.person("Bob", studio);
  const key = people.allow(alice.id, { organization: studio });
  const read = people.allow(alice.id, { organization: studio, scopes: ["read"] });

  /** Sends JSON as an agent. */
  const send = (token: string, method: string, path: string, body?: object) =>
    app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}` },
      ...(method !== "GET" && { body: JSON.stringify(body ?? {}) }),
    });
  /** Sends JSON as the page does. */
  const browse = (cookie: string, method: string, path: string, body?: object, from = origin) =>
    app.request(path, {
      method,
      headers: {
        cookie,
        ...(method !== "GET" && { origin: from, "content-type": "application/json" }),
      },
      ...(method !== "GET" && { body: JSON.stringify(body ?? {}) }),
    });
  /** Alice gives somebody a role on the page, or takes it away. */
  const share = (note: string, principal: string, role: string | null) =>
    browse(alice.cookie, role ? "POST" : "DELETE", `/api/${studio}/notes/${note}/sharing`, {
      ...{ principal, ...(role && { role }) },
    });
  /** An agent with a normal MCP client. */
  async function connect(token: string, headers: Record<string, string> = {}) {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(project.resource), {
        fetch: async (url, init) => app.request(url.toString(), init),
        requestInit: { headers: { authorization: `Bearer ${token}`, ...headers } },
      }),
    );
    t.after(() => client.close());
    return client;
  }
  return {
    app,
    routes,
    people,
    studio,
    other,
    alice,
    bob,
    key,
    read,
    send,
    browse,
    share,
    connect,
  };
}

/** An agent of somebody, for tests that use the store itself. */
export function actor(name: string, organization = "studio", connection = "claude"): ActorShape {
  const id = name.toLowerCase();
  const person = { id, name, email: `${id}@example.com`, confirmed: true };
  const principals = [`member:${organization}:${id}`] as const;
  return {
    ...{ person, organization, principals, scopes: ["read", "write"] },
    identity: { person, organizations: [], principals: [...principals], signedOutAt: null },
    agent: { id: connection, name: connection },
  };
}
