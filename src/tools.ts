/** How the tools and panels of a product look from outside: under the handle that Access gives it. */
import { contractOf } from "@miso-agent-stack/product";
import { PREFIX_META } from "@miso-agent-stack/product/panel";
import { Predicate } from "effect";
import type { Contents, Tool } from "./model.ts";

/**
 * Panels from before 0.2 call their tools by plain names, and a chat can hold such a panel forever. This
 * list never grows: newer panels use `toolName` of @miso-agent-stack/product.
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
export function withPrefix(handle: string, content: Contents): Contents {
  if (!("text" in content)) return content;
  const meta = `<meta name="${PREFIX_META}" content="${handle}_">`;
  // After the doctype, or the page would be shown in quirks mode.
  const text = content.text.replace(/^(\s*<!doctype[^>]*>)?/i, (doctype) => doctype + meta);
  return { ...content, text };
}

const PRIVATE_NOTE =
  " This is personal. Use it only when the person asks, and never copy it into shared work without their approval.";

interface Owner {
  readonly handle: string;
  readonly personal: boolean;
}
/** Which product an entry is about. Who used what is personal is not for the log. */
export const about = ({ handle, personal }: Owner) => ({
  product: handle,
  ...(personal && { person: undefined }),
});

export function publicTools(product: Owner, tools: readonly Tool[]): Tool[] {
  const { handle } = product;
  return tools.flatMap((tool) => {
    const contract = contractOf(tool);
    if (!contract) return [];
    const { kit: said, ...meta } = tool._meta ?? {};
    const ui = Predicate.isObject(meta.ui) ? meta.ui : undefined;
    const own = ui && "resourceUri" in ui && ui.resourceUri;
    const view = typeof own === "string" && own ? viewOf(handle, own) : undefined;
    const forPanel = { visibility: ["app"] };
    const { inputSchema, description } = tool;
    const { reference, actionVersion, retry, scope } = contract;
    const isVersioned =
      Predicate.isObject(said) && "actionVersion" in said && Boolean(said.actionVersion);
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
        ...((reference || isVersioned) && {
          kit: { v: 1, actionVersion, retry, scope, ...(reference && { reference }) },
        }),
        ...((ui || view) && {
          ui: {
            ...ui,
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
