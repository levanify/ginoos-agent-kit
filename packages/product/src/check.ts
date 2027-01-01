/**
 * Keeps the tools of a product compatible with the panels, links and habits that depend on them. A
 * product commits what its tools look like, and its tests compare:
 *
 *   checkContract("kit-contract.json", { tools, resources });
 *
 * `UPDATE_CONTRACT=1` writes the file, unless something would break.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { readContract, type ToolLike } from "./contract.ts";

/** For each tool, by its plain name. */
export type Inventory = Record<string, { version: number; shape: string }>;
export interface Offered {
  /** Everything from `tools/list`, for somebody who may do all. */
  tools: readonly ToolLike[];
  /** Everything from `resources/list`. */
  resources: readonly { uri: string; mimeType?: string | undefined }[];
  /** It holds what is one person's own, as Memory does. */
  personal?: boolean;
}

const NAMES = ["properties", "$defs", "definitions"];
/** Descriptions are for reading, and may change at any time. The order of keys says nothing. */
function structural(value: unknown, isNames = false): unknown {
  if (Array.isArray(value)) return value.map((each) => structural(each));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => isNames || !["description", "title", "examples"].includes(key))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      // A field or a definition may well be called `title`.
      .map(([key, each]) => [key, structural(each, NAMES.includes(key) && !isNames)]),
  );
}
const shapeOf = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(structural(value)))
    .digest("hex")
    .slice(0, 16);

/** Throws with everything that Kit could not work with. */
export function inspect({ tools, resources, personal = false }: Offered): Inventory {
  const wrong: string[] = [];
  const inventory: Inventory = {};
  const views = new Set(resources.map(({ uri }) => uri));
  for (const { uri, mimeType } of resources)
    if (uri.startsWith("ui://") && mimeType !== "text/html;profile=mcp-app")
      wrong.push(`${uri} needs the type text/html;profile=mcp-app`);
  if (tools.filter((tool) => isHome(tool)).length > 1) wrong.push("only one tool can have `home`");
  for (const tool of tools) {
    // Left out on purpose. A misspelt contract is not.
    if (tool._meta?.kit === undefined) continue;
    const contract = readContract(tool);
    if ("wrong" in contract) {
      wrong.push(`${tool.name} ${contract.wrong}`);
      continue;
    }
    const { scope, retry, model, panel, reference, home, requires } = contract;
    const known = tool.inputSchema.properties ?? {};
    for (const field of [...requires, ...(reference ?? []), ...(home ? [home.search] : [])])
      if (!Object.hasOwn(known, field)) wrong.push(`${tool.name} takes no \`${field}\``);
    if (reference && !contract.reads)
      wrong.push(`${tool.name} changes something, so no link can open it`);
    if (personal && (home || reference))
      wrong.push(`${tool.name} would show what is personal in shared work`);
    const { ui } = tool._meta;
    const view =
      typeof ui === "object" && ui !== null && "resourceUri" in ui ? ui.resourceUri : undefined;
    if (view !== undefined && !(typeof view === "string" && views.has(view)))
      wrong.push(
        `${tool.name} opens ${typeof view === "string" ? view : JSON.stringify(view)}, which is not listed`,
      );
    if (Object.hasOwn(inventory, tool.name)) wrong.push(`${tool.name} is there twice`);
    inventory[tool.name] = {
      version: contract.actionVersion,
      shape: shapeOf({
        ...{ input: tool.inputSchema, output: tool.outputSchema },
        ...{ requires, scope, reference, retry, model, panel, home },
      }),
    };
  }
  if (!Object.keys(inventory).length) wrong.push("no tool has a contract");
  if (wrong.length) throw new Error(`Agent Kit cannot work with this:\n- ${wrong.join("\n- ")}`);
  return inventory;
}
const isHome = ({ _meta: { kit } = {} }: ToolLike) =>
  typeof kit === "object" && kit !== null && "home" in kit && kit.home !== undefined;

/** What would break somebody who knows the earlier tools. */
export function differences(before: Inventory, now: Inventory): string[] {
  return Object.entries(before).flatMap(([name, old]) => {
    const current = now[name];
    if (!current) return [`${name} is gone. Keep it, or take it out of the file by hand`];
    if (current.version < old.version) return [`${name} went back to an earlier \`actionVersion\``];
    if (current.version === old.version && current.shape !== old.shape)
      return [`${name} changed. Raise its \`actionVersion\` to ${old.version + 1}`];
    return [];
  });
}

/** For a test. `file` is committed. Throws with what to do. */
export function checkContract(file: string, offered: Offered): void {
  const now = inspect(offered);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- this function wrote the file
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

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
function unlike(before: unknown, now: unknown, at: string): string[] {
  if (JSON.stringify(before) === JSON.stringify(now)) return [];
  if (!isObject(before) || !isObject(now) || Array.isArray(before) !== Array.isArray(now))
    return [`${at}: was ${JSON.stringify(before)}, is ${JSON.stringify(now)}`];
  const keys = [...new Set([...Object.keys(before), ...Object.keys(now)])];
  return keys.flatMap((key) => unlike(before[key], now[key], `${at}.${key}`));
}
/** Where two lists of tools differ in what the released hash sees: input, answer and `_meta.kit`. For whoever repairs it. */
export function toolDifferences(before: readonly ToolLike[], now: readonly ToolLike[]): string[] {
  const shape = ({ inputSchema, outputSchema, _meta }: ToolLike) =>
    structural({ input: inputSchema, output: outputSchema, kit: _meta?.kit });
  const names = new Set([...before, ...now].map(({ name }) => name));
  return [...names].flatMap((name) => {
    const [old, current] = [before, now].map((tools) => tools.find((tool) => tool.name === name));
    if (!old) return [`${name} is new`];
    if (!current) return [`${name} is gone`];
    return unlike(shape(old), shape(current), name);
  });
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- this function wrote the file
  const before = JSON.parse(readFileSync(file, "utf8")) as ToolLike[];
  const found = toolDifferences(before, tools);
  if (found.length) throw new Error(`The tools are not as they were:\n- ${found.join("\n- ")}`);
}
