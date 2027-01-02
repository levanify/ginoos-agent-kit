/**
 * Every action, tried as everybody who could call it. A new one does not compile until it has an example here.
 * The example then runs over MCP and HTTP, as each role, twice, and against an old revision.
 */
import assert from "node:assert/strict";
import { ROLES } from "@agent-access/client";
import { Schema } from "effect";
import { afterAll, type TestContext, test } from "vitest";
import type { ActionName } from "../src/actions.ts";
import { must, setup, start } from "./support.ts";

const server = start({ after: afterAll });

type Example = {
  /** `note` is one of Alice at revision 2. */
  input(note: string): Record<string, unknown>;
  /** A part of the answer that shows that it worked. */
  gives(note: string, organization: string): object;
  /** Who may do it with a note that is shared with them. "member" is for what is about no note. */
  least: "viewer" | "editor" | "member";
};
const page = (note: string, organization: string) => ({
  id: note,
  url: `http://localhost:4700/?organization=${organization}&note=${note}`,
});
const history = [
  { revision: 2, title: "Plan", author: "Alice via Claude" },
  { revision: 1, title: "Draft" },
];
const examples: Record<ActionName, Example> = {
  list_notes: {
    least: "member",
    input: () => ({ text: "pla" }),
    gives: (note) => ({ notes: [{ id: note, title: "Plan", revision: 2 }], next: null }),
  },
  create_note: {
    least: "member",
    input: () => ({ title: "Second", body: "Text", changeId: "second" }),
    gives: () => ({ title: "Second", body: "Text", revision: 1 }),
  },
  read_note: {
    least: "viewer",
    input: (note) => ({ note }),
    gives: (note, organization) => ({
      ...page(note, organization),
      title: "Plan",
      body: "One",
      revision: 2,
    }),
  },
  view_note: {
    least: "viewer",
    input: (note) => ({ note }),
    gives: (note, organization) => ({
      ...page(note, organization),
      title: "Plan",
      body: "One",
      writable: true,
      history,
    }),
  },
  edit_note: {
    least: "editor",
    input: (note) => ({ note, revision: 2, body: "Two" }),
    gives: (note, organization) => ({
      ...page(note, organization),
      title: "Plan",
      body: "Two",
      revision: 3,
    }),
  },
  add_to_note: {
    least: "editor",
    input: (note) => ({ note, text: "Two", changeId: "add" }),
    gives: (note, organization) => ({
      ...page(note, organization),
      title: "Plan",
      body: "One\nTwo",
      revision: 3,
    }),
  },
  note_history: {
    least: "viewer",
    input: (note) => ({ note }),
    gives: () => ({ history }),
  },
  restore_note: {
    least: "editor",
    input: (note) => ({ note, revision: 2, from: 1 }),
    gives: (note, organization) => ({
      ...page(note, organization),
      title: "Draft",
      body: "One",
      revision: 3,
    }),
  },
};

const json = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown));
const made = Schema.Struct({ id: Schema.String });
const list = Schema.Struct({ notes: Schema.Array(made) });
const operation = Schema.Struct({ operationId: Schema.String });
const openApi = Schema.Struct({
  servers: Schema.Tuple([Schema.Struct({ url: Schema.String })]),
  paths: Schema.Record(Schema.String, Schema.Record(Schema.String, operation)),
});

async function prepare(t: TestContext) {
  const world = await setup(t, server);
  const { app, send, key } = world;
  const answer = await send(key, "POST", "/v1/notes", { title: "Draft", body: "One" });
  const { id: note } = Schema.decodeUnknownSync(made)(await answer.json());
  await send(key, "POST", `/v1/notes/${note}/edits`, { revision: 1, title: "Plan" });

  const { paths, servers } = Schema.decodeUnknownSync(openApi)(
    await (await app.request("/v1/openapi.json")).json(),
  );
  /** The request for an action, at the address that OpenAPI gives for it. */
  function requestFor(name: string, { note, ...input }: Record<string, unknown>) {
    for (const [path, methods] of Object.entries(paths))
      for (const [method, { operationId }] of Object.entries(methods)) {
        if (operationId !== name) continue;
        const address = path.replace("{note}", String(note));
        if (method !== "get") return ["POST", address, input] as const;
        const query = new URLSearchParams(
          Object.entries(input).map(([key, value]) => [key, String(value)]),
        );
        return ["GET", `${address}?${query}`] as const;
      }
    throw Error(`${name} is not in OpenAPI`);
  }
  function http(token: string, name: string, input: Record<string, unknown>) {
    const [method, path, body] = requestFor(name, input);
    return send(token, method, servers[0].url + path, body);
  }
  /** As Alice does it on the page. */
  function onPage(name: string, input: Record<string, unknown>) {
    const [method, path, body] = requestFor(name, input);
    return world.browse(world.alice.cookie, method, `/api/${world.studio}${path}`, body);
  }
  /** Everything that a write of Alice could change. */
  async function everything() {
    const { notes } = Schema.decodeUnknownSync(list)(
      await (await send(key, "GET", "/v1/notes")).json(),
    );
    return Promise.all(
      notes.map(async ({ id }) => (await send(key, "GET", `/v1/notes/${id}/view`)).json()),
    );
  }
  return { ...world, note, http, onPage, everything };
}

for (const [name, { input, gives, least }] of Object.entries(examples)) {
  const isAboutNote = Object.hasOwn(input(""), "note");

  test(`${name}: works the same over MCP, HTTP and the page, and is reported once if an agent chose it`, async (t) => {
    const mcp = await prepare(t);
    const before = mcp.people.actions.length;
    const trace = "11111111-2222-4333-8444-555555555555";
    const client = await mcp.connect(mcp.key, { "x-kit-trace": trace });
    const answer = await client.callTool({ name, arguments: input(mcp.note) });
    const data = json(answer.structuredContent);
    assert.partialDeepStrictEqual(data, gives(mcp.note, mcp.studio));
    assert.deepEqual(
      JSON.parse(must(answer.content.find((part) => part.type === "text")).text),
      data,
    );
    const [report, ...more] = mcp.people.actions.slice(before);
    assert.deepEqual(more, []);
    // The panel asks for news by itself. That is nothing that the agent did.
    const isNews = name === "view_note";
    if (isNews) assert.equal(report, undefined);
    else
      assert.partialDeepStrictEqual(report, {
        ...{ action: name, outcome: "ok", trace, person: mcp.alice.id, organization: mcp.studio },
        item: isAboutNote ? mcp.note : data.id,
      });

    for (const way of ["http", "page"]) {
      const { http, onPage, key, note, people, studio } = await prepare(t);
      const before = people.actions.length;
      const response = await (way === "http"
        ? http(key, name, input(note))
        : onPage(name, input(note)));
      const same = json(await response.json());
      assert.equal(response.status, 200, JSON.stringify(same));
      assert.partialDeepStrictEqual(same, gives(note, studio));
      assert.deepEqual(Object.keys(same).sort(), Object.keys(data).sort());
      const reports = people.actions.slice(before).map(({ action, outcome }) => [action, outcome]);
      assert.deepEqual(reports, way === "http" && !isNews ? [[name, "ok"]] : []);
    }
  });

  test(`${name}: needs the right scope, organization and role`, async (t) => {
    const { people, studio, other, alice, bob, key, read, note, http, share, connect } =
      await prepare(t);
    const status = async (token: string) => (await http(token, name, input(note))).status;
    const tools = async (token: string) => (await (await connect(token)).listTools()).tools;
    const tool = must((await tools(key)).find((tool) => tool.name === name));
    const writes = !must(tool.annotations).readOnlyHint;
    assert.equal(await status(read), writes ? 403 : 200, "A connection that may only read");
    assert.equal(
      (await tools(read)).some((tool) => tool.name === name),
      !writes,
    );

    const asBob = people.allow(bob.id, { organization: studio });
    const elsewhere = people.allow(alice.id, { organization: other });
    const nowhere = people.allow(alice.id, { organization: null });
    assert.equal(await status(nowhere), 403, "An agent for no organization");
    if (least !== "member") {
      assert.equal(await status(asBob), 404, "Somebody it is not shared with");
      assert.equal(await status(elsewhere), 404, "The owner, for another organization");
      for (const role of ["viewer", "editor"] as const) {
        assert.equal((await share(note, bob.in(studio), role)).status, 200);
        const isEnough: boolean = ROLES.indexOf(role) >= ROLES.indexOf(least);
        assert.equal(await status(asBob), isEnough ? 200 : 403, `As ${role}`);
        if (isEnough) break; // Once more, and the revision would be an old one.
      }
    }
    people.disallow(key);
    assert.equal(await status(key), 401, "After the connection ended");
  });

  test(`${name}: is safe to send again`, async (t) => {
    const { connect, key, note, everything } = await prepare(t);
    const client = await connect(key);
    const call = () => client.callTool({ name, arguments: input(note) });
    const before = await everything();
    const first = await call();
    const once = await everything();
    const second = await call();
    assert.deepEqual(await everything(), once);
    const { tools } = await client.listTools();
    if (tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint)
      assert.deepEqual(once, before);
    else {
      assert.notDeepEqual(once, before);
      if (Object.hasOwn(input(note), "changeId"))
        assert.deepEqual(second.structuredContent, first.structuredContent);
      else assert.match(JSON.stringify(second.content), /Refused \(changed_since\)/);
    }
  });

  if (Object.hasOwn(input(""), "revision"))
    test(`${name}: refuses an old revision, and says that access is not the reason`, async (t) => {
      const { connect, people, key, note, everything } = await prepare(t);
      const before = await everything();
      const client = await connect(key);
      const answer = await client.callTool({ name, arguments: { ...input(note), revision: 1 } });
      assert.equal(answer.isError, true);
      assert.deepEqual(answer._meta?.kit, { refused: "request" });
      assert.deepEqual(await everything(), before);
      const report = must(people.actions.findLast(({ action }) => action === name));
      assert.partialDeepStrictEqual(report, { outcome: "refused", item: note });
    });
}
