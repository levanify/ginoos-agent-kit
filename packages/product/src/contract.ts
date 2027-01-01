/** What a product says about its tools in `_meta.kit`. Kit reads it with the same code as a product's own CI. */

export type Scope = "read" | "write" | "publish";
/** What to do when nobody heard whether a call was done. */
export type Retry = "read" | "key" | "reconcile" | "job";

/** Goes into `_meta.kit` of a tool. Kit leaves out a tool without it. */
export interface KitTool {
  v: 1;
  /** What a connection needs. Left out: `read` for a tool with `readOnlyHint`, else `write`. */
  scope?: Scope;
  /** Offered to the product's panel by its plain name too. Only for panels from before 0.2. */
  panel?: boolean;
  /** The arguments that say which item it opens, for links between products. */
  reference?: string[];
  retry?: Retry;
  /** Goes up with each change of what the tool takes, returns or needs. */
  actionVersion?: number;
  /** Arguments that are optional in the product, but not through Kit. */
  requires?: string[];
  /** On the one tool that lists recent work: the argument that takes the words to look for. */
  home?: { search: string };
  /** The text of a button in the home view that calls this tool without arguments. */
  start?: string;
}
/** Goes into `_meta.kit.items` of the result of the `home` tool: at most 30. */
export interface KitItem {
  id: string;
  title: string;
  type: string;
  /** ISO time of the last change. */
  at?: string;
  place?: string;
  /** The plain name of the tool that opens it. */
  open: { tool: string; arguments: Record<string, unknown> };
}

/** The parts of an MCP tool that matter here. */
export interface ToolLike {
  name: string;
  inputSchema: { properties?: Record<string, unknown> | undefined };
  outputSchema?: unknown;
  annotations?: { readOnlyHint?: boolean | undefined } | undefined;
  _meta?: Record<string, unknown> | undefined;
}

export interface Contract {
  scope: Scope;
  /** Changes nothing, so it can always be sent again. */
  reads: boolean;
  retry: Retry;
  actionVersion: number;
  panel: boolean;
  /** Offered to models. Otherwise only panels call it. */
  model: boolean;
  reference?: string[];
  requires: string[];
  home?: { search: string };
  start?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(isText);
const oneOf =
  <T extends string>(...all: T[]) =>
  (value: unknown): value is T =>
    all.some((each) => each === value);
const KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;

const FIELDS: { [Name in keyof Omit<Required<KitTool>, "v">]: (value: unknown) => boolean } = {
  scope: oneOf("read", "write", "publish"),
  panel: (value) => typeof value === "boolean",
  reference: (value) =>
    isTexts(value) && value.length > 0 && value.length <= 5 && value.every((key) => KEY.test(key)),
  retry: oneOf("read", "key", "reconcile", "job"),
  actionVersion: (value) => Number.isInteger(value) && Number(value) > 0,
  requires: isTexts,
  home: (value) => isRecord(value) && isText(value.search),
  start: isText,
};

/** What is wrong with it, or what it says. A field that is not known is ignored: it may be newer. */
export function readContract(tool: ToolLike): Contract | { wrong: string } {
  const said = tool._meta?.kit;
  if (!isRecord(said) || said.v !== 1) return { wrong: "has no `_meta.kit` with `v: 1`" };
  for (const [name, isRight] of Object.entries(FIELDS))
    if (said[name] !== undefined && !isRight(said[name]))
      return { wrong: `has a wrong \`${name}\` in \`_meta.kit\`` };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `FIELDS` has just looked at each of them
  const { scope, panel, reference, requires, home, start, ...rest } = said as unknown as KitTool;
  const ui = tool._meta?.ui ?? {};
  if (
    !isRecord(ui) ||
    (ui.visibility !== undefined && !isTexts(ui.visibility)) ||
    (ui.resourceUri !== undefined && !isText(ui.resourceUri))
  )
    return { wrong: "has a wrong `_meta.ui`" };
  const model = (ui.visibility as string[] | undefined)?.includes("model") ?? true;
  const reads = tool.annotations?.readOnlyHint === true;
  const retry = rest.retry ?? (reads ? "read" : "reconcile");
  if ((retry === "read") !== reads) return { wrong: "`retry` and `readOnlyHint` disagree" };
  if (scope === "read" && !reads) return { wrong: "has scope `read` without `readOnlyHint`" };
  if (home && !reads) return { wrong: "lists work for the home view without `readOnlyHint`" };
  return {
    ...{ scope: scope ?? (reads ? "read" : "write"), reads, retry, model },
    ...{ panel: panel === true, actionVersion: rest.actionVersion ?? 1, requires: requires ?? [] },
    ...(reference && { reference }),
    ...(home && { home }),
    ...(start !== undefined && { start }),
  };
}
/** Nothing if the product does not offer the tool through Kit. */
export function contractOf(tool: ToolLike): Contract | undefined {
  const read = readContract(tool);
  return "wrong" in read ? undefined : read;
}

const isItem = (value: unknown): value is KitItem =>
  isRecord(value) &&
  [value.id, value.title, value.type].every(isText) &&
  [value.at, value.place].every((each) => each === undefined || isText(each)) &&
  isRecord(value.open) &&
  isText(value.open.tool) &&
  isRecord(value.open.arguments);
/** The work that the result of a `home` tool lists. */
export function itemsOf(meta: Record<string, unknown> | undefined): KitItem[] {
  const items = isRecord(meta?.kit) ? meta.kit.items : undefined;
  if (!Array.isArray(items) || !items.every(isItem))
    throw new Error("The result has no right `_meta.kit.items`.");
  return items;
}
