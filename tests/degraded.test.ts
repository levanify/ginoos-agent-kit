/** A product that is slow, down or wrong holds up nothing else. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  editBase,
  type Handler,
  kit,
  listBases,
  names,
  product,
  reply,
  tables,
  text,
  tool,
  work,
} from "./support.ts";

const stuck: Handler = () => new Promise(() => {});

test(
  "A product that never answers holds up neither the home view nor discovery",
  { timeout: 10_000 },
  async (t) => {
    const { ask, call } = await kit(t, { tables, whiteboard: stuck });
    const [home, list] = await Promise.all([call("kit_home"), ask("tools/list")]);
    assert.equal(home.result.structuredContent.partial, true);
    assert.equal(home.result.structuredContent.items[0].id, "b_1");
    assert.ok(
      list.result.tools.some((tool: { name: string }) => tool.name === "tables_list_bases"),
    );
  },
);

test("A request that a product rejects comes back with its reason", async (t) => {
  const { call } = await kit(t, {
    tables: product([editBase], () =>
      Response.json({
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32602, message: "edits must be a list" },
      }),
    ),
  });
  const { result } = await call("tables_edit_base");
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /edits must be a list/);
  assert.equal(result._meta?.kit?.unconfirmed, undefined);
});

test("An unclear outcome is marked, and lost access is not mistaken for one", async (t) => {
  let status = 500;
  const { call } = await kit(t, {
    tables: product([editBase], () => new Response(null, { status })),
  });
  const { result } = await call("tables_edit_base");
  assert.equal(result.isError, true);
  assert.equal(result._meta.kit.unconfirmed, true);
  status = 401;
  const denied = await call("tables_edit_base");
  assert.match(denied.error?.message ?? "", /not shared/);
});

test("The home view puts what was changed last on top, and says how to open it", async (t) => {
  const asked: unknown[] = [];
  const { call } = await kit(t, {
    tables: product([listBases], async (req) => {
      asked.push(((await req.json()) as { params: unknown }).params);
      return work("read_base", [{ id: "b_1", at: "2026-12-28T09:00:00Z" }]);
    }),
    office: product([tool("search", { home: { search: "query" } }, true)], () =>
      work("open", [{ id: "a_1", at: "2026-12-01T09:00:00Z" }, { id: "a_2" }]),
    ),
    brain: product([tool("search", { start: "Browse" }, true)], () =>
      assert.fail("Brain has no list of work"),
    ),
  });
  const { result } = await call("kit_home", { query: "sales" });
  const { items, start, partial } = result.structuredContent;
  assert.deepEqual(
    items.map((item: { id: string; open: object }) => [item.id, item.open]),
    [
      ["b_1", { tool: "tables_read_base", arguments: { base: "b_1" } }],
      ["a_1", { tool: "office_open", arguments: { base: "a_1" } }],
      ["a_2", { tool: "office_open", arguments: { base: "a_2" } }],
    ],
  );
  assert.deepEqual(start, [{ title: "Browse", open: { tool: "brain_search", arguments: {} } }]);
  assert.equal(partial, false);
  assert.deepEqual(asked, [{ name: "list_bases", arguments: { text: "sales" } }]);
});

test("Tools stay in the chat while their product does not answer", async (t) => {
  let down = false;
  const { ask, call, logs } = await kit(t, {
    tables,
    office: (req) =>
      down
        ? new Response(null, { status: 502 })
        : product([tool("open")], () => reply(text("shown")))(req),
  });
  const before = await ask("tools/list");
  assert.ok(names(before).includes("office_open"));
  down = true;
  const during = await ask("tools/list");
  assert.deepEqual(names(during), names(before));
  assert.equal(during.result._meta.partial, true);
  assert.equal(logs.at(-2)?.event, "look");
  assert.equal(logs.at(-2)?.reason, "status 502");
  down = false;
  assert.equal((await call("office_open")).result.content[0].text, "shown");
});

test("A connection that Kit has not seen is told which products are missing", async (t) => {
  const { ask } = await kit(t, {
    tables,
    office: () => new Response(null, { status: 502 }),
  });
  const { result } = await ask("tools/list");
  assert.equal(result._meta.partial, true);
  assert.equal(result.tools[0].name, "kit_home");
  assert.match(result.tools[0].description, /Not answering.*office/);
});

test("Remembered tools are for one connection, and only while Access and the product agree", async (t) => {
  let down = false,
    status = 502,
    connection = "con_1",
    scopes = ["read", "write"],
    allowed = true;
  const { ask } = await kit(
    t,
    {
      tables,
      office: (req) =>
        down
          ? new Response(null, { status })
          : product([tool("open", {}, true), tool("edit")], () => reply({}))(req),
    },
    { grant: () => (allowed ? { scopes } : null), connection: () => connection },
  );
  const office = async () =>
    names(await ask("tools/list")).filter((name) => name.startsWith("office_"));
  assert.deepEqual(await office(), ["office_open", "office_edit"]);
  down = true;
  connection = "con_2";
  assert.deepEqual(await office(), []);
  connection = "con_1";
  assert.deepEqual(await office(), ["office_open", "office_edit"]);
  scopes = ["read"];
  assert.deepEqual(await office(), []);
  status = 403;
  assert.deepEqual(await office(), []);
  status = 502;
  allowed = false;
  assert.deepEqual(await office(), []);
});

test("A product without the contract is left out, and the operator reads why", async (t) => {
  const { ask, logs } = await kit(t, {
    tables,
    office: product([{ ...tool("open"), _meta: {} }], () => reply({})),
  });
  assert.deepEqual(names(await ask("tools/list")), [
    "kit_home",
    "tables_list_bases",
    "tables_edit_base",
  ]);
  assert.equal(logs[0]?.product, "office");
  assert.equal(logs[0]?.reason, "no contract");
});

test("After a broken answer Kit names the product and what to do next", async (t) => {
  const { call } = await kit(t, {
    tables: product(
      [tool("read_base", {}, true), editBase],
      () => new Response("{", { status: 502 }),
    ),
  });
  const said = async (name: string) => (await call(name)).result.content[0].text;
  const read = await said("tables_read_base");
  assert.match(read, /^Tables did not answer/);
  assert.doesNotMatch(read, /change ID/);
  const edit = await said("tables_edit_base");
  assert.match(edit, /^Tables did not confirm/);
  assert.match(edit, /very same call/);
});

test("A panel keeps what it shows when Kit restarts while the product is down", async (t) => {
  const { call } = await kit(t, {
    office: () => new Response(null, { status: 502 }),
  });
  const { result } = await call("edit", { says: "typed" });
  assert.equal(result._meta.kit.unconfirmed, true);
  assert.match(result.content[0].text, /did nothing/);
});

test("A product with an address that Kit does not take is the only one missing", async (t) => {
  const { ask, call } = await kit(
    t,
    { tables, whiteboard: tables },
    { grant: (handle) => (handle === "whiteboard" ? { suffix: "?team=acme" } : {}) },
  );
  const list = await ask("tools/list");
  assert.ok(names(list).includes("tables_list_bases"));
  assert.match(
    list.result.tools[0].description,
    /Not answering when this list was made: whiteboard/,
  );
  assert.equal((await ask("resources/list")).result._meta.partial, true);
  assert.equal((await call("kit_home")).result.structuredContent.items.length, 1);
  assert.equal((await call("tables_edit_base")).result.isError, undefined);
  assert.match((await call("whiteboard_edit_base")).result.content[0].text, /could not reach/);
});

test("Somebody whose only product is down still gets the home view, which says so", async (t) => {
  const { ask, call } = await kit(t, { tables: () => new Response(null, { status: 500 }) });
  assert.deepEqual(names(await ask("tools/list")), ["kit_home"]);
  assert.equal((await ask("resources/list")).result.resources.length, 1);
  const { structuredContent } = (await call("kit_home")).result;
  assert.deepEqual([structuredContent.partial, structuredContent.items], [true, []]);
});

test("Tools are remembered for everybody who asks while a product is down", async (t) => {
  let up = true;
  const asked = Promise.withResolvers<void>();
  const fails = Promise.withResolvers<void>();
  const { ask } = await kit(t, {
    tables: async (request) => {
      if (up) return tables(request);
      asked.resolve();
      await fails.promise;
      return new Response(null, { status: 500 });
    },
  });
  await ask("tools/list");
  up = false;
  const first = ask("tools/list");
  await asked.promise;
  const second = ask("tools/list");
  fails.resolve();
  for (const list of await Promise.all([first, second]))
    assert.ok(names(list).includes("tables_edit_base"));
});

test("A tool with a wrong panel is left out, and the others of its product stay", async (t) => {
  const odd = tool("odd", {}, true);
  odd._meta.ui = { resourceUri: 5 };
  const { ask } = await kit(t, { tables: product([listBases, odd], stuck) });
  assert.deepEqual(names(await ask("tools/list")), ["kit_home", "tables_list_bases"]);
});
