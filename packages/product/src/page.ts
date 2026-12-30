/**
 * A panel made of one script: the page around it, the connection to the chat, and how it behaves when access
 * ends, an answer gets lost or somebody else makes a change. For a product with a build step and a design of
 * its own, `toolName` in panel.ts is enough.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const asset = (name: string) => readFileSync(new URL(`../assets/${name}`, import.meta.url), "utf8");

export interface PanelPage {
  /** For `resources/list`. The address changes with the page, because chat apps keep pages. */
  resource: { uri: string; name: string; mimeType: string };
  /** For `resources/read`. */
  contents: { uri: string; mimeType: string; text: string; _meta: Record<string, unknown> };
}

/**
 * `script` runs in the page after assets/bridge.js, and calls what is defined there: `boot`, `data`, `edit`, `draw`,
 * `watch` and so on. It uses plain names of tools.
 */
export function panelPage(id: string, name: string, script: string): PanelPage {
  if (/<\/script/i.test(script)) throw new Error("The script of a panel cannot hold </script.");
  const escaped = name.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`);
  const text = asset("layout.html")
    .replaceAll("{{name}}", () => escaped)
    .replace("<!--script-->", () => `<script>${asset("bridge.js")}\n${script}\n</script>`);
  const digest = createHash("sha256").update(text).digest("hex").slice(0, 16);
  const address = { uri: `ui://${id}/${digest}.html`, mimeType: "text/html;profile=mcp-app" };
  const nothing = { connectDomains: [], resourceDomains: [] };
  return {
    resource: { ...address, name },
    contents: { ...address, text, _meta: { ui: { csp: nothing } } },
  };
}
