import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { ResourceContents } from "@modelcontextprotocol/sdk/types.js";

const html = readFileSync(new URL("./workspace.html", import.meta.url), "utf8");
const uri =
  "ui://kit/home-" +
  createHash("sha256").update(html).digest("hex").slice(0, 12) +
  ".html";
export const home = {
  uri,
  name: "Agent Kit",
  mimeType: "text/html;profile=mcp-app",
};
export const homeTool = {
  name: "kit_home",
  title: "Agent Kit",
  description:
    "Show recent work or find a Kanban project, Office file, site, table base, whiteboard or video by name. Open the selected item with its product tool.",
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: {
    type: "object" as const,
    properties: { query: { type: "string", maxLength: 200 } },
    additionalProperties: false,
  },
  _meta: {
    ui: { resourceUri: uri },
    "openai/ui": { entrypoints: [{ type: "thread" }, { type: "global" }] },
  },
};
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
export const homeView = panel({
  ...home,
  text: html,
  _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
});
