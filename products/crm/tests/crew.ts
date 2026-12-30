/** Starts a CRM for a test, and gives it people. */
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import type { AgentIdentity, People } from "@agent-access/client";
import { type Pretend, pretendPeople } from "@agent-access/client/testing";
import { createAdaptorServer } from "@hono/node-server";
import { z } from "zod";
import { CrmClient } from "../src/client.ts";
import { Database } from "../src/database.ts";
import { application } from "../src/http.ts";
import { LOCAL, Members } from "../src/members.ts";

export function temporary(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "crm-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}
/** Serves a database on a free port. Its address is known before Agent Access is made for it. */
export async function serve(
  t: TestContext,
  db: Database,
  peopleAt?: (origin: string) => People,
) {
  const handler: {
    fetch?: (request: Request) => Response | Promise<Response>;
  } = {};
  const server = createAdaptorServer({
    fetch: (request: Request) =>
      handler.fetch?.(request) ?? new Response(null, { status: 503 }),
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  handler.fetch = application(db, origin, peopleAt?.(origin)).fetch;
  t.after(() => {
    server.close();
    db.close();
  });
  return origin;
}

/** A CRM without Agent Access, with two editors and somebody who only views. */
export async function local(t: TestContext) {
  const path = join(temporary(t), "crm.sqlite");
  const db = new Database(path);
  const members = new Members(db.of(LOCAL));
  const a = members.add("Alex");
  const b = members.add("Pat");
  const viewer = members.add("Viewer", "viewer");
  const url = await serve(t, db);
  return {
    db,
    members,
    a,
    b,
    viewer,
    url,
    path,
    api: new CrmClient(url, a.token),
  };
}

const reply = z.object({
  result: z.object({
    tools: z
      .array(
        z.looseObject({
          name: z.string(),
          inputSchema: z.looseObject({
            properties: z.record(z.string(), z.unknown()).optional(),
          }),
          annotations: z.object({ readOnlyHint: z.boolean() }),
          _meta: z.record(z.string(), z.unknown()),
        }),
      )
      .default([]),
    resources: z
      .array(z.object({ uri: z.string(), mimeType: z.string() }))
      .default([]),
    contents: z.array(z.object({ text: z.string() })).default([]),
    content: z.array(z.looseObject({ text: z.string() })).default([]),
    isError: z.boolean().default(false),
    structuredContent: z
      .object({ value: z.any(), lookup: z.unknown().optional() })
      .optional(),
    _meta: z.unknown().optional(),
  }),
});
export type Reply = z.output<typeof reply>["result"];

/** A CRM with Agent Access: two organizations, and people of each. */
export async function organizations(
  t: TestContext,
  db = new Database(":memory:"),
) {
  let people: Pretend | undefined;
  /** Tokens that came through Kit. */
  const passes = new Map<string, { personal: boolean }>();
  const url = await serve(t, db, (origin) => {
    const pretend = pretendPeople({
      origin,
      resource: `${origin}/mcp`,
      scopes: ["read", "write"],
    });
    people = pretend;
    const { agent } = pretend;
    pretend.agent = async (request) => {
      const who = await agent(request);
      const token = request.headers.get("authorization")?.slice(7) ?? "";
      const kit = passes.get(token);
      if (who instanceof Response || !kit) return who;
      return { ...who, kit } satisfies AgentIdentity;
    };
    return pretend;
  });
  if (!people) throw Error("No people");
  const access = people;

  /** An agent that the person allowed in one organization, through HTTP and MCP. */
  const agent = (
    person: { id: string },
    organization: string | null,
    {
      scopes = ["read", "write"],
      kit,
    }: {
      scopes?: ("read" | "write")[];
      kit?: { personal: boolean };
    } = {},
  ) => {
    const token = access.allow(person.id, {
      organization,
      scopes,
      name: "Planner",
    });
    if (kit) passes.set(token, kit);
    const send = (
      method: string,
      params: object = {},
      headers: Record<string, string> = {},
    ) =>
      fetch(`${url}/mcp`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          ...headers,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
    const rpc = async (
      method: string,
      params?: object,
      headers?: Record<string, string>,
    ) => reply.parse(await (await send(method, params, headers)).json()).result;
    return {
      token,
      api: new CrmClient(url, token),
      send,
      rpc,
      call: (name: string, args: object, headers?: Record<string, string>) =>
        rpc("tools/call", { name, arguments: args }, headers),
    };
  };
  /** The same person in a browser. */
  const browser =
    ({ cookie }: { cookie: string }, organization?: string) =>
    (path: string, data?: object, headers: Record<string, string> = {}) =>
      fetch(url + path, {
        redirect: "manual",
        headers: {
          cookie,
          ...(organization && { "x-organization": organization }),
          ...(data && { origin: url, "content-type": "application/json" }),
          ...headers,
        },
        ...(data && { method: "POST", body: JSON.stringify(data) }),
      });
  return { db, url, access, agent, browser };
}

/** The first one, or a failed test. */
export function first<T>(items: readonly T[] | undefined): T {
  const [item] = items ?? [];
  if (item === undefined) throw Error("Expected at least one");
  return item;
}
