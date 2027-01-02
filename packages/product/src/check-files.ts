/**
 * Keeps the tools of a product compatible with the panels, links and habits that depend on them. A
 * product commits what its tools look like, and its tests compare:
 *
 *   checkContract("kit-contract.json", { tools, resources });
 *
 * `UPDATE_CONTRACT=1` writes the file, unless something would break.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { differences, type Inventory, inspect, type Offered, toolDifferences } from "./check.ts";
import type { ToolLike } from "./contract.ts";

export { differences, type Inventory, inspect, type Offered, toolDifferences } from "./check.ts";

/** For a test. `file` is committed. Throws with what to do. */
export function checkContract(file: string, offered: Offered): void {
  const now = inspect(offered);
  const before = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Inventory) : {};
  const breaks = differences(before, now);
  if (breaks.length) throw new Error(`This breaks those who use it:\n- ${breaks.join("\n- ")}`);
  const sorted = Object.fromEntries(Object.entries(now).sort(([a], [b]) => (a < b ? -1 : 1)));
  const text = `${JSON.stringify(sorted, null, 2)}\n`;
  if (JSON.stringify(before) === JSON.stringify(sorted)) return;
  if (process.env.UPDATE_CONTRACT !== "1")
    throw new Error(`The tools changed. Run the test with UPDATE_CONTRACT=1 and commit ${file}.`);
  writeFileSync(file, text);
}

/**
 * For a test while a product moves: `file` holds the whole `tools/list` of the old code. `UPDATE_CONTRACT=1` writes it.
 * Throws with every difference.
 */
export function checkTools(file: string, tools: readonly ToolLike[]): void {
  if (process.env.UPDATE_CONTRACT === "1") {
    writeFileSync(file, `${JSON.stringify(tools, null, 2)}\n`);
    return;
  }
  const before = JSON.parse(readFileSync(file, "utf8")) as ToolLike[];
  const found = toolDifferences(before, tools);
  if (found.length) throw new Error(`The tools are not as they were:\n- ${found.join("\n- ")}`);
}
