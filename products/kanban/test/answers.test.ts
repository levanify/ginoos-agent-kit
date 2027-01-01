/**
 * What every door says, word for word: answers, refusals and their status. `released/answers.json` was written by
 * version 0.4.0 and stays as it is. A change that is meant is in `CHANGED`, with its reason.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { isDeepStrictEqual } from "node:util";
import { origin, setup } from "./support.ts";

const file = new URL("released/answers.json", import.meta.url);
const TIME = /\d{4}-\d\d-\d\dT[\d:.]+Z/g;
const HEADERS = [
  "content-type",
  "cache-control",
  "content-security-policy",
  "location",
  "www-authenticate",
  "allow",
];
type Told = { status: number; headers: Record<string, string>; body: unknown };

async function told(response: Response): Promise<Told> {
  const text = (await response.text()).replaceAll(TIME, "<time>");
  const headers = Object.fromEntries(
    HEADERS.flatMap((name) => {
      const value = response.headers.get(name);
      return value === null ? [] : [[name, value.toLowerCase()]];
    }),
  );
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // It is text.
  }
  return { status: response.status, headers, body };
}

/** The text of a tool's result is JSON for a model, so the order of its fields says nothing. */
function asData(told: Told | undefined): Told {
  assert(told);
  const { body } = structuredClone(told);
  const { content = [] } =
    (body as { result?: { content?: { text: string }[] } } | null)?.result ??
    {};
  for (const part of content) part.text = JSON.parse(part.text);
  return { ...told, body };
}

const answer = (status: number, body: object): Told => ({
  status,
  headers: { "content-type": "application/json" },
  body,
});
const rpcError = (id: number | null, code: number, message: string) =>
  answer(id === null ? 400 : 200, {
    ...{ jsonrpc: "2.0", id },
    error: { code, message },
  });
const noObject = (id: number, received: string) => {
  const message = " Invalid input: expected object, received " + received;
  const text = { status: 400, error: "invalid", message };
  const result = {
    isError: true,
    _meta: { kit: { refused: "request" }, error: { code: "invalid" } },
    content: [{ type: "text", text }],
  };
  return answer(200, { jsonrpc: "2.0", id, result });
};
const tooLong = answer(413, {
  status: 413,
  error: "too_large",
  message: "This is too long.",
});
const noMessage = rpcError(
  null,
  -32600,
  "Bad Request: the request body is not a valid JSON-RPC message",
);
/**
 * What is meant to be another answer since 0.4.0. All of them are for requests that no working client sends, and
 * come from the MCP code that all products share.
 */
const CHANGED: Record<string, (released: Told, said: Told) => Told> = {
  // Some clients send `null` for no arguments. It was an error of the protocol, which says "expected record".
  "agent projects null": (_, said) => {
    const { result } = said.body as { result: { isError?: boolean } };
    assert.equal(result.isError, undefined);
    return said;
  },
  // The model is told what to correct, as for any other wrong input.
  "agent projects [1]": () => noObject(9, "array"),
  'agent projects "text"': () => noObject(10, "string"),
  // One sentence in place of a dump of Zod, and "Invalid params" in place of "Internal error".
  "no such resource": () => rpcError(104, -32602, "There is no such resource."),
  "no address": () =>
    rpcError(
      105,
      -32602,
      "Invalid resources/read request: params.uri must be a string",
    ),
  "no tool": () =>
    rpcError(
      109,
      -32602,
      "Invalid tools/call request: params.name must be a string",
    ),
  // It is JSON, but no message. "Parse error" is only for what is no JSON.
  "no message": () => noMessage,
  "an agent POST /mcp": () => noMessage,
  // The same form as every other refusal. It was the text "Payload Too Large".
  // Nobody reads what somebody sends who is not signed in. If the length is said, it is 413.
  "nobody sends too much": () => ({
    status: 401,
    headers: { "content-type": "text/plain; charset=utf-8" },
    body: "Sign in",
  }),
  "a person sends too much": () => tooLong,
  "an agent sends too much": () => tooLong,
};

const project = "WEB";
const task = "WEB-1";
const create = { type: "createProject", name: "Web" };
const add = (fields: object, more = {}) => ({
  type: "create",
  fields,
  ...more,
});
const update = (fields: object) => ({ type: "update", task, fields });
const change = (...edits: unknown[]) => ({ project, edits });

/** Bodies for a project with WEB-1 in it. Each is sent over HTTP and, if it is a tool, over MCP. */
const bodies: [string, unknown][] = [
  ["projects", {}],
  ["projects", { text: 1 }],
  ["projects", { text: "x".repeat(201) }],
  ["projects", { after: -1 }],
  ["projects", { after: 1.5 }],
  ["projects", { after: "0" }],
  ["projects", { strange: 1, other: 2 }],
  ["projects", null],
  ["projects", [1]],
  ["projects", "text"],
  ["task", {}],
  ["task", { project, task }],
  ["task", { project, task: "WEB-9" }],
  ["task", { project: "NONE", task }],
  ["task", { project: "web", task: "" }],
  ["workspace", {}],
  ["members", { text: "bo" }],
  ["members", { text: "x".repeat(161) }],
  ["inbox", { before: 0 }],
  ["inbox", { before: 1e20 }],
  ["markRead", {}],
  ["markRead", { through: 0 }],
  ["markRead", { through: 1 }],
  ["project", { project }],
  ["project", { project: "NONE" }],
  ["search", {}],
  ["search", { project: "NONE" }],
  ["search", { filter: { kind: "x", dueBy: "soon", nobody: 1 } }],
  ["search", { filter: { assignee: null, blocked: "no" } }],
  ["metrics", { project }],
  ["metrics", { project, filter: { label: "" } }],
  ["history", { project }],
  ["history", { project, after: -1 }],
  ["history", { project, limit: 201 }],
  ["history", { project, limit: 0.5 }],
  ["history", { project: "NONE", limit: 0 }],
  ["commit", {}],
  ["commit", change()],
  ["commit", change("text")],
  ["commit", change({ type: "destroy" })],
  ["commit", change({})],
  ["commit", change({ type: "create" })],
  ["commit", change(create)],
  ["commit", { ...change(create), project: "NONE", expectedRevision: 1 }],
  ["commit", { ...change({ type: "deleteView", name: "x" }), project: "NONE" }],
  ["commit", { ...change(update({})), expectedRevision: 9 }],
  ["commit", { ...change(update({})), expectedRevision: -1, requestId: "" }],
  ["commit", change(update({ title: " " }))],
  ["commit", change(update({ title: "x".repeat(241) }))],
  ["commit", change(update({ due: "2026-02-29", start: 5 }))],
  ["commit", change(update({ estimate: -1 }))],
  ["commit", change(update({ estimate: 100001 }))],
  ["commit", change(update({ estimate: "1" }))],
  ["commit", change(update({ kind: "x", priority: null }))],
  ["commit", change(update({ labels: ["x", "x"] }))],
  ["commit", change(update({ labels: "x" }))],
  ["commit", change(update({ blockedBy: ["x", "x"], labels: [""] }))],
  ["commit", change(update({ links: ["ftp://a.b", "http://a"] }))],
  ["commit", change(update({ links: ["https://a/" + "b".repeat(2048)] }))],
  ["commit", change(update({ references: ["x"] }))],
  ["commit", change(update({ checklist: [{ title: "" }] }))],
  ["commit", change(update({ archived: true }))],
  ["commit", change(update({ assignee: "somebody" }))],
  ["commit", change(update({ start: "2026-02-02", due: "2026-02-01" }))],
  ["commit", change(update({ cycle: "x" }))],
  ["commit", change(update({ kind: "subtask" }))],
  ["commit", change(update({ parent: task }))],
  ["commit", change(update({ blockedBy: ["WEB-9"] }))],
  ["commit", change({ ...update({}), task: "WEB-9" })],
  ["commit", change({ type: "move", task, column: "x" })],
  ["commit", change({ type: "move", task, column: "todo", before: task })],
  ["commit", change({ type: "move", task, column: "todo", before: "WEB-9" })],
  ["commit", change({ type: "comment", task, body: " " })],
  ["commit", change({ type: "configure", columns: [] })],
  [
    "commit",
    change({
      type: "configure",
      columns: [{ id: "a", name: "A", stage: "backlog", limit: null }],
    }),
  ],
  [
    "commit",
    change({
      type: "configure",
      columns: ["a", "a"].map((id) => ({
        id,
        name: "A",
        stage: "todo",
        limit: 1,
      })),
    }),
  ],
  [
    "commit",
    change({
      type: "configure",
      columns: [{ id: "a", name: "A", stage: "x", limit: 0 }],
    }),
  ],
  [
    "commit",
    change({
      type: "saveCycle",
      cycle: { id: "c", name: "C", start: "2026-02-02", end: "2026-02-01" },
    }),
  ],
  [
    "commit",
    change({ type: "saveView", view: { name: "V", filter: { text: 1 } } }),
  ],
  ["commit", change(update({ title: "  Next  ", labels: [" a "] }))],
  ["commit", { ...change(update({ title: "Once" })), requestId: "one" }],
  ["commit", { ...change(update({ title: "Once" })), requestId: "one" }],
  ["commit", { ...change(update({ title: "Other" })), requestId: "one" }],
  [
    "commit",
    change(
      {
        type: "configure",
        columns: [
          { id: "backlog", name: "Backlog", stage: "backlog", limit: 1 },
          { id: "todo", name: "To do", stage: "todo", limit: null },
        ],
      },
      add({ title: "Second" }),
    ),
  ],
  ["commit", change({ type: "archive", task, archived: true })],
  ["commit", change(update({ title: "Late" }))],
  ["commit", change({ type: "archive", task, archived: false })],
  ["commit", change({ type: "configure", archived: true })],
  ["commit", change(update({ title: "Late" }))],
  ["commit", change({ type: "configure", archived: false })],
  ["history", { project, after: 1 }],
  ["people", { project }],
  ["people", {}],
  ["people", { project, more: 1 }],
  ["me", {}],
  ["nothing", {}],
];

test("every door says the same as in version 0.4.0", async (t) => {
  const { app, a, b, c, org, post, agent } = await setup(t);
  const said: Record<string, Told> = {};
  const note = async (name: string, response: Response | Promise<Response>) => {
    const key = `${String(Object.keys(said).length).padStart(3, "0")} ${name}`;
    said[key] = await told(await response);
  };
  const anna = { cookie: a.cookie };
  const { headers } = agent(["read", "write"]);
  const reader = agent(["read"]).headers;
  const kit = agent(["read", "write"]).headers;
  await note(
    "start",
    post("/api/commit", change(create, add({ title: "One", assignee: b.id })), {
      cookie: b.cookie,
    }),
  );
  let id = 0;
  const rpc = (method: unknown, params?: unknown, as = headers) =>
    post("/mcp", { jsonrpc: "2.0", id: ++id, method, params }, as);

  for (const [name, body] of bodies) {
    const what = name + " " + JSON.stringify(body).slice(0, 120);
    await note("page " + what, post("/api/" + name, body, anna));
    const params = { name, arguments: body };
    await note("agent " + what, rpc("tools/call", params));
  }
  for (const [name, body] of [
    ["commit", change(update({ title: "No" }))],
    ["commit", { strange: 1 }],
    ["markRead", { through: 1 }],
  ] as const) {
    await note("reader " + name, post("/api/" + name, body, reader));
    const params = { name, arguments: body };
    await note("reader tool " + name, rpc("tools/call", params, reader));
  }

  await note("tools", rpc("tools/list"));
  await note("tools of a reader", rpc("tools/list", {}, reader));
  await note("resources", rpc("resources/list"));
  await note("templates", rpc("resources/templates/list"));
  await note("no such resource", rpc("resources/read", { uri: "ui://x" }));
  await note("no address", rpc("resources/read", {}));
  await note("prompts", rpc("prompts/list"));
  await note("no such method", rpc("nothing"));
  await note("ping", rpc("ping"));
  await note("no tool", rpc("tools/call", {}));
  await note("no arguments", rpc("tools/call", { name: "projects" }));
  for (const protocolVersion of ["2025-06-18", "2024-11-05", "1999-01-01"])
    await note(
      "initialize " + protocolVersion,
      rpc("initialize", {
        protocolVersion,
        capabilities: {},
        clientInfo: { name: "Test", version: "1" },
      }),
    );
  const notice = { jsonrpc: "2.0", method: "notifications/initialized" };
  await note("a notice", post("/mcp", notice, headers));
  await note("no message", post("/mcp", { x: 1 }, headers));
  await note(
    "several",
    post(
      "/mcp",
      [1, 2].map((id) => ({ jsonrpc: "2.0", id, method: "ping" })),
      headers,
    ),
  );
  const only = { ...headers, accept: "application/json" };
  await note("no stream", rpc("ping", {}, only));
  await note(
    "another protocol",
    post(
      "/mcp",
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { ...headers, "mcp-protocol-version": "1999-01-01" },
    ),
  );

  const raw = (method: string, path: string, more = {}, body?: string) =>
    app.request(origin + path, {
      method,
      headers: { origin, "content-type": "application/json", ...more },
      ...(body === undefined ? {} : { body }),
    });
  for (const [who, as] of [
    ["nobody", {}],
    ["a person", anna],
    ["an agent", headers],
  ] as const) {
    for (const path of [
      "/",
      "/healthz",
      "/favicon.ico",
      "/mcp",
      "/api/projects",
      "/api/me",
      "/api/people",
      "/nothing",
      "/api/nothing",
      "/access/nothing",
      "/.well-known/oauth-protected-resource/mcp",
    ])
      for (const method of ["GET", "POST", "DELETE", "HEAD", "OPTIONS"])
        await note(
          `${who} ${method} ${path}`,
          raw(method, path, as, method === "POST" ? "{}" : undefined),
        );
    await note(`${who} sends no JSON`, raw("POST", "/api/projects", as, "{x"));
    await note(`${who} sends nothing`, raw("POST", "/api/projects", as));
    await note(`${who} sends no JSON to MCP`, raw("POST", "/mcp", as, "{x"));
    await note(
      `${who} sends too much`,
      raw("POST", "/api/projects", as, "x".repeat(2 * 1024 * 1024 + 1)),
    );
    await note(
      `${who} from elsewhere`,
      raw("POST", "/api/projects", { ...as, origin: "https://x.test" }, "{}"),
    );
    await note(
      `${who} reads from elsewhere`,
      raw("GET", "/healthz", { ...as, origin: "https://x.test" }),
    );
    await note(
      `${who} without an origin`,
      raw("POST", "/api/projects", { ...as, origin: "" }, "{}"),
    );
    await note(
      `${who} in an unknown organization`,
      raw("POST", "/api/projects", { ...as, "x-organization": "org_x" }, "{}"),
    );
    await note(
      `${who} with another member`,
      raw("POST", "/api/projects", { ...as, "x-member": c.id }, "{}"),
    );
  }
  await note(
    "somebody of another organization",
    post("/api/projects", {}, { cookie: c.cookie, "x-organization": org }),
  );
  await note(
    "a call with a trace",
    post(
      "/api/projects",
      {},
      { ...kit, "x-kit-trace": "0b0e4d8e-2f0a-4a53-9a53-1f6f5a3b2c1d" },
    ),
  );

  // Each release has another version. It is in the panel too, and the address of the panel is made from what is in it.
  const { version } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  const panel = createHash("sha256")
    .update(readFileSync(new URL("../dist/web/panel.html", import.meta.url)))
    .digest("hex")
    .slice(0, 16);
  const released = JSON.parse(
    readFileSync(file, "utf8")
      .replaceAll('"version": "0.4.0"', `"version": "${version}"`)
      .replaceAll(/(?<=project-)[0-9a-f]{16}(?=\.html)/g, panel),
  );
  assert.deepEqual(Object.keys(said), Object.keys(released));
  const wrong = Object.keys(said).filter((name) => {
    const [before, now] = [asData(released[name]), asData(said[name])];
    const expected = CHANGED[name.slice(4)]?.(before, now) ?? before;
    return !isDeepStrictEqual(now, expected);
  });
  // All of them at once, because one cause often changes many.
  for (const name of wrong)
    t.diagnostic(name + "\n" + JSON.stringify(said[name]));
  assert.deepEqual(wrong, []);
});
