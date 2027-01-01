/**
 * How much must a model read before it does anything? It gets the name, the description and the arguments of every tool
 * of every product, in each conversation. This starts the real products on loopback, asks Kit for its tools as a client
 * does, and counts what a model gets to see. Agent Access is a stand-in, and no model is called. A token is taken for 4
 * characters, which is enough to compare.
 *
 * `--against <ref>` also runs the products of that version. Office is not in it, because it needs containers.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { type Pretend, pretendPeople } from "@agent-access/client/testing";
import { serve } from "@hono/node-server";

const { BENCH_OUT, BENCH_VERSION, BENCH_MACHINE } = process.env;
if (!BENCH_OUT) throw Error("Run it with `pnpm bench`");

const home = mkdtempSync(join(tmpdir(), "kit-bench-"));
// Products must not read or write what this computer's user has.
process.env.HOME = home;
process.env.AGENT_MEMORY_HOME = join(home, "memory");
process.on("exit", () => rmSync(home, { recursive: true, force: true }));

interface App {
  fetch(request: Request): Response | Promise<Response>;
}
interface Start {
  origin: string;
  people: Pretend;
  person: string;
  organization: string;
  folder: string;
}
// By a name that the compiler does not follow: the products have compiler settings of their own.
const { open: products }: { open: Record<string, (start: Start) => Promise<{ app: App }>> } =
  await import(join(import.meta.dirname, "../pilot/products.mjs"));

/** Listens on a free port. What answers can come later, because it has to know its address. */
async function listen(answer: App["fetch"]) {
  const options = { port: 0, hostname: "127.0.0.1", overrideGlobalObjects: false };
  const server = serve({ ...options, fetch: answer });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

const scopes = ["read", "write", "publish"] as const;
const open: object[] = [];
for (const [handle, start] of Object.entries(products)) {
  const running: { app?: App } = {};
  const origin = await listen(
    (request) => running.app?.fetch(request) ?? new Response(null, { status: 503 }),
  );
  const resource = `${origin}/mcp`;
  const pretend = pretendPeople({ origin, resource, scopes });
  const personal = handle === "memory";
  // Access says that a pass came through Kit, and CRM and Memory answer differently then.
  const people: Pretend = {
    ...pretend,
    async agent(request) {
      const who = await pretend.agent(request);
      return who instanceof Response ? who : { ...who, kit: { personal } };
    },
  };
  const organization = people.organization("Team");
  const { id: person } = people.person("Ann", organization);
  ({ app: running.app } = await start({ origin, people, person, organization, folder: home }));
  const token = people.allow(person, { organization, scopes });
  const pass = { token, expiresAt: new Date(Date.now() + 600_000).toISOString() };
  open.push({ handle, name: handle, resource, personal, scopes, pass });
}

const access = await listen((request) => {
  const answers: Record<string, unknown> = {
    "/v1/agent": {
      person: { id: "usr_1", name: "Ann", email: "ann@example.com", confirmed: true },
      ...{ organizations: [], principals: ["person:usr_1"], signedOutAt: null },
      organization: "org_1",
      agent: { id: "con_1", name: "Claude" },
      scopes,
    },
    "/v1/products": open,
    "/v1/record": {},
  };
  const answer = answers[new URL(request.url).pathname];
  return answer ? Response.json(answer) : new Response(null, { status: 404 });
});
/** A port that was free a moment ago. */
async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  server.close();
  await once(server, "close");
  return address.port;
}
// As people run it, because an older Kit that this is compared with has other functions inside.
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const kit = spawn(process.execPath, [join(import.meta.dirname, "../src/main.ts")], {
  env: {
    PATH: process.env.PATH,
    PORT: String(port),
    AGENT_ACCESS_URL: access,
    AGENT_ACCESS_ID: "project_kit",
    AGENT_ACCESS_SECRET: "secret",
    KIT_ORIGIN: origin,
    KIT_REFERENCE_KEYS: "0".repeat(64),
  },
  // Its log says which product did not answer. Standard output is for the result.
  stdio: ["ignore", 2, 2],
});
process.on("exit", () => kit.kill());
const isUp = () =>
  fetch(`${origin}/healthz`).then(
    ({ ok }) => ok,
    () => false,
  );
while (!(await isUp())) {
  assert.equal(kit.exitCode, null, "Kit did not start");
  await pause(50);
}
const response = await fetch(`${origin}/mcp`, {
  method: "POST",
  headers: {
    authorization: "Bearer any",
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2025-11-25",
  },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
});
interface Tool {
  name: string;
  description?: string;
  inputSchema: object;
  _meta?: { ui?: { visibility?: string[] } };
}
const { result } = (await response.json()) as {
  result: { tools: Tool[]; _meta: { partial: boolean } };
};
assert.equal(result._meta.partial, false, "A product did not answer");

/** Panels call some tools themselves, and a model never sees those. */
const forModel = ({ _meta }: Tool) => _meta?.ui?.visibility?.includes("model") ?? true;
const read = result.tools.filter(forModel).map(({ name, description, inputSchema }) => ({
  name,
  product: name.slice(0, name.indexOf("_")),
  tokens: JSON.stringify({ name, description, inputSchema }).length / 4,
}));
const listed = [...new Set(read.map(({ product }) => product))];
for (const handle of ["kit", ...Object.keys(products)])
  assert(listed.includes(handle), `Kit lists no tool of ${handle}`);

const sum = (some: typeof read) => ({
  tokens: some.reduce((total, { tokens }) => total + tokens, 0),
  tools: some.length,
});
// A tool that is new or gone is in one version only, so only the sums show what it costs.
const cases = [
  { id: "all products", group: "everything", values: sum(read) },
  ...listed.map((product) => ({
    id: `all of ${product}`,
    group: "whole product",
    values: sum(read.filter((tool) => tool.product === product)),
  })),
  ...read.map(({ name, product, tokens }) => ({
    id: name,
    group: `one tool of ${product}`,
    from: product,
    values: { tokens },
  })),
];
writeFileSync(
  BENCH_OUT,
  JSON.stringify({
    benchmark: "tools",
    form: "synthetic",
    question: "How much must a model read before it does anything?",
    data: {
      source: "evals/tools.ts, with the products of the same commit",
      version: "1",
      licence: "Apache-2.0",
    },
    subject: { name: "agent-kit", version: BENCH_VERSION },
    run: {
      command: "pnpm bench",
      machine: BENCH_MACHINE,
      at: new Date().toISOString(),
      model: null,
    },
    metrics: {
      tokens: { unit: "tokens", better: "lower" },
      tools: { unit: "tools", better: "lower" },
    },
    main: "tokens",
    cases,
  }),
);
// The products keep their servers and databases open.
process.exit();
