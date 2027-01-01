import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { Api, Scope } from "@agent-access/client";
import { pretendPeople } from "@agent-access/client/testing";
import { testDatabase } from "@agent-kit/database/testing";
import { application } from "../dist/http.js";
import { Kanban } from "../dist/index.js";

export const origin = "http://localhost:4610";

/** An empty one, in memory or on the server in TEST_DATABASE_URL. */
export async function openKanban(t: TestContext) {
  const { url, remove } = await testDatabase();
  const db = await Kanban.open(url);
  t.after(async () => {
    await db.close();
    await remove();
  });
  return db;
}

/** A place that can be opened again after it was closed: a folder, or the server in TEST_DATABASE_URL. */
export async function lastingPlace(t: TestContext) {
  const { url, remove } = await testDatabase();
  const folder = mkdtempSync(join(tmpdir(), "kanban-"));
  t.after(async () => {
    await remove();
    rmSync(folder, { recursive: true });
  });
  return url === "memory:" ? join(folder, "boards") : url;
}

/** The server with two organizations. Anna is in both, Bob in the first and Carla in the second. */
export async function setup(t: TestContext, given?: Kanban) {
  const people = pretendPeople({
    origin,
    resource: origin + "/mcp",
    scopes: ["read", "write"],
  });
  const org = people.organization("Team"),
    other = people.organization("Other");
  const a = people.person("Anna", org, other),
    b = people.person("Bob", org),
    c = people.person("Carla", other);
  /** Every question to the directory: whom it was about. */
  const asked: Api["members"]["input"][] = [];
  const call = people.call;
  people.call = ((operation: "members", input: Api["members"]["input"]) => {
    // Agent Access refuses the whole question when one of these is not a principal.
    for (const principal of input.principals)
      if (!/^(organization:\w+|member:\w+:\w+)$/.test(principal))
        throw Error("Not a principal: " + principal);
    if (input.principals.length > 200) throw Error("Too many principals");
    asked.push(input);
    return call(operation, input);
  }) as typeof people.call;
  const db = given ?? (await openKanban(t));
  const kanban = application(db, people, origin);
  const app = {
    ...kanban,
    request: (url: string, init?: RequestInit) =>
      kanban.fetch(new Request(new URL(url, origin), init)),
  };
  const post = async (
    path: string,
    data: unknown = {},
    headers: Record<string, string> = {},
  ) =>
    app.request(origin + path, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "x-organization": org,
        ...headers,
      },
      body: JSON.stringify(data),
    });
  /** An agent of Anna. A delegated one comes through Agent Kit. */
  function agent(scopes: Scope[], { delegated = false } = {}) {
    const headers = {
      authorization:
        "Bearer " +
        people.allow(a.id, { organization: org, scopes, name: "Planner" }),
      accept: "application/json, text/event-stream",
    };
    if (delegated) {
      const who = people.agent.bind(people);
      people.agent = async (request) => {
        const found = await who(request);
        return found instanceof Response
          ? found
          : { ...found, kit: { personal: false } };
      };
    }
    const rpc = async (method: string, params: object = {}) => {
      const response = await post(
        "/mcp",
        { jsonrpc: "2.0", id: 1, method, params },
        headers,
      );
      return (await response.json()).result;
    };
    return {
      headers,
      rpc,
      call: (name: string, args: object = {}) =>
        rpc("tools/call", { name, arguments: args }),
    };
  }
  return { app, db, people, org, other, a, b, c, post, agent, asked };
}
export const project = "WEB";
/** A new project with one task. */
export const create = (assignee: string | null) => ({
  project,
  edits: [
    { type: "createProject", name: "Web" },
    { type: "create", fields: { title: "First", assignee } },
  ],
});
