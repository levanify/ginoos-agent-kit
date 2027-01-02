import { pretendPeople } from "@agent-access/client/effect/testing";
import { atEnd, type Ending, must } from "@miso-agent-stack/testing";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { openProduct } from "../scripts/open.ts";
import type { ActorShape } from "../src/actor.ts";
import { product, projectAt } from "../src/product.ts";

export { must };

/** More runs of the random tests at night. */
export const runs = (usual: number) => ({ numRuns: usual * Number(process.env.RUNS || 1) });

/**
 * A server with an empty database. That takes long to start, so all tests of a file share one:
 * `const server = start({ after: afterAll })`.
 */
export async function start(t: Ending, origin = `http://localhost:${product.port}`) {
  const people = pretendPeople(projectAt(origin));
  const { app: routes, ...app } = await openProduct(origin, people.layer);
  atEnd(t, app.close);
  return { origin, people, routes, app };
}

/**
 * Two new organizations on that server, so that a test finds nothing of the others. Alice is in both and Bob is in
 * Studio. `key` is an agent of Alice in Studio, and `read` is one that may only read.
 */
export async function setup(t: Ending, server: ReturnType<typeof start>) {
  const { origin, people, app } = await server;
  people.actions.length = 0;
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
      new StreamableHTTPClientTransport(new URL(projectAt(origin).resource), {
        fetch: async (url, init) => app.request(url.toString(), init),
        requestInit: { headers: { authorization: `Bearer ${token}`, ...headers } },
      }),
    );
    atEnd(t, () => client.close());
    return client;
  }
  return {
    origin,
    app,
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
