/** How clients find Kit, and how products look through it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import { endpoint } from "../src/address.ts";
import { panel } from "../src/home.ts";
import { publicTools, route, routeView, withPrefix } from "../src/tools.ts";
import { gateway } from "./gateway.ts";
import { type Handler, kit, names, product, reply, tables, text, tool } from "./support.ts";

const env = {
  AGENT_ACCESS_ID: "project_front",
  AGENT_ACCESS_SECRET: "development",
  AGENT_ACCESS_URL: "https://access.example.com",
  KIT_ORIGIN: "https://kit.example.com",
};
const work = { handle: "office", personal: false };

test("Only trusted service addresses are allowed", () => {
  for (const url of [
    "https://example.com/mcp?secret=key",
    "https://name:password@example.com/mcp",
    "https://example.com/mcp#x",
    "http://office.example.com/mcp",
    "file:///tmp/mcp",
  ])
    assert.ok(Result.isFailure(endpoint(url)), url);
  const here = "http://127.0.0.1:4600/mcp";
  assert.deepEqual(endpoint(here), Result.succeed(here));
  assert.throws(() => gateway({ ...env, KIT_ORIGIN: `${env.KIT_ORIGIN}/prefix` }));
});

test("A setting from an earlier version stops Kit, and says what to do", () => {
  assert.throws(
    () => gateway({ ...env, OFFICE_MCP: "https://office.example.com/mcp" }),
    /OFFICE_MCP.*agent-access permit/,
  );
  assert.throws(() => gateway({ ...env, KIT_SITES_PUBLISH: "1" }), /KIT_SITES_PUBLISH/);
});

test("Clients discover one OAuth audience", async () => {
  const { fetch: handle } = gateway(env, () => {});
  const metadata = await handle(
    new Request(`${env.KIT_ORIGIN}/.well-known/oauth-protected-resource/mcp`),
  );
  assert.deepEqual(await metadata.json(), {
    authorization_servers: [env.AGENT_ACCESS_URL],
    resource: `${env.KIT_ORIGIN}/mcp`,
    scopes_supported: ["read", "write", "publish"],
    bearer_methods_supported: ["header"],
  });
  const request = (headers: Record<string, string> = {}) =>
    handle(new Request(`${env.KIT_ORIGIN}/mcp`, { method: "POST", headers }));
  const response = await request();
  assert.equal(response.status, 401);
  assert.match(
    response.headers.get("www-authenticate") ?? "",
    /kit.example.com\/.well-known\/oauth-protected-resource\/mcp/,
  );
  assert.equal((await request({ origin: "https://another.example.com" })).status, 403);
});

test("Every tool gets the handle of its product, and tools for panels stay with panels", () => {
  const app = { visibility: ["app"] };
  const own = tool("load_card");
  own._meta.ui = app;
  const shown = publicTools(work, [tool("share"), tool("edit", { panel: true }), own]);
  assert.deepEqual(
    shown.map(({ name, _meta }) => [name, _meta?.ui]),
    [
      ["office_share", undefined],
      ["office_edit", undefined],
      // From before 0.2, and only for the tools that were there then.
      ["edit", app],
      ["office_load_card", app],
    ],
  );
  const [publish] = publicTools(work, [tool("publish_site", { requires: ["version"] })]);
  assert.deepEqual(publish?.inputSchema.required, ["version"]);
});

test("Two products with the same panel do not get into each other's way", () => {
  const read = tool("read_board");
  read._meta.ui = { resourceUri: "ui://agent-boards/v1.html" };
  const [one, two] = ["boards", "boards2"].map(
    (handle) => publicTools({ handle, personal: false }, [read])[0]?._meta?.ui,
  ) as { resourceUri: string }[];
  assert.equal(one?.resourceUri, "ui://kit/boards/agent-boards/v1.html");
  assert.notEqual(one?.resourceUri, two?.resourceUri);
  assert.deepEqual(routeView(two?.resourceUri ?? ""), {
    ...{ handle: "boards2", uri: "ui://agent-boards/v1.html" },
  });
  assert.deepEqual(route("boards2_read_board"), {
    ...{ handle: "boards2", tool: "read_board", plain: false },
  });
});

test("A panel learns what its tools are called, and stays in standards mode", () => {
  const page = { uri: "ui://x", text: "<!doctype html><title>Board</title>" };
  assert.deepEqual(withPrefix("boards", page), {
    uri: page.uri,
    text: '<!doctype html><meta name="agent-kit-tools" content="boards_"><title>Board</title>',
  });
});

test("Panel preferences keep the product's sandbox and private metadata", () => {
  const csp = { connectDomains: [], resourceDomains: [] };
  const view = panel({ uri: "ui://x", text: "hello", _meta: { private: true, ui: { csp } } });
  assert.equal(view.text, "hello");
  const meta = view._meta as { private?: boolean; ui: { csp?: object } };
  assert.equal(meta.private, true);
  assert.equal(meta.ui.csp, csp);
  assert.equal(view._meta.ui.preferredDisplayMode, "fullscreen");
});

test("Products get only the pass that is made for them, and a failed one leaves the others", async (t) => {
  const received: (string | null)[] = [];
  let mayUse = true;
  const service: Handler = (request) => {
    received.push(request.headers.get("authorization"));
    return product([tool("open"), { ...tool("unregistered"), _meta: {} }], () =>
      reply({ ...text("Edited"), _meta: { private: "panel only" } }),
    )(request);
  };
  const { ask, call } = await kit(
    t,
    { office: service, sites: () => new Response(null, { status: 503 }) },
    { grant: () => (mayUse ? {} : null) },
  );
  assert.deepEqual(names(await ask("tools/list")), ["kit_home", "office_open"]);
  assert.deepEqual((await call("office_open")).result._meta, { private: "panel only" });
  assert.deepEqual([...new Set(received)], ["Bearer kit_office"]);
  const before = received.length;
  mayUse = false;
  assert.deepEqual(names(await ask("tools/list")), ["kit_home"]);
  assert.match((await call("office_open")).error?.message ?? "", /not shared/);
  assert.equal(received.length, before);
});

test("A streamed answer can be split anywhere and hold progress", async (t) => {
  const { call } = await kit(t, {
    brain: async (request) => {
      const { method } = (await request.json()) as { method: string };
      const result =
        method === "tools/list" ? { tools: [tool("find", {}, true)] } : text("Résumé 年");
      const frame = JSON.stringify({ jsonrpc: "2.0", id: 1, result });
      const body = new TextEncoder().encode(
        `data: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: ${frame}\n\n`,
      );
      const stream = new ReadableStream({
        start(controller) {
          for (const byte of body) controller.enqueue(Uint8Array.of(byte));
          controller.close();
        },
      });
      return new Response(stream, {
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      });
    },
  });
  assert.deepEqual((await call("brain_find")).result.content, text("Résumé 年").content);
});

test("What is personal says so, and never stands next to shared work", async (t) => {
  const { ask, call } = await kit(
    t,
    { tables, diary: product([tool("list", { home: { search: "text" } }, true)], () => reply({})) },
    { grant: (handle) => ({ personal: handle === "diary" }) },
  );
  const { tools } = (await ask("tools/list")).result;
  const diary = tools.find(({ name }: { name: string }) => name === "diary_list");
  assert.match(diary.description, /This is personal/);
  const { items, partial } = (await call("kit_home")).result.structuredContent;
  assert.deepEqual([items.length, partial], [1, false]);
});

test("Admins can read what each agent did, without anything that somebody wrote", async (t) => {
  let answer: () => Response = () => reply(text("Secret plan"));
  const refresh = tool("refresh_base", {}, true);
  refresh._meta.ui = { visibility: ["app"] };
  const { call, reported } = await kit(t, {
    tables: product([tool("edit_base"), tool("read_base", {}, true), refresh], () => answer()),
  });
  await call("tables_edit_base", { says: "Secret plan" });
  await call("tables_refresh_base");
  await call("tables_Secret plan");
  answer = () => new Response(null, { status: 502 });
  await call("tables_edit_base");
  await call("tables_read_base");
  const actions = await reported();
  assert.deepEqual(
    actions.map(({ product, action, outcome }) => [product, action, outcome]),
    [
      ["tables", "edit_base", "ok"],
      ["tables", "edit_base", "unconfirmed"],
      ["tables", "read_base", "failed"],
    ],
  );
  const [first] = actions;
  assert.deepEqual(
    [first?.organization, first?.person, first?.connection],
    ["org_1", "usr_1", "con_1"],
  );
  assert.ok(first?.trace);
  assert.doesNotMatch(JSON.stringify(actions), /Secret/);
});
