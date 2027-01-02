/** Kit as clients reach it, with stand-ins for Agent Access and the products. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import type { TestContext } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import type { ActionRecord } from "@agent-access/client";
import { serve } from "@hono/node-server";
import type { KitTool } from "@miso-agent-stack/product";
import { gateway } from "./gateway.ts";

export type Handler = (request: Request) => Response | Promise<Response>;
export async function listen(t: TestContext, fetch: Handler) {
  const service = serve({ port: 0, hostname: "127.0.0.1", fetch });
  await once(service, "listening");
  t.after(() => {
    service.close();
    if ("closeAllConnections" in service) service.closeAllConnections();
  });
  const address = service.address();
  assert.ok(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

interface Grant {
  scopes?: string[];
  personal?: boolean;
  /** What stands after the address of the product. */
  suffix?: string;
}
interface Options {
  /** What Agent Access permits. Null for nothing, or its own answer when something is wrong with it. */
  grant?: (handle: string) => Grant | Response | null;
  connection?: () => string;
  organization?: () => string;
  env?: NodeJS.ProcessEnv;
  /** Of a product that does not run here. */
  address?: (handle: string) => string;
}
interface Answer {
  // oxlint-disable-next-line typescript/no-explicit-any -- tests look into answers of many shapes, and fail when one is not there
  result?: any;
  error?: { code: number; message: string };
}
export type Called = Record<string, unknown>;

export async function kit(
  t: TestContext,
  services: Record<string, Handler>,
  {
    grant = () => ({}),
    connection = () => "con_1",
    organization = () => "org_1",
    env: more,
    address,
  }: Options = {},
) {
  const actions: ActionRecord[] = [];
  const resources = new Map<string, string>();
  for (const [handle, handler] of Object.entries(services))
    resources.set(handle, address?.(handle) ?? `${await listen(t, handler)}/mcp`);

  const products = (handle?: string) => {
    const all: object[] = [];
    for (const [each, resource] of resources) {
      if (handle !== undefined && each !== handle) continue;
      const given = grant(each);
      if (given instanceof Response) return given;
      if (!given) continue;
      const { scopes = ["read", "write"], personal = false, suffix = "" } = given;
      const pass = { token: `kit_${each}`, expiresAt: new Date(Date.now() + 60_000).toISOString() };
      const name = each.slice(0, 1).toUpperCase() + each.slice(1);
      all.push({ handle: each, name, resource: resource + suffix, personal, scopes, pass });
    }
    return Response.json(all);
  };
  const access: Handler = async (request) => {
    const body = (await request.json()) as { handle?: string; actions?: ActionRecord[] };
    switch (new URL(request.url).pathname) {
      case "/v1/agent":
        return Response.json({
          person: { id: "usr_1", name: "Ada", email: "ada@example.com", confirmed: true },
          ...{ organizations: [], principals: ["person:usr_1"], signedOutAt: null },
          organization: organization(),
          agent: { id: connection(), name: "Claude" },
          scopes: ["read", "write", "publish"],
        });
      case "/v1/products":
        return products(body.handle);
      case "/v1/record":
        actions.push(...(body.actions ?? []));
        return Response.json({});
      default:
        return new Response(null, { status: 404 });
    }
  };
  const origin = "http://127.0.0.1:4600";
  const env: NodeJS.ProcessEnv = {
    ...more,
    AGENT_ACCESS_URL: await listen(t, access),
    AGENT_ACCESS_ID: "project_kit",
    AGENT_ACCESS_SECRET: "secret",
    KIT_ORIGIN: origin,
  };
  const logs: Called[] = [];
  const { fetch: handle, recorded } = gateway(env, (entry) => logs.push({ ...entry }));
  /** A request as it is, with the headers of an agent unless it brings others. */
  const raw = (path: string, init: RequestInit = {}) => {
    const headers = new Headers(AGENT);
    for (const [name, value] of new Headers(init.headers)) headers.set(name, value);
    return handle(new Request(origin + path, { method: "POST", ...init, headers }));
  };
  const send = (method: string, params: object = {}, signal?: AbortSignal) =>
    raw("/mcp", {
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }),
      ...(signal && { signal }),
    });
  const ask = async (method: string, params?: object) =>
    (await (await send(method, params)).json()) as Answer;
  const call = (name: string, args: object = {}) => ask("tools/call", { name, arguments: args });
  /** What the admins of the organization can read. */
  const reported = async () => {
    await recorded();
    return actions;
  };
  return { env, logs, raw, send, ask, call, reported };
}
export const AGENT = {
  authorization: "Bearer private-token",
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
  "mcp-protocol-version": "2025-11-25",
};

export const reply = (result: object) => Response.json({ jsonrpc: "2.0", id: 1, result });
export const text = (value: string) => ({ content: [{ type: "text", text: value }] });
export const tool = (name: string, says: Partial<KitTool> = {}, readOnlyHint = false) => ({
  name,
  inputSchema: { type: "object" as const },
  annotations: { readOnlyHint },
  _meta: { kit: { v: 1, ...says } } as Record<string, unknown>,
});
/** A product as Kit sees it: the tools it describes, and what it answers to a call. */
export const product =
  (tools: object[], answer: Handler): Handler =>
  async (request) =>
    ((await request.clone().json()) as { method: string }).method === "tools/list"
      ? reply({ tools })
      : answer(request);
export const names = ({ result }: Answer): string[] =>
  result.tools.map((one: { name: string }) => one.name);

const work = (opens: string, items: { id: string; at?: string }[]) =>
  reply({
    ...text("{}"),
    _meta: {
      kit: {
        items: items.map((item) => ({
          ...{ title: "Sales", type: "base", ...item },
          open: { tool: opens, arguments: { base: item.id } },
        })),
      },
    },
  });
export const listBases = tool("list_bases", { home: { search: "text" } }, true);
export const editBase = tool("edit_base");
export const tables = product([listBases, editBase], async (request) =>
  ((await request.json()) as { method: string }).method === "resources/list"
    ? reply({ resources: [] })
    : work("read_base", [{ id: "b_1" }]),
);
export { work };

/** Kit as a program of its own, as people run it. It is ready when it says so, however busy the computer is. */
export async function program(t: TestContext, env: NodeJS.ProcessEnv) {
  const free = createServer().listen(0, "127.0.0.1");
  await once(free, "listening");
  const address = free.address();
  assert.ok(address && typeof address === "object");
  const { port } = address;
  free.close();
  await once(free, "close");
  const child = spawn(process.execPath, ["src/main.ts"], {
    env: { ...process.env, ...env, PORT: String(port) },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => child.kill("SIGKILL"));
  const lines: string[] = [];
  createInterface({ input: child.stdout }).on("line", (line) => lines.push(line));
  const origin = `http://127.0.0.1:${port}`;
  const isReady = () =>
    fetch(`${origin}/healthz`).then(
      ({ ok }) => ok,
      () => false,
    );
  const latest = Date.now() + 60_000;
  while (!(await isReady())) {
    assert.equal(child.exitCode, null, `It ended before it was ready:\n${lines.join("\n")}`);
    assert.ok(Date.now() < latest, "It was not ready after a minute.");
    await pause(50);
  }
  /** When it was told to stop, and takes nothing new any more. */
  const isShut = async () => {
    while (await isReady()) await pause(5);
  };
  return { child, origin, lines, isShut };
}
