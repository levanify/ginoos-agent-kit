import { readFileSync } from "node:fs";
import { panelPage } from "@miso-agent-stack/product/page";

/** The board beside a chat. `panel.js` runs in the browser, after the helpers that `@miso-agent-stack/product` puts there. */
export const panel = panelPage(
  "agent-whiteboard",
  "Agent Whiteboard",
  readFileSync(new URL("../panel.js", import.meta.url), "utf8"),
);
