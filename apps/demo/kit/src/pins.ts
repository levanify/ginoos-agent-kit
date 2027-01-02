/** The release of each SDK that this version was tested with, and where it is. `pnpm pins` writes them. */
import { join } from "node:path";
import pinned from "../pins.json" with { type: "json" };
import type { SdkId } from "./folders.ts";

/** Has all products, each in a folder of its own, and Kit at the top. */
export const SHARED = "miso-agent-stack";
export interface Pin {
  version: string;
  commit: string;
  /** Without it the release is in the repository that the SDK had for itself. */
  repository?: string;
}
export const PINS: Record<SdkId, Pin> = pinned;
/** A part of Office that is only in its release, because building it needs Rust. */
export const OFFICE_ENGINE: { url: string; sha256: string } = pinned.office.engine;

/** The repository that had only this SDK. */
export const ownRepository = (id: SdkId) => (id === "kit" ? "agent-kit" : `agent-${id}-sdk`);
export const isShared = (id: SdkId) => PINS[id].repository === SHARED;
export const repositoryOf = (id: SdkId) => PINS[id].repository ?? ownRepository(id);

/** In the repository of all products. The names of the tags are made of these too. */
const productFolder = (id: SdkId) => (id === "kit" ? "" : `products/${id}`);
/** All that is fetched of the repository of all products: what every product is built with, and the product. */
export const foldersOf = (id: SdkId): readonly string[] => [
  ...["packages", "scripts", "vendor"],
  ...["products/access/packages/client", "products/doc-parser/packages/client"],
  productFolder(id) || "src",
];

/** Where the files of the repository are. An SDK that moves gets another folder, so the one before still starts. */
export const checkoutFolder = (sdks: string, id: SdkId, ...path: string[]) =>
  join(sdks, isShared(id) ? id : ownRepository(id), ...path);
/** Where the SDK itself is, in those files. */
export const sdkFolder = (sdks: string, id: SdkId, ...path: string[]) =>
  checkoutFolder(sdks, id, isShared(id) ? productFolder(id) : "", ...path);
