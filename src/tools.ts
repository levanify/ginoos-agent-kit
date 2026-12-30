/** How the tools and panels of a product look from outside: under the handle that Access gives it. */
import { contractOf } from "@agent-kit/product";
import { PREFIX_META } from "@agent-kit/product/panel";
import type { ResourceContents, Tool } from "@modelcontextprotocol/sdk/types.js";
import { apps } from "./apps/index.ts";

/**
 * Panels from before 0.2 call their tools by plain names, and a chat can hold such a panel forever. This
 * list never grows: newer panels use `toolName` of @agent-kit/product.
 */
const PLAIN = new Map([
  ...["fetch", "edit", "undo"].map((tool) => [tool, "office"] as const),
  ["load_preview", "sites"] as const,
  ...[
    "open_video",
    "cut_video",
    "comment_video",
    "start_render",
    "render_status",
    "inspect_frame",
  ].map((tool) => [tool, "video"] as const),
]);

/** Which product and tool a name means. Nothing for a name that cannot be a tool. */
export function route(name: string): { handle: string; tool: string; plain: boolean } | undefined {
  const owner = PLAIN.get(name);
  if (owner) return { handle: owner, tool: name, plain: true };
  const [, handle, tool] = /^([a-z][a-z0-9]*)_(.+)$/.exec(name) ?? [];
  return handle && tool ? { handle, tool, plain: false } : undefined;
}

/** The address of a panel through Kit. Two products can have the same one, and so do two boards. */
const viewOf = (handle: string, uri: string) => uri.replace(/^ui:\/\//, `ui://kit/${handle}/`);
/** Whose panel this is, and its address there. */
export function routeView(uri: string): { handle: string; uri: string } | undefined {
  const [, handle, rest] = /^ui:\/\/kit\/([a-z][a-z0-9]*)\/(.+)$/.exec(uri) ?? [];
  if (handle && rest) return { handle, uri: `ui://${rest}` };
  // As cards from before 0.2 have it.
  const [, owner] = /^ui:\/\/(?:agent-)?([a-z][a-z0-9]*)\//.exec(uri) ?? [];
  return owner ? { handle: owner, uri } : undefined;
}
export const publicView = <T extends { uri: string }>(handle: string, view: T): T => ({
  ...view,
  uri: viewOf(handle, view.uri),
});
/** Tells the panel what the names of its tools begin with here. */
export function withPrefix<T extends ResourceContents>(handle: string, content: T): T {
  if (!("text" in content) || typeof content.text !== "string") return content;
  const meta = `<meta name="${PREFIX_META}" content="${handle}_">`;
  // After the doctype, or the page would be shown in quirks mode.
  const text = content.text.replace(/^(\s*<!doctype[^>]*>)?/i, (doctype) => doctype + meta);
  return { ...content, text };
}

const PRIVATE_NOTE =
  " This is personal. Use it only when the person asks, and never copy it into shared work without their approval.";

export function publicTools(product: { handle: string; personal: boolean }, tools: Tool[]): Tool[] {
  const { handle } = product;
  return tools.flatMap((tool) => {
    const contract = contractOf(tool);
    if (!contract) return [];
    const { kit: _, ...meta } = tool._meta ?? {};
    const app = apps[handle]?.launch.includes(tool.name) ? apps[handle].resource.uri : undefined;
    const own = (meta.ui as { resourceUri?: string } | undefined)?.resourceUri;
    const view = app ?? (own && viewOf(handle, own));
    const forPanel = { visibility: ["app"] };
    const { inputSchema, description } = tool;
    const { reference, actionVersion, retry, scope } = contract;
    const said = tool._meta?.kit as { actionVersion?: number };
    const named: Tool = {
      ...tool,
      name: `${handle}_${tool.name}`,
      ...(product.personal && { description: (description ?? "") + PRIVATE_NOTE }),
      ...(contract.requires.length && {
        inputSchema: {
          ...inputSchema,
          required: [...new Set([...(inputSchema.required ?? []), ...contract.requires])],
        },
      }),
      _meta: {
        ...meta,
        ...((reference || said.actionVersion) && {
          kit: { v: 1, actionVersion, retry, scope, ...(reference && { reference }) },
        }),
        ...((meta.ui !== undefined || view) && {
          ui: {
            ...(meta.ui as object),
            ...(view && { resourceUri: view }),
            ...(!contract.model && forPanel),
          },
        }),
        ...(view && "ui/resourceUri" in meta && { "ui/resourceUri": view }),
      },
    };
    if (!contract.panel || PLAIN.get(tool.name) !== handle) return [named];
    return [named, { ...tool, _meta: { ...meta, ui: forPanel } }];
  });
}
