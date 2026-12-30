import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Resource } from "@modelcontextprotocol/sdk/types.js";
import { panel } from "../home.ts";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const layout = read("layout.html");
const bridge = read("bridge.js");
function app(id: string, name: string, launch: string[]) {
  const html = layout
    .replace("<!--app-->", () => `<script>${bridge}\n${read(`${id}.js`)}\n</script>`)
    .replaceAll("{{product}}", name);
  const digest = createHash("sha256").update(html).digest("hex").slice(0, 16);
  const resource = {
    name,
    uri: `ui://kit/${id}/${digest}.html`,
    mimeType: "text/html;profile=mcp-app",
  };
  return {
    launch,
    resource,
    view: panel({
      ...resource,
      text: html,
      _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
    }),
  };
}
interface App {
  /** The tools that open it. */
  launch: string[];
  resource: Resource;
  view: ReturnType<typeof app>["view"];
}
/** By handle. Each goes away when its product brings its own panel. */
export const apps: Partial<Record<string, App>> = {
  tables: app("tables", "Tables", ["read_base"]),
  whiteboard: app("whiteboard", "Whiteboard", ["read_board"]),
  brain: app("brain", "Brain", ["search", "open", "related"]),
  memory: app("memory", "Memory", ["recall"]),
};
