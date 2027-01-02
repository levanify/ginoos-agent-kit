import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api, Scope } from "@agent-access/client";
import { pretendPeople } from "@agent-access/client/testing";
import { testDatabase } from "@miso-agent-stack/database/testing";
import { atEnd, type Ending } from "@miso-agent-stack/testing";
import { afterAll, inject, type TestContext } from "vitest";
import { application } from "../src/http.ts";
import { Kanban } from "../src/index.ts";

export const origin = "http://localhost:4610";

/** Empty boards in a folder that is not there yet. */
export const copyTemplate = (folder: string) =>
  cpSync(inject("template"), folder, { recursive: true });

/** An empty one, in a folder or on the server in TEST_DATABASE_URL. */
export async function openKanban(t: Ending) {
  const { url, remove } = await testDatabase();
  const folder = mkdtempSync(join(tmpdir(), "kanban-"));
  const isHere = url === "memory:";
  if (isHere) copyTemplate(folder);
  const db = await Kanban.open(isHere ? folder : url);
  atEnd(t, async () => {
    await db.close();
    await remove();
    rmSync(folder, { recursive: true });
  });
  return db;
}

/** Opening one takes seconds, so the tests of a file share one, each with organizations of its own. */
let shared: Promise<Kanban> | undefined;
let worlds = 0;
const ends: (() => unknown)[] = [];
export const sharedKanban = () => (shared ??= openKanban({ after: (end) => ends.push(end) }));
afterAll(async () => {
  for (const end of ends) await end();
});

/** A place that can be opened again after it was closed: a folder, or the server in TEST_DATABASE_URL. */
export async function lastingPlace(t: TestContext) {
  const { url, remove } = await testDatabase();
  const folder = mkdtempSync(join(tmpdir(), "kanban-"));
  atEnd(t, async () => {
    await remove();
    rmSync(folder, { recursive: true });
  });
  if (url !== "memory:") return url;
  copyTemplate(join(folder, "boards"));
  return join(folder, "boards");
}

/** The server with two organizations. Anna is in both, Bob in the first and Carla in the second. */
export async function setup(given?: Kanban) {
  const people = pretendPeople({
    origin,
    resource: origin + "/mcp",
    scopes: ["read", "write"],
  });
  // Each world counts its organizations from 1, and nobody else in this database may have the same.
  for (let i = given ? 0 : worlds++ * 100; i > 0; i--) people.organization("Somebody else");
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
  const db = given ?? (await sharedKanban());
  const kanban = application(db, people, origin);
  const app = {
    ...kanban,
    request: (url: string, init?: RequestInit) =>
      kanban.fetch(new Request(new URL(url, origin), init)),
  };
  const post = async (path: string, data: unknown = {}, headers: Record<string, string> = {}) =>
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
  /** An agent of Anna. A delegated one comes through Miso Agent Stack. */
  function agent(scopes: Scope[], { delegated = false } = {}) {
    const headers = {
      authorization: "Bearer " + people.allow(a.id, { organization: org, scopes, name: "Planner" }),
      accept: "application/json, text/event-stream",
    };
    if (delegated) {
      const who = people.agent.bind(people);
      people.agent = async (request) => {
        const found = await who(request);
        return found instanceof Response ? found : { ...found, kit: { personal: false } };
      };
    }
    const rpc = async (method: string, params: object = {}) => {
      const response = await post("/mcp", { jsonrpc: "2.0", id: 1, method, params }, headers);
      return (await response.json()).result;
    };
    return {
      headers,
      rpc,
      call: (name: string, args: object = {}) => rpc("tools/call", { name, arguments: args }),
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
