/** The home view: recent work of all products together. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { itemsOf, type KitItem } from "@agent-kit/product";
import type { ResourceContents } from "@modelcontextprotocol/sdk/types.js";
import type { Session } from "./session.ts";

export function panel<T extends ResourceContents>(content: T) {
  const meta = content._meta;
  return {
    ...content,
    _meta: {
      ...meta,
      ui: { ...(meta?.ui as object), preferredDisplayMode: "fullscreen" },
      "openai/ui": {
        ...(meta?.["openai/ui"] as object),
        availableDisplayModes: ["inline", "fullscreen"],
        preferredDisplayMode: "fullscreen",
      },
    },
  };
}
const html = readFileSync(new URL("./workspace.html", import.meta.url), "utf8");
const digest = createHash("sha256").update(html).digest("hex").slice(0, 12);
export const home = {
  uri: `ui://kit/home-${digest}.html`,
  name: "Agent Kit",
  mimeType: "text/html;profile=mcp-app",
};
export const homeView = panel({
  ...home,
  text: html,
  _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
});
export const homeTool = {
  name: "kit_home",
  title: "Agent Kit",
  description:
    "Show recent work, or find a project, file, site, table base, whiteboard or video by name. Open the selected item with its product tool.",
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: {
    type: "object" as const,
    properties: { query: { type: "string", maxLength: 200 } },
    additionalProperties: false,
  },
  _meta: {
    ui: { resourceUri: home.uri },
    "openai/ui": { entrypoints: [{ type: "thread" }, { type: "global" }] },
  },
};

const MOST_ITEMS = 30;
export async function recent(session: Session, query: string) {
  const start: { title: string; open: KitItem["open"] }[] = [];
  const { items, absent } = await session.collect(async (service) => {
    const { handle, personal } = service.product;
    const contracts = await service.contracts();
    for (const { tool, contract } of contracts)
      if (contract.start !== undefined)
        start.push({
          title: contract.start,
          open: { tool: `${handle}_${tool.name}`, arguments: {} },
        });
    const lists = contracts.find(({ contract }) => contract.home);
    // What is personal never stands next to shared work.
    if (!lists?.contract.home || personal) return [];
    const { name } = lists.tool;
    const began = Date.now();
    let ok = false;
    try {
      const args = query ? { [lists.contract.home.search]: query } : {};
      const result = await service.call(name, args);
      ok = !result.isError;
      if (!ok) throw Error("Cannot list work");
      return itemsOf(result._meta).map((item, rank) => ({
        ...item,
        rank,
        open: { ...item.open, tool: `${handle}_${item.open.tool}` },
      }));
    } finally {
      session.child?.(service.product, name, Date.now() - began, ok);
    }
  });
  return {
    partial: absent.length > 0,
    start: start.sort((a, b) => a.title.localeCompare(b.title)),
    items: items
      .sort(
        (a, b) =>
          (query ? a.rank - b.rank : 0) ||
          (b.at ?? "").localeCompare(a.at ?? "") ||
          a.id.localeCompare(b.id),
      )
      .slice(0, MOST_ITEMS)
      .map(({ rank: _, ...item }) => item),
  };
}
