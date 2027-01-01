/** Claude Code reads the list at the top, and then the folder that each entry names. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const { name, plugins } = read(".claude-plugin/marketplace.json") as {
  name: string;
  plugins: { name: string; source: string }[];
};
test("the marketplace keeps the name that people add plugins from", () => {
  assert.equal(name, "ginoos");
  assert.ok(plugins.length > 0);
});
for (const plugin of plugins)
  test(`${plugin.name} is in the folder that the marketplace names`, () => {
    assert.match(plugin.source, /^\.\/products\/[a-z-]+\//);
    assert.equal(read(`${plugin.source}/.claude-plugin/plugin.json`).name, plugin.name);
  });
