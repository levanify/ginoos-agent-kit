/** Claude Code and Codex each read a list at the top, and then the folder that each entry names. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
interface List<Source> {
  name: string;
  plugins: { name: string; source: Source }[];
}
const claude: List<string> = read(".claude-plugin/marketplace.json");
const codex: List<{ path: string }> = read(".agents/plugins/marketplace.json");
test("the marketplaces keep the name that people add plugins from", () => {
  assert.deepEqual([claude.name, codex.name], ["miso-agent-stack", "miso-agent-stack"]);
  assert.ok(claude.plugins.length > 0);
});
test("Codex gets the same plugins as Claude", () => {
  assert.deepEqual(
    codex.plugins.map(({ name, source }) => [name, source.path]),
    claude.plugins.map(({ name, source }) => [name, source]),
  );
});
for (const { name, source } of claude.plugins)
  test(`${name} is in the folder that the marketplaces name`, () => {
    assert.match(source, /^\.\/products\/[a-z-]+\//);
    assert.equal(read(`${source}/.claude-plugin/plugin.json`).name, name);
    // Codex reads its own description, or the common one.
    const own = `${source}/.codex-plugin/plugin.json`;
    assert.equal(read(existsSync(own) ? own : `${source}/plugin.json`).name, name);
  });
