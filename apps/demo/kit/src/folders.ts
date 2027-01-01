/** Which SDKs there are. Works before any of them was downloaded, and without a package. */
import type { ProductId } from "@agent-access/cli";

export type { ProductId };
/** In the order in which people see them. The demo counts its ports in this order too, so add at the end. */
export const productIds: readonly ProductId[] = [
  "office",
  "sites",
  "tables",
  "whiteboard",
  "brain",
  "memory",
  "video",
  "kanban",
  "crm",
  "harness",
];
export const isProduct = (text: string): text is ProductId => productIds.some((id) => id === text);

export type SdkId = ProductId | "kit" | "access" | "doc-parser";
/** What somebody chose, in this file of their folder. */
export const KIT = "agent-kit.json";
