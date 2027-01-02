/** A client that is not ours, through Kit, to a product that is made with the shared package. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  action,
  httpApp,
  mcpRoute,
  NotFound,
  product,
  webHandler,
} from "@miso-agent-stack/product/effect";
import { panelPage } from "@miso-agent-stack/product/page";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Context, Effect, Schema } from "effect";
import { gateway } from "./gateway.ts";
import { kit } from "./support.ts";

const Note = Schema.Struct({ id: Schema.String, text: Schema.String });
const notes = product({
  ...{ name: "agent-notes", version: "1.0.0" },
  panel: panelPage("agent-notes", "Notes", ""),
  actions: [
    action({
      name: "read_note",
      description: "Read one note.",
      scope: "read",
      opensPanel: true,
      input: { note: Schema.String },
      answer: Note,
      errors: [NotFound],
      run: ({ note }) =>
        note === "n_1"
          ? Effect.succeed({ id: note, text: "One" })
          : Effect.fail(new NotFound({ message: "There is no such note." })),
    }),
  ],
});
const entered = Effect.succeed({ scopes: ["read"], services: Context.empty() });
const answer = Effect.runSync(
  webHandler(httpApp({ routes: [mcpRoute(notes, { by: () => entered })] })),
);

for (const mode of ["auto", "legacy"] as const)
  test(`A client of today works through Kit, ${mode}`, async (t) => {
    const { env } = await kit(t, { notes: answer });
    const { fetch } = gateway(env, () => {});
    const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${env.KIT_ORIGIN}/mcp`), {
        fetch: (url, init) => fetch(new Request(url, init)),
        requestInit: { headers: { authorization: "Bearer agent" } },
      }),
    );
    t.after(() => client.close());
    assert.equal(client.getServerVersion()?.name, "agent-kit");
    assert.match(client.getInstructions() ?? "", /^Use kit_home to resume shared work\./);

    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map(({ name }) => name),
      ["kit_home", "notes_read_note"],
    );
    const found = await client.callTool({ name: "notes_read_note", arguments: { note: "n_1" } });
    assert.deepEqual(found.structuredContent, { id: "n_1", text: "One" });
    const none = await client.callTool({ name: "notes_read_note", arguments: { note: "n_2" } });
    assert.deepEqual(
      [none.isError, none.content],
      [true, [{ type: "text", text: "Refused (not_found): There is no such note." }]],
    );
    const { resources } = await client.listResources();
    assert.equal(resources.length, 2);
    const uri = resources[1]?.uri ?? "";
    assert.match(uri, /^ui:\/\/kit\/notes\//);
    const { contents } = await client.readResource({ uri });
    assert.match(JSON.stringify(contents), /agent-kit-tools.{1,20}notes_/);
    await assert.rejects(
      client.callTool({ name: "boards_open" }),
      /Unavailable or not shared with this connection/,
    );
  });
