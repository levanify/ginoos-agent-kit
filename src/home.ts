/** The home view: recent work of all products together, and the page that shows it. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { itemsOf, type KitItem } from "@miso-agent-stack/product";
import { Clock, Effect, Exit, Predicate } from "effect";
import { type Contents, type Tool, unanswered, type VisitShape } from "./model.ts";
import type { Session } from "./session.ts";
import { about } from "./tools.ts";

const fieldsOf = (value: unknown) => (Predicate.isObject(value) ? value : {});
export function panel<C extends Contents>(content: C) {
  const meta = content._meta;
  return {
    ...content,
    _meta: {
      ...meta,
      ui: { ...fieldsOf(meta?.ui), preferredDisplayMode: "fullscreen" },
      "openai/ui": {
        ...fieldsOf(meta?.["openai/ui"]),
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
  name: "Miso Agent Stack",
  mimeType: "text/html;profile=mcp-app",
};
export const homeView = panel({
  ...home,
  text: html,
  _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } },
});
export const homeTool: Tool = {
  name: "kit_home",
  title: "Miso Agent Stack",
  description:
    "Show recent work, or find a project, file, site, table base, whiteboard or video by name. Open the selected item with its product tool.",
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: {
    type: "object",
    properties: { query: { type: "string", maxLength: 200 } },
    additionalProperties: false,
  },
  _meta: {
    ui: { resourceUri: home.uri },
    "openai/ui": { entrypoints: [{ type: "thread" }, { type: "global" }] },
  },
};

const MOST_ITEMS = 30;
const noList = () => unanswered("unconfirmed", "no list of work");
/** What people worked on last, and what they can begin. With `query`, what fits best stands first. */
export const recent = Effect.fn("recent")(function* (
  session: Session,
  { note }: VisitShape,
  query: string,
) {
  const start: { readonly title: string; readonly open: KitItem["open"] }[] = [];
  const { items, absent } = yield* session.collect(
    Effect.fnUntraced(function* ({ product, offers, call }) {
      const { handle, personal } = product;
      const all = yield* offers;
      for (const { tool, contract } of all)
        if (contract.start !== undefined)
          start.push({
            title: contract.start,
            open: { tool: `${handle}_${tool.name}`, arguments: {} },
          });
      const lists = all.find(({ contract }) => contract.home);
      // What is personal never stands next to shared work.
      if (!lists?.contract.home || personal) return [];
      const { name } = lists.tool;
      const { search } = lists.contract.home;
      const began = yield* Clock.currentTimeMillis;
      const found = Effect.gen(function* () {
        const { isError, _meta } = yield* call(name, query ? { [search]: query } : {});
        if (isError) return yield* noList();
        return yield* Effect.try({ try: () => itemsOf(_meta), catch: noList });
      });
      // Kit itself called a tool, and no agent did.
      const items = yield* Effect.onExit(
        found,
        Effect.fnUntraced(function* (exit) {
          const ms = (yield* Clock.currentTimeMillis) - began;
          const outcome = Exit.isSuccess(exit) ? "ok" : "failed";
          yield* note({ event: "home/read", ...about(product), tool: name, ms, outcome });
        }),
      );
      return items.map((item, rank) => ({
        ...item,
        rank,
        open: { ...item.open, tool: `${handle}_${item.open.tool}` },
      }));
    }),
  );
  return {
    partial: absent.length > 0,
    start: start.sort((a, b) => a.title.localeCompare(b.title)),
    items: items
      .toSorted(
        (a, b) =>
          (query ? a.rank - b.rank : 0) ||
          (b.at ?? "").localeCompare(a.at ?? "") ||
          a.id.localeCompare(b.id),
      )
      .slice(0, MOST_ITEMS)
      .map(({ rank: _, ...item }) => item),
  };
});
