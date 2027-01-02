import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkContract, inspect } from "../src/check-files.ts";
import { contractOf, itemsOf, type KitTool, type ToolLike } from "../src/contract.ts";
import { toolName } from "../src/panel.ts";

const VIEW = { uri: "ui://agent-boards/v1.html", mimeType: "text/html;profile=mcp-app" };
const tool = (name: string, says: Partial<KitTool> = {}, more: Partial<ToolLike> = {}) => ({
  ...{ name, inputSchema: { properties: { board: { type: "string" }, title: {} } } },
  ...more,
  _meta: { kit: { v: 1, ...says }, ...more._meta },
});
const reads = { annotations: { readOnlyHint: true } };

test("A tool says what it needs, and what is not known yet is ignored", () => {
  assert.equal(contractOf({ ...tool("a"), _meta: {} }), undefined);
  assert.equal(contractOf(tool("a", { v: 2 } as never)), undefined);
  assert.equal(contractOf(tool("a", { scope: "all" } as never)), undefined);
  assert.equal(contractOf(tool("a", { later: "field" } as never))?.scope, "write");
  assert.equal(contractOf(tool("a", {}, reads))?.scope, "read");
  // It says that it changes nothing, and that sending it twice is dangerous.
  assert.equal(contractOf(tool("a", { retry: "key" }, reads)), undefined);
});

test("Everything that Kit cannot work with is named at once", () => {
  const offered = {
    tools: [
      tool("edit", { requires: ["revision"] }),
      tool("open", {}, { ...reads, _meta: { ui: { resourceUri: "ui://gone" } } }),
      tool("link", { reference: ["board"] }),
      tool("typo", { scope: "wirte" } as never),
      // Not for Kit, so nobody minds.
      { ...tool("internal"), _meta: {} },
    ],
    resources: [VIEW, { ...VIEW, uri: "ui://x", mimeType: "text/html" }],
  };
  assert.throws(
    () => inspect(offered),
    ({ message }: Error) =>
      [
        /edit takes no `revision`/,
        /open opens ui:\/\/gone/,
        /link changes/,
        /typo has a wrong `scope`/,
        /ui:\/\/x needs/,
      ].every((part) => part.test(message)) && !message.includes("internal"),
  );
  const list = tool("list", { home: { search: "board" } }, reads);
  assert.throws(() => inspect({ tools: [list], resources: [], personal: true }), /personal/);
});

test("A change that breaks panels and links fails until its version goes up", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "kit-contract-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const file = join(folder, "kit-contract.json");
  const check = (tools: ToolLike[]) => checkContract(file, { tools, resources: [VIEW] });
  const update = (tools: ToolLike[]) => {
    process.env.UPDATE_CONTRACT = "1";
    try {
      check(tools);
    } finally {
      delete process.env.UPDATE_CONTRACT;
    }
  };
  const edit = tool("edit");
  assert.throws(() => check([edit]), /UPDATE_CONTRACT=1/);
  update([edit]);
  check([edit]);
  // Words may change.
  check([
    {
      ...edit,
      inputSchema: {
        properties: { title: { title: "New" }, board: { type: "string", description: "Which" } },
      },
    } as ToolLike,
  ]);

  const narrower = { ...edit, inputSchema: { properties: { board: { type: "string" } } } };
  for (const attempt of [check, update])
    assert.throws(() => attempt([narrower]), /edit changed. Raise its `actionVersion` to 2/);
  const next = { ...narrower, _meta: { kit: { v: 1, actionVersion: 2 } } };
  assert.throws(() => check([next]), /UPDATE_CONTRACT=1/);
  update([next]);
  check([next]);
  assert.throws(() => update([tool("other")]), /edit is gone/);
  assert.throws(() => check([edit]), /earlier `actionVersion`/);
  writeFileSync(file, readFileSync(file, "utf8").replace(/"shape": "\w+"/, '"shape": "0"'));
  assert.throws(() => check([next]), /edit changed/);
});

test("Work for the home view has to be complete", () => {
  const item = {
    ...{ id: "b_1", title: "Plan", type: "board" },
    open: { tool: "open", arguments: {} },
  };
  assert.deepEqual(itemsOf({ kit: { items: [item] } }), [item]);
  for (const items of [undefined, [{ ...item, open: "open" }], [{ ...item, at: 5 }]])
    assert.throws(() => itemsOf({ kit: { items } }));
});

test("A panel uses the names of where it is shown", () => {
  const page = (content: string | null) => ({
    querySelector: () => (content === null ? null : { getAttribute: () => content }),
  });
  assert.equal(toolName("load_card", page("boards2_") as never), "boards2_load_card");
  assert.equal(toolName("load_card", page(null) as never), "load_card");
});

test("A product can take the package anywhere: no dependencies, and none of Node where a browser runs it", () => {
  const folder = new URL("../", import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL("package.json", folder), "utf8"));
  assert.equal(manifest.dependencies, undefined);
  // Only the entries below ./effect need them, so nobody else has to install them.
  assert.deepEqual(manifest.peerDependencies, {
    "@effect/platform-node": "4.2.3",
    effect: "4.2.3",
  });
  for (const name of Object.keys(manifest.peerDependencies))
    assert.equal(manifest.peerDependenciesMeta[name].optional, true);
  const foreignOf = (name: string) => {
    const text = readFileSync(new URL(`src/${name}`, folder), "utf8");
    return [...text.matchAll(/ from "([^".][^"]*)"/g)].map(([, from = ""]) => from);
  };
  const files = (below: string) =>
    readdirSync(new URL(`src/${below}`, folder)).filter((name) => name.endsWith(".ts"));
  for (const name of files("")) {
    const foreign = foreignOf(name);
    assert.ok(
      foreign.every(
        (from) => name !== "contract.ts" && name !== "panel.ts" && from.startsWith("node:"),
      ),
      `${name} imports ${foreign}`,
    );
  }
  // Cloudflare Workers run the rest, so that takes nothing from the entries that only Node has.
  const onlyNode = new Set(["node.ts", "outbound.ts", "testing.ts", "web-server.ts"]);
  for (const name of files("effect/").filter((each) => !onlyNode.has(each))) {
    assert.ok(
      foreignOf(`effect/${name}`).every((from) => /^effect(\/|$)/.test(from)),
      `effect/${name} imports ${foreignOf(`effect/${name}`)}`,
    );
    const text = readFileSync(new URL(`src/effect/${name}`, folder), "utf8");
    assert.doesNotMatch(text, / from "\.\/(node|outbound|testing|web-server)\.ts"/, name);
  }
});

test("A changed definition is noticed, also when it is called `title`", () => {
  const shape = (type: string) =>
    inspect({
      tools: [
        {
          ...tool("edit"),
          inputSchema: { properties: {}, $defs: { title: { type } } },
        } as ToolLike,
      ],
      resources: [],
    }).edit?.shape;
  assert.notEqual(shape("string"), shape("number"));
});
