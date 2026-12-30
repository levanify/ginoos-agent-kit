/** Which tools, panels and links a connection finds. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { editBase, kit, listBases, names, product, reply, tables, text, tool } from "./support.ts";

test("New discovery withdraws tools and old requirements never authorize calls", async (t) => {
  let offered = [editBase, listBases],
    calls = 0;
  const h = await kit(t, {
    tables: (r) =>
      product(offered, () => {
        calls++;
        return reply(text("edited"));
      })(r),
  });
  assert.ok(names(await h.ask("tools/list")).includes("tables_edit_base"));
  offered = [tool("edit_base", { requires: ["revision"] })];
  assert.equal((await h.call("tables_edit_base")).result.isError, true);
  offered = [listBases];
  assert.ok(!names(await h.ask("tools/list")).includes("tables_edit_base"));
  assert.ok((await h.call("tables_edit_base", { revision: 1 })).error);
  assert.equal(calls, 0);
});

test("Discovery follows tool and resource cursors and reports interrupted refresh", async (t) => {
  let loop = false;
  const h = await kit(t, {
    tables,
    office: async (req) => {
      const { method, params } = (await req.json()) as {
        method: string;
        params: { cursor?: string };
      };
      const cursor = !params.cursor || loop ? { nextCursor: "more" } : {};
      return reply({
        ...cursor,
        ...(method === "tools/list"
          ? { tools: [tool(params.cursor ? "open" : "search")] }
          : {
              resources: [
                {
                  uri: `ui://office/${params.cursor ? "b" : "a"}`,
                  name: "view",
                },
              ],
            }),
      });
    },
  });
  assert.ok(names(await h.ask("tools/list")).includes("office_open"));
  assert.equal(
    (await h.ask("resources/list")).result.resources.filter(
      (x: { name: string }) => x.name === "view",
    ).length,
    2,
  );
  loop = true;
  assert.equal((await h.ask("tools/list")).result._meta.partial, true);
  assert.equal((await h.ask("resources/list")).result._meta.partial, true);
  assert.ok((await h.call("office_open")).result.isError);
});
test("An ambiguous panel callback cannot dispatch by registration order", async (t) => {
  let count = 0;
  const service = product([tool("show", { panel: true }, true)], () => {
    count++;
    return reply(text("shown"));
  });
  const h = await kit(t, { office: service, video: service });
  const offered = names(await h.ask("tools/list"));
  assert.ok(offered.includes("office_show") && offered.includes("video_show"));
  assert.ok(!offered.includes("show"));
  assert.ok((await h.call("show")).error);
  assert.equal(count, 0);
});
test("Operator can distinguish list, resources, Home, its child read and a named call", async (t) => {
  const h = await kit(t, { tables });
  await h.ask("tools/list");
  await h.ask("resources/list");
  await h.call("kit_home");
  await h.call("tables_list_bases");
  assert.deepEqual(
    h.logs.map((x) => x.event),
    ["tools/list", "resources/list", "home/read", "home", "tool"],
  );
  assert.equal(h.logs[2]?.trace, h.logs[3]?.trace);
  assert.equal(new Set(h.logs.map((x) => x.trace)).size, 4);
});

test("Links convey no authority, recheck live actions and hide restricted results", async (t) => {
  let grant = true;
  let personal = false;
  let tenant = "team";
  let calls = 0;
  const tools = [
    tool("get", { scope: "read", reference: ["kind", "id"] }, true),
    tool("save", { reference: ["id"] }),
  ];
  const get = product(tools, () => {
    calls++;
    return reply(text("Private deal"));
  });
  const { call, ask, logs } = await kit(
    t,
    { crm: get },
    {
      grant: () => (grant ? { personal } : null),
      env: { KIT_REFERENCE_KEYS: "ab".repeat(32) },
      organization: () => tenant,
    },
  );
  assert(
    (await ask("tools/list")).result.tools.some(
      (t: { name: string }) => t.name === "kit_reference",
    ),
  );
  const link = (
    await call("kit_reference", {
      tool: "crm_get",
      locator: { kind: "deals", id: "secret" },
    })
  ).result;
  const { reference } = link.structuredContent;
  assert.match(reference, /^kitref\.v1\./);
  assert(!JSON.stringify(link).includes("Private"));
  const resolve = (id = reference) => call("kit_resolve", { reference: id });
  assert.equal((await resolve()).result.content[0].text, "Private deal");
  assert((await resolve(`${reference}x`)).result.isError);
  assert(
    (
      await call("kit_reference", {
        tool: "crm_save",
        locator: { id: "secret" },
      })
    ).result.isError,
  );
  tenant = "different";
  assert((await resolve()).result.isError);
  tenant = "team";
  grant = false;
  assert((await resolve()).result.isError);
  grant = true;
  personal = true;
  assert((await resolve()).result.isError);
  personal = false;
  tools.shift();
  assert((await resolve()).result.isError);
  assert.equal(calls, 2);
  assert(!JSON.stringify(logs).includes("secret"));
});

test("A full tenant sheds excess work while another can read, then recovers its slot", async (t) => {
  let team = "org_a";
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  const service = product([tool("read_base", {}, true)], async () => {
    calls++;
    if (calls === 1) {
      entered();
      await gate;
    }
    return reply(text("{}"));
  });
  const { send, logs } = await kit(
    t,
    { tables: service },
    { env: { KIT_MAX_IN_FLIGHT: "1" }, organization: () => team },
  );
  const read = () =>
    send("tools/call", {
      name: "tables_read_base",
      arguments: { base: "b_1" },
    });
  const first = read();
  try {
    await Promise.race([
      started,
      first.then(() => {
        throw Error("Initial read did not reach the product");
      }),
    ]);
    const crowded = await read();
    assert.equal(crowded.status, 429);
    assert.equal(crowded.headers.get("retry-after"), "2");
    assert.equal(calls, 1);
    team = "org_b";
    const other = await read();
    assert.equal(other.status, 200);
    assert.equal(calls, 2);
  } finally {
    release();
  }
  assert.equal((await first).status, 200);
  team = "org_a";
  assert.equal((await read()).status, 200);
  assert.equal(calls, 3);
  assert.equal(logs.filter((e) => e.reason === "capacity" && e.organization === "org_a").length, 1);
});
